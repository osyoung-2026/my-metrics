# 엔티티

## 고객 (Customer)
- **정의**: 서비스에 가입한 회선·계정 1건. 가입 후 해지하면 `churn_date` 가 채워진다.
- **주 테이블**: `customers` (50,000행)
- **ID**: `customer_id` (예: `C000001`). 고객 한 명에 ID는 하나뿐이다(50,000 = 50,000 distinct).
- **보조 ID**: `visitor_id` — 웹 방문자 ID. 대부분 비어 있고, 값이 있는 고객만 `sessions` · `funnel_events` · `experiment_assignments` 와 이어진다. 고객 식별용 기본 키로 쓰지 않는다.
- **관계**: `usage_monthly.customer_id`, `support_tickets.customer_id`, `csat_survey.customer_id` 로 연결(1:N).
- **공통 필터**: 시점 기준 집계는 말일 기준 가입 상태 조건을 쓴다(SKILL.md).

## 문의 (Ticket)
- **정의**: 고객이 상담 채널로 접수한 문의 1건.
- **주 테이블**: `support_tickets` (32,789행) — `ticket_id`
- **관계**: `customer_id` → customers, `agent_id` → agents, `csat_survey.ticket_id` ← 0..1건.
- **상태**: `완료` 29,772 / `진행중` 2,002 / `보류` 1,015.

## 설문 (Survey)
- **정의**: 문의 종료 후 고객이 응답한 만족도 설문.
- **주 테이블**: `csat_survey` (9,687행) — `survey_id`, 그리고 `ticket_id` 는 중복 없음(문의당 1건).
- **값**: `csat` 1~5 (NULL 없음), `nps` 0~10 (정의서에서 쓰지 않음).
- **응답률**: 9,687 / 32,789 ≈ 30%. 설문은 응답한 문의에만 있다.

## 상담원 (Agent)
- **정의**: 문의를 응대한 상담원.
- **주 테이블**: `agents` (120행) — `agent_id`, `is_resigned` TRUE 13명.
- **관계**: `support_tickets.agent_id` 로 연결. 문의 중 `agent_id` NULL 은 없다.

## 관계도
```
customers 1 ─┬─ N usage_monthly      (customer_id, year_month)
             └─ N support_tickets 1 ── 0..1 csat_survey   (ticket_id)
                       N ── 1 agents                       (agent_id)
```
