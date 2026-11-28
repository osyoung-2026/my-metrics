---
name: my-exchange-data
description: "교환학생 파견 데이터(applications · choices · outcomes · partner_universities, data/*.parquet)를 쿼리할 때 쓰는 지원·협정교·학생 엔티티 정의, 지표 정의서(metrics/) 연결, 자주 틀리는 함정을 제공한다. 다음에 사용: (1) 파견 확정률 · 지원 경쟁률 · 협정교별 현황 같은 학기별 지표 집계, (2) 지원 · 선발 · 추천 · 승인 · 파견 · 귀국 단계 분석, (3) 지원 건수 · 단계별 결과 · 체류 기간(파견~귀국) 계산, 또는 이 데이터의 용어 · 집계 기준이 필요한 모든 질문."
---

# 교환학생 파견 데이터 분석

## SQL 환경: DuckDB

- `edata9-data` MCP(`mcp__edata9-data__query`)로 조회한다. `data/*.parquet`가 같은 이름의 테이블로 잡혀 있다. **SELECT · WITH 한 문장만** 실행된다.
- 날짜 차이는 `date_diff('day', 시작, 끝)`, 분위수는 `quantile_cont(col, 0.5)`, 중앙값은 `median(col)`.
- 테이블 설명은 `schema.json`(한 줄이 무엇인지 = grain)과 `docs/데이터_사전.md`에 있다.

---

## 먼저: 지표는 정의서부터

활성 · 확정률 같은 **지표를 세 달라는 말**을 받으면 세기 전에 `metrics/`의 정의서를 찾아 읽고 그 정의대로 센다. (CLAUDE.md 규칙)

- 답의 **첫 줄에 따른 정의서 id**를 적는다. 예: `정의서: dispatch_confirmation_rate`
- 정의서가 없는 지표(지원 경쟁률 · 협정교별 현황 · 체류 기간 등)는 **세지 말고 정해야 할 암묵적 가정을 먼저 묻는다.**
- 지금 정의서가 있는 지표는 `metrics/index.json` 목록이 전부다(현재 «파견 확정률» 하나).
- `docs/데이터_사전.md`는 **출발점**이다. 정의서와 다르면 **정의서가 이긴다.** 다르게 정한 이유는 정의서의 «버린 정의(rejected)»에 남아 있다.

---

## 엔티티

| 말 | 뜻 | 테이블 · 한 행 | ID |
|---|---|---|---|
| 지원 | 학생 1명의 한 학기 파견 지원 1건 | `applications` 한 행 | `application_id` (`A00001` 형식) |
| 협정교 | 교환 협정을 맺은 대학 1곳 | `partner_universities` 한 행 | `partner_id` (`P001` 형식) |
| 학생 | 지원한 사람 | 별도 테이블 없음, `applications.student_id` | `student_id` (`S`+7자리, 비식별) |

- **같은 학생이 여러 학기에 지원할 수 있다.** 지원 건수 ≠ 학생 수. 기본은 **지원 건(`application_id`)** 으로 센다. 학생 수가 필요하면 `COUNT(DISTINCT student_id)`로 따로 센다.
- 한 학생은 한 학기에 1건만 지원한다. 지망은 최대 3개(`choices.preference_rank` 1~3, 1이 최우선).

**관계**
- `applications` 1 — N `choices` · `outcomes` (join: `application_id`)
- `partner_universities` 1 — N `choices` · `outcomes` (join: `partner_id`)

**학기는 `applications.term`에만 있다** (`2024-1` · `2024-2` · `2025-1` · `2025-2`, 파견 예정 학기).
`outcomes` · `choices`에는 학기가 없다 → **학기별 집계는 반드시 `applications`를 거친다.**

---

## 용어

| 용어 | 뜻 | 메모 |
|---|---|---|
| `stage` | 단계. `INTERNAL_SELECTION` 교내선발 → `PARTNER_NOMINATION` 협정교 추천 → `PARTNER_APPROVAL` 협정교 승인 → `DISPATCH` 파견 → `RETURN` 귀국 | |
| `result` | `PASS` 통과 · `FAIL` 탈락/거절 · `COMPLETED` 파견·귀국 완료 · `WITHDRAWN` 철회 | 아래 «함정» 참고 |
| 재추천 | 같은 지원을 협정교에 다시 추천하는 것 | 같은 지원에 추천 · 승인 행이 둘 이상 생긴다 (협정교별 한 행씩) |
| 조기 귀국 | 예정보다 일찍 돌아온 파견 | **상태 값이 없다.** 파견 완료일~귀국 완료일 기간이 90일 미만인 것으로만 보인다 |
| 파견 확정률 | 교내선발을 통과한 지원 중 파견까지 간 비율 | `metrics/파견_확정률.json` |

