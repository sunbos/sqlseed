-- Bind one reviewed JSON plan. An empty result means every targeted order agrees.
WITH expected AS (
  SELECT j.key AS position,
         json_extract(j.value, '$.tenant_id') AS tenant_id,
         json_extract(j.value, '$.order_id') AS order_id,
         json_extract(j.value, '$.amount_cents') AS expected_cents,
         json_extract(j.value, '$.paid_at') AS expected_paid_at
  FROM json_each(?, '$.orders') AS j
),
-- Bring the reviewed timestamp and both database timestamps through one conversion.
entries(position, source, paid_at, cents, status, method, payment_no) AS (
  SELECT position, 'review', expected_paid_at, expected_cents, NULL, NULL, NULL FROM expected
  UNION ALL
  SELECT e.position, 'order', o.paid_at, o.total_cents, o.status, NULL, NULL
  FROM expected e JOIN orders o ON o.tenant_id=e.tenant_id AND o.id=e.order_id
  UNION ALL
  SELECT e.position, 'capture', p.paid_at, p.amount_cents, p.status, p.method, p.payment_no
  FROM expected e JOIN payments p ON p.tenant_id=e.tenant_id AND p.order_id=e.order_id AND p.status='captured'
),
normalized AS (
  SELECT entries.*, replace(paid_at, 'T', ' ') ||
         CASE WHEN length(paid_at)=19 THEN '.000000'
              WHEN length(paid_at) BETWEEN 21 AND 26 AND substr(paid_at,20,1)='.'
                   AND substr(paid_at,21) NOT GLOB '*[^0-9]*'
              THEN substr('000000',length(paid_at)-19) END AS stamp
  FROM entries
),
compared AS (
  SELECT e.position, e.tenant_id, e.order_id, e.expected_cents, e.expected_paid_at,
         o.status AS order_status, o.cents AS order_cents, o.stamp AS order_stamp, r.stamp AS reviewed_stamp,
         COUNT(p.position) AS captured_count, COALESCE(SUM(p.cents),0) AS captured_cents,
         GROUP_CONCAT(p.paid_at) AS captured_paid_at,
         COUNT(CASE WHEN p.payment_no='P2-' || e.tenant_id || '-' || e.order_id
                     AND p.method='card' AND p.cents=e.expected_cents AND p.stamp=r.stamp
                    THEN 1 END) AS matching_count
  FROM expected e JOIN normalized r ON r.position=e.position AND r.source='review'
  LEFT JOIN normalized o ON o.position=e.position AND o.source='order'
  LEFT JOIN normalized p ON p.position=e.position AND p.source='capture'
  GROUP BY e.position
)
SELECT tenant_id, order_id, expected_cents, order_cents, captured_count, captured_cents,
       expected_paid_at, captured_paid_at, matching_count
FROM compared
WHERE order_status IS NOT 'paid' OR order_cents IS NOT expected_cents
   OR reviewed_stamp IS NULL OR order_stamp IS NOT reviewed_stamp OR captured_count != 1 OR matching_count != 1
ORDER BY position;
