import { pool } from "./db";

/**
 * Retail / taproom inventory columns, the Tap Room location, and its shelf areas.
 * Matches server/migrations/015_retail_taproom_inventory.sql so a deploy works
 * when that migration has not been run by hand.
 */
export async function ensureRetailTaproomInventory(): Promise<void> {
  await pool.query(`
    ALTER TABLE spot_inventory_counts ALTER COLUMN product_id DROP NOT NULL;
    ALTER TABLE spot_inventory_counts ADD COLUMN IF NOT EXISTS toast_item_guid varchar;
    ALTER TABLE spot_inventory_counts ADD COLUMN IF NOT EXISTS upc varchar;
    ALTER TABLE spot_inventory_counts ADD COLUMN IF NOT EXISTS ledger varchar NOT NULL DEFAULT 'cellartraks';
    ALTER TABLE spot_inventory_counts ADD COLUMN IF NOT EXISTS staff_id varchar;
  `);

  await pool.query(`
    INSERT INTO spot_inventory_locations (id, name, description, access_code, is_active, created_at, updated_at)
    SELECT gen_random_uuid()::text, 'Tap Room', 'Retail / taproom physical counts', 'TAPROOM', true, NOW(), NOW()
    WHERE NOT EXISTS (
      SELECT 1 FROM spot_inventory_locations WHERE lower(name) = 'tap room'
    );
  `);

  await pool.query(`
    INSERT INTO spot_inventory_areas (id, location_id, name, sort_order, is_active, created_at, updated_at)
    SELECT gen_random_uuid()::text, loc.id, area.name, area.sort, true, NOW(), NOW()
    FROM spot_inventory_locations loc
    CROSS JOIN (
      VALUES
        ('Stairway wall', 1),
        ('Retail Public Refrigeration', 2),
        ('Canned Cocktail Wall', 3),
        ('Spirits area', 4),
        ('Dessert Style Wall', 5),
        ('Front Dry Whites Section', 6),
        ('Red Wines', 7),
        ('Off Dry walls', 8),
        ('Cheese Display', 9),
        ('Register Back Door Wall', 10)
    ) AS area(name, sort)
    WHERE lower(loc.name) = 'tap room'
      AND NOT EXISTS (
        SELECT 1 FROM spot_inventory_areas a
        WHERE a.location_id = loc.id AND a.name = area.name
      );
  `);

  await pool.query(`
    UPDATE platform_modules
    SET module_name = 'Retail/Taproom Inventory Check',
        description = 'Physical shelf counts by taproom area. Toast alcohol posts to CellarTraks; non-alcohol retail stays here.',
        updated_at = NOW()
    WHERE module_key = 'inventory';
  `);
}