---

## 표준 제외 조건

**없음.** 항상 거를 것은 없다. (테스트 · 내부 데이터 플래그 컬럼도 없다.)

---

## 핵심 지표

### 파견 확정률 — 정의서 `dispatch_confirmation_rate`
- 정의서 `metrics/파견_확정률.json`의 `sql`을 그대로 쓴다. 학기는 `{term}`에 `2025-2` 형식으로 넣는다.
- 분모 = 그 학기 지원 중 `INTERNAL_SELECTION`이 `PASS`인 지원, 분자 = 그중 `DISPATCH`가 `COMPLETED`인 지원. **철회(WITHDRAWN)도 분모에 남긴다.** 최소 표본 30(분모 기준).
- ⚠ `docs/데이터_사전.md`에는 «÷ 학기 지원 전체»로 적혀 있다. **쓰지 않는다**(정의서가 버린 정의 «분모를 학기 지원 전체로»).
- 이 데이터 기준 확인값: 2025-2 = 172 ÷ 200 = 86.0%

### 지원 경쟁률 — 정의서 없음 (쓰기 전에 가정을 묻는다)
- 데이터 사전의 안: 1지망 지원 건수 ÷ 협정교 학기당 정원(`quota_per_term`). 학기 × 협정교로 계산하고, 전체는 1지망 지원 건수 합 ÷ 정원 합.
- 정원은 학기마다 같은 값이다. 정원은 `partner_universities`에 한 번만 있다 → 학기별로 정원을 합칠 때 학기마다 한 번씩만 센다.

### 협정교별 현황 — 정의서 없음 (쓰기 전에 가정을 묻는다)
- 데이터 사전의 안: 협정교마다 ① 1지망 지원 수 ② 전체 지망 수(1~3지망 합) ③ 추천 건수 ④ 승인 건수 ⑤ 파견 건수를 학기별로 나열.
- 묻기 전에 정할 것: 추천 · 승인을 `PASS`만 셀지, 재추천을 어떻게 볼지(아래 «함정 1»).

### 체류 기간 — 정의서 없음
- 파견 완료일(`DISPATCH`/`COMPLETED`의 `stage_date`)과 귀국 완료일(`RETURN`/`COMPLETED`의 `stage_date`) 사이 일수. 날짜는 처리일이라 **실제 체류 기간이 아니라 처리일 간격**이다(함정 4).

---

## 자주 틀리는 것

1. **`outcomes` 행 수로 지원을 센다.** 재추천 때문에 `PARTNER_NOMINATION` · `PARTNER_APPROVAL`은 한 지원에 행이 둘 이상일 수 있다. 조건 없이 `outcomes`를 조인하거나 `COUNT(*)` 하면 지원 수가 부풀어 몇 배가 된다.
   → 지원 수는 `applications`에서 세거나 `COUNT(DISTINCT application_id)`로 센다. 단계별 «지원 N건이 그 단계를 통과했다»는 정의서처럼 `EXISTS (SELECT 1 FROM outcomes … stage = … AND result = …)`로 지원 한 건을 한 번씩만 센다.
   - 이 데이터 기준 확인: 추천 822행 / 765지원, 승인 792행 / 735지원(둘 다 57행이 겹침). 교내선발 · 파견 · 귀국은 지원당 1행.
2. **`WITHDRAWN`을 따로 보지 않는다.** 선발 후 취소라서 `FAIL`(탈락·거절)과 다르다. `result != 'PASS'`를 «실패»로 뭉치지 않는다. 철회를 분모에 넣을지 뺄지는 지표마다 정의서가 정한다. (이 데이터에서는 `PARTNER_NOMINATION`과 `DISPATCH` 단계에 나온다. 추천 단계의 철회 행은 `partner_id`가 비어 있다.)
3. **조기 귀국을 상태 값으로 찾는다.** `result`에도 다른 컬럼에도 조기 귀국 표시가 없다. 파견 완료일과 귀국 완료일 사이 기간이 **90일 미만**인 것으로만 보인다. (이 데이터 기준 19건 / 664건, 90~119일은 0건.) 원인(조기 귀국 · 처리 시점 차이 · 입력 오류)은 데이터로 가를 수 없다.
4. **`stage_date`를 실제 출입국일로 읽는다.** «그 단계가 처리된 날짜»이지 출국 · 입국일이 아니다. 기간을 «체류 기간»이라 부르지 말고 «처리일 간격»이라고 밝힌다.
5. **`outcomes`에서 바로 학기별로 센다.** `outcomes`에는 학기가 없다 → `applications`와 `application_id`로 조인해 `applications.term`으로 묶는다. (같은 지원의 `outcomes` 행이 여럿이니 조인 뒤에도 1번을 지킨다.)
6. **`partner_id`가 빈 행.** `INTERNAL_SELECTION`은 협정교 단계가 아니라 `partner_id`가 모두 비어 있다. 협정교별로 묶을 때 이 단계를 섞지 않는다.

