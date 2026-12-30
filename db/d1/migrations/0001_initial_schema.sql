-- 0001_initial_schema.sql
-- Cloudflare D1 (SQLite) baseline schema for PhaDinCafe (minimal ordering scope).
-- Preserves all 16 active application tables and lifecycle invariants from
-- supabase/migrations/0001..20261115130000, plus 3 Cloudflare-native Auth tables
-- (staff_credentials, staff_sessions, auth_rate_limits) for $0/month permanent operation.

-- ============================================================================
-- 1. Identity, Roles & Cloudflare-Native Staff Auth
-- ============================================================================

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT,
  phone TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer', 'staff', 'manager', 'admin')),
  is_active INTEGER NOT NULL DEFAULT 1
    CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Kept separate from `profiles` so profile queries can never accidentally select password hashes.
CREATE TABLE IF NOT EXISTS staff_credentials (
  user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL DEFAULT 100000
    CHECK (password_iterations >= 50000),
  must_change_password INTEGER NOT NULL DEFAULT 0
    CHECK (must_change_password IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Opaque 256-bit session tokens stored as SHA-256 hex digests for instant revocation
-- on logout or when an admin disables a staff account (profiles.is_active = 0).
CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip_hash TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS staff_sessions_user_id_idx
  ON staff_sessions (user_id);
CREATE INDEX IF NOT EXISTS staff_sessions_expires_at_idx
  ON staff_sessions (expires_at);

-- D1-backed rate limiter for login and sensitive QR ordering endpoints (works even on *.workers.dev).
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  rate_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL,
  locked_until TEXT
);

-- ============================================================================
-- 2. Shop Settings (single-row config)
-- ============================================================================

CREATE TABLE IF NOT EXISTS shop_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shop_name TEXT NOT NULL DEFAULT 'PhaDinCafe',
  address TEXT,
  phone TEXT,
  opening_hours TEXT,
  tax_rate REAL NOT NULL DEFAULT 0
    CHECK (tax_rate >= 0 AND tax_rate <= 1)
);

-- ============================================================================
-- 3. Menu Catalog (Multi-Category, Sizes, Modifier Groups & Modifiers)
-- ============================================================================

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name_vi TEXT NOT NULL,
  name_en TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS menu_items (
  id TEXT PRIMARY KEY,
  name_vi TEXT NOT NULL,
  name_en TEXT NOT NULL,
  description_vi TEXT NOT NULL,
  description_en TEXT NOT NULL,
  base_price INTEGER NOT NULL CHECK (base_price >= 0),
  image_url TEXT,
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
  icon TEXT NOT NULL DEFAULT 'coffee'
    CHECK (icon IN ('coffee', 'cup-soda', 'cookie', 'milk')),
  is_popular INTEGER NOT NULL DEFAULT 0 CHECK (is_popular IN (0, 1)),
  has_size_options INTEGER NOT NULL DEFAULT 1 CHECK (has_size_options IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS menu_item_categories (
  menu_item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  PRIMARY KEY (menu_item_id, category_id)
);

CREATE INDEX IF NOT EXISTS menu_item_categories_category_id_idx
  ON menu_item_categories (category_id);

CREATE TABLE IF NOT EXISTS menu_item_sizes (
  id TEXT PRIMARY KEY,
  menu_item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (menu_item_id, name)
);

CREATE INDEX IF NOT EXISTS idx_menu_item_sizes_menu_item_id
  ON menu_item_sizes (menu_item_id);

CREATE TABLE IF NOT EXISTS modifier_groups (
  id TEXT PRIMARY KEY,
  name_vi TEXT NOT NULL,
  name_en TEXT NOT NULL,
  is_required INTEGER NOT NULL DEFAULT 0 CHECK (is_required IN (0, 1)),
  max_selections INTEGER NOT NULL DEFAULT 1 CHECK (max_selections >= 1)
);

CREATE TABLE IF NOT EXISTS modifiers (
  id TEXT PRIMARY KEY,
  modifier_group_id TEXT NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name_vi TEXT NOT NULL,
  name_en TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_modifiers_group_id
  ON modifiers (modifier_group_id);

CREATE TABLE IF NOT EXISTS menu_item_modifier_groups (
  menu_item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  modifier_group_id TEXT NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (menu_item_id, modifier_group_id)
);

CREATE INDEX IF NOT EXISTS idx_menu_item_modifier_groups_modifier_group_id
  ON menu_item_modifier_groups (modifier_group_id);

-- ============================================================================
-- 4. Tables, Shared Table Sessions & Draft Cart
-- ============================================================================

CREATE TABLE IF NOT EXISTS tables (
  id TEXT PRIMARY KEY,
  table_number TEXT NOT NULL UNIQUE,
  qr_code_token TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  location_vi TEXT NOT NULL DEFAULT '',
  location_en TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'occupied', 'cleaning')),
  cleaning_notified_at TEXT,
  scan_count INTEGER NOT NULL DEFAULT 0 CHECK (scan_count >= 0)
);

CREATE TABLE IF NOT EXISTS table_sessions (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'abandoned', 'closed')),
  payment_pending INTEGER NOT NULL DEFAULT 0 CHECK (payment_pending IN (0, 1)),
  checkout_promo_code TEXT,
  checkout_discount_amount INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at TEXT
);

