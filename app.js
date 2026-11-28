/* 지표 사전 — 화면.
 *
 * 이 파일에는 지표 이름도, «무엇을 셀지»도 없다. metrics/ 폴더의 정의서(JSON)를 읽고 그대로 계산한다.
 * 정의서를 고치면 코드를 고치지 않아도 카드가 바뀐다.
 *
 * 정의서 한 장(JSON)에 들어 있는 것
 *   name · purpose · unit · kind("base" 테이블에서 계산 | "derived" 다른 지표로 계산)
 *   elements  분자 · 분모 · 기간 · 거르기 · 제외 · 최소 표본 — 빈 요소가 있으면 카드에 «정의 미완성»이 뜬다
 *   sql       numerator(와 denominator) 열을 돌려주는 SELECT. {term} 을 기준 학기(예: 2025-1)로 바꿔 돌린다
 *   sources   어느 테이블의 어느 컬럼에서 오는지 (계보)
 *   rejected  버린 정의 — 이름 · SQL · 버린 이유. 같은 달 숫자를 나란히 보여 준다
 *   inputs · formula   derived 일 때: 다른 지표의 id 와 계산식 (예: a / b)
 *
 * dashboard.json — «대시보드» 탭에 어떤 지표를 어느 칸(top · trend)에 둘지, 지표 id 로만 적는다.
 *   숫자는 카드가 계산한 값(S.series)을 그대로 읽는다. 대시보드 쪽에는 SQL이 없다.
 *
 * DuckDB-WASM 이 브라우저 안에서 parquet 을 읽는다. 실행하는 SQL은 전부 «읽기 전용» 검사를 거친다.
 */
import * as duckdb from "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.32.0/+esm";

const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TERMS = ["2024-1", "2024-2", "2025-1", "2025-2"];
const S = { db: null, conn: null, loaded: new Set(), schema: null, metrics: [], byId: {}, series: {}, term: "2025-2" };

