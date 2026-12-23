import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('better-sqlite3', async importOriginal => {
    const { default: Database } = await importOriginal();
    return {
        default: class extends Database {
            constructor() {
                super(':memory:');
            }
        }
    };
});
vi.mock('dotenv', () => ({ default: { config() {} } }));
vi.mock('../../src/middleware/csrf.js', () => ({
    csrfProtection: (req, res, next) => next(),
    generateCSRFToken: () => 'stub'
}));
vi.mock('../../email-templates/index.js', () => ({
    sendOrderConfirmation: vi.fn(async () => ({ success: true })),
    sendAdminNewOrderNotification: vi.fn(async () => ({ success: true })),
    sendLowStockAlertNotification: vi.fn(async () => ({ success: true })),
    isEmailConfigured: () => false,
    DEFAULT_SUPPORT_EMAIL: 'lavaguewears@gmail.com'
}));

let db;
let server;
let base;
let inventoryService;
let productService;
let markOrderPaid;
let processWebhook;
let cacheService;
let logAudit;

beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', '');
    ({ db } = await import('../../src/config/db.js'));

    db.exec(`
        CREATE TABLE products (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT UNIQUE NOT NULL,
            category TEXT NOT NULL,
            price INTEGER NOT NULL,
            compare_at_price INTEGER,
            description TEXT,
            features TEXT,
            images TEXT,
            colors TEXT,
            sizes TEXT,
            inventory TEXT,
            tags TEXT,
            badge TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            average_rating REAL DEFAULT 0,
            review_count INTEGER DEFAULT 0
        );
        CREATE TABLE orders (
            id TEXT PRIMARY KEY,
            customer_name TEXT NOT NULL,
            customer_email TEXT NOT NULL,
            customer_phone TEXT,
            shipping_address TEXT NOT NULL,
            items TEXT NOT NULL,
            subtotal INTEGER NOT NULL,
            shipping_cost INTEGER NOT NULL,
            discount INTEGER DEFAULT 0,
            total INTEGER NOT NULL,
            payment_method TEXT NOT NULL,
            payment_status TEXT DEFAULT 'pending',
            payment_reference TEXT,
            order_status TEXT DEFAULT 'pending',
            notes TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE coupons (
            id TEXT PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            type TEXT NOT NULL,
            value INTEGER NOT NULL,
            min_order_amount INTEGER DEFAULT 0,
            max_discount_amount INTEGER,
            usage_limit INTEGER,
            usage_count INTEGER DEFAULT 0,
            per_customer_limit INTEGER DEFAULT 1,
            start_date TEXT,
            end_date TEXT,
            applicable_categories TEXT,
            applicable_products TEXT,
            is_active INTEGER DEFAULT 1,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE coupon_usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            coupon_id TEXT NOT NULL,
            order_id TEXT NOT NULL,
            customer_email TEXT NOT NULL,
            discount_amount INTEGER NOT NULL,
            used_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT,
            old_data TEXT,
            new_data TEXT,
            performed_by TEXT,
            ip_address TEXT,
            user_agent TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
    `);

    const { InventoryService } = await import('../../src/services/inventory.js');
    const { ProductService } = await import('../../src/services/productService.js');
    ({ markOrderPaid, processWebhook } = await import('../../src/services/paymentService.js'));
    ({ cacheService } = await import('../../src/utils/cache.js'));
    ({ logAudit } = await import('../../src/utils/audit.js'));
    const { validateCreateOrder } = await import('../../src/middleware/validation.js');
    const orderRoutes = (await import('../../src/routes/orders.js')).default;
    const { globalErrorHandler } = await import('../../src/middleware/errorHandler.js');
    const express = (await import('express')).default;

    inventoryService = new InventoryService(db, false);
    productService = new ProductService(db, false);

    const app = express();
    app.use(express.json());
    app.post('/api/test-validate-order', validateCreateOrder, (req, res) => {
        res.json({ success: true, items: req.body.items });
    });
    app.use('/api/orders', orderRoutes(productService, inventoryService));
    app.use(globalErrorHandler);

    server = app.listen(0);
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
    server?.close();
});

beforeEach(() => {
    db.exec(
        'DELETE FROM products; DELETE FROM orders; DELETE FROM coupons; DELETE FROM coupon_usage; DELETE FROM audit_logs;'
    );
    inventoryService.reservations.clear();
    cacheService.clear();
});

