-- Reconcile the full reviewed keys against the current order and every captured payment.
WITH requested AS (
  SELECT key AS position, json_extract(value, '$.tenant_id') AS tenant,
         json_extract(value, '$.order_id') AS order_id FROM json_each(?)
)
SELECT r.position, o.id, o.total_cents, o.paid_at, o.status, p.order_id, p.amount_cents,
       p.paid_at, p.method, p.payment_no
FROM requested r
LEFT JOIN main.orders o ON o.tenant_id=r.tenant AND o.id=r.order_id
LEFT JOIN main.payments p ON p.tenant_id=r.tenant AND p.order_id=r.order_id AND p.status='captured'
ORDER BY r.position, p.id