// ── 엔진 ─────────────────────────────────────────────
async function startEngine() {
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  const workerUrl = URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`], { type: "text/javascript" }));
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(workerUrl));
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  S.db = db;
  S.conn = await db.connect();
}

async function ensureTables(sql) {
  const names = Object.keys(S.schema.tables).filter(t => new RegExp(`\\b${t}\\b`, "i").test(sql));
  for (const t of names) {
    if (S.loaded.has(t)) continue;
    $("#engine").textContent = `테이블 «${t}» 받는 중…`;
    const buf = new Uint8Array(await (await fetch(`data/${t}.parquet`)).arrayBuffer());
    await S.db.registerFileBuffer(`${t}.parquet`, buf);
    await S.conn.query(`CREATE VIEW ${t} AS SELECT * FROM '${t}.parquet'`);
    S.loaded.add(t);
  }
}

const FORBIDDEN = /\b(insert|update|delete|drop|create|alter|attach|detach|copy|pragma|install|load|export|import|call|set)\b/i;
function readOnly(sql) {
  const s = String(sql || "").replace(/--[^\n]*/g, "").trim().replace(/;\s*$/, "").trim();
  if (!s || s.includes(";")) return null;
  if (!/^(select|with)\b/i.test(s)) return null;
  if (FORBIDDEN.test(s.replace(/'[^']*'/g, "''"))) return null;
  return s;
}

function fill(sql, t) {
  return String(sql).replaceAll("{term}", t);
}

// 정의의 SQL 한 번 = 한 달의 분자(와 분모)
async function runDef(sql, m) {
  const safe = readOnly(fill(sql, m));
  if (!safe) throw new Error("읽기(SELECT · WITH)만 실행합니다. 한 문장만, 바꾸는 명령 없이.");
  await ensureTables(safe);
  const t = await S.conn.query(safe);
  const names = t.schema.fields.map(f => f.name.toLowerCase());
  if (!names.includes("numerator")) throw new Error("SQL이 numerator 열을 돌려주지 않습니다.");
  const r = t.toArray()[0];
  const get = k => { const f = t.schema.fields.find(x => x.name.toLowerCase() === k); return f ? r[f.name] : null; };
  const num = get("numerator"), den = names.includes("denominator") ? get("denominator") : null;
  return { num: num == null ? null : Number(num), den: den == null ? null : Number(den) };
}

// ── 정의서 읽기 · 점검 ───────────────────────────────────
const ELEMENTS = [["numerator", "분자"], ["denominator", "분모"], ["period", "기간"], ["filter", "거르기"], ["exclusion", "제외"]];
const blank = v => v == null || String(v).trim() === "";

function problems(m) {
  if (m.loadError) return [m.loadError];
  const p = [], e = m.elements || {};
  if (blank(m.name)) p.push("지표 이름이 없다");
  if (blank(m.purpose)) p.push("무엇을 재려는지(purpose)가 없다");
  for (const [k, label] of ELEMENTS) if (blank(e[k])) p.push(`${label}가 비어 있다`);
  if (!e.min_sample || blank(e.min_sample.reason)) p.push("최소 표본과 그 이유가 비어 있다");
  if (m.kind === "derived") {
    if (!m.inputs || blank(m.formula)) p.push("계산식(inputs · formula)이 없다");
    else for (const id of Object.values(m.inputs)) if (!S.byId[id]) p.push(`가져다 쓰는 지표 «${id}»가 사전에 없다`);
  } else {
    if (blank(m.sql)) p.push("계산 SQL이 없다");
    if (!(m.sources || []).length) p.push("출처(sources)가 없다");
  }
  const rej = m.rejected || [];
  if (!rej.length) p.push("버린 정의가 없다");
  rej.forEach((r, i) => {
    if (blank(r.name)) p.push(`버린 정의 ${i + 1}의 이름이 없다`);
    if (blank(r.reason)) p.push(`버린 정의 «${r.name || i + 1}»의 이유가 비어 있다`);
    if (m.kind !== "derived" && blank(r.sql)) p.push(`버린 정의 «${r.name || i + 1}»의 SQL이 없다`);
  });
  return p;
}

async function loadMetrics() {
  const names = await (await fetch("metrics/index.json")).json();
  const out = [];
  for (const n of names) {
    try {
      const j = await (await fetch(`metrics/${encodeURIComponent(n)}`)).json();
      out.push({ ...j, file: n });
    } catch (err) {
      out.push({ id: n, name: n, file: n, loadError: `정의서 파일을 읽지 못했다: ${err.message}` });
    }
  }
  S.metrics = out;
  S.byId = Object.fromEntries(out.map(m => [m.id, m]));
}

// ── 계산 ─────────────────────────────────────────────
function valueOf(m, num, den) {
  const scale = m.scale ?? (den != null ? 100 : 1);
  if (den != null) return den === 0 ? null : (num / den) * scale;
  return num == null ? null : num * scale;
}
function hidden(m, num, den) {
  const ms = m.elements?.min_sample;
  if (!ms || ms.value == null) return false;
  const basis = ms.applies_to === "numerator" ? num : (den ?? num);
  return basis != null && basis < ms.value;
}
function evalFormula(f, vars) {
  if (!/^[a-z0-9_+\-*/().\s]+$/i.test(f)) throw new Error("계산식에는 변수 · 숫자 · + − × ÷ ( )만 쓸 수 있습니다.");
  const ids = f.match(/[a-z_][a-z0-9_]*/gi) || [];
  for (const id of ids) if (!(id in vars)) throw new Error(`계산식의 «${id}»가 inputs에 없습니다.`);
  const v = Function(...Object.keys(vars), `"use strict"; return (${f});`)(...Object.values(vars));
  return Number.isFinite(v) ? v : null;
}

async function seriesOf(id, stack = []) {
  if (S.series[id]) return S.series[id];
  const m = S.byId[id];
  if (stack.includes(id)) throw new Error(`지표가 서로를 가져다 씁니다: ${[...stack, id].join(" → ")}`);
  const res = { terms: {}, rej: [], error: null };
  S.series[id] = res;
  if (m.loadError || problems(m).some(p => /SQL이 없다|계산식|사전에 없다/.test(p))) {
    res.error = "정의서가 완성되지 않아 계산하지 않았습니다.";
    return res;
  }
  try {
    if (m.kind === "derived") {
      const inp = {};
      for (const [k, sid] of Object.entries(m.inputs)) inp[k] = await seriesOf(sid, [...stack, id]);
      for (const mo of TERMS) {
        const vars = {};
        let ok = true;
        for (const [k, s] of Object.entries(inp)) { const v = s.terms[mo]?.value; if (v == null) ok = false; vars[k] = v; }
        res.terms[mo] = { value: ok ? evalFormula(m.formula, vars) : null, parts: vars };
      }
    } else {
      for (const mo of TERMS) {
        const { num, den } = await runDef(m.sql, mo);
        res.terms[mo] = { num, den, value: hidden(m, num, den) ? null : valueOf(m, num, den), hidden: hidden(m, num, den) };
      }
      for (const r of m.rejected || []) {
        if (blank(r.sql)) continue;
        const row = { name: r.name, terms: {} };
        for (const mo of TERMS) { const { num, den } = await runDef(r.sql, mo); row.terms[mo] = valueOf(m, num, den); }
        res.rej.push(row);
      }
    }
  } catch (err) {
    res.error = err.message;
  }
  return res;
}

// ── 화면 ─────────────────────────────────────────────
const hasDen = m => Object.values(S.series[m.id]?.terms || {}).some(x => x.den != null);
const decimalsOf = m => m.decimals ?? (hasDen(m) ? 1 : 0);
const unitOf = m => m.unit ?? (hasDen(m) ? "%" : "");
function fmt(v, m) {
  if (v == null) return "—";
  const d = decimalsOf(m);
  return v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
}

function spark(s) {
  const vals = TERMS.map(mo => s.terms[mo]?.value);
  const nums = vals.filter(v => v != null);
  if (nums.length < 2) return "";
  const lo = Math.min(...nums), hi = Math.max(...nums), w = 120, h = 28;
  const x = i => (i / (TERMS.length - 1)) * (w - 4) + 2, y = v => hi === lo ? h / 2 : h - 3 - ((v - lo) / (hi - lo)) * (h - 6);
  const pts = vals.map((v, i) => v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(" ");
  const cur = TERMS.indexOf(S.term);
  const cv = vals[cur];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}"/>${cv == null ? "" : `<circle cx="${x(cur).toFixed(1)}" cy="${y(cv).toFixed(1)}" r="2.6"/>`}</svg>`;
}

