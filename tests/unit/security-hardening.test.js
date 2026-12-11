import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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

const emailMocks = {
    sendReviewConfirmationEmail: vi.fn(async () => {}),
    sendNewReviewNotification: vi.fn(async () => {})
};
vi.mock('../../email-templates/index.js', () => ({
    ...emailMocks,
    generateOrderEmail: vi.fn(() => ''),
    generateOrderConfirmationEmail: vi.fn(() => ''),
    generateOrderStatusEmail: vi.fn(() => ''),
    generateTestEmail: vi.fn(() => ''),
    sendOrderConfirmation: vi.fn(async () => {}),
    sendOrderStatusUpdate: vi.fn(async () => {}),
    testEmailConfig: vi.fn(async () => ({})),
    previewEmail: vi.fn(() => ''),
    sendTestEmail: vi.fn(async () => {}),
    getEmailQueueStats: vi.fn(() => ({})),
    isEmailConfigured: () => false,
    getEmailConfig: () => ({}),
    sendContactNotification: vi.fn(async () => {}),
    emailService: {}
}));

let db;
let server;
let base;

beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', '');
    ({ db } = await import('../../src/config/db.js'));

    db.exec(`
        CREATE TABLE products (
            id TEXT PRIMARY KEY,
            slug TEXT,
            name TEXT,
            average_rating REAL DEFAULT 0,
            review_count INTEGER DEFAULT 0
        );
        CREATE TABLE orders (
            id TEXT PRIMARY KEY,
            customer_email TEXT NOT NULL,
            payment_method TEXT DEFAULT 'paystack',
            payment_status TEXT DEFAULT 'pending',
            items TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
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
            is_active INTEGER DEFAULT 1
        );
        CREATE TABLE coupon_usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            coupon_id TEXT NOT NULL,
            order_id TEXT NOT NULL,
            customer_email TEXT NOT NULL,
            discount_amount INTEGER NOT NULL
        );
        CREATE TABLE waitlist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id TEXT NOT NULL,
            customer_email TEXT NOT NULL,
            customer_name TEXT,
            variant_key TEXT,
            status TEXT DEFAULT 'waiting',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE reviews (
            id TEXT PRIMARY KEY,
            product_id TEXT NOT NULL,
            order_id TEXT,
            customer_email TEXT NOT NULL,
            customer_name TEXT,
            rating INTEGER NOT NULL,
            title TEXT,
            review_text TEXT,
            photos TEXT,
            verified_purchase INTEGER DEFAULT 0,
            status TEXT DEFAULT 'pending',
            helpful_count INTEGER DEFAULT 0,
            admin_response TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
    `);

    db.prepare(`INSERT INTO products (id, slug, name) VALUES (?, ?, ?)`).run(
        'prod-1',
        'wave-hoodie',
        'Wave Hoodie'
    );
    db.prepare(`INSERT INTO orders (id, customer_email, payment_status, items) VALUES (?, ?, ?, ?)`).run(
        'ORD-PAID-1',
        'buyer@example.com',
        'paid',
        JSON.stringify([{ id: 'prod-1', name: 'Wave Hoodie', quantity: 1 }])
    );
    db.prepare(`INSERT INTO orders (id, customer_email, payment_status, items) VALUES (?, ?, ?, ?)`).run(
        'ORD-UNPAID-1',
        'unpaid@example.com',
        'pending',
        JSON.stringify([{ id: 'prod-1', name: 'Wave Hoodie', quantity: 1 }])
    );
    db.prepare(`INSERT INTO orders (id, customer_email, payment_status, items) VALUES (?, ?, ?, ?)`).run(
        'ORD-OTHER-PROD',
        'buyer@example.com',
        'paid',
        JSON.stringify([{ id: 'prod-99', name: 'Other Item', quantity: 1 }])
    );
    db.prepare(`
        INSERT INTO reviews (id, product_id, order_id, customer_email, customer_name, rating, title, review_text, photos, verified_purchase, status, admin_response)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        'rvw-approved',
        'prod-1',
        'ORD-PAID-1',
        'secret@example.com',
        'Alice',
        5,
        'Great',
        'Love it',
        '[]',
        1,
        'approved',
        'Thanks!'
    );
    db.prepare(`
        INSERT INTO reviews (id, product_id, order_id, customer_email, customer_name, rating, title, review_text, photos, verified_purchase, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        'rvw-pending',
        'prod-1',
        'ORD-PAID-1',
        'pending@example.com',
        'Bob',
        2,
        'Pending',
        'Hidden',
        '[]',
        0,
        'pending'
    );

    const express = (await import('express')).default;
    const { globalErrorHandler, notFoundHandler } = await import('../../src/middleware/errorHandler.js');
    const productsRouter = (await import('../../src/routes/products.js')).default;
    const { validateCreateOrder } = await import('../../src/middleware/validation.js');

    const app = express();
    app.use(express.json());
    app.use('/api/products', productsRouter);
    app.post('/api/test-order-validation', validateCreateOrder, (req, res) => {
        res.json({ success: true });
    });
    app.use(notFoundHandler);
    app.use(globalErrorHandler);

    server = app.listen(0);
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;
});

