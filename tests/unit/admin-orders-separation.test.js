import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sendOrderStatusUpdateMock = vi.fn(async () => ({ success: true }));
const sendOrderConfirmationMock = vi.fn(async () => ({ success: true }));
const sendAdminNewOrderNotificationMock = vi.fn(async () => ({ success: true }));
const sendLowStockAlertNotificationMock = vi.fn(async () => ({ success: true }));
const verifyTransactionMock = vi.fn();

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
    generateOrderEmail: vi.fn(() => ''),
    generateOrderConfirmationEmail: vi.fn(() => ''),
    generateOrderStatusEmail: vi.fn(() => ''),
    generateTestEmail: vi.fn(() => ''),
    sendOrderConfirmation: sendOrderConfirmationMock,
    sendOrderStatusUpdate: sendOrderStatusUpdateMock,
    sendAdminNewOrderNotification: sendAdminNewOrderNotificationMock,
    sendLowStockAlertNotification: sendLowStockAlertNotificationMock,
    testEmailConfig: vi.fn(async () => ({})),
    previewEmail: vi.fn(() => ''),
    sendTestEmail: vi.fn(async () => {}),
    getEmailQueueStats: vi.fn(() => ({})),
    isEmailConfigured: () => true,
    getEmailConfig: () => ({}),
    sendReviewConfirmationEmail: vi.fn(async () => {}),
    sendNewReviewNotification: vi.fn(async () => {}),
    sendContactNotification: vi.fn(async () => {}),
    DEFAULT_SUPPORT_EMAIL: 'lavaguewears@gmail.com',
    emailService: {}
}));
vi.mock('../../src/utils/audit.js', () => ({
    logAudit: vi.fn(async () => {}),
    logWebhookEvent: vi.fn(async () => {})
}));
vi.mock('../../src/services/cloudinary.js', () => ({
    uploadImage: vi.fn(async () => ({ secure_url: 'stub' })),
    deleteImage: vi.fn(async () => {})
}));

let db;
let server;
let base;
let adminCookie;
let inventoryService;
let paymentServiceMod;

function extractSessionCookie(res) {
    const setCookie = res.headers.get('set-cookie') || '';
    const match = setCookie.match(/la_vague_admin_session=([a-f0-9]{64})/);
    return match ? `la_vague_admin_session=${match[1]}` : '';
}