function chart(m, s) {
  const lines = [{ name: "채택한 정의", cls: "l0", vals: TERMS.map(mo => s.terms[mo]?.value) },
    ...s.rej.map((r, i) => ({ name: r.name, cls: `l${i + 1}`, vals: TERMS.map(mo => r.terms[mo]) }))];
  if (lines.length < 2) return "";
  const all = lines.flatMap(l => l.vals).filter(v => v != null);
  const hi = Math.max(...all, 0), lo = Math.min(...all, 0);
  const W = 640, H = 190, L = 56, R = 32, T = 12, B = 26;   // R: 오른쪽 끝 «2025-2» 글자 여백
  const x = i => L + (i / (TERMS.length - 1)) * (W - L - R), y = v => T + (1 - (v - lo) / ((hi - lo) || 1)) * (H - T - B);
  const cur = TERMS.indexOf(S.term);
  const grid = [lo, (lo + hi) / 2, hi].map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="t" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${esc(fmt(v, m))}</text>`).join("");
  const xs = TERMS.map((mo, i) => `<text class="t" x="${x(i)}" y="${H - 8}" text-anchor="middle">${mo}</text>`).join("");
  const paths = lines.map(l => {
    const pts = l.vals.map((v, i) => v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(" ");
    const cv = l.vals[cur];
    return `<polyline class="ln ${l.cls}" points="${pts}"/>${cv == null ? "" : `<circle class="dot ${l.cls}" cx="${x(cur)}" cy="${y(cv)}" r="4"/>`}`;
  }).join("");
  const legend = lines.map(l => `<span class="lg"><i class="sw ${l.cls}"></i>${esc(l.name)}</span>`).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="학기별 값 — 채택한 정의와 버린 정의">${grid}${xs}<line class="cur" x1="${x(cur)}" x2="${x(cur)}" y1="${T}" y2="${H - B}"/>${paths}</svg><div class="legend">${legend}</div>`;
}

