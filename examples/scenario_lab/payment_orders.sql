-- Run on a fresh scenario_lab database. The first three orders reproduce P1.
PRAGMA foreign_keys = ON;
BEGIN;
INSERT INTO orders (
  id, tenant_id, customer_id, shipping_address_id, order_no, status,
  ordered_at, promised_at, paid_at, subtotal_cents
) VALUES
  (91001, 1, 1021, 1031, 'P1-91001', 'paid',
   '2026-01-10 09:00:00', '2026-01-12 18:00:00', '2026-01-10 09:05:00', 1299),
  (91002, 1, 1021, 1031, 'P1-91002', 'paid',
   '2026-01-10 10:00:00', '2026-01-12 18:00:00', '2026-01-10 10:05:00', 5800),
  (92001, 2, 2021, 2031, 'P1-92001', 'paid',
   '2026-01-11 09:00:00', '2026-01-13 18:00:00', '2026-01-11 09:05:00', 8765),
  (92501, 2, 2021, 2031, 'P2-92501', 'paid',
   '2026-02-11 11:00:00', '2026-02-13 18:00:00', '2026-02-11 11:05:00', 4507),
  (91501, 1, 1021, 1031, 'P2-91501', 'paid',
   '2026-02-10 13:00:00', '2026-02-12 18:00:00', '2026-02-10 13:05:00', 2371);

INSERT INTO order_items (
  tenant_id, order_id, line_no, product_id, quantity, unit_price_cents
) VALUES (1, 91001, 1, 1051, 1, 1299), (1, 91002, 1, 1051, 2, 2900),
         (2, 92001, 1, 2051, 5, 1753), (2, 92501, 1, 2051, 1, 4507),
         (1, 91501, 1, 1051, 1, 2371);
COMMIT;
