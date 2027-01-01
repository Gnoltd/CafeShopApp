-- One rule for Table occupancy: a Table is 'occupied' exactly while it has an active
-- Table Session. tables.status is now written only by the two table_sessions triggers
-- below; order triggers and application code no longer touch it.
--
-- Closing a Table Session stays in one place, trg_orders_table_cleaning_update (0006):
-- it closes the session once no Round is open, unless a cancel leaves Draft Cart items.
-- The completion trigger only completes the order; its status change fires that trigger.

DROP TRIGGER IF EXISTS trg_orders_table_occupied_insert;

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
END;

DROP TRIGGER IF EXISTS trg_orders_table_cleaning_update;
CREATE TRIGGER trg_orders_table_cleaning_update
AFTER UPDATE OF status ON orders
WHEN NEW.table_id IS NOT NULL
  AND NEW.status IN ('completed', 'cancelled')
  AND OLD.status NOT IN ('completed', 'cancelled')
BEGIN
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
    )
    AND (
      NEW.status <> 'cancelled'
      OR NOT EXISTS (
        SELECT 1 FROM table_cart_items ci
        WHERE ci.table_session_id = table_sessions.id
      )
    );
END;

CREATE TRIGGER trg_table_sessions_occupy
AFTER INSERT ON table_sessions
WHEN NEW.status = 'active'
BEGIN
  UPDATE tables SET status = 'occupied', cleaning_notified_at = NULL WHERE id = NEW.table_id;
END;

CREATE TRIGGER trg_table_sessions_release
AFTER UPDATE OF status ON table_sessions
WHEN OLD.status = 'active' AND NEW.status <> 'active'
BEGIN
  UPDATE tables SET status = 'available', cleaning_notified_at = NULL WHERE id = NEW.table_id;
END;

-- Bring existing rows in line with the rule (frees Tables stuck 'occupied'/'cleaning').
UPDATE tables
SET status = CASE
      WHEN EXISTS (SELECT 1 FROM table_sessions s WHERE s.table_id = tables.id AND s.status = 'active')
      THEN 'occupied' ELSE 'available' END,
    cleaning_notified_at = NULL;