---

## 쿼리 패턴 (이 데이터에서 돌려 본 것)

### 학기별 지원 건수와 학생 수
```sql
SELECT term, COUNT(*) AS applications, COUNT(DISTINCT student_id) AS students
FROM applications
GROUP BY term ORDER BY term;
```

### 단계 통과 지원 수를 한 번씩만 세기 (재추천에도 안 부푼다)
```sql
SELECT a.term,
       COUNT(*) AS applications,
       SUM(CASE WHEN EXISTS (SELECT 1 FROM outcomes o
                             WHERE o.application_id = a.application_id
                               AND o.stage = 'PARTNER_APPROVAL' AND o.result = 'PASS')
                THEN 1 ELSE 0 END) AS approved_apps
FROM applications a
GROUP BY a.term ORDER BY a.term;
```

### 전체 지원 경쟁률 (정의서 없음 — 데이터 사전의 안, 쓰기 전에 가정 확인)
```sql
SELECT a.term,
       COUNT(*) AS first_choice_apps,
       (SELECT SUM(quota_per_term) FROM partner_universities) AS quota_sum,
       ROUND(1.0 * COUNT(*) / (SELECT SUM(quota_per_term) FROM partner_universities), 2) AS competition
FROM applications a
JOIN choices c ON c.application_id = a.application_id AND c.preference_rank = 1
GROUP BY a.term ORDER BY a.term;
```
확인값: 2025-2 = 310 ÷ 406 = 0.76.

### 협정교별 현황 한 학기 (정의서 없음 — 추천 · 승인은 PASS 행 기준으로 센 안)
```sql
WITH t AS (SELECT application_id FROM applications WHERE term = '2025-2'),
f   AS (SELECT c.partner_id, COUNT(*) AS first_choice FROM choices c JOIN t USING (application_id) WHERE c.preference_rank = 1 GROUP BY 1),
allc AS (SELECT c.partner_id, COUNT(*) AS all_choices FROM choices c JOIN t USING (application_id) GROUP BY 1),
nom AS (SELECT o.partner_id, COUNT(*) AS nominated FROM outcomes o JOIN t USING (application_id) WHERE o.stage = 'PARTNER_NOMINATION' AND o.result = 'PASS' GROUP BY 1),
apr AS (SELECT o.partner_id, COUNT(*) AS approved FROM outcomes o JOIN t USING (application_id) WHERE o.stage = 'PARTNER_APPROVAL' AND o.result = 'PASS' GROUP BY 1),
dis AS (SELECT o.partner_id, COUNT(*) AS dispatched FROM outcomes o JOIN t USING (application_id) WHERE o.stage = 'DISPATCH' AND o.result = 'COMPLETED' GROUP BY 1)
SELECT p.partner_id, p.univ_name,
       COALESCE(f.first_choice, 0) AS first_choice, COALESCE(allc.all_choices, 0) AS all_choices,
       COALESCE(nom.nominated, 0) AS nominated, COALESCE(apr.approved, 0) AS approved, COALESCE(dis.dispatched, 0) AS dispatched
FROM partner_universities p
LEFT JOIN f USING (partner_id) LEFT JOIN allc USING (partner_id) LEFT JOIN nom USING (partner_id)
LEFT JOIN apr USING (partner_id) LEFT JOIN dis USING (partner_id)
ORDER BY first_choice DESC, p.partner_id;
```
협정교 한 곳 · 한 단계 · 한 지원이 `(application_id, partner_id)`로 한 행씩이라 협정교별로 묶으면 행 수 = 지원 수다.

### 파견~귀국 처리일 간격 (일수)
```sql
SELECT a.application_id, a.term,
       date_diff('day', d.stage_date, r.stage_date) AS days_between
FROM applications a
JOIN outcomes d ON d.application_id = a.application_id AND d.stage = 'DISPATCH' AND d.result = 'COMPLETED'
JOIN outcomes r ON r.application_id = a.application_id AND r.stage = 'RETURN'   AND r.result = 'COMPLETED';
```
파견 · 귀국은 지원당 1행이라 이 조인은 안 부푼다. «90일 미만»은 `WHERE days_between < 90`로 거른다(조기 귀국 의심 건).

---

## 이 스킬에 아직 없는 것

- 지원 경쟁률 · 협정교별 현황 · 체류 기간의 **정의서**. 쓰려면 먼저 가정을 정하고 `metrics/`에 정의서를 만든다.
- 데이터 갱신 주기와 마지막 갱신일: 알려 주신 내용이 없다.
