# 지표 사전 — 교환학생 파견

국제교류팀의 교환학생 파견 데이터(지원 → 교내선발 → 협정교 추천·승인 → 파견 → 귀국)를 다룹니다.
지표마다 **정의서 한 장**이 있고, 화면은 정의서대로만 값을 계산합니다.
정의서(`metrics/` 폴더의 JSON)를 고치거나 새로 넣으면 코드를 고치지 않아도 카드와 대시보드가 바뀝니다.

지금 들어 있는 지표는 «파견 확정률»(`dispatch_confirmation_rate`) 하나입니다.
숫자의 기준은 항상 `metrics/`의 정의서입니다.

## 돌려보기 · 올리기

```
python -m http.server 8000
```

처음 열 때 데이터 엔진(DuckDB-WASM)을 jsdelivr 에서 받습니다. 테이블은 SQL에 나올 때 그 테이블만 받습니다.
올릴 때는 이 폴더를 GitHub 저장소로 만들고 Vercel → Import → Application Preset: Other → Deploy. 서버 함수도 API 키도 없습니다.
`.vercelignore`에 적힌 `tools/` · `.claude/` · `.mcp.json`은 GitHub에는 올라가도 Vercel에는 나가지 않습니다.

## 화면 — 탭 네 개

| 탭 | 내용 |
|---|---|
| 대시보드 | 학기 보고용 첫 화면. `dashboard.json`이 정한 지표를 위에 크게(`top`), 학기별 추이(`trend`)로 보여 준다. 지표마다 정의서 id가 옆에 붙는다 |
| 지표 카드 | 정의서의 여섯 요소 · 버린 정의와 비교 · SQL · 계보 |
| 계보 | 테이블 → 지표로 가는 선 |
| ERD | 테이블 4개의 관계 그림과 «한 행의 뜻» 표. `erd.html`을 그대로 보여 준다(탭을 처음 열 때 불러온다) |

위쪽의 «기준 학기»(2024-1 ~ 2025-2)를 바꾸면 대시보드 · 지표 카드 · 계보가 같이 바뀝니다. ERD는 학기와 상관없습니다.

## 파일

| 파일 | 하는 일 |
|---|---|
| `metrics/*.json` | ★ **정의서** — 여섯 요소(분자 · 분모 · 기간 · 거르기 · 제외 · 최소 표본), 계산 SQL, 출처(계보), 버린 정의와 이유. **사람이 정한다** |
| `metrics/index.json` | 카드로 보여 줄 정의서 파일 이름 목록. 정의서를 새로 만들면 여기에도 한 줄 더한다 |
| `dashboard.json` | «대시보드» 탭의 배치 — `top` · `trend` 두 칸에 둘 지표를 **정의서 id로만** 적는다. 숫자는 카드가 계산한 값을 그대로 읽고, 대시보드에는 SQL이 없다 |
| `app.js` · `index.html` · `style.css` | 화면. 지표 이름도 «무엇을 셀지»도 들어 있지 않다 |
| `data/*.parquet` · `schema.json` | 파견 데이터 4개 테이블과, 테이블마다 «한 줄이 무엇인지(grain)»를 적은 설명 |
| `docs/데이터_사전.md` · `erd.html` | 테이블 · 컬럼 설명과 테이블 관계도. `erd.html`은 «ERD» 탭이 그대로 불러온다 |
| `tools/duckdb_mcp.py` · `.mcp.json` | Claude Code가 이 폴더의 데이터에 직접 SQL을 돌리는 연결 (읽기 전용, 배포 제외) |
| `tools/check_metrics.py` | 정의서를 파이썬으로 다시 계산해 화면의 숫자와 맞춰 본다 (배포 제외) |
| `CLAUDE.md` | 지표를 셀 때는 먼저 정의서를 읽고, 답의 첫 줄에 정의서 id를 적는다는 작업 규칙 |

## 데이터 — 4개 테이블

| 테이블 | 한 행의 의미 | 행 수 |
|---|---|---|
| `applications` | 학생 1명의 한 학기 파견 지원 1건 | 1,200 |
| `choices` | 지원 1건의 지망 협정교 1개 (1~3지망) | 3,063 |
| `outcomes` | 지원 1건의 단계별 결과 1개 | 4,166 |
| `partner_universities` | 협정교 1곳 | 120 |

- 연결 키는 `application_id`(지원)와 `partner_id`(협정교)입니다. 지원 1건은 `choices` · `outcomes`와 1 : N입니다.
- `outcomes.stage`: `INTERNAL_SELECTION` 교내선발 · `PARTNER_NOMINATION` 협정교 추천 · `PARTNER_APPROVAL` 협정교 승인 · `DISPATCH` 파견 · `RETURN` 귀국.
  `outcomes.result`: `PASS` · `FAIL` · `COMPLETED` · `WITHDRAWN`(철회).