afterAll(() => {
    server?.close();
});

describe('Security hardening', () => {
    it('GET /:id/reviews returns only approved reviews and strips customer_email & order_id', async () => {
        for (const qs of ['', '?status=pending', '?status=']) {
            const res = await fetch(`${base}/api/products/prod-1/reviews${qs}`);
            expect(res.status).toBe(200);
            const data = await res.json();
            expect(data.success).toBe(true);
            expect(data.reviews).toHaveLength(1);
            const review = data.reviews[0];
            expect(review.id).toBe('rvw-approved');
            expect(review.customer_name).toBe('Alice');
            expect(review.admin_response).toBe('Thanks!');
            expect(review.customer_email).toBeUndefined();
            expect(review.order_id).toBeUndefined();
        }
    });

    it('POST /:id/reviews validates input fields', async () => {
        const res = await fetch(`${base}/api/products/prod-1/reviews`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                customerEmail: 'not-an-email',
                customerName: 'Test',
                rating: 9,
                reviewText: 'Bad rating'
            })
        });
        expect(res.status).toBe(400);
    });

    it('POST /:id/reviews grants verified_purchase only for matching paid order with product', async () => {
        // Fake orderId -> verified_purchase = 0
        const fakeRes = await fetch(`${base}/api/products/prod-1/reviews`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                orderId: 'ORD-FAKE-999',
                customerEmail: 'buyer@example.com',
                customerName: 'Buyer',
                rating: 5,
                title: 'Nice',
                reviewText: 'Great hoodie'
            })
        });
        expect(fakeRes.status).toBe(200);
        const fakeData = await fakeRes.json();
        const fakeRow = db.prepare('SELECT verified_purchase FROM reviews WHERE id = ?').get(fakeData.reviewId);
        expect(fakeRow.verified_purchase).toBe(0);

        // Unpaid order -> verified_purchase = 0
        const unpaidRes = await fetch(`${base}/api/products/prod-1/reviews`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                orderId: 'ORD-UNPAID-1',
                customerEmail: 'unpaid@example.com',
                customerName: 'Unpaid',
                rating: 5,
                reviewText: 'Not paid yet'
            })
        });
        expect(unpaidRes.status).toBe(200);
        const unpaidData = await unpaidRes.json();
        const unpaidRow = db.prepare('SELECT verified_purchase FROM reviews WHERE id = ?').get(unpaidData.reviewId);
        expect(unpaidRow.verified_purchase).toBe(0);

        // Paid order for different product -> verified_purchase = 0
        const otherProdRes = await fetch(`${base}/api/products/prod-1/reviews`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                orderId: 'ORD-OTHER-PROD',
                customerEmail: 'buyer@example.com',
                customerName: 'Buyer',
                rating: 5,
                reviewText: 'Wrong product'
            })
        });
        expect(otherProdRes.status).toBe(200);
        const otherProdData = await otherProdRes.json();
        const otherProdRow = db.prepare('SELECT verified_purchase FROM reviews WHERE id = ?').get(otherProdData.reviewId);
        expect(otherProdRow.verified_purchase).toBe(0);

        // Matching paid order containing prod-1 -> verified_purchase = 1
        const validRes = await fetch(`${base}/api/products/prod-1/reviews`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                orderId: 'ORD-PAID-1',
                customerEmail: 'BUYER@example.com',
                customerName: 'Buyer',
                rating: 5,
                reviewText: 'Verified!'
            })
        });
        expect(validRes.status).toBe(200);
        const validData = await validRes.json();
        expect(validData.reviewId).toMatch(/^rvw-[0-9a-f]{12}$/);
        const validRow = db.prepare('SELECT verified_purchase FROM reviews WHERE id = ?').get(validData.reviewId);
        expect(validRow.verified_purchase).toBe(1);
    });

    it('validateCreateOrder rejects manual and cash payment methods, allows paystack', async () => {
        const baseOrder = {
            customerEmail: 'buyer@example.com',
            customerName: 'John Doe',
            customerPhone: '+15551234567',
            shippingAddress: {
                address: '123 Test St',
                city: 'New York',
                state: 'NY',
                zip: '10001'
            },
            shippingMethod: 'standard',
            shippingCost: 10,
            subtotal: 100,
            total: 110,
            items: [{ id: 'prod-1', name: 'Wave Hoodie', color: 'Black', size: 'L', price: 100, quantity: 1 }]
        };

        for (const method of ['manual', 'cash']) {
            const res = await fetch(`${base}/api/test-order-validation`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...baseOrder, paymentMethod: method })
            });
            expect(res.status).toBe(400);
        }

        const okRes = await fetch(`${base}/api/test-order-validation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...baseOrder, paymentMethod: 'paystack' })
        });
        expect(okRes.status).toBe(200);
    });

    it('POST /:id/waitlist validates email, checks product existence, and accepts valid requests', async () => {
        const badEmail = await fetch(`${base}/api/products/prod-1/waitlist`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'not-an-email', name: 'A', variantKey: 'Black-L' })
        });
        expect(badEmail.status).toBe(400);

        const missingProduct = await fetch(`${base}/api/products/does-not-exist/waitlist`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'waiter@example.com', name: 'Ada', variantKey: 'Black-L' })
        });
        expect(missingProduct.status).toBe(404);

        const valid = await fetch(`${base}/api/products/prod-1/waitlist`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'waiter@example.com', name: 'Ada', variantKey: 'Black-L' })
        });
        expect(valid.status).toBe(200);
        const rows = db.prepare('SELECT * FROM waitlist WHERE customer_email = ?').all('waiter@example.com');
        expect(rows).toHaveLength(1);
    });

    it('getValidCoupon counts active pending checkouts against usage_limit and frees expired ones', async () => {
        const { getValidCoupon } = await import('../../src/services/orderService.js');

        db.prepare(`
            INSERT INTO coupons (id, code, type, value, usage_limit, per_customer_limit, applicable_categories, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `).run('cpn-3uses', 'DROP3', 'percentage', 10, 3, 2, JSON.stringify(['tracksuits']));

        // Wrong category is rejected
        await expect(
            getValidCoupon('DROP3', 100000, 'u1@example.com', [{ id: 'p1', category: 'hoodies' }])
        ).rejects.toThrow(/does not apply/i);

        // Seed 3 active pending orders within the 10-minute checkout window
        for (let i = 1; i <= 3; i++) {
            db.prepare(
                `INSERT INTO orders (id, customer_email, payment_method, payment_status, items, created_at)
                 VALUES (?, ?, 'paystack', 'pending', '[]', datetime('now'))`
            ).run(`ORD-CPN-${i}`, `buyer${i}@example.com`);
            db.prepare(
                `INSERT INTO coupon_usage (coupon_id, order_id, customer_email, discount_amount)
                 VALUES (?, ?, ?, ?)`
            ).run('cpn-3uses', `ORD-CPN-${i}`, `buyer${i}@example.com`, 10000);
        }

        // 4th concurrent customer must be rejected while 3 pending orders are active
        await expect(
            getValidCoupon('DROP3', 100000, 'buyer4@example.com', [{ id: 'p1', category: 'tracksuits' }])
        ).rejects.toThrow(/usage limit has been reached/i);

        // Expire one abandoned pending order (> 10 min old) -> 4th customer can now claim the freed slot
        db.prepare(
            `UPDATE orders SET created_at = datetime('now', '-20 minutes') WHERE id = 'ORD-CPN-1'`
        ).run();

        const coupon = await getValidCoupon('DROP3', 100000, 'buyer4@example.com', [
            { id: 'p1', category: 'tracksuits' }
        ]);
        expect(coupon.code).toBe('DROP3');
    });

    it('escapeCsvCell neutralizes spreadsheet formula prefixes and quotes special characters', async () => {
        const { escapeCsvCell } = await import('../../src/routes/admin.js');

        expect(escapeCsvCell('=1+1')).toBe("'=1+1");
        expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
        expect(escapeCsvCell('-2+3')).toBe("'-2+3");
        expect(escapeCsvCell('@cmd')).toBe("'@cmd");
        expect(escapeCsvCell('Doe, "Jane"')).toBe('"Doe, ""Jane"""');
        expect(escapeCsvCell('Tunde Bakare')).toBe('Tunde Bakare');
    });

    it('hasValidImageSignature accepts real image headers and rejects spoofed non-images', async () => {
        const { hasValidImageSignature } = await import('../../src/middleware/upload.js');

        expect(hasValidImageSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true); // JPEG
        expect(hasValidImageSignature(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true); // PNG
        expect(hasValidImageSignature(Buffer.from('GIF89a'))).toBe(true); // GIF
        expect(hasValidImageSignature(Buffer.from('RIFF1234WEBP'))).toBe(true); // WebP
        expect(hasValidImageSignature(Buffer.from('0000ftypavif'))).toBe(true); // AVIF
        expect(hasValidImageSignature(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(false);
        expect(hasValidImageSignature(Buffer.from('<html><body>not an image</body></html>'))).toBe(false);
        expect(hasValidImageSignature(Buffer.from('plain text'))).toBe(false);
    });

    it('globalErrorHandler masks non-operational 500 error messages in production', async () => {
        const { globalErrorHandler, APIError } = await import('../../src/middleware/errorHandler.js');
        vi.stubEnv('NODE_ENV', 'production');
        try {
            const makeRes = () => {
                const res = { statusCode: null, payload: null };
                res.status = code => {
                    res.statusCode = code;
                    return res;
                };
                res.json = body => {
                    res.payload = body;
                    return res;
                };
                return res;
            };
            const req = { method: 'GET', path: '/api/test', ip: '127.0.0.1', headers: {} };

            const internalRes = makeRes();
            globalErrorHandler(new Error('SQLITE_ERROR: table secrets exposed'), req, internalRes, () => {});
            expect(internalRes.statusCode).toBe(500);
            expect(internalRes.payload.error).toBe('Internal server error');

            const opRes = makeRes();
            globalErrorHandler(new APIError('Invalid coupon code.', 400, 'INVALID_COUPON'), req, opRes, () => {});
            expect(opRes.statusCode).toBe(400);
            expect(opRes.payload.error).toBe('Invalid coupon code.');
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
