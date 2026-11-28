# 고객 · 사용량

## customers
- **위치**: `customers` (data/ 의 parquet)
- **한 줄**: 고객 1명, 50,000행
- **기본 키**: `customer_id`
- **갱신**: 정적. 가입 2018-12-25 ~ 2025-12-31, 해지 최대 2025-12-31

| 컬럼 | 형식 | 설명 | 비고 |
|------|------|------|------|
| customer_id | VARCHAR | 고객 ID (`C000001`) | |
| customer_name | VARCHAR | 이름 | 개인정보. 집계에 불필요하면 조회하지 않는다 |
| visitor_id | VARCHAR | 웹 방문자 ID | 대부분 빈 값 |
| signup_date | DATE | 가입일 | |
| acquisition_channel | VARCHAR | 유입 채널 | |
| campaign_id | VARCHAR | 유입 캠페인 | `campaigns` 와 조인 |
| plan_type | VARCHAR | 요금제 | 알뜰 19,000 / LTE기본 33,000 / LTE무제한 45,000 / 5G스탠다드 55,000 / 5G프리미엄 89,000 |
| monthly_fee | INTEGER | 요금제 월 요금 | 요금제당 값이 하나뿐 |
| age_group, region, device_os | VARCHAR | 인구·기기 속성 | |
| is_churned | BOOLEAN | **현재 시점** 해지 여부 | 7,256명 TRUE. 과거 시점 집계에 쓰지 않는다 |
| churn_date | DATE | 해지일 | `is_churned` TRUE 이면 항상 있음 |

## usage_monthly
- **한 줄**: 고객 × 월, 523,825행, 2025-01 ~ 2025-12
- **기본 키**: (`customer_id`, `year_month`)

| 컬럼 | 형식 | 설명 | 비고 |
|------|------|------|------|
| year_month | VARCHAR | `'2025-03'` 형식 | 문자열 |
| data_gb, voice_min, sms_count | 수치 | 사용량 | 해지와 관계 없음(정의서 rejected 근거) |
| billing_amount | INTEGER | 그 달 청구액 | 중간 해지 고객도 값이 있다 |
| app_login_count | INTEGER | 앱 로그인 횟수 | 활성 고객 비율의 기준 |
| service_count | BIGINT | 이용 서비스 수 | |
| is_active | BOOLEAN | **전 행 TRUE** | 쓰지 않는다 |

## 관계
- `usage_monthly.customer_id` → `customers.customer_id` (N:1). 49,985명이 한 번 이상 나온다.
- `customers.campaign_id` → `campaigns`.

## 쿼리 예
```sql
-- 요금제별 월말 유지 고객 중 로그인 8회 이상 (활성 고객 비율의 분자 분해)
WITH base AS (
  SELECT c.customer_id, c.plan_type, COALESCE(u.app_login_count, 0) AS logins
  FROM customers c
  LEFT JOIN usage_monthly u
    ON u.customer_id = c.customer_id AND u.year_month = '2025-09'
  WHERE c.signup_date <= DATE '2025-09-30'
    AND (c.churn_date IS NULL OR c.churn_date > DATE '2025-09-30')
)
SELECT plan_type, COUNT(*) AS denominator,
       SUM(CASE WHEN logins >= 8 THEN 1 ELSE 0 END) AS numerator
FROM base GROUP BY plan_type
```

```sql
-- 가입 연도별 현재 해지율 (현재 시점이므로 is_churned 사용이 맞는 경우)
-- 주의: 2025 가입분은 관찰 기간이 짧아 해지율이 8%대로 낮게 나온다(다른 연도는 15~16%). 연도 간 직접 비교 금지.
SELECT YEAR(signup_date) AS yr, COUNT(*) AS n,
       100.0 * SUM(CASE WHEN is_churned THEN 1 ELSE 0 END) / COUNT(*) AS churn_pct
FROM customers GROUP BY yr ORDER BY yr
```
