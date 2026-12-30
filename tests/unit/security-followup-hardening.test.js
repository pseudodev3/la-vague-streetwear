import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';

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

let db;
let server;
let base;
let createOrder;
let generateOrderEmail;
let generateOrderConfirmationEmail;
let generateOrderStatusEmail;

beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('PAYSTACK_SECRET_KEY', '');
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
            session_generation TEXT NOT NULL
        );
        CREATE TABLE products (
            id TEXT PRIMARY KEY,
            slug TEXT,
            name TEXT,
            category TEXT,
            price INTEGER,
            images TEXT,
            inventory TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE orders (
            id TEXT PRIMARY KEY,
            customer_name TEXT,
            customer_email TEXT NOT NULL,
            customer_phone TEXT,
            shipping_address TEXT,
            items TEXT NOT NULL,
            subtotal INTEGER DEFAULT 0,
            shipping_cost INTEGER DEFAULT 0,
            discount INTEGER DEFAULT 0,
            total INTEGER DEFAULT 0,
            payment_method TEXT DEFAULT 'paystack',
            payment_status TEXT DEFAULT 'pending',
            order_status TEXT DEFAULT 'pending',
            notes TEXT,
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
    `);

    const { ADMIN_SESSION_GENERATION } = await import('../../src/config/adminSession.js');
    db.prepare(
        "INSERT INTO admin_sessions (session_key, expires_at, session_generation) VALUES (?, datetime('now', '+1 hour'), ?)"
    ).run('c'.repeat(64), ADMIN_SESSION_GENERATION);
    db.prepare(
        `INSERT INTO orders (id, customer_name, customer_email, shipping_address, items, subtotal, shipping_cost, total, payment_status, order_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', 'processing')`
    ).run(
        'LV-CACHE01',
        'Ada Lovelace',
        'ada@example.com',
        JSON.stringify({ address: '10 Bode Thomas', city: 'Lagos', state: 'LA' }),
        JSON.stringify([{ id: 'prod-img', name: 'Wave Tee', quantity: 1, price: 35000 }]),
        35000,
        3500,
        38500
    );

    const [
        { csrfProtection, csrfToken },
        { default: adminRoutes },
        { default: orderRoutes },
        { globalErrorHandler, notFoundHandler },
        orderServiceMod,
        emailTemplateMod
    ] = await Promise.all([
        import('../../src/middleware/csrf.js'),
        import('../../src/routes/admin.js'),
        import('../../src/routes/orders.js'),
        import('../../src/middleware/errorHandler.js'),
        import('../../src/services/orderService.js'),
        import('../../email-templates/order-email-template.js')
    ]);

    createOrder = orderServiceMod.createOrder;
    generateOrderEmail = emailTemplateMod.generateOrderEmail;
    generateOrderConfirmationEmail = emailTemplateMod.generateOrderConfirmationEmail;
    generateOrderStatusEmail = emailTemplateMod.generateOrderStatusEmail;

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.get('/api/csrf-token', csrfToken, (req, res) => {
        res.setHeader('Cache-Control', 'no-store, private');
        res.json({ success: true, csrfToken: req.csrfToken });
    });
    app.post('/api/csrf-probe', csrfProtection, (req, res) => {
        res.json({ success: true, nextToken: req.csrfToken });
    });
    app.use('/api/admin', adminRoutes({}, {}));
    app.use('/api/orders', orderRoutes({}, {}));
    app.use(notFoundHandler);
    app.use(globalErrorHandler);

    await new Promise(resolve => {
        server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
    vi.unstubAllEnvs();
    if (server) {
        await new Promise(resolve => server.close(resolve));
    }
});

describe('Security hardening follow-up (items 1-3)', () => {
    describe('1. Private non-cacheable headers on admin and order lookup endpoints', () => {
        it('sets Cache-Control and Netlify-CDN-Cache-Control to private, no-store on /api/admin/*', async () => {
            const unauthSession = await fetch(`${base}/api/admin/session`);
            expect(unauthSession.status).toBe(401);
            expect(unauthSession.headers.get('cache-control')).toBe('private, no-store');
            expect(unauthSession.headers.get('netlify-cdn-cache-control')).toBe('private, no-store');

            const authSession = await fetch(`${base}/api/admin/session`, {
                headers: { cookie: `la_vague_admin_session=${'c'.repeat(64)}` }
            });
            expect(authSession.status).toBe(200);
            expect(authSession.headers.get('cache-control')).toBe('private, no-store');
            expect(authSession.headers.get('netlify-cdn-cache-control')).toBe('private, no-store');

            const authOrders = await fetch(`${base}/api/admin/orders`, {
                headers: { cookie: `la_vague_admin_session=${'c'.repeat(64)}` }
            });
            expect(authOrders.status).toBe(200);
            expect(authOrders.headers.get('cache-control')).toBe('private, no-store');
            expect(authOrders.headers.get('netlify-cdn-cache-control')).toBe('private, no-store');
        });

        it('sets Cache-Control and Netlify-CDN-Cache-Control to private, no-store on POST /api/orders/lookup', async () => {
            const res = await fetch(`${base}/api/orders/lookup`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId: 'LV-CACHE01', email: 'ada@example.com' })
            });
            expect(res.status).toBe(200);
            expect(res.headers.get('cache-control')).toBe('private, no-store');
            expect(res.headers.get('netlify-cdn-cache-control')).toBe('private, no-store');
        });
    });

    describe('2. Email template HTML escaping and DB-trusted product images', () => {
        it('escapes HTML payloads across all customer and order fields and blocks unsafe image URLs', () => {
            const xssOrder = {
                id: 'LV-XSS"<script>alert(1)</script>\r\nBcc: evil@example.com',
                customer_name: '<b>Mallory</b><img src=x onerror=alert(1)>',
                created_at: '2026-12-30T10:00:00Z',
                subtotal: 45000,
                shipping_cost: 3500,
                discount: 5000,
                total: 43500,
                items: [
                    {
                        name: 'Wave Hoodie <script>evil()</script>',
                        color: 'Red"><svg onload=alert(1)>',
                        size: 'L<img src=x>',
                        quantity: 1,
                        price: 45000,
                        image: 'javascript:alert(1)'
                    },
                    {
                        name: 'Trusted Tee',
                        color: 'Black',
                        size: 'M',
                        quantity: 2,
                        price: 20000,
                        image: 'https://res.cloudinary.com/demo/image/upload/v1/tee.jpg'
                    },
                    {
                        name: 'Local Asset',
                        color: 'White',
                        size: 'S',
                        quantity: 1,
                        price: 15000,
                        image: './assets/hoodie.jpg'
                    }
                ],
                shipping_address: {
                    fullName: '<em>Ada</em>',
                    address: '12 <b>Street</b>',
                    city: 'Lagos<script>',
                    state: 'LA">',
                    deliveryZoneLabel: 'Island <img src=x>',
                    deliveryEta: '1-2 days <script>'
                }
            };

            const { subject, html } = generateOrderConfirmationEmail(xssOrder);
            expect(subject).not.toMatch(/[\r\n]/);
            expect(html).not.toContain('<script>');
            expect(html).not.toContain('<svg onload');
            expect(html).not.toContain('<img src=x');
            expect(html).not.toContain('javascript:alert');
            expect(html).toContain('&lt;b&gt;Mallory&lt;/b&gt;&lt;img src=x onerror=alert(1)&gt;');
            expect(html).toContain('&lt;em&gt;Ada&lt;/em&gt;');
            expect(html).toContain('src="https://la-vague.store/la-vague-red-wordmark.png"');
            expect(html).toContain('src="https://res.cloudinary.com/demo/image/upload/v1/tee.jpg"');
            expect(html).toContain('src="https://la-vague.store/assets/hoodie.jpg"');
            expect(html).toContain('track-order.html?orderId=LV-XSS');
            expect(html).not.toContain('?orderId=LV-XSS"<script>');

            const statusMail = generateOrderStatusEmail(xssOrder, 'shipped<script>x</script>');
            expect(statusMail.html).not.toContain('<script>x</script>');
            expect(statusMail.html).toContain('&lt;script&gt;x&lt;/script&gt;');

            const validDefault = generateOrderEmail(
                {
                    id: 'LV-CLEAN',
                    customer_name: 'Tunde',
                    items: [{ name: 'Hoodie', price: 50000, quantity: 1, color: 'Black', size: 'L', image: '' }],
                    subtotal: 50000,
                    shipping_cost: 0,
                    total: 50000
                },
                'pending'
            );
            expect(validDefault.subject).toBe('Order Confirmed - LV-CLEAN');
            expect(validDefault.html).toContain('Hi Tunde, your order has been received');
        });

        it('rejects spoofed client item.image and only persists trusted DB product images', async () => {
            const productRecord = {
                id: 'prod-trusted',
                name: 'Classic Hoodie',
                category: 'hoodies',
                price: 50000,
                images: [
                    { src: 'https://res.cloudinary.com/la-vague/image/upload/hoodie-black.jpg', alt: 'Black' },
                    { src: 'https://res.cloudinary.com/la-vague/image/upload/hoodie-red.jpg', alt: 'Red' }
                ]
            };
            const productService = { getById: vi.fn(async () => productRecord) };
            const inventoryService = {
                reserveItems: vi.fn(async () => {}),
                confirmReservation: vi.fn(async () => {}),
                cancelReservation: vi.fn(async () => {})
            };

            const spoofedOrder = await createOrder(
                {
                    customerName: 'Tunde',
                    customerEmail: 'tunde@example.com',
                    customerPhone: '08012345678',
                    shippingAddress: {
                        address: '12 Allen Ave',
                        city: 'Ikeja',
                        state: 'LA',
                        deliveryZone: 'lagos_central_mainland'
                    },
                    items: [
                        {
                            id: 'prod-trusted',
                            quantity: 1,
                            color: 'Black',
                            size: 'L',
                            image: 'https://attacker.example/tracker.png'
                        }
                    ],
                    total: 54500,
                    paymentMethod: 'manual'
                },
                productService,
                inventoryService
            );

            const savedSpoofed = db.prepare('SELECT items FROM orders WHERE id = ?').get(spoofedOrder.orderId);
            const parsedSpoofedItems = JSON.parse(savedSpoofed.items);
            expect(parsedSpoofedItems[0].image).toBe(
                'https://res.cloudinary.com/la-vague/image/upload/hoodie-black.jpg'
            );

            const colorVariantOrder = await createOrder(
                {
                    customerName: 'Tunde',
                    customerEmail: 'tunde@example.com',
                    customerPhone: '08012345678',
                    shippingAddress: {
                        address: '12 Allen Ave',
                        city: 'Ikeja',
                        state: 'LA',
                        deliveryZone: 'lagos_central_mainland'
                    },
                    items: [
                        {
                            id: 'prod-trusted',
                            quantity: 1,
                            color: 'Red',
                            size: 'L',
                            image: 'https://res.cloudinary.com/la-vague/image/upload/hoodie-red.jpg'
                        }
                    ],
                    total: 54500,
                    paymentMethod: 'manual'
                },
                productService,
                inventoryService
            );

            const savedVariant = db.prepare('SELECT items FROM orders WHERE id = ?').get(colorVariantOrder.orderId);
            const parsedVariantItems = JSON.parse(savedVariant.items);
            expect(parsedVariantItems[0].image).toBe('https://res.cloudinary.com/la-vague/image/upload/hoodie-red.jpg');
        });
    });

    describe('3. Strict double-submit CSRF protection without cookie-less fallback', () => {
        it('rejects mutating requests missing csrf_token cookie even from trusted storefront Origin', async () => {
            const fakeToken = 'a'.repeat(64);
            const res = await fetch(`${base}/api/csrf-probe`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Origin: 'https://la-vague.store',
                    'X-CSRF-Token': fakeToken
                },
                body: JSON.stringify({})
            });
            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.code).toBe('CSRF_MISSING');
        });

        it('rejects mismatched cookie and header tokens with CSRF_INVALID', async () => {
            const res = await fetch(`${base}/api/csrf-probe`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    cookie: `csrf_token=${'a'.repeat(64)}`,
                    'X-CSRF-Token': 'b'.repeat(64)
                },
                body: JSON.stringify({})
            });
            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.code).toBe('CSRF_INVALID');
        });

        it('accepts matching double-submit cookie + header and rotates the token', async () => {
            const tokenRes = await fetch(`${base}/api/csrf-token`);
            expect(tokenRes.status).toBe(200);
            const { csrfToken: initialToken } = await tokenRes.json();
            const setCookie = tokenRes.headers.get('set-cookie') || '';
            expect(setCookie).toContain(`csrf_token=${initialToken}`);

            const postRes = await fetch(`${base}/api/csrf-probe`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    cookie: `csrf_token=${initialToken}`,
                    'X-CSRF-Token': initialToken
                },
                body: JSON.stringify({})
            });
            expect(postRes.status).toBe(200);
            const postBody = await postRes.json();
            expect(postBody.nextToken).toMatch(/^[a-f0-9]{64}$/);
            expect(postBody.nextToken).not.toBe(initialToken);

            const rotatedSetCookie = postRes.headers.get('set-cookie') || '';
            expect(rotatedSetCookie).toContain(`csrf_token=${postBody.nextToken}`);

            // Reusing old token against rotated cookie fails
            const replayRes = await fetch(`${base}/api/csrf-probe`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    cookie: `csrf_token=${postBody.nextToken}`,
                    'X-CSRF-Token': initialToken
                },
                body: JSON.stringify({})
            });
            expect(replayRes.status).toBe(403);
            expect((await replayRes.json()).code).toBe('CSRF_INVALID');

            // Follow-up request with rotated cookie + header succeeds
            const nextRes = await fetch(`${base}/api/csrf-probe`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    cookie: `csrf_token=${postBody.nextToken}`,
                    'X-CSRF-Token': postBody.nextToken
                },
                body: JSON.stringify({})
            });
            expect(nextRes.status).toBe(200);
        });
    });

    describe('5. Public API docs removal and strict CSP hygiene', () => {
        it('removes public /api-docs, /openapi.yaml, and the unpkg.com CSP relaxation', () => {
            const root = process.cwd();
            expect(fs.existsSync(path.join(root, 'api-docs.html'))).toBe(false);
            expect(fs.existsSync(path.join(root, 'src/scripts/api-docs.js'))).toBe(false);
            expect(fs.existsSync(path.join(root, 'src/styles/api-docs-styles.css'))).toBe(false);
            expect(fs.existsSync(path.join(root, 'public/openapi.yaml'))).toBe(false);
            expect(fs.existsSync(path.join(root, 'docs/openapi.yaml'))).toBe(true);

            const viteConfig = fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8');
            expect(viteConfig).not.toContain('api-docs.html');

            const netlifyToml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
            expect(netlifyToml).not.toContain('/api-docs*');
            expect(netlifyToml).not.toContain('unpkg.com');
        });
    });

    describe('6. Explicit allowlist on POST /api/admin/settings', () => {
        const sessionCookie = `la_vague_admin_session=${'c'.repeat(64)}`;

        async function postSettings(settings) {
            const csrf = 'd'.repeat(64);
            return fetch(`${base}/api/admin/settings`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    cookie: `${sessionCookie}; csrf_token=${csrf}`,
                    'X-CSRF-Token': csrf
                },
                body: JSON.stringify({ settings })
            });
        }

        it('rejects disallowed internal and arbitrary keys without modifying the settings table', async () => {
            db.exec('DELETE FROM settings;');
            db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('storeName', 'LA VAGUE');

            for (const badPayload of [
                { storeName: 'Tampered', admin_password_hash: '{"salt":"x","hash":"y"}' },
                { prelaunch_password_hash: '{"salt":"x","hash":"y"}' },
                { prelaunch_password_version: '999' },
                { storeName: 'Tampered', unexpectedCustomKey: 'hello' },
                { storeName: { nested: 'object' } }
            ]) {
                const res = await postSettings(badPayload);
                expect(res.status).toBe(400);
                const body = await res.json();
                expect(body.code).toBe('VALIDATION_ERROR');
            }

            const rows = db.prepare('SELECT key, value FROM settings').all();
            expect(rows).toEqual([{ key: 'storeName', value: 'LA VAGUE' }]);
        });

        it('accepts all supported Admin Settings keys and ignores read-only prelaunchPasswordConfigured', async () => {
            db.exec('DELETE FROM settings;');
            const futureEnd = new Date(Date.now() + 3600 * 1000).toISOString();

            const res = await postSettings({
                storeName: 'LA VAGUE',
                supportEmail: 'lavaguewears@gmail.com',
                freeShippingEnabled: 'true',
                freeShippingThreshold: '150000',
                freeShippingStartsAt: '',
                freeShippingEndsAt: futureEnd,
                shippingRates: {
                    interstate: 5000,
                    lagos_core_island: 3500,
                    lagos_outer_island: 5000,
                    lagos_central_mainland: 4500,
                    lagos_outer_mainland: 6000,
                    lagos_far_outskirts: 8000
                },
                notifyNewOrderEmail: 'true',
                notifyLowStockEmail: 'false',
                announcementEnabled: 'true',
                announcementMessage: 'Drop 002 is live',
                announcementStartsAt: '',
                announcementEndsAt: futureEnd,
                launchCountdownEnabled: 'false',
                launchCountdownTitle: 'DROP 002',
                launchCountdownTarget: futureEnd,
                prelaunchLockEnabled: 'false',
                prelaunchTitle: 'COMING SOON',
                prelaunchTarget: futureEnd,
                prelaunchPassword: 'secret-preview-pass',
                prelaunchPasswordConfigured: 'true'
            });

            expect(res.status).toBe(200);
            const savedMap = Object.fromEntries(
                db
                    .prepare('SELECT key, value FROM settings')
                    .all()
                    .map(r => [r.key, r.value])
            );
            expect(savedMap.storeName).toBe('LA VAGUE');
            expect(savedMap.notifyLowStockEmail).toBe('false');
            expect(savedMap.prelaunch_password_hash).toBeTruthy();
            expect(savedMap.prelaunchPassword).toBeUndefined();
            expect(savedMap.prelaunchPasswordConfigured).toBeUndefined();
        });
    });
});
