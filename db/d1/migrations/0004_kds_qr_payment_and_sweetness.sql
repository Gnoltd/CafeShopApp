-- 0004_kds_qr_payment_and_sweetness.sql
-- 1. Expands orders.payment_method CHECK constraint to allow 'qr' (bank-transfer QR at KDS)
--    and adds an index on paid_at for fast /admin/revenue queries.
-- 2. Adds modifiers.sort_order so multi-option groups (like Sweetness levels) display in canonical order.
-- 3. Seeds the Sweetness ("Độ Ngọt") modifier group and links it per-item to drinks whose sugar can be reduced
--    (intentionally excluding 100% pure cold-pressed juices; admins can toggle per item in /admin/menu).

PRAGMA defer_foreign_keys = ON;

CREATE TABLE orders_new (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES profiles(id),
  order_type TEXT NOT NULL CHECK (order_type IN ('pickup', 'dine_in')),
  table_id TEXT REFERENCES tables(id),
  table_session_id TEXT REFERENCES table_sessions(id),
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'paid', 'preparing', 'ready', 'served', 'completed', 'cancelled')),
  payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN ('stripe', 'cash', 'vnpay', 'qr')),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  discount_amount INTEGER NOT NULL DEFAULT 0,
  tax_amount INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL CHECK (total >= 0),
  paid_at TEXT,
  completed_at TEXT,
  submission_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO orders_new (
  id, customer_id, order_type, table_id, table_session_id,
  status, payment_method, payment_status,
  subtotal, discount_amount, tax_amount, total,
  paid_at, completed_at, submission_id, created_at, updated_at
)
SELECT
  id, customer_id, order_type, table_id, table_session_id,
  status, payment_method, payment_status,
  subtotal, discount_amount, tax_amount, total,
  COALESCE(paid_at, CASE WHEN payment_status = 'paid' THEN COALESCE(updated_at, created_at) ELSE NULL END),
  completed_at, submission_id, created_at, updated_at
FROM orders;

DROP TRIGGER IF EXISTS trg_order_items_sync_order_status;
DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;

CREATE INDEX IF NOT EXISTS orders_table_session_id_idx
  ON orders (table_session_id)
  WHERE table_session_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS orders_submission_id_uidx
  ON orders (submission_id)
  WHERE submission_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_customer_id_idx
  ON orders (customer_id);
CREATE INDEX IF NOT EXISTS orders_table_id_idx
  ON orders (table_id);
CREATE INDEX IF NOT EXISTS orders_status_idx
  ON orders (status);
CREATE INDEX IF NOT EXISTS orders_paid_created_at_idx
  ON orders (created_at)
  WHERE payment_status = 'paid';
CREATE INDEX IF NOT EXISTS orders_paid_at_idx
  ON orders (paid_at)
  WHERE payment_status = 'paid';

-- Recreate orders lifecycle triggers dropped alongside the old orders table.
CREATE TRIGGER IF NOT EXISTS trg_order_items_sync_order_status
AFTER UPDATE OF status ON order_items
WHEN OLD.status IS NOT NEW.status
BEGIN
  UPDATE orders
  SET status = CASE
        WHEN NOT EXISTS (
          SELECT 1 FROM order_items WHERE order_id = NEW.order_id AND status <> 'served'
        ) THEN 'served'
        WHEN EXISTS (
          SELECT 1 FROM order_items WHERE order_id = NEW.order_id AND status = 'preparing'
        ) THEN 'preparing'
        ELSE 'ready'
      END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.order_id
    AND status IN ('paid', 'preparing', 'ready', 'served');
END;

CREATE TRIGGER IF NOT EXISTS trg_orders_set_paid_at_insert
AFTER INSERT ON orders
WHEN NEW.payment_status = 'paid' AND NEW.paid_at IS NULL
BEGIN
  UPDATE orders
  SET paid_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_orders_set_paid_at_update
AFTER UPDATE OF payment_status ON orders
WHEN NEW.payment_status = 'paid' AND NEW.paid_at IS NULL
BEGIN
  UPDATE orders
  SET paid_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_orders_complete_when_served_and_paid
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
  SET status = 'cleaning'
  WHERE id = NEW.table_id
    AND NEW.table_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );

  UPDATE table_sessions
  SET status = 'closed',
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

CREATE TRIGGER IF NOT EXISTS trg_orders_table_occupied_insert
AFTER INSERT ON orders
WHEN NEW.order_type = 'dine_in' AND NEW.table_id IS NOT NULL
BEGIN
  UPDATE tables
  SET status = 'occupied',
      cleaning_notified_at = NULL
  WHERE id = NEW.table_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_orders_table_cleaning_update