- 학기(`applications.term`)는 `2024-1` · `2024-2` · `2025-1` · `2025-2`이고, 파견 예정 학기를 뜻합니다.
- 모든 지표는 지원 건(`application_id`) 단위로 셉니다. 학생 수(`student_id`)가 아닙니다.
- 데이터는 전부 만들어낸 것입니다. `student_id`는 `S` + 7자리의 비식별 번호이고, 이름 · 연락처 컬럼은 없습니다.

## 정의서 한 장의 모양

`metrics/파견_확정률.json`을 줄여 쓴 것입니다.

```json
{
  "id": "dispatch_confirmation_rate",
  "name": "파견 확정률",
  "purpose": "학기 보고서에서, 교내선발을 통과한 학생 가운데 실제로 파견까지 간 비율을 보고한다",
  "kind": "ratio",
  "unit": "%",
  "elements": {
    "numerator": "분모 대상 가운데 파견(DISPATCH) 단계 결과가 COMPLETED인 지원 수",
    "denominator": "그 학기 지원 가운데 교내선발(INTERNAL_SELECTION)을 통과(PASS)한 지원 수",
    "period": "학기 단위. 기준은 지원서의 파견 학기(applications.term)",
    "filter": "없음",
    "exclusion": "없음. 선발 후 철회(WITHDRAWN)한 지원도 분모에 남긴다",
    "min_sample": { "value": 30, "reason": "분모가 30건보다 적으면 …" }
  },
  "sql": "SELECT … AS numerator, COUNT(*) AS denominator, … FROM applications a WHERE a.term = '{term}' AND …",
  "sources": ["applications.term", "outcomes.stage", "outcomes.result"],
  "rejected": [ { "name": "철회한 지원을 분모에서 제외", "sql": "…", "reason": "버린 이유" } ],
  "unanswerable": "협정교별 파견 확정률 · 철회한 이유"
}
```

- SQL은 `numerator` 열(비율이면 `denominator` 열도)을 돌려줍니다. `{term}`은 화면의 기준 학기(`2025-2` 형식)로 바뀝니다.
- 비율 지표는 `numerator ÷ denominator × 100`으로 계산하고, 분모가 `min_sample` 미만이면 값을 표시하지 않습니다.
- `"kind": "derived"`는 다른 지표를 가져다 씁니다: `"inputs": {"a": "지표_id_1", "b": "지표_id_2"}`, `"formula": "a / b"`.
- 요소가 비어 있으면 카드에 **정의 미완성**이 뜨고, 어느 요소가 비었는지 알려 줍니다.

## `dashboard.json`

```json
{
  "summary": {
    "metric": "dispatch_confirmation_rate",
    "text": "{term}학기, 우리가 뽑은 학생 {den}명 중 {num}명이 실제로 파견을 갔어요 ({value}{unit})"
  },
  "top": ["dispatch_confirmation_rate"],
  "trend": ["dispatch_confirmation_rate"]
}
```

- 칸 이름은 `top`(위에 크게)과 `trend`(학기별 추이) 두 개이고, 값은 정의서 `id`의 목록입니다.
- `metrics/`에 없는 id를 적으면 그 칸에 «정의서가 없습니다» 경고가 뜹니다.
- `summary`는 대시보드 맨 위의 쉬운 말 한 문장입니다. `metric`은 숫자를 가져올 정의서 id, `text`는 문장틀입니다. 틀 안의 `{term}`(기준 학기) · `{num}`(분자) · `{den}`(분모) · `{value}`(값) · `{unit}`(단위)가 카드가 계산한 값으로 바뀌고, 기준 학기를 바꾸면 문장도 바뀝니다. 문장은 정의서의 분모·분자 뜻과 어긋나지 않게 써야 합니다.

## 지키는 것

- **읽기만 합니다.** SELECT · WITH로 시작하는 한 문장만 실행합니다. 정의서에 바꾸는 명령이 들어 있으면 그 카드만 «계산 오류»가 됩니다.
- 모든 숫자 옆에 SQL이 있습니다(카드의 «SQL 보기»).
- 계산은 브라우저 안에서만 합니다. 데이터는 밖으로 나가지 않습니다.
- 대시보드에는 SQL을 새로 쓰지 않습니다. 카드와 같은 계산 결과를 읽습니다.

## 확인한 것

- `python tools/check_metrics.py`가 정의서를 파이썬 DuckDB로 다시 계산합니다. 파견 확정률은 2024-1 86.81 · 2024-2 87.37 · 2025-1 87.05 · 2025-2 86.00 (%)입니다.
- 이 숫자를 브라우저 화면과 맞춰 보는 일은 화면을 열어서 직접 해야 합니다.
