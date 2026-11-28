# 상담

## support_tickets
- **한 줄**: 문의 1건, 32,789행, 접수일 2025-01-01 ~ 2025-12-31
- **기본 키**: `ticket_id`

| 컬럼 | 형식 | 설명 | 비고 |
|------|------|------|------|
| ticket_id | VARCHAR | 문의 ID | |
| customer_id | VARCHAR | 고객 | → customers |
| agent_id | VARCHAR | 응대 상담원 | NULL 없음 → agents |
| created_date | DATE | 접수일 | 상담 지표의 기준 날짜 |
| contact_channel | VARCHAR | 접수 채널 | |
| ticket_category | VARCHAR | 문의 분류 | |
| duration_min | INTEGER | 상담 시간(분) | |
| resolution_hours | DOUBLE | 해결 소요(시간) | `진행중`·`보류` 건은 값 의미를 확인하고 쓴다 |
| status | VARCHAR | `완료` / `진행중` / `보류` | |
| is_recontact | BOOLEAN | 재문의 여부 | |

## csat_survey
- **한 줄**: 설문 1건, 9,687행. `ticket_id` 중복 없음 → 문의당 최대 1건. 응답률 약 30%.

| 컬럼 | 형식 | 설명 | 비고 |
|------|------|------|------|
| survey_id | VARCHAR | 설문 ID | |
| ticket_id | VARCHAR | 문의 | → support_tickets |
| customer_id | VARCHAR | 고객 | |
| survey_date | DATE | 응답일 | 지표 기준 날짜가 아니다(접수일 기준) |
| csat | INTEGER | 만족도 1~5 | NULL 없음. 4점 이상을 만족으로 본다 |
| nps | INTEGER | NPS 점수 | 정의서에서 쓰지 않음 |
| comment | VARCHAR | 자유 의견 | |

## agents
- **한 줄**: 상담원 1명, 120행. 퇴사 13명.

| 컬럼 | 형식 | 설명 | 비고 |
|------|------|------|------|
| agent_id | VARCHAR | 상담원 ID | |
| team | VARCHAR | 소속 팀 | |
| hire_date | DATE | 입사일 | |
| job_satisfaction, burnout_score, training_hours | DOUBLE | 상담원 상태 지표 | |
| is_resigned | BOOLEAN | 퇴사 여부 | 상담 만족도에서 제외 기준 |

## 쿼리 예
```sql
-- 상담 만족도 (정의서 support_satisfaction_rate 와 동일)
SELECT SUM(CASE WHEN s.csat >= 4 THEN 1 ELSE 0 END) AS numerator,
       COUNT(*) AS denominator,
       100.0 * SUM(CASE WHEN s.csat >= 4 THEN 1 ELSE 0 END) / COUNT(*) AS rate
FROM support_tickets t
JOIN csat_survey s ON s.ticket_id = t.ticket_id
JOIN agents a ON a.agent_id = t.agent_id
WHERE t.created_date BETWEEN DATE '2025-06-01' AND DATE '2025-06-30'
  AND a.is_resigned = FALSE
```

```sql
-- 채널별 설문 응답률 (분모는 접수 문의 전체)
SELECT t.contact_channel, COUNT(*) AS tickets, COUNT(s.survey_id) AS responses,
       100.0 * COUNT(s.survey_id) / COUNT(*) AS response_pct
FROM support_tickets t
LEFT JOIN csat_survey s ON s.ticket_id = t.ticket_id
GROUP BY t.contact_channel
```

```sql
-- 재문의 비율 (고객 단위가 아니라 문의 단위)
SELECT 100.0 * SUM(CASE WHEN is_recontact THEN 1 ELSE 0 END) / COUNT(*) AS recontact_pct
FROM support_tickets
```