function seedOrders() {
    db.exec('DELETE FROM orders; DELETE FROM products; DELETE FROM coupon_usage;');

    db.prepare(
        `INSERT INTO products (id, name, slug, category, price, inventory)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
        'lv-tracksuit-001',
        'La Vague Classic Tracksuit',
        'la-vague-classic-tracksuit',
        'tracksuits',
        70000,
        JSON.stringify({ 'Black-L': 5 })
    );

    const sampleItems = JSON.stringify([
        {
            id: 'lv-tracksuit-001',
            name: 'La Vague Classic Tracksuit',
            color: 'Black',
            size: 'L',
            quantity: 1,
            price: 70000
        }
    ]);
    const sampleAddr = JSON.stringify({ state: 'Lagos', city: 'Lekki', address: '12 Admiralty Way' });

    const insertOrder = db.prepare(
        `INSERT INTO orders (
            id, customer_name, customer_email, customer_phone, shipping_address, items,
            subtotal, shipping_cost, discount, total, payment_method, payment_status,
            payment_reference, order_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    // 1. Paid & awaiting fulfillment (processing)
    insertOrder.run(
        'LV-PAID-PROC',
        'Ada Okafor',
        'ada@example.com',
        '08011111111',
        sampleAddr,
        sampleItems,
        70000,
        5000,
        0,
        75000,
        'paystack',
        'paid',
        'LV-PAID-PROC',
        'processing',
        '2026-12-26 10:00:00'
    );

    // 2. Paid & already delivered (should count in totalOrders/revenue, NOT in To Fulfill)
    insertOrder.run(
        'LV-PAID-DELIV',
        'Tunde Bello',
        'tunde@example.com',
        '08022222222',
        sampleAddr,
        sampleItems,
        70000,
        5000,
        0,
        75000,
        'paystack',
        'paid',
        'LV-PAID-DELIV',
        'delivered',
        '2026-12-25 10:00:00'
    );

    // 3. Unpaid abandoned checkout (newer timestamp - must NOT push paid orders off Dashboard)
    insertOrder.run(
        'LV-UNPAID-01',
        'Window Shopper',
        'shopper@example.com',
        '08033333333',
        sampleAddr,
        sampleItems,
        70000,
        5000,
        0,
        75000,
        'paystack',
        'pending',
        'LV-UNPAID-01',
        'pending',
        '2026-12-27 12:00:00'
    );

    // 4. Failed payment attempt for same paying customer (must NOT double-count Ada's paid order_count)
    insertOrder.run(
        'LV-FAILED-01',
        'Ada Okafor',
        'ada@example.com',
        '08011111111',
        sampleAddr,
        sampleItems,
        70000,
        5000,
        0,
        75000,
        'paystack',
        'failed',
        'LV-FAILED-01',
        'pending',
        '2026-12-27 11:00:00'
    );
}

beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('ADMIN_PASSWORD', 'test-admin-secret-999');
    vi.stubEnv('EMAIL_TEST_MODE', 'false');
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_mock_key');

    ({ db } = await import('../../src/config/db.js'));

    db.exec(`
        CREATE TABLE settings (
            key TEXT PRIMARY KEY,
            value TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE admin_sessions (
            session_key TEXT PRIMARY KEY,
            expires_at TEXT NOT NULL,
            session_generation INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE products (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT UNIQUE NOT NULL,
            category TEXT NOT NULL,
            price INTEGER NOT NULL,
            inventory TEXT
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
            usage_count INTEGER DEFAULT 0
        );
        CREATE TABLE coupon_usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            coupon_id TEXT NOT NULL,
            order_id TEXT NOT NULL,
            customer_email TEXT NOT NULL,
            discount_amount INTEGER NOT NULL
        );
    `);

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { globalErrorHandler, notFoundHandler } = await import('../../src/middleware/errorHandler.js');
    const { InventoryService } = await import('../../src/services/inventory.js');
    paymentServiceMod = await import('../../src/services/paymentService.js');
    const adminRouterFactory = (await import('../../src/routes/admin.js')).default;

    inventoryService = new InventoryService(db, false);
    const wrappedPaymentService = {
        verifyTransaction: verifyTransactionMock,
        transactionMatchesOrder: paymentServiceMod.transactionMatchesOrder,
        markOrderPaid: paymentServiceMod.markOrderPaid,
        notifyOrderPaid: paymentServiceMod.notifyOrderPaid
    };

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/admin', adminRouterFactory({}, inventoryService, wrappedPaymentService));
    app.use(notFoundHandler);
    app.use(globalErrorHandler);

    server = app.listen(0);
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-admin-secret-999' })
    });
    expect(loginRes.status).toBe(200);
    adminCookie = extractSessionCookie(loginRes);
});

beforeEach(() => {
    vi.clearAllMocks();
    inventoryService.reservations.clear();
    seedOrders();
});

afterAll(() => {
    server?.close();
});

