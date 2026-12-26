'use strict';

/**
 * pos/schema.js — point of sale and inventory.
 *
 *   pos_settings        per workspace: currency, scale barcode format, cash rounding, receipt texts
 *   pos_outlets         shops / branches / mall units, each with its own stock, tax and receipt
 *   pos_registers       tills in an outlet
 *   pos_outlet_staff    which team members work in which outlet (cashier / manager)
 *   pos_categories      product categories (tree)
 *   pos_products        products: unit, sold by weight, stock / batch / serial tracking, tax,
 *                       prescription-only, reorder level
 *   pos_variants        sellable SKUs (every product has at least one): barcode, price, cost
 *   pos_stock           quantity per variant per outlet
 *   pos_batches         lots with expiry dates (pharmacies, food), quantity per outlet
 *   pos_serials         serial numbers (electronics), with warranty
 *   pos_stock_moves     ledger of every stock change (sale, return, receive, adjust, transfer)
 *   pos_suppliers · pos_purchase_orders · pos_po_lines   buying and receiving stock
 *   pos_transfers · pos_transfer_lines                    moving stock between outlets
 *   pos_shifts · pos_cash_moves                           till sessions, pay-ins and pay-outs
 *   pos_promotions                                        automatic discounts
 *   pos_sales · pos_sale_lines · pos_sale_payments        sales, with split payments
 *   pos_returns                                           refunds and exchanges
 */

const { pool } = require('../lib/db');

let ready = null;