// 기준 학기의 값 한 칸 — 지표 카드와 대시보드가 같은 함수를 쓴다
function valueHtml(m) {
  const s = S.series[m.id];
  const cur = s?.terms[S.term];
  if (s?.error) return `<span class="v none">계산 못 함</span>`;
  if (cur?.hidden) return `<span class="v none">표시 안 함</span><span class="sub">분모 ${cur.den?.toLocaleString("ko-KR")} — 최소 표본 ${m.elements.min_sample.value.toLocaleString("ko-KR")} 미만</span>`;
  return `<span class="v">${fmt(cur?.value, m)}<small>${esc(unitOf(m))}</small></span>${cur?.den != null ? `<span class="sub">${cur.num.toLocaleString("ko-KR")} ÷ ${cur.den.toLocaleString("ko-KR")}</span>` : ""}`;
}

function cardHtml(m) {
  const s = S.series[m.id];
  const probs = problems(m);
  const cur = s?.terms[S.term];
  const value = valueHtml(m);
  const pill = s?.error ? `<span class="pill warn">계산 오류</span>` : probs.length ? `<span class="pill warn">정의 미완성 ${probs.length}</span>` : `<span class="pill ok">정의서 완성</span>`;

  const e = m.elements || {};
  const rows = [
    ...ELEMENTS.map(([k, label]) => `<tr><th>${label}</th><td class="${blank(e[k]) ? "empty" : ""}">${blank(e[k]) ? "비어 있음" : esc(e[k])}</td></tr>`),
    `<tr><th>최소 표본</th><td class="${blank(e.min_sample?.reason) ? "empty" : ""}">${blank(e.min_sample?.reason) ? "비어 있음" : `${e.min_sample.value == null ? "없음" : `${e.min_sample.value.toLocaleString("ko-KR")} 미만이면 값을 표시하지 않는다`} — ${esc(e.min_sample.reason)}`}</td></tr>`,
    ...(m.kind === "derived" && m.formula ? [`<tr><th>계산식</th><td><code>${esc(m.formula)}</code> — ${Object.entries(m.inputs || {}).map(([k, id]) => `${esc(k)} = ${esc(S.byId[id]?.name || id)}`).join(" · ")}</td></tr>`] : [])
  ].join("");

  const mine = cur && !s.error ? (cur.hidden ? null : cur.value) : null;
  const cmpRows = [`<tr class="adopt"><td>★ 채택 — ${esc(m.name)}</td><td class="n">${fmt(mine, m)}</td><td class="n">—</td><td>${esc(m.purpose || "")}</td></tr>`]
    .concat((m.rejected || []).map(r => {
      const rs = s?.rej.find(x => x.name === r.name);
      const v = rs?.terms[S.term];
      const diff = v != null && mine != null ? v - mine : null;
      return `<tr><td>${esc(r.name)}</td><td class="n">${v == null ? "—" : fmt(v, m)}</td><td class="n">${diff == null ? "—" : (diff > 0 ? "+" : "") + fmt(diff, m)}</td><td class="${blank(r.reason) ? "empty" : ""}">${blank(r.reason) ? "이유 미기재" : esc(r.reason)}</td></tr>`;
    })).join("");

  const chips = [...(m.sources || []).map(x => `<span class="chip tb">${esc(x)}</span>`),
    ...Object.values(m.inputs || {}).map(id => `<span class="chip mt">${esc(S.byId[id]?.name || id)}</span>`)].join("") || `<span class="muted small">출처가 적혀 있지 않다</span>`;
  const used = S.metrics.filter(o => Object.values(o.inputs || {}).includes(m.id)).map(o => `<span class="chip mt">${esc(o.name)}</span>`).join("");

  const sqls = m.kind === "derived" ? "" : `<details class="sql"><summary>SQL 보기 — 모든 숫자 옆에 SQL이 있습니다</summary>
      <p class="label">채택한 정의</p><pre>${esc(m.sql || "")}</pre>
      ${(m.rejected || []).map(r => `<p class="label">버린 정의 — ${esc(r.name)}</p><pre>${esc(r.sql || "")}</pre>`).join("")}</details>`;

  return `<details class="mcard" data-id="${esc(m.id)}">
    <summary>
      <span class="name"><b>${esc(m.name)}</b><span class="purpose">${esc(m.purpose || "")}</span></span>
      <span class="val">${value}</span>
      ${s && !s.error ? spark(s) : ""}
      ${pill}
    </summary>
    <div class="body">
      ${probs.length ? `<div class="alert"><b>정의서에 빠진 곳</b><ul>${probs.map(p => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
      ${s?.error ? `<div class="alert"><b>계산하지 못했습니다</b><br>${esc(s.error)}</div>` : ""}
      <h3>정의서</h3>
      <table class="def"><tbody>${rows}</tbody></table>
      ${cmpRows && !s?.error ? `<h3>정의에 따라 숫자가 달라진다 <span class="muted small">${S.term}</span></h3>
      <div class="scroll"><table class="cmp"><thead><tr><th>정의</th><th>값</th><th>채택과의 차이</th><th>이유</th></tr></thead><tbody>${cmpRows}</tbody></table></div>
      ${s ? chart(m, s) : ""}` : ""}
      <h3>계보</h3>
      <div class="chips"><span class="muted small">이 숫자는</span>${chips}<span class="muted small">에서 온다</span></div>
      ${used ? `<div class="chips"><span class="muted small">이 지표를 가져다 쓰는 지표</span>${used}</div>` : ""}
      ${m.unanswerable ? `<h3>이 지표로 답할 수 없는 것</h3><p>${esc(m.unanswerable)}</p>` : ""}
      ${m.decision ? `<p class="small muted">결정 기록 ${esc(m.decision)}</p>` : ""}
      <p class="small muted">정의서 파일: <code>metrics/${esc(m.file)}</code></p>
      ${sqls}
    </div>
  </details>`;
}

function renderCards() {
  const open = new Set([...document.querySelectorAll(".mcard[open]")].map(d => d.dataset.id));
  $("#cards").innerHTML = S.metrics.length ? S.metrics.map(cardHtml).join("")
    : `<p class="muted">metrics/ 폴더에 정의서가 없습니다. 정의서를 넣고 metrics/index.json에 파일 이름을 적으면 카드가 생깁니다.</p>`;
  document.querySelectorAll(".mcard").forEach(d => { if (open.has(d.dataset.id)) d.open = true; });
}

// ── 대시보드 ─────────────────────────────────────────
// 어떤 지표를 어느 칸(top · trend)에 둘지는 dashboard.json 에 지표 id로만 적는다.
// 숫자는 지표 카드가 계산해 둔 S.series 를 그대로 읽는다 — 여기에는 SQL이 없다.
const SLOTS = [["top", "핵심 지표"], ["trend", "학기별 추이"]];

async function loadDashboard() {
  try {
    const r = await fetch("dashboard.json");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    S.dashboard = await r.json();
  } catch (err) {
    S.dashboard = { loadError: `dashboard.json을 읽지 못했다: ${err.message}` };
  }
}

function dashHead(m) {
  return `<div class="dhead"><b>${esc(m.name)}</b><span class="chip mt" title="정의서 id">정의서 ${esc(m.id)}</span></div>`;
}

function trendHtml(m) {
  const s = S.series[m.id];
  if (!s) return `<p class="muted small">계산 중…</p>`;
  if (s.error) return `<p class="muted small">계산 못 함 — ${esc(s.error)}</p>`;
  const vals = TERMS.map(mo => s.terms[mo]?.value);
  const nums = vals.filter(v => v != null);
  if (!nums.length) return `<p class="muted small">표시할 값이 없습니다.</p>`;
  // 세로축은 0에서 시작하지 않고 값 범위에 맞춰 좁힌다(값의 폭만큼 위아래로 여유, 정수로 맞춤). 비율(%)이면 0~100 안으로 자른다.
  const vmin = Math.min(...nums), vmax = Math.max(...nums), pad = Math.max((vmax - vmin) * 0.5, 1);
  let lo = Math.floor(vmin - pad), hi = Math.ceil(vmax + pad);
  if (unitOf(m) === "%") { lo = Math.max(lo, 0); hi = Math.min(hi, 100); }
  const ax = v => `${v.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}${unitOf(m)}`;   // 세로축 위 · 가운데 · 아래 값(단위 포함)
  const W = 640, H = 200, L = 64, R = 32, T = 30, B = 26;   // L: 세로축 글자 자리 · T: 점 위 숫자가 위에서 잘리지 않을 여백 · R: 오른쪽 끝 «2025-2» 글자 여백
  const X0 = 24;                                            // 첫 점을 세로축에서 띄운다 — 첫 점의 값 글자가 세로축 글자와 겹치지 않게
  const x = i => L + X0 + (i / (TERMS.length - 1)) * (W - L - R - X0), y = v => T + (1 - (v - lo) / ((hi - lo) || 1)) * (H - T - B);
  const cur = TERMS.indexOf(S.term);
  const grid = [lo, (lo + hi) / 2, hi].map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="t axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${esc(ax(v))}</text>`).join("");
  const den = s.terms[S.term]?.den;
  const people = den != null && unitOf(m) === "%" ? ` · 학기당 분모 약 ${(Math.round(den / 10) * 10).toLocaleString("ko-KR")}명이라 1~2%p 차이는 몇 명 차이` : "";
  const xs = TERMS.map((mo, i) => `<text class="t" x="${x(i)}" y="${H - 8}" text-anchor="middle">${mo}</text>`).join("");
  const pts = vals.map((v, i) => v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`).filter(Boolean).join(" ");
  const dots = vals.map((v, i) => v == null ? "" : `<circle class="dot l0" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${i === cur ? 5 : 3.5}"/><text class="t pv" x="${x(i).toFixed(1)}" y="${(y(v) - 9).toFixed(1)}" text-anchor="middle">${esc(fmt(v, m))}</text>`).join("");
  const gaps = TERMS.filter((mo, i) => vals[i] == null).join(", ");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.name)} 학기별 추이">${grid}${xs}<line class="cur" x1="${x(cur)}" x2="${x(cur)}" y1="${T}" y2="${H - B}"/><polyline class="ln l0" points="${pts}"/>${dots}</svg>`
    + `<p class="small muted axisnote">세로축은 0에서 시작하지 않음${people}</p>`
    + (gaps ? `<p class="small muted">${esc(gaps)}는 값을 표시하지 않았습니다(최소 표본 미만 또는 계산 불가).</p>` : "");
}