describe('Admin paid vs. unpaid order separation and Paystack verification', () => {
    it('keeps Dashboard stats, Recent Orders, Customers, Analytics, and CSV export free of unpaid checkout noise', async () => {
        const statsRes = await fetch(`${base}/api/admin/stats`, { headers: { Cookie: adminCookie } });
        expect(statsRes.status).toBe(200);
        const { stats } = await statsRes.json();

        expect(stats.totalOrders).toBe(2);
        expect(stats.pendingOrders).toBe(1); // Only LV-PAID-PROC needs fulfillment
        expect(stats.unpaidOrders).toBe(2); // LV-UNPAID-01 + LV-FAILED-01
        expect(stats.totalRevenue).toBe(150000);
        expect(stats.recentOrders.map(o => o.id)).toEqual(['LV-PAID-PROC', 'LV-PAID-DELIV']);

        const paidRes = await fetch(`${base}/api/admin/orders?payment=paid`, { headers: { Cookie: adminCookie } });
        const paidData = await paidRes.json();
        expect(paidData.orders.map(o => o.id)).toEqual(['LV-PAID-PROC', 'LV-PAID-DELIV']);

        const unpaidRes = await fetch(`${base}/api/admin/orders?payment=unpaid`, { headers: { Cookie: adminCookie } });
        const unpaidData = await unpaidRes.json();
        expect(unpaidData.orders.map(o => o.id)).toEqual(['LV-UNPAID-01', 'LV-FAILED-01']);

        // Customers list excludes ₦0 window shopper and counts only Ada's 1 paid order
        const custRes = await fetch(`${base}/api/admin/customers?search=ada`, { headers: { Cookie: adminCookie } });
        expect(custRes.status).toBe(200);
        const custData = await custRes.json();
        expect(custData.customers).toHaveLength(1);
        expect(custData.customers[0].customer_email).toBe('ada@example.com');
        expect(Number(custData.customers[0].order_count)).toBe(1);
        expect(Number(custData.customers[0].lifetime_value)).toBe(75000);

        const allCustRes = await fetch(`${base}/api/admin/customers`, { headers: { Cookie: adminCookie } });
        const allCustData = await allCustRes.json();
        expect(allCustData.customers.map(c => c.customer_email)).not.toContain('shopper@example.com');

        // Customer analytics excludes unpaid attempts
        const analyticsRes = await fetch(`${base}/api/admin/analytics/customers`, { headers: { Cookie: adminCookie } });
        const analyticsData = await analyticsRes.json();
        expect(Number(analyticsData.stats.total_customers)).toBe(2);

        // Default CSV export includes only paid orders and includes Payment Status column
        const csvRes = await fetch(`${base}/api/admin/export/orders`, { headers: { Cookie: adminCookie } });
        const csvText = await csvRes.text();
        expect(csvText).toContain('Payment Status');
        expect(csvText).toContain('LV-PAID-PROC');
        expect(csvText).not.toContain('LV-UNPAID-01');
    });

    it('never sends customer status emails when updating an unpaid order, but still emails for paid orders', async () => {
        await inventoryService.reserveItems(
            [{ id: 'lv-tracksuit-001', name: 'La Vague Classic Tracksuit', color: 'Black', size: 'L', quantity: 1 }],
            'LV-UNPAID-01'
        );
        expect((await inventoryService.getStock('lv-tracksuit-001', 'Black', 'L')).reserved).toBe(1);

        const unpaidUpdate = await fetch(`${base}/api/admin/orders/LV-UNPAID-01/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
            body: JSON.stringify({ status: 'cancelled' })
        });
        expect(unpaidUpdate.status).toBe(200);
        const unpaidBody = await unpaidUpdate.json();
        expect(unpaidBody.emailSent).toBe(false);
        expect(unpaidBody.emailSkippedUnpaid).toBe(true);
        expect(sendOrderStatusUpdateMock).not.toHaveBeenCalled();
        // Active stock hold released on cancel
        expect((await inventoryService.getStock('lv-tracksuit-001', 'Black', 'L')).reserved).toBe(0);

        const paidUpdate = await fetch(`${base}/api/admin/orders/LV-PAID-PROC/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
            body: JSON.stringify({ status: 'shipped' })
        });
        expect(paidUpdate.status).toBe(200);
        const paidBody = await paidUpdate.json();
        expect(paidBody.emailSent).toBe(true);
        expect(paidBody.emailSkippedUnpaid).toBe(false);
        expect(sendOrderStatusUpdateMock).toHaveBeenCalledTimes(1);
    });

    it('marks abandoned checkouts silently on Paystack verify while still letting a late charge.success webhook fulfill safely', async () => {
        verifyTransactionMock.mockResolvedValueOnce({
            status: 'abandoned',
            reference: 'LV-UNPAID-01',
            amount: 7500000,
            currency: 'NGN',
            metadata: { order_id: 'LV-UNPAID-01' }
        });

        const abandonRes = await fetch(`${base}/api/admin/orders/LV-UNPAID-01/verify-paystack`, {
            method: 'POST',
            headers: { Cookie: adminCookie }
        });
        expect(abandonRes.status).toBe(200);
        const abandonBody = await abandonRes.json();
        expect(abandonBody.reconciled).toBe(false);
        expect(abandonBody.paymentStatus).toBe('abandoned');
        expect(sendOrderStatusUpdateMock).not.toHaveBeenCalled();
        expect(sendOrderConfirmationMock).not.toHaveBeenCalled();

        // Row stays alive in DB so a late Paystack bank-transfer webhook can still settle it
        const rowAfterAbandon = db
            .prepare('SELECT payment_status, order_status FROM orders WHERE id = ?')
            .get('LV-UNPAID-01');
        expect(rowAfterAbandon.payment_status).toBe('abandoned');

        // Late bank transfer clears after reservation expired
        await paymentServiceMod.processWebhook(
            {
                event: 'charge.success',
                data: {
                    status: 'success',
                    reference: 'LV-UNPAID-01',
                    amount: 7500000,
                    currency: 'NGN',
                    metadata: { order_id: 'LV-UNPAID-01' }
                }
            },
            inventoryService
        );

        const settledRow = db
            .prepare('SELECT payment_status, order_status FROM orders WHERE id = ?')
            .get('LV-UNPAID-01');
        expect(settledRow.payment_status).toBe('paid');
        expect(settledRow.order_status).toBe('processing');

        // Stock deducted exactly once (5 -> 4)
        const inv = JSON.parse(
            db.prepare('SELECT inventory FROM products WHERE id = ?').get('lv-tracksuit-001').inventory
        );
        expect(inv['Black-L']).toBe(4);
    });

    it('reconciles a missed Paystack payment via admin Verify button and rejects mismatched amounts or transient failures', async () => {
        // 1. Still pending / bank transfer in progress -> keep untouched
        verifyTransactionMock.mockResolvedValueOnce({
            status: 'ongoing',
            reference: 'LV-UNPAID-01',
            amount: 7500000,
            currency: 'NGN'
        });
        const pendingRes = await fetch(`${base}/api/admin/orders/LV-UNPAID-01/verify-paystack`, {
            method: 'POST',
            headers: { Cookie: adminCookie }
        });
        expect(pendingRes.status).toBe(200);
        expect((await pendingRes.json()).paymentStatus).toBe('pending');

        // 2. Amount mismatch -> 400 PAYMENT_MISMATCH, order remains unpaid
        verifyTransactionMock.mockResolvedValueOnce({
            status: 'success',
            reference: 'LV-UNPAID-01',
            amount: 100000,
            currency: 'NGN',
            metadata: { order_id: 'LV-UNPAID-01' }
        });
        const mismatchRes = await fetch(`${base}/api/admin/orders/LV-UNPAID-01/verify-paystack`, {
            method: 'POST',
            headers: { Cookie: adminCookie }
        });
        expect(mismatchRes.status).toBe(400);
        expect(db.prepare('SELECT payment_status FROM orders WHERE id = ?').get('LV-UNPAID-01').payment_status).toBe(
            'pending'
        );

        // 3. Transient Paystack network error -> 502, order remains untouched
        verifyTransactionMock.mockRejectedValueOnce(new Error('Paystack request timed out'));
        const errRes = await fetch(`${base}/api/admin/orders/LV-UNPAID-01/verify-paystack`, {
            method: 'POST',
            headers: { Cookie: adminCookie }
        });
        expect(errRes.status).toBe(502);
        expect(db.prepare('SELECT payment_status FROM orders WHERE id = ?').get('LV-UNPAID-01').payment_status).toBe(
            'pending'
        );

        // 4. Verified success -> transitions to paid + processing, deducts stock once, sends notifications
        verifyTransactionMock.mockResolvedValueOnce({
            status: 'success',
            reference: 'LV-UNPAID-01',
            amount: 7500000,
            currency: 'NGN',
            metadata: { order_id: 'LV-UNPAID-01' }
        });
        const successRes = await fetch(`${base}/api/admin/orders/LV-UNPAID-01/verify-paystack`, {
            method: 'POST',
            headers: { Cookie: adminCookie }
        });
        expect(successRes.status).toBe(200);
        const successBody = await successRes.json();
        expect(successBody.reconciled).toBe(true);
        expect(successBody.paymentStatus).toBe('paid');
        expect(successBody.orderStatus).toBe('processing');
        expect(sendOrderConfirmationMock).toHaveBeenCalledTimes(1);

        const inv = JSON.parse(
            db.prepare('SELECT inventory FROM products WHERE id = ?').get('lv-tracksuit-001').inventory
        );
        expect(inv['Black-L']).toBe(4);
    });
});