function ensureSchema() {
  if (!ready) {
    ready = require('../payments/schema')
      .ensureSchema()
      .then(() =>
        pool.query(`
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS phone TEXT;
         ALTER TABLE visitors ADD COLUMN IF NOT EXISTS source TEXT;

         CREATE TABLE IF NOT EXISTS pos_settings (
           tenant_id        UUID PRIMARY KEY,
           currency         TEXT NOT NULL DEFAULT 'pkr',
           rounding_step    INTEGER NOT NULL DEFAULT 0,
           scale_prefixes   TEXT NOT NULL DEFAULT '20,21,22,23,24,25,26,27,28,29',
           scale_item_digits INTEGER NOT NULL DEFAULT 5,
           scale_mode       TEXT NOT NULL DEFAULT 'weight' CHECK (scale_mode IN ('weight','price')),
           allow_negative_stock BOOLEAN NOT NULL DEFAULT true,
           receipt_note     TEXT NOT NULL DEFAULT '',
           updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS pos_outlets (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           name           TEXT NOT NULL,
           code           TEXT NOT NULL,
           kind           TEXT NOT NULL DEFAULT 'retail'
                          CHECK (kind IN ('retail','grocery','pharmacy','restaurant','mall_unit','warehouse')),
           address        TEXT NOT NULL DEFAULT '',
           phone          TEXT NOT NULL DEFAULT '',
           tax_number     TEXT NOT NULL DEFAULT '',
           tax_inclusive  BOOLEAN NOT NULL DEFAULT true,
           receipt_header TEXT NOT NULL DEFAULT '',
           receipt_footer TEXT NOT NULL DEFAULT 'Thank you for shopping with us!',
           next_sale_no   INTEGER NOT NULL DEFAULT 1,
           active         BOOLEAN NOT NULL DEFAULT true,
           created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           UNIQUE (tenant_id, code)
         );

         CREATE TABLE IF NOT EXISTS pos_registers (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           outlet_id  UUID NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
           name       TEXT NOT NULL,
           active     BOOLEAN NOT NULL DEFAULT true
         );

         CREATE TABLE IF NOT EXISTS pos_outlet_staff (
           outlet_id UUID NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
           agent_id  UUID NOT NULL,
           role      TEXT NOT NULL DEFAULT 'cashier' CHECK (role IN ('cashier','manager')),
           PRIMARY KEY (outlet_id, agent_id)
         );

         CREATE TABLE IF NOT EXISTS pos_categories (
           id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id UUID NOT NULL,
           name      TEXT NOT NULL,
           parent_id UUID,
           UNIQUE (tenant_id, name)
         );

         CREATE TABLE IF NOT EXISTS pos_products (
           id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id             UUID NOT NULL,
           name                  TEXT NOT NULL,
           category_id           UUID,
           brand                 TEXT NOT NULL DEFAULT '',
           description           TEXT NOT NULL DEFAULT '',
           unit                  TEXT NOT NULL DEFAULT 'pcs',
           sold_by_weight        BOOLEAN NOT NULL DEFAULT false,
           scale_code            TEXT,
           track_stock           BOOLEAN NOT NULL DEFAULT true,
           track_batches         BOOLEAN NOT NULL DEFAULT false,
           track_serials         BOOLEAN NOT NULL DEFAULT false,
           prescription_required BOOLEAN NOT NULL DEFAULT false,
           generic_name          TEXT NOT NULL DEFAULT '',
           tax_rate              NUMERIC(7,4) NOT NULL DEFAULT 0,
           reorder_level         NUMERIC(14,3) NOT NULL DEFAULT 0,
           warranty_months       INTEGER NOT NULL DEFAULT 0,
           active                BOOLEAN NOT NULL DEFAULT true,
           created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_pos_products_tenant ON pos_products (tenant_id, active);
         CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_products_scale ON pos_products (tenant_id, scale_code) WHERE scale_code IS NOT NULL;

         CREATE TABLE IF NOT EXISTS pos_variants (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           product_id UUID NOT NULL REFERENCES pos_products(id) ON DELETE CASCADE,
           name       TEXT NOT NULL DEFAULT '',
           sku        TEXT NOT NULL DEFAULT '',
           barcode    TEXT,
           price      BIGINT NOT NULL DEFAULT 0,
           cost       BIGINT NOT NULL DEFAULT 0,
           active     BOOLEAN NOT NULL DEFAULT true
         );
         CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_variants_barcode ON pos_variants (tenant_id, barcode) WHERE barcode IS NOT NULL;
         CREATE INDEX IF NOT EXISTS idx_pos_variants_product ON pos_variants (product_id);

         CREATE TABLE IF NOT EXISTS pos_stock (
           variant_id UUID NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
           outlet_id  UUID NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
           tenant_id  UUID NOT NULL,
           quantity   NUMERIC(14,3) NOT NULL DEFAULT 0,
           PRIMARY KEY (variant_id, outlet_id)
         );

         CREATE TABLE IF NOT EXISTS pos_batches (
           id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id   UUID NOT NULL,
           variant_id  UUID NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
           outlet_id   UUID NOT NULL REFERENCES pos_outlets(id) ON DELETE CASCADE,
           batch_no    TEXT NOT NULL,
           expiry_date DATE,
           quantity    NUMERIC(14,3) NOT NULL DEFAULT 0,
           cost        BIGINT NOT NULL DEFAULT 0,
           received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_pos_batches_variant ON pos_batches (variant_id, outlet_id, expiry_date);

         CREATE TABLE IF NOT EXISTS pos_serials (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           variant_id     UUID NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
           outlet_id      UUID NOT NULL,
           serial         TEXT NOT NULL,
           status         TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','sold','returned')),
           sale_id        UUID,
           warranty_until DATE,
           UNIQUE (tenant_id, variant_id, serial)
         );

         CREATE TABLE IF NOT EXISTS pos_stock_moves (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           variant_id UUID NOT NULL,
           outlet_id  UUID NOT NULL,
           batch_id   UUID,
           qty        NUMERIC(14,3) NOT NULL,
           reason     TEXT NOT NULL CHECK (reason IN ('sale','return','receive','adjust','count','transfer_in','transfer_out','opening')),
           ref_id     UUID,
           note       TEXT NOT NULL DEFAULT '',
           by_email   TEXT,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE INDEX IF NOT EXISTS idx_pos_moves ON pos_stock_moves (tenant_id, variant_id, created_at DESC);

         CREATE TABLE IF NOT EXISTS pos_suppliers (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           name       TEXT NOT NULL,
           contact    TEXT NOT NULL DEFAULT '',
           phone      TEXT NOT NULL DEFAULT '',
           email      TEXT NOT NULL DEFAULT '',
           address    TEXT NOT NULL DEFAULT '',
           tax_number TEXT NOT NULL DEFAULT '',
           notes      TEXT NOT NULL DEFAULT '',
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS pos_purchase_orders (
           id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id   UUID NOT NULL,
           number      TEXT NOT NULL,
           supplier_id UUID,
           outlet_id   UUID NOT NULL,
           status      TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','ordered','partial','received','cancelled')),
           notes       TEXT NOT NULL DEFAULT '',
           expected_at DATE,
           created_by  TEXT,
           created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );
         CREATE TABLE IF NOT EXISTS pos_po_lines (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           po_id        UUID NOT NULL REFERENCES pos_purchase_orders(id) ON DELETE CASCADE,
           variant_id   UUID NOT NULL,
           qty_ordered  NUMERIC(14,3) NOT NULL,
           qty_received NUMERIC(14,3) NOT NULL DEFAULT 0,
           unit_cost    BIGINT NOT NULL DEFAULT 0
         );

         CREATE TABLE IF NOT EXISTS pos_transfers (
           id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id      UUID NOT NULL,
           from_outlet_id UUID NOT NULL,
           to_outlet_id   UUID NOT NULL,
           status         TEXT NOT NULL DEFAULT 'completed',
           notes          TEXT NOT NULL DEFAULT '',
           lines          JSONB NOT NULL DEFAULT '[]',
           created_by     TEXT,
           created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS pos_shifts (
           id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id     UUID NOT NULL,
           outlet_id     UUID NOT NULL,
           register_id   UUID NOT NULL,
           opened_by     TEXT NOT NULL,
           opened_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           opening_float BIGINT NOT NULL DEFAULT 0,
           closed_by     TEXT,
           closed_at     TIMESTAMPTZ,
           counted_cash  BIGINT,
           expected_cash BIGINT,
           notes         TEXT NOT NULL DEFAULT '',
           status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed'))
         );
         CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_shift_open ON pos_shifts (register_id) WHERE status = 'open';

         CREATE TABLE IF NOT EXISTS pos_cash_moves (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           shift_id   UUID NOT NULL REFERENCES pos_shifts(id) ON DELETE CASCADE,
           kind       TEXT NOT NULL CHECK (kind IN ('pay_in','pay_out')),
           amount     BIGINT NOT NULL,
           reason     TEXT NOT NULL DEFAULT '',
           by_email   TEXT,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS pos_promotions (
           id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id  UUID NOT NULL,
           name       TEXT NOT NULL,
           kind       TEXT NOT NULL CHECK (kind IN ('percent','amount','buy_x_get_y')),
           value      NUMERIC(14,4) NOT NULL DEFAULT 0,
           buy_qty    INTEGER NOT NULL DEFAULT 1,
           get_qty    INTEGER NOT NULL DEFAULT 1,
           scope      TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all','category','product')),
           target_ids UUID[] NOT NULL DEFAULT '{}',
           min_qty    NUMERIC(14,3) NOT NULL DEFAULT 0,
           outlet_ids UUID[] NOT NULL DEFAULT '{}',
           starts_at  TIMESTAMPTZ,
           ends_at    TIMESTAMPTZ,
           active     BOOLEAN NOT NULL DEFAULT true
         );

         CREATE TABLE IF NOT EXISTS pos_sales (
           id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id       UUID NOT NULL,
           outlet_id       UUID NOT NULL,
           register_id     UUID,
           shift_id        UUID,
           number          TEXT NOT NULL,
           status          TEXT NOT NULL DEFAULT 'completed'
                           CHECK (status IN ('held','awaiting_payment','completed','refunded','partially_refunded','void')),
           customer_id     UUID,
           customer_name   TEXT NOT NULL DEFAULT '',
           customer_phone  TEXT NOT NULL DEFAULT '',
           currency        TEXT NOT NULL,
           subtotal        BIGINT NOT NULL DEFAULT 0,
           discount_total  BIGINT NOT NULL DEFAULT 0,
           tax_total       BIGINT NOT NULL DEFAULT 0,
           rounding        BIGINT NOT NULL DEFAULT 0,
           total           BIGINT NOT NULL DEFAULT 0,
           paid_total      BIGINT NOT NULL DEFAULT 0,
           change_due      BIGINT NOT NULL DEFAULT 0,
           refunded_total  BIGINT NOT NULL DEFAULT 0,
           cart            JSONB,
           prescription    JSONB,
           invoice_id      UUID,
           notes           TEXT NOT NULL DEFAULT '',
           cashier_email   TEXT,
           receipt_token   TEXT NOT NULL UNIQUE,
           created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           completed_at    TIMESTAMPTZ
         );
         CREATE INDEX IF NOT EXISTS idx_pos_sales ON pos_sales (tenant_id, outlet_id, created_at DESC);
         CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_sales_number ON pos_sales (tenant_id, number);

         CREATE TABLE IF NOT EXISTS pos_sale_lines (
           id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           sale_id      UUID NOT NULL REFERENCES pos_sales(id) ON DELETE CASCADE,
           variant_id   UUID NOT NULL,
           product_id   UUID NOT NULL,
           name         TEXT NOT NULL,
           sku          TEXT NOT NULL DEFAULT '',
           qty          NUMERIC(14,3) NOT NULL,
           unit_price   BIGINT NOT NULL,
           unit_cost    BIGINT NOT NULL DEFAULT 0,
           discount     BIGINT NOT NULL DEFAULT 0,
           tax_rate     NUMERIC(7,4) NOT NULL DEFAULT 0,
           tax          BIGINT NOT NULL DEFAULT 0,
           total        BIGINT NOT NULL,
           promo_name   TEXT,
           batches      JSONB NOT NULL DEFAULT '[]',
           serials      TEXT[] NOT NULL DEFAULT '{}',
           returned_qty NUMERIC(14,3) NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS idx_pos_sale_lines ON pos_sale_lines (sale_id);

         CREATE TABLE IF NOT EXISTS pos_sale_payments (
           id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           sale_id            UUID NOT NULL REFERENCES pos_sales(id) ON DELETE CASCADE,
           method             TEXT NOT NULL CHECK (method IN ('cash','card','wallet','bank','gift_card','online','store_credit')),
           amount             BIGINT NOT NULL,
           reference          TEXT NOT NULL DEFAULT '',
           pay_transaction_id UUID,
           created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );

         CREATE TABLE IF NOT EXISTS pos_returns (
           id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
           tenant_id     UUID NOT NULL,
           sale_id       UUID NOT NULL,
           shift_id      UUID,
           lines         JSONB NOT NULL,
           amount        BIGINT NOT NULL,
           refund_method TEXT NOT NULL,
           restock       BOOLEAN NOT NULL DEFAULT true,
           reason        TEXT NOT NULL DEFAULT '',
           by_email      TEXT,
           created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );`),
      )
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

module.exports = { ensureSchema };
