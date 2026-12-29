-- Columns the pay handlers read and write on pay_orders.
ALTER TABLE pay_orders ADD COLUMN customer_id TEXT;
ALTER TABLE pay_orders ADD COLUMN amount_cents INTEGER;
ALTER TABLE pay_orders ADD COLUMN currency TEXT;
ALTER TABLE pay_orders ADD COLUMN order_id TEXT;
ALTER TABLE pay_orders ADD COLUMN mode TEXT;