function slotHtml(slot, m) {
  if (slot === "top") return `<div class="dtile">${dashHead(m)}<div class="dval">${S.series[m.id] ? valueHtml(m) : `<span class="v none">계산 중…</span>`}</div><p class="small muted">기준 학기 ${esc(S.term)} · ${esc(m.purpose || "")}</p></div>`;
  return `<div class="dtile">${dashHead(m)}${trendHtml(m)}</div>`;
}

// 맨 위 한 문장 요약 — 문장틀은 dashboard.json 의 summary.text, 숫자는 카드가 계산한 값(S.series)을 그대로 끼워 넣는다.
// 틀 안의 {term} {num} {den} {value} {unit} 이 기준 학기의 값으로 바뀐다. 값이 없으면(계산 중 · 오류 · 최소 표본 미만) 숫자 없이 사정만 적는다.
function summaryHtml() {
  const sm = S.dashboard?.summary;
  if (!sm) return "";
  const m = S.byId[sm.metric];
  if (!m || blank(sm.text)) return `<div class="alert"><b>요약 문장을 만들지 못했습니다</b><br>dashboard.json의 summary에 정의서 id(metric)와 문장틀(text)이 있어야 합니다.</div>`;
  const s = S.series[m.id];
  if (!s) return `<p class="dsummary muted">계산 중…</p>`;
  const cur = s.terms[S.term];
  if (s.error || !cur) return `<p class="dsummary muted">계산하지 못해 요약을 표시하지 않아요</p>`;
  const n = v => v == null ? "" : v.toLocaleString("ko-KR");
  if (cur.hidden) return `<p class="dsummary muted">${esc(S.term)}학기는 대상이 ${n(cur.den)}명뿐이라 요약을 표시하지 않아요</p>`;
  const vals = { term: S.term, num: n(cur.num), den: n(cur.den), value: fmt(cur.value, m), unit: unitOf(m) };
  const text = esc(sm.text).replace(/\{(\w+)\}/g, (all, k) => k in vals ? `<b>${esc(vals[k])}</b>` : all);
  return `<p class="dsummary" data-metric="${esc(m.id)}">${text}</p>`;
}