CREATE INDEX IF NOT EXISTS table_sessions_table_id_idx
  ON table_sessions (table_id);

CREATE UNIQUE INDEX IF NOT EXISTS table_sessions_one_active_per_table_idx
  ON table_sessions (table_id)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS table_cart_items (
  id TEXT PRIMARY KEY,
  table_session_id TEXT NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
  menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
  size_id TEXT REFERENCES menu_item_sizes(id),
  -- Sorted JSON array of modifier UUID strings (e.g. '["uuid-1","uuid-2"]')
  modifier_ids_json TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS table_cart_items_session_idx
  ON table_cart_items (table_session_id);
CREATE INDEX IF NOT EXISTS table_cart_items_menu_item_id_idx
  ON table_cart_items (menu_item_id);
CREATE INDEX IF NOT EXISTS table_cart_items_size_id_idx
  ON table_cart_items (size_id);

-- ============================================================================
-- 5. Orders, Rounds Idempotency & KDS Order Items
-- ============================================================================

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES profiles(id),
  order_type TEXT NOT NULL CHECK (order_type IN ('pickup', 'dine_in')),
  table_id TEXT REFERENCES tables(id),
  table_session_id TEXT REFERENCES table_sessions(id),
  status TEXT NOT NULL DEFAULT 'pending_payment'
    CHECK (status IN ('pending_payment', 'paid', 'preparing', 'ready', 'served', 'completed', 'cancelled')),
  payment_method TEXT
    CHECK (payment_method IS NULL OR payment_method IN ('stripe', 'cash', 'vnpay')),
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

CREATE TABLE IF NOT EXISTS table_round_submissions (
  submission_id TEXT PRIMARY KEY,
  table_session_id TEXT NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  total INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id TEXT NOT NULL REFERENCES menu_items(id),
  size_id TEXT REFERENCES menu_item_sizes(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'preparing'
    CHECK (status IN ('preparing', 'ready', 'served'))
);

CREATE INDEX IF NOT EXISTS idx_order_items_menu_item_id
  ON order_items (menu_item_id);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx
  ON order_items (order_id);

CREATE TABLE IF NOT EXISTS order_item_modifiers (
  order_item_id TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  modifier_id TEXT NOT NULL REFERENCES modifiers(id),
  price_delta INTEGER NOT NULL,
  PRIMARY KEY (order_item_id, modifier_id)
);

-- ============================================================================
-- 6. Lifecycle Triggers (1:1 Parity with Postgres Migrations 0021..0087)
-- ============================================================================

-- 6.1 Automatically stamp paid_at whenever an order transitions to payment_status = 'paid'.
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

-- 6.2 Roll up per-item KDS status (preparing -> ready -> served) into parent orders.status.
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

-- 6.3 Auto-complete an order once it is BOTH served AND paid, and immediately
--     sync table occupancy / close active table_session (works regardless of SQLite recursive_triggers).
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

-- 6.4 Mark table occupied on new dine-in order.
CREATE TRIGGER IF NOT EXISTS trg_orders_table_occupied_insert
AFTER INSERT ON orders
WHEN NEW.order_type = 'dine_in' AND NEW.table_id IS NOT NULL
BEGIN
  UPDATE tables
  SET status = 'occupied',
      cleaning_notified_at = NULL
  WHERE id = NEW.table_id;
END;

-- 6.5 Mark table cleaning & close active table session when last order completes or cancels directly.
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
