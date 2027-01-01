-- Cancelling the last open Round (guest self-cancel or staff cancel) used to close the
-- Table Session and free the Table even while guests still had unsent Draft Cart lines,
-- silently wiping that cart. On cancellation, keep the Table Session (and the Table
-- occupied) while the session still holds Draft Cart items. Completion (paid + served)
-- behaves as before.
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
    )
    AND (
      NEW.status <> 'cancelled'
      OR NOT EXISTS (
        SELECT 1 FROM table_cart_items ci
        JOIN table_sessions s ON s.id = ci.table_session_id
        WHERE s.table_id = NEW.table_id AND s.status = 'active'
      )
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
    )
    AND (
      NEW.status <> 'cancelled'
      OR NOT EXISTS (
        SELECT 1 FROM table_cart_items ci
        WHERE ci.table_session_id = table_sessions.id
      )
    );
END;