function renderDashboard() {
  const d = S.dashboard;
  if (!d) return;
  if (d.loadError) { $("#dashboard").innerHTML = `<div class="alert"><b>대시보드를 그리지 못했습니다</b><br>${esc(d.loadError)}</div>`; return; }
  $("#dashboard").innerHTML = summaryHtml() + SLOTS.map(([slot, label]) => {
    const ids = Array.isArray(d[slot]) ? d[slot] : [];
    const tiles = ids.map(id => S.byId[id] ? slotHtml(slot, S.byId[id])
      : `<div class="alert"><b>«${esc(id)}»라는 정의서가 없습니다</b><br>dashboard.json의 ${esc(slot)} 칸에 적힌 id가 metrics/ 정의서에 없습니다.</div>`).join("");
    return `<section class="dslot ${slot}"><h2>${label} <span class="muted small">${slot === "top" ? `기준 학기 ${esc(S.term)}` : "전체 학기"}</span></h2>${tiles || `<p class="muted small">이 칸에 둔 지표가 없습니다.</p>`}</section>`;
  }).join("");
}

// ── 계보 ─────────────────────────────────────────────
function renderLineage() {
  const base = S.metrics.filter(m => m.kind !== "derived");
  const derived = S.metrics.filter(m => m.kind === "derived");
  const cols = {};
  for (const m of base) for (const src of m.sources || []) { const [t, c] = src.split("."); (cols[t] ??= new Set()).add(c || ""); }
  const tables = Object.keys(cols).sort();
  const W = 230, H = 46, GX = 90, GY = 16;
  const colX = [0, W + GX, 2 * (W + GX)];
  const pos = {};
  tables.forEach((t, i) => pos["t:" + t] = { x: colX[0], y: i * (H + GY) });
  base.forEach((m, i) => pos["m:" + m.id] = { x: colX[1], y: i * (H + GY) });
  derived.forEach((m, i) => pos["m:" + m.id] = { x: colX[2], y: i * (H + GY) });
  const rows = Math.max(tables.length, base.length, derived.length, 1);
  const width = (derived.length ? 3 : 2) * W + (derived.length ? 2 : 1) * GX + 4, height = rows * (H + GY);
  const edge = (a, b) => { const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, c = (x2 - x1) / 2;
    return `<path class="edge" d="M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}"/>`; };
  let edges = "";
  for (const m of base) for (const t of new Set((m.sources || []).map(s => s.split(".")[0]))) if (pos["t:" + t]) edges += edge(pos["t:" + t], pos["m:" + m.id]);
  for (const m of derived) for (const id of Object.values(m.inputs || {})) if (pos["m:" + id]) edges += edge(pos["m:" + id], pos["m:" + m.id]);
  const node = (p, cls, title, sub) => `<g class="nd ${cls}" transform="translate(${p.x},${p.y})"><rect width="${W}" height="${H}" rx="8"/><text x="12" y="20" class="n1">${esc(title)}</text><text x="12" y="37" class="n2">${esc(sub)}</text></g>`;
  const nodes = tables.map(t => node(pos["t:" + t], "tb", t, (j => j.length > 34 ? j.slice(0, 33) + "…" : j)([...cols[t]].filter(Boolean).join(" · "))))
    .concat(base.map(m => node(pos["m:" + m.id], "mt", m.name, `정의서 ${problems(m).length ? "미완성" : "완성"}`)))
    .concat(derived.map(m => node(pos["m:" + m.id], "dv", m.name, m.formula || "")));
  $("#lineage").innerHTML = `<div class="scroll"><svg class="lin" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="테이블에서 지표로 가는 계보">${edges}${nodes.join("")}</svg></div>`;
}

