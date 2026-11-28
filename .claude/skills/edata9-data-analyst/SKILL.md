---
name: edata9-data-analyst
description: "edata9 통신 서비스 데이터 분석 스킬. data/ 의 parquet 12개 웨어하우스(edata9-data 로 조회)를 쿼리할 때 쓰는 고객·상담 엔티티 정의, 표준 제외 조건, 지표 정의서(metrics/) 연결, 자주 틀리는 함정을 제공한다. 다음에 사용: (1) 활성 고객·월말 유지 고객·상담 만족도 같은 월간 지표 집계, (2) customers · usage_monthly · support_tickets · csat_survey 조인 쿼리, (3) 고객 해지·상담 품질 분석, 또는 edata9 데이터의 용어·집계 기준이 필요한 모든 질문."
---

# edata9 데이터 분석

## SQL 환경

- `edata9-data` MCP (`list_tables` → `describe_table` → `query`)로 조회한다. 읽기 전용, 결과는 «전체 행 수 + 앞 20행».
- 날짜 리터럴은 `DATE '2025-03-31'`, 월은 문자열 `'2025-03'` (`usage_monthly.year_month`).
- 조인 전에 `list_tables` 의 grain(한 줄이 무엇인지)을 먼저 본다. 한 줄 단위가 다른 표를 그대로 조인하면 행이 불어난다.

---

## 엔티티 구분

**"고객"** = `customers` 의 1행 (`customer_id`, 예: `C000001`). 5만 명.
**"상담원"** = `agents` 의 1행 (`agent_id`). 120명, 이 중 13명이 퇴사(`is_resigned`).
**"문의"** = `support_tickets` 의 1행 (`ticket_id`). **"설문"** = `csat_survey` 1행, 문의와 1:1(문의당 최대 1건).

관계: `customers` 1 → N `usage_monthly` / `support_tickets`, `support_tickets` 1 → 0..1 `csat_survey`, `agents` 1 → N `support_tickets`. 자세한 내용은 `references/entities.md`.

---

## 표준 제외·기준

지표마다 제외 조건이 다르므로 **먼저 `metrics/` 정의서를 찾아 따른다.** 정의서가 없는 지표는 세지 말고 암묵적 가정부터 묻는다(프로젝트 CLAUDE.md 규칙).

- 고객 수 계열: "그 달 말일에 가입 상태" = `signup_date <= 말일 AND (churn_date IS NULL OR churn_date > 말일)`.
- 상담 만족도 계열: 퇴사 상담원(`agents.is_resigned = TRUE`)이 응대한 문의는 뺀다.
- 일반 쿼리에는 따로 테스트·내부 계정 플래그가 없다. 임의로 제외하지 않는다.

---

## 핵심 지표

정의·SQL의 원본은 `metrics/*.json` 이다. 이 스킬에 공식을 복사해 두지 않는다(두 곳이 어긋나는 것을 막기 위해). 목록과 쓰임은 `references/metrics.md`.

---

## 지식 베이스 안내

| 영역 | 파일 | 용도 |
|------|------|------|
| 엔티티 | `references/entities.md` | 고객·문의·설문·상담원 정의와 조인 키 |
| 지표 | `references/metrics.md` | metrics/ 정의서 목록과 적용 규칙 |
| 고객·사용량 | `references/tables/customers_usage.md` | customers, usage_monthly 컬럼·쿼리 |
| 상담 | `references/tables/support.md` | support_tickets, csat_survey, agents 컬럼·쿼리 |

나머지 표(ad_spend, campaigns, experiments, experiment_assignments, funnel_events, sessions, voc)는 아직 문서화하지 않았다. 필요하면 이 스킬을 반복 모드로 다시 돌려 영역을 추가한다.

---

## 자주 틀리는 것

- **`customers.is_churned` 로 과거 시점을 세지 않는다.** 지금 상태라서 지난 달 숫자가 크게 틀린다(1월 43,297 대신 37,093). `churn_date` 와 말일을 비교한다.
- **`usage_monthly.is_active` 는 쓰지 않는다.** 52만 행 전부 TRUE라 구분력이 없다. 활성은 `app_login_count` 기준으로 정의서를 따른다.
- **`usage_monthly` 는 고객 × 월 행이 있는 달만 있다.** 가입 상태인데 행이 없는 고객은 LEFT JOIN 후 `COALESCE(..., 0)` 으로 처리한다(활성 고객 비율 정의서 참고).
- **`billing_amount > 0` 은 활성이 아니다.** 그 달 중간에 해지한 고객까지 잡힌다.
- **상담 만족도 분모는 설문 응답 문의만.** `LEFT JOIN` 으로 전체 문의를 분모로 쓰면 응답률이 섞인다.
- **`support_tickets.status`** 는 `완료` / `보류` / `진행중`. 정의서에 상태 조건이 없으므로 임의로 거르지 않는다.

---

## 데이터 범위

| 표 | 범위 | 확인 쿼리 |
|----|------|-----------|
| usage_monthly | 2025-01 ~ 2025-12 | `SELECT MAX(year_month) FROM usage_monthly` |
| support_tickets | 2025-01-01 ~ 2025-12-31 | `SELECT MAX(created_date) FROM support_tickets` |
| customers | 가입 2018-12-25 ~ 2025-12-31, 해지 최대 2025-12-31 | `SELECT MAX(churn_date) FROM customers` |

정적 parquet이라 갱신 주기는 없다. 2025년 밖의 달을 물으면 데이터가 없다고 답한다.

---

## 쿼리 패턴

### 월말 유지 고객 수 (요금제별)
```sql
SELECT c.plan_type, COUNT(*) AS retained
FROM customers c
WHERE c.signup_date <= DATE '2025-06-30'
  AND (c.churn_date IS NULL OR c.churn_date > DATE '2025-06-30')
GROUP BY c.plan_type
ORDER BY retained DESC
```

### 월별 해지 고객 수
```sql
SELECT strftime(churn_date, '%Y-%m') AS ym, COUNT(*) AS churned
FROM customers
WHERE churn_date IS NOT NULL
GROUP BY ym
ORDER BY ym
```

### 상담원 팀별 월 문의 수 (퇴사 상담원 제외)
```sql
SELECT a.team, COUNT(*) AS tickets
FROM support_tickets t
JOIN agents a ON a.agent_id = t.agent_id
WHERE t.created_date BETWEEN DATE '2025-06-01' AND DATE '2025-06-30'
  AND a.is_resigned = FALSE
GROUP BY a.team
ORDER BY tickets DESC
```

---

> 이 스킬의 제외 조건·식별자·핵심 지표 답변은 예시 시나리오로 작성했고, 컬럼·값·행 수는 웨어하우스에서 확인했다. 실제 업무 기준과 다르면 해당 파일을 고친다.