describe('Audit hardening regressions', () => {
    it('preserves ampersands in two-tone color names so Black & green / Black & red variants can check out', async () => {
        db.prepare(
            `INSERT INTO products (id, name, slug, category, price, inventory, colors, sizes, images)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
            'lv-tracksuit-1',
            'La Vague Classic Tracksuit',
            'la-vague-classic-tracksuit',
            'tracksuits',
            70000,
            JSON.stringify({ 'Black & green-L': 5, 'Black & red-XL': 3 }),
            JSON.stringify([{ name: 'Black & green', value: '#111111' }]),
            JSON.stringify(['L', 'XL']),
            JSON.stringify([])
        );

        const payload = {
            customerEmail: 'buyer@example.com',
            customerName: 'Tunde Adeyemi',
            customerPhone: '+2348012345678',
            shippingAddress: {
                address: '14 Admiralty Way',
                city: 'Lagos',
                state: 'LA',
                deliveryZone: 'lagos_core_island',
                zip: '100001'
            },
            items: [
                { id: 'lv-tracksuit-1', color: 'Black & green', size: 'L', quantity: 1 },
                { id: 'lv-tracksuit-1', color: 'Black & red', size: 'XL', quantity: 1 }
            ],
            total: 140000,
            paymentMethod: 'paystack'
        };

        const res = await fetch(`${base}/api/test-validate-order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.items[0].color).toBe('Black & green');
        expect(body.items[1].color).toBe('Black & red');

        const reserved = await inventoryService.reserveItems(body.items, 'LV-AMP001');
        expect(reserved.success).toBe(true);

        // Still rejects HTML angle brackets in color or size
        const xssRes = await fetch(`${base}/api/test-validate-order`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...payload,
                items: [{ id: 'lv-tracksuit-1', color: '<script>alert(1)</script>', size: 'L', quantity: 1 }]
            })
        });
        expect(xssRes.status).toBe(400);
    });

    it('deducts inventory exactly once when webhook and client verify-payment race on the same pending order', async () => {
        db.prepare(
            `INSERT INTO products (id, name, slug, category, price, inventory)
             VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
            'lv-tee-race',
            'Race Test Tee',
            'race-test-tee',
            'tees',
            30000,
            JSON.stringify({ 'Black-L': 10, 'Red-M': 1 })
        );

        const items = [{ id: 'lv-tee-race', name: 'Race Test Tee', color: 'Black', size: 'L', quantity: 2 }];
        db.prepare(
            `INSERT INTO orders (id, customer_name, customer_email, shipping_address, items, subtotal, shipping_cost, total, payment_method, payment_status, order_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending')`
        ).run(
            'LV-RACE01',
            'Ada Obi',
            'ada@example.com',
            JSON.stringify({ state: 'LA' }),
            JSON.stringify(items),
            60000,
            0,
            60000,
            'paystack'
        );

        await inventoryService.reserveItems(items, 'LV-RACE01');
        cacheService.set('products_all', [{ id: 'lv-tee-race' }]);
        cacheService.set('product_race-test-tee', { id: 'lv-tee-race' });
        cacheService.set('store_settings_all', { storeName: 'LA VAGUE' });

        // Simulate two concurrent callers reading the same unpaid snapshot before either updates
        const snapA = db.prepare('SELECT * FROM orders WHERE id = ?').get('LV-RACE01');
        const snapB = db.prepare('SELECT * FROM orders WHERE id = ?').get('LV-RACE01');

        const [resA, resB] = await Promise.all([
            markOrderPaid(snapA, 'LV-RACE01', inventoryService),
            markOrderPaid(snapB, 'LV-RACE01', inventoryService)
        ]);

        expect([resA.transitioned, resB.transitioned].filter(Boolean)).toHaveLength(1);
        const updatedInventory = JSON.parse(
            db.prepare('SELECT inventory FROM products WHERE id = ?').get('lv-tee-race').inventory
        );
        expect(updatedInventory['Black-L']).toBe(8);

        // Product caches were invalidated while settings cache remained intact
        expect(cacheService.get('products_all')).toBeUndefined();
        expect(cacheService.get('product_race-test-tee')).toBeUndefined();
        expect(cacheService.get('store_settings_all')).toEqual({ storeName: 'LA VAGUE' });

        // Last-unit race: stock 1, qty 1 must succeed cleanly without throwing Insufficient stock
        const lastUnitItems = [{ id: 'lv-tee-race', name: 'Race Test Tee', color: 'Red', size: 'M', quantity: 1 }];
        db.prepare(
            `INSERT INTO orders (id, customer_name, customer_email, shipping_address, items, subtotal, shipping_cost, total, payment_method, payment_status, order_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending')`
        ).run(
            'LV-LAST01',
            'Ada Obi',
            'ada@example.com',
            JSON.stringify({ state: 'LA' }),
            JSON.stringify(lastUnitItems),
            30000,
            0,
            30000,
            'paystack'
        );
        await inventoryService.reserveItems(lastUnitItems, 'LV-LAST01');
        const lastSnapA = db.prepare('SELECT * FROM orders WHERE id = ?').get('LV-LAST01');
        const lastSnapB = db.prepare('SELECT * FROM orders WHERE id = ?').get('LV-LAST01');

        const [lastResA, lastResB] = await Promise.all([
            markOrderPaid(lastSnapA, 'LV-LAST01', inventoryService),
            markOrderPaid(lastSnapB, 'LV-LAST01', inventoryService)
        ]);
        expect([lastResA.transitioned, lastResB.transitioned].filter(Boolean)).toHaveLength(1);
        const finalInventory = JSON.parse(
            db.prepare('SELECT inventory FROM products WHERE id = ?').get('lv-tee-race').inventory
        );
        expect(finalInventory['Red-M']).toBe(0);
    });

    it('marks payment_status refunded and avoids duplicate notes on repeated refund.processed webhooks', async () => {
        db.prepare(
            `INSERT INTO orders (id, customer_name, customer_email, shipping_address, items, subtotal, shipping_cost, total, payment_method, payment_status, payment_reference, order_status, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paystack', 'paid', 'REF-100', 'processing', '')`
        ).run('LV-REF01', 'Buyer', 'buyer@example.com', '{}', '[]', 25000, 0, 25000);

        const refundEvent = {
            event: 'refund.processed',
            data: { reference: 'RF_ABC123', transaction_reference: 'REF-100' }
        };
        await processWebhook(refundEvent, inventoryService);
        await processWebhook(refundEvent, inventoryService);

        const order = db.prepare('SELECT order_status, payment_status, notes FROM orders WHERE id = ?').get('LV-REF01');
        expect(order.order_status).toBe('refunded');
        expect(order.payment_status).toBe('refunded');
        expect(order.notes.match(/RF_ABC123/g)).toHaveLength(1);
    });

    it('validates category-restricted coupons against cart items in POST /api/orders/validate-coupon', async () => {
        db.prepare(
            `INSERT INTO products (id, name, slug, category, price, inventory)
             VALUES (?, ?, ?, ?, ?, ?)`
        ).run('lv-short-1', 'Baggy Shorts', 'baggy-shorts', 'bottoms', 27000, JSON.stringify({ 'Black-L': 5 }));

        db.prepare(
            `INSERT INTO coupons (id, code, type, value, applicable_categories, is_active)
             VALUES (?, ?, 'percentage', 10, ?, 1)`
        ).run('cpn-track', 'TRACK10', JSON.stringify(['tracksuits']));

        const mismatchRes = await fetch(`${base}/api/orders/validate-coupon`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                code: 'TRACK10',
                cartTotal: 27000,
                items: [{ id: 'lv-short-1' }]
            })
        });
        expect(mismatchRes.status).toBe(400);
        const mismatchBody = await mismatchRes.json();
        expect(mismatchBody.valid).toBe(false);
    });

    it('attributes logAudit entries to admin when req.adminSessionKey is set and rejects non-positive prices on product update', async () => {
        await logAudit(
            'ADMIN_PASSWORD_CHANGED',
            'settings',
            'admin_password_hash',
            null,
            { rotated: true },
            {
                adminSessionKey: 'a'.repeat(64),
                ip: '127.0.0.1',
                headers: { 'user-agent': 'vitest' }
            }
        );
        const row = db.prepare('SELECT action, performed_by FROM audit_logs ORDER BY id DESC LIMIT 1').get();
        expect(row.action).toBe('ADMIN_PASSWORD_CHANGED');
        expect(row.performed_by).toBe('admin');

        db.prepare(
            `INSERT INTO products (id, name, slug, category, price, inventory, colors, sizes, images, features, tags)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run('lv-p1', 'Test', 'test', 'tees', 25000, '{}', '[]', '[]', '[]', '[]', '[]');

        await expect(productService.update('lv-p1', { price: 0 })).rejects.toThrow(/Invalid price/i);
        await expect(productService.update('lv-p1', { price: -500 })).rejects.toThrow(/Invalid price/i);
    });

    it('isolates /api/csrf-token from the shared apiLimiter and disables caching', async () => {
        const fs = await import('fs');
        const path = await import('path');
        const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.js'), 'utf8');

        expect(serverSource).toContain("cleanUrl === '/api/csrf-token'");
        expect(serverSource).toMatch(/app\.get\('\/api\/csrf-token',\s*csrfLimiter,\s*csrfToken/);
        expect(serverSource).toContain("res.setHeader('Cache-Control', 'no-store, private')");
    });
});