// ── ERD ──────────────────────────────────────────────
// erd.html 을 그대로 보여 준다(그림 + 한 행의 뜻 표). 그림(mermaid)은 숨겨진 칸에서 그리면 글자 크기를 못 재서 깨지므로,
// 탭을 처음 열 때 불러온다. 같은 사이트의 페이지라 안쪽 높이를 읽어 칸 높이를 맞춘다(그림이 그려진 뒤에도 따라간다).
function showErd() {
  const f = $("#erd-frame");
  if (f.dataset.loaded) return;
  f.dataset.loaded = "1";
  f.addEventListener("load", () => {
    const fit = () => { try { f.style.height = Math.ceil(f.contentDocument.documentElement.offsetHeight) + 56 + "px"; } catch (e) { /* 높이를 못 읽으면 기본 높이로 둔다 */ } };
    fit();
    try { new ResizeObserver(fit).observe(f.contentDocument.documentElement); } catch (e) { /* 없으면 처음 높이만 */ }
  });
  f.src = "erd.html";
}

// ── 시작 ─────────────────────────────────────────────
document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach(x => x.setAttribute("aria-selected", String(x === b)));
  $("#tab-dashboard").hidden = b.dataset.tab !== "dashboard";
  $("#tab-cards").hidden = b.dataset.tab !== "cards";
  $("#tab-lineage").hidden = b.dataset.tab !== "lineage";
  $("#tab-erd").hidden = b.dataset.tab !== "erd";
  if (b.dataset.tab === "erd") showErd();
}));
$("#term").innerHTML = TERMS.map(m => `<option value="${m}"${m === S.term ? " selected" : ""}>${m}</option>`).join("");
$("#term").addEventListener("change", e => { S.term = e.target.value; renderCards(); renderDashboard(); });

(async () => {
  try {
    S.schema = await (await fetch("schema.json")).json();
    await loadMetrics();
    await loadDashboard();
    renderCards();
    renderDashboard();
    $("#engine").textContent = "데이터 엔진 준비 중…";
    await startEngine();
    let done = 0;
    for (const m of S.metrics) {
      $("#engine").textContent = `계산 중 — ${m.name} (${++done}/${S.metrics.length})`;
      await seriesOf(m.id);
      renderCards();
      renderDashboard();
    }
    renderLineage();
    $("#engine").textContent = `준비됨 · 지표 ${S.metrics.length}개 · 불러온 테이블 ${S.loaded.size}개`;
    $("#engine").classList.add("ready");
    document.body.dataset.ready = "1";
  } catch (err) {
    $("#engine").textContent = `시작하지 못했습니다: ${err.message}`;
    document.body.dataset.ready = "error";
  }
})();