AFTER UPDATE OF status ON orders
WHEN NEW.table_id IS NOT NULL
  AND NEW.status IN ('completed', 'cancelled')
  AND OLD.status NOT IN ('completed', 'cancelled')
BEGIN
  UPDATE tables
  SET status = 'cleaning'
  WHERE id = NEW.table_id
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );

  UPDATE table_sessions
  SET status = 'closed',
      ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE table_id = NEW.table_id
    AND status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM orders
      WHERE table_id = NEW.table_id
        AND status NOT IN ('completed', 'cancelled')
    );
END;

-- Deterministic ordering for modifier options (e.g. 100% -> 70% -> 50% -> 30% -> 0% sugar).
ALTER TABLE modifiers ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

-- Seed Sweetness ("Độ Ngọt") modifier group for per-item sugar reduction.
INSERT OR IGNORE INTO modifier_groups (id, name_vi, name_en, is_required, max_selections) VALUES
  ('d0c1a000-0000-4000-8000-000000000001', 'Độ Ngọt', 'Sweetness', 0, 1);

INSERT INTO modifiers (id, modifier_group_id, name_vi, name_en, price_delta, sort_order) VALUES
  ('d0c1a001-0000-4000-8000-000000000001', 'd0c1a000-0000-4000-8000-000000000001', '100% Đường', '100% Sugar', 0, 0),
  ('d0c1a001-0000-4000-8000-000000000002', 'd0c1a000-0000-4000-8000-000000000001', '70% Đường (Ít ngọt)', '70% Sugar (Less Sweet)', 0, 1),
  ('d0c1a001-0000-4000-8000-000000000003', 'd0c1a000-0000-4000-8000-000000000001', '50% Đường (Nửa đường)', '50% Sugar (Half Sugar)', 0, 2),
  ('d0c1a001-0000-4000-8000-000000000004', 'd0c1a000-0000-4000-8000-000000000001', '30% Đường (Rất ít đường)', '30% Sugar (Light Sugar)', 0, 3),
  ('d0c1a001-0000-4000-8000-000000000005', 'd0c1a000-0000-4000-8000-000000000001', '0% Đường (Không đường)', '0% Sugar (No Sugar)', 0, 4)
ON CONFLICT (id) DO UPDATE SET
  name_vi = excluded.name_vi,
  name_en = excluded.name_en,
  price_delta = excluded.price_delta,
  sort_order = excluded.sort_order;

-- Link Sweetness per item to drinks where sugar level is adjustable
-- (excludes 100% pure pressed juices: Orange Pineapple, Orange Carrot, Watermelon, Pineapple).
INSERT OR IGNORE INTO menu_item_modifier_groups (menu_item_id, modifier_group_id)
SELECT mi.id, 'd0c1a000-0000-4000-8000-000000000001'
FROM menu_items mi
WHERE mi.id IN (
  -- Cà Phê (8)
  '8ebf4865-fe08-4ce5-a04f-9f5804393a55',
  '3929b81c-d4c9-42ef-9a76-b6e201712f23',
  '2125b8be-1b27-45dd-9c2f-55662195a1ea',
  '145d4b16-2ab6-4d93-856e-3ffb3f268025',
  '55e969aa-4fca-471d-9eec-ae9e4e511240',
  'b1000001-0000-4000-8000-000000000006',
  'b1000001-0000-4000-8000-000000000007',
  'b1000001-0000-4000-8000-000000000008',
  -- Trà & Đồ Ấm (6)
  '765a8e06-8a02-4170-993c-65fbcbebf899',
  '0efa7eed-c1f3-408e-bd79-b415a3e81531',
  'b1000001-0000-4000-8000-000000000011',
  'b1000001-0000-4000-8000-000000000012',
  'b1000001-0000-4000-8000-000000000013',
  'b1000001-0000-4000-8000-000000000014',
  -- Nước cam tươi & Nước chanh leo/chanh tươi (2)
  'b1000001-0000-4000-8000-000000000018',
  'b1000001-0000-4000-8000-000000000020',
  -- Sinh Tố & Đá Xay (4)
  'b1000001-0000-4000-8000-000000000021',
  'b1000001-0000-4000-8000-000000000022',
  'b1000001-0000-4000-8000-000000000023',
  '6dd6dac7-49e1-48d0-b643-a4d68850b093',
  -- Sữa Chua (3)
  'b1000001-0000-4000-8000-000000000025',
  'b1000001-0000-4000-8000-000000000026',
  'b1000001-0000-4000-8000-000000000027'
);
