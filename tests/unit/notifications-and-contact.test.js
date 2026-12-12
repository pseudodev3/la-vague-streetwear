import fs from 'fs';
import path from 'path';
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
    generateCSRFToken: () => 'test-csrf'
}));

let db;
let server;
let baseUrl;
let emailService;
let notifyOrderPaid;
let brevoPayloads = [];
let realFetch;

beforeAll(async () => {
    realFetch = globalThis.fetch;
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('EMAIL_TEST_MODE', 'false');
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('BREVO_API_KEY', 'test-brevo-key');
    vi.stubEnv('EMAIL_FROM', 'orders@la-vague.store');
    vi.stubEnv('ADMIN_EMAIL', '');

    // Intercept Brevo API calls while passing local test HTTP calls straight through
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url, options = {}) => {
            if (String(url).startsWith('https://api.brevo.com/v3/smtp/email')) {
                brevoPayloads.push(JSON.parse(options.body));
                return {
                    ok: true,
                    status: 201,
                    json: async () => ({ messageId: '<test-msg@brevo>' })
                };
            }
            return realFetch(url, options);
        })
    );

    ({ db } = await import('../../src/config/db.js'));
    db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS products (
            id TEXT PRIMARY KEY,
            name TEXT,
            inventory TEXT
        );
    `);

    emailService = await import('../../email-templates/email-service.js');
    ({ notifyOrderPaid } = await import('../../src/services/paymentService.js'));

    const express = (await import('express')).default;
    const configRouter = (await import('../../src/routes/config.js')).default;
    const { globalErrorHandler } = await import('../../src/middleware/errorHandler.js');

    const app = express();
    app.use(express.json());
    app.use('/api/config', configRouter);
    app.use(globalErrorHandler);

    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
    brevoPayloads = [];
    db.exec('DELETE FROM settings; DELETE FROM products;');
    vi.stubEnv('EMAIL_TEST_MODE', 'false');
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('BREVO_API_KEY', 'test-brevo-key');
    vi.stubEnv('ADMIN_EMAIL', '');
});

afterAll(() => {
    server?.close();
    db?.close();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

async function flushQueue() {
    await new Promise(resolve => setTimeout(resolve, 40));
}

describe('official support email & recipient resolution', () => {
    it('defaults to lavaguewears@gmail.com and ignores legacy support@la-vague.store', () => {
        expect(emailService.DEFAULT_SUPPORT_EMAIL).toBe('lavaguewears@gmail.com');
        expect(emailService.resolveAdminRecipient('')).toBe('lavaguewears@gmail.com');
        expect(emailService.resolveAdminRecipient('support@la-vague.store')).toBe('lavaguewears@gmail.com');
        expect(emailService.resolveAdminRecipient('custom@la-vague.store')).toBe('custom@la-vague.store');
    });

    it('replaces legacy support@la-vague.store across public pages and specs', () => {
        const root = process.cwd();
        const files = [
            'contact.html',
            'faq.html',
            'privacy-policy.html',
            'refund-policy.html',
            'returns.html',
            'terms-of-service.html',
            'src/routes/gdpr.js',
            'public/openapi.yaml'
        ];
        for (const rel of files) {
            const content = fs.readFileSync(path.join(root, rel), 'utf8');
            expect(content, `${rel} should not contain support@la-vague.store`).not.toContain('support@la-vague.store');
            expect(content, `${rel} should contain lavaguewears@gmail.com`).toContain('lavaguewears@gmail.com');
        }
    });

    it('removes dead .shipping-option rules from storefront-system.css', () => {
        const css = fs.readFileSync(path.join(process.cwd(), 'src/styles/storefront-system.css'), 'utf8');
        expect(css).not.toContain('.shipping-option');
    });

    it('displays the official WhatsApp number on contact.html', () => {
        const html = fs.readFileSync(path.join(process.cwd(), 'contact.html'), 'utf8');
        expect(html).toContain('https://wa.me/2348100864527');
        expect(html).toContain('+234 810 086 4527');
    });
});

describe('contact form delivery (POST /api/config/contact)', () => {
    it('delivers customer message to lavaguewears@gmail.com with replyTo and escaped HTML', async () => {
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('supportEmail', 'lavaguewears@gmail.com');

        const res = await realFetch(`${baseUrl}/api/config/contact`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: 'Ada <script>alert(1)</script>',
                email: 'ada.buyer@gmail.com',
                phone: '+234 801 234 5678',
                orderNumber: 'LV-ABCD1234',
                subject: 'Order Inquiry',
                message: 'Hello team, when will my Lagos delivery arrive?'
            })
        });

        const data = await res.json();
        await flushQueue();

        expect(res.status).toBe(200);
        expect(data.success).toBe(true);
        expect(brevoPayloads).toHaveLength(1);
        expect(brevoPayloads[0].to).toEqual([{ email: 'lavaguewears@gmail.com' }]);
        expect(brevoPayloads[0].replyTo).toEqual({ email: 'ada.buyer@gmail.com' });
        expect(brevoPayloads[0].subject).toContain('Order Inquiry');
        expect(brevoPayloads[0].subject).toContain('LV-ABCD1234');
        expect(brevoPayloads[0].htmlContent).toContain('&lt;script&gt;');
        expect(brevoPayloads[0].htmlContent).toContain('+234 801 234 5678');
    });

    it('rejects messages shorter than 10 characters with 400', async () => {
        const res = await realFetch(`${baseUrl}/api/config/contact`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: 'Ada',
                email: 'ada@gmail.com',
                subject: 'Other',
                message: 'Too short'
            })
        });

        expect(res.status).toBe(400);
        expect(brevoPayloads).toHaveLength(0);
    });

    it('returns 503 with direct email fallback when email transport is unconfigured', async () => {
        vi.stubEnv('BREVO_API_KEY', '');
        vi.stubEnv('SMTP_HOST', '');
        vi.stubEnv('SMTP_USER', '');
        vi.stubEnv('SMTP_PASS', '');

        const res = await realFetch(`${baseUrl}/api/config/contact`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: 'Ada Buyer',
                email: 'ada@gmail.com',
                subject: 'Sizing Question',
                message: 'Does the red embroidered shorts fit true to size?'
            })
        });

        const data = await res.json();
        expect(res.status).toBe(503);
        expect(data.success).toBe(false);
        expect(data.error).toContain('lavaguewears@gmail.com');
    });
});

describe('paid order admin notifications (new order + low stock)', () => {
    const sampleOrder = {
        id: 'LV-TEST0001',
        customer_name: 'Tunde Adeyemi',
        customer_email: 'tunde@gmail.com',
        customer_phone: '+2348099998888',
        subtotal: 45000,
        shipping_cost: 3500,
        discount_amount: 0,
        total: 48500,
        shipping_address: {
            fullName: 'Tunde Adeyemi',
            address: '14 Admiralty Way',
            city: 'Lekki',
            state: 'LA',
            country: 'NG',
            deliveryZone: 'lagos_core_island',
            deliveryZoneLabel: 'Lagos Core Island',
            deliveryEta: '3-5 business days'
        },
        items: [{ id: 'prod-1', name: 'Red Script Shorts', color: 'Red', size: 'L', quantity: 1, price: 45000 }]
    };

    it('sends customer confirmation, admin new-order alert, and low-stock alert when stock <= 5', async () => {
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('supportEmail', 'lavaguewears@gmail.com');
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('notifyNewOrderEmail', 'true');
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('notifyLowStockEmail', 'true');

        const mockInventory = {
            getStock: vi.fn(async () => ({ available: 2, reserved: 0, total: 2 }))
        };

        const outcome = await notifyOrderPaid(sampleOrder, mockInventory);
        await flushQueue();

        expect(outcome.customerConfirmation.success).toBe(true);
        expect(outcome.adminNewOrder.success).toBe(true);
        expect(outcome.adminNewOrder.to).toBe('lavaguewears@gmail.com');
        expect(outcome.lowStockAlert.success).toBe(true);
        expect(outcome.lowStockAlert.items).toHaveLength(1);
        expect(outcome.lowStockAlert.items[0].remaining).toBe(2);

        expect(brevoPayloads).toHaveLength(3);
        const subjects = brevoPayloads.map(p => p.subject);
        expect(subjects.some(s => s.includes('New Order LV-TEST0001'))).toBe(true);
        expect(subjects.some(s => s.includes('Low Stock Alert'))).toBe(true);
    });

    it('skips low-stock alert when purchased variant still has > 5 units in stock', async () => {
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('notifyNewOrderEmail', 'true');
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('notifyLowStockEmail', 'true');

        const mockInventory = {
            getStock: vi.fn(async () => ({ available: 12, reserved: 0, total: 12 }))
        };

        const outcome = await notifyOrderPaid(sampleOrder, mockInventory);
        await flushQueue();

        expect(outcome.adminNewOrder.success).toBe(true);
        expect(outcome.lowStockAlert.skipped).toBe(true);
        expect(outcome.lowStockAlert.reason).toBe('stock_above_threshold');
        expect(brevoPayloads).toHaveLength(2);
    });

    it('respects admin settings toggles when both notifications are turned off', async () => {
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('notifyNewOrderEmail', 'false');
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('notifyLowStockEmail', 'false');

        const mockInventory = {
            getStock: vi.fn(async () => ({ available: 0, reserved: 0, total: 0 }))
        };

        const outcome = await notifyOrderPaid(sampleOrder, mockInventory);
        await flushQueue();

        expect(outcome.customerConfirmation.success).toBe(true);
        expect(outcome.adminNewOrder.skipped).toBe(true);
        expect(outcome.adminNewOrder.reason).toBe('disabled_in_settings');
        expect(outcome.lowStockAlert.skipped).toBe(true);
        expect(outcome.lowStockAlert.reason).toBe('disabled_in_settings');
        expect(mockInventory.getStock).not.toHaveBeenCalled();
        expect(brevoPayloads).toHaveLength(1);
        expect(brevoPayloads[0].to).toEqual([{ email: 'tunde@gmail.com' }]);
    });
});
