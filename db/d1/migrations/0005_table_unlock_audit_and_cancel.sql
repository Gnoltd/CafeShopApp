-- 0005_table_unlock_audit_and_cancel.sql
-- 1. Unlocks any tables stuck in legacy `cleaning` status and updates order lifecycle
--    triggers so completing or cancelling the last active order returns the table
--    directly to `available` (matching the binary occupancy model on /staff/tables).
-- 2. Adds payment & cancellation audit columns on `orders` (`paid_by`, `paid_by_name`,
--    `amount_received`, `cancelled_at`, `cancelled_by`, `cancelled_by_name`, `cancel_reason`).
-- 3. Adds an append-only `order_audit_logs` table capturing every payment confirmation
--    (who confirmed, method, expected total, amount received, change, merged round IDs)
--    and every order cancellation (who cancelled, role, reason, prior status).

-- 1. Immediately unlock any tables currently stuck in `cleaning`.
UPDATE tables
SET status = 'available',
    cleaning_notified_at = NULL
WHERE status = 'cleaning';

-- 2. Payment & cancellation audit columns on `orders`.
ALTER TABLE orders ADD COLUMN paid_by TEXT REFERENCES profiles(id);
ALTER TABLE orders ADD COLUMN paid_by_name TEXT;
ALTER TABLE orders ADD COLUMN amount_received INTEGER;
ALTER TABLE orders ADD COLUMN cancelled_at TEXT;
ALTER TABLE orders ADD COLUMN cancelled_by TEXT REFERENCES profiles(id);
ALTER TABLE orders ADD COLUMN cancelled_by_name TEXT;
ALTER TABLE orders ADD COLUMN cancel_reason TEXT;

CREATE INDEX IF NOT EXISTS orders_cancelled_at_idx
  ON orders (cancelled_at)
  WHERE status = 'cancelled';

-- 3. Append-only audit log for financial & cancellation accountability.
CREATE TABLE IF NOT EXISTS order_audit_logs (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  table_id TEXT REFERENCES tables(id),
  action TEXT NOT NULL
    CHECK (action IN ('payment_confirmed', 'order_cancelled')),
  actor_user_id TEXT REFERENCES profiles(id),
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  payment_method TEXT,
  expected_amount INTEGER NOT NULL DEFAULT 0 CHECK (expected_amount >= 0),
  amount_received INTEGER CHECK (amount_received IS NULL OR amount_received >= 0),
  change_amount INTEGER CHECK (change_amount IS NULL OR change_amount >= 0),
  reason TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS order_audit_logs_order_id_idx
  ON order_audit_logs (order_id);
CREATE INDEX IF NOT EXISTS order_audit_logs_created_at_idx
  ON order_audit_logs (created_at);
CREATE INDEX IF NOT EXISTS order_audit_logs_actor_idx
  ON order_audit_logs (actor_user_id);

-- 4. Recreate order lifecycle triggers so completed/cancelled tables return to `available`
--    instead of getting permanently locked in `cleaning`.
DROP TRIGGER IF EXISTS trg_orders_complete_when_served_and_paid;
CREATE TRIGGER trg_orders_complete_when_served_and_paid
AFTER UPDATE OF status, payment_status ON orders
WHEN NEW.status = 'served' AND NEW.payment_status = 'paid'
BEGIN
  UPDATE orders
  SET status = 'completed',
      completed_at = COALESCE(completed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      paid_at = COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;

  UPDATE tables
  SET status = 'available',
      cleaning_notified_at = NULL
  WHERE id = NEW.table_id
    AND NEW.table_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );

  UPDATE table_sessions
  SET status = 'closed',
      payment_pending = 0,
      ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE table_id = NEW.table_id
    AND NEW.table_id IS NOT NULL
    AND status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );
END;

DROP TRIGGER IF EXISTS trg_orders_table_cleaning_update;
CREATE TRIGGER trg_orders_table_cleaning_update
AFTER UPDATE OF status ON orders
WHEN NEW.table_id IS NOT NULL
  AND NEW.status IN ('completed', 'cancelled')
  AND OLD.status NOT IN ('completed', 'cancelled')
BEGIN
  UPDATE tables
  SET status = 'available',
      cleaning_notified_at = NULL
  WHERE id = NEW.table_id
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );

  UPDATE table_sessions
  SET status = 'closed',
      payment_pending = 0,
      ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE table_id = NEW.table_id
    AND status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );
END;
