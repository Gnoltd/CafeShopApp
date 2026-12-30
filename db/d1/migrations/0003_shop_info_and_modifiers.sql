-- 0003_shop_info_and_modifiers.sql
-- Syncs canonical shop address from live PhaDinCafe settings (only when still blank)
-- and seeds clean starter modifier groups (Milk Options, Extra Shot) idempotently.

UPDATE shop_settings
SET shop_name = 'PhaDin Cafe',
    address = 'Phường Điện Biên Phủ, Tỉnh Điện Biên',
    opening_hours = '07:00 - 22:00'
WHERE id = 1
  AND COALESCE(address, '') = '';

INSERT OR IGNORE INTO modifier_groups (id, name_vi, name_en, is_required, max_selections) VALUES
  ('91f1b239-0b3d-4ead-a5e0-4527ee337083', 'Lựa Chọn Sữa', 'Milk Options', 0, 1),
  ('a2b9e232-24fe-4247-974b-4dca04e9e812', 'Thêm Shot Espresso', 'Extra Shot', 0, 1);

INSERT OR IGNORE INTO modifiers (id, modifier_group_id, name_vi, name_en, price_delta) VALUES
  ('659fe68e-5231-4a02-a8e5-6f7202d46fe4', '91f1b239-0b3d-4ead-a5e0-4527ee337083', 'Sữa Đặc', 'Condensed Milk', 0),
  ('fbc42849-36e3-491c-9ca3-121daa1fb3e8', '91f1b239-0b3d-4ead-a5e0-4527ee337083', 'Sữa Tươi', 'Fresh Milk', 5000),
  ('8b70ffdb-4f4a-4058-a57c-7fd38f03d8ac', 'a2b9e232-24fe-4247-974b-4dca04e9e812', 'Thêm Shot Espresso', 'Extra Shot', 15000);
