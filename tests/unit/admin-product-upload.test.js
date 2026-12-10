import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

function buildMultipart(fields = {}, files = []) {
    const boundary = `----LaVagueTestBoundary${Date.now()}`;
    const chunks = [];
    for (const [key, value] of Object.entries(fields)) {
        chunks.push(
            Buffer.from(
                `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
            )
        );
    }
    for (const file of files) {
        chunks.push(
            Buffer.from(
                `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
            )
        );
        chunks.push(Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content));
        chunks.push(Buffer.from('\r\n'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    return {
        body: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`
    };
}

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
    sendOrderConfirmation: vi.fn(async () => {}),
    sendOrderStatusUpdate: vi.fn(async () => {}),
    testEmailConfig: vi.fn(async () => ({})),
    previewEmail: vi.fn(() => ''),
    sendTestEmail: vi.fn(async () => {}),
    getEmailQueueStats: vi.fn(() => ({})),
    isEmailConfigured: () => false,
    getEmailConfig: () => ({}),
    sendReviewConfirmationEmail: vi.fn(async () => {}),
    sendNewReviewNotification: vi.fn(async () => {}),
    sendContactNotification: vi.fn(async () => {}),
    emailService: {}
}));
vi.mock('../../src/utils/audit.js', () => ({ logAudit: vi.fn(async () => {}) }));
vi.mock('../../src/services/cloudinary.js', () => ({
    uploadImage: vi.fn(async () => ({ secure_url: 'https://cdn.example.com/single.webp', public_id: 'single' })),
    uploadMultipleImages: vi.fn(async files =>
        files.map((_, idx) => ({
            secure_url: `https://cdn.example.com/upload-${idx + 1}.webp`,
            public_id: `upload-${idx + 1}`
        }))
    ),
    deleteImage: vi.fn(async () => {}),
    deleteMultipleImages: vi.fn(async () => {}),
    getPublicIdFromUrl: vi.fn(() => null)
}));

let db;
let server;
let base;
let productService;
let globalErrorHandler;
let adminCookie;

beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('ADMIN_PASSWORD', 'upload-test-password-123');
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
            compare_at_price INTEGER,
            description TEXT,
            features TEXT,
            images TEXT,
            colors TEXT,
            sizes TEXT,
            inventory TEXT,
            tags TEXT,
            badge TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
    `);

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const errorMod = await import('../../src/middleware/errorHandler.js');
    globalErrorHandler = errorMod.globalErrorHandler;
    const { ProductService } = await import('../../src/services/productService.js');
    productService = new ProductService(db, false);
    const adminRouterFactory = (await import('../../src/routes/admin.js')).default;

    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/admin', adminRouterFactory(productService, {}));
    app.use(errorMod.notFoundHandler);
    app.use(globalErrorHandler);

    server = app.listen(0);
    const { port } = server.address();
    base = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'upload-test-password-123' })
    });
    const setCookie = loginRes.headers.get('set-cookie') || '';
    const match = setCookie.match(/la_vague_admin_session=([a-f0-9]{64})/);
    adminCookie = match ? `la_vague_admin_session=${match[1]}` : '';
});

afterAll(() => {
    server?.close();
});

describe('Admin product multipart upload & error handling', () => {
    it('creates and updates a product via multipart FormData and normalizes null strings', async () => {
        const createPayload = buildMultipart(
            {
                name: 'Lagos Tracksuit',
                category: 'hoodies',
                price: '85000',
                compareAtPrice: 'null',
                badge: 'null',
                description: 'Heavyweight piped tracksuit',
                features: JSON.stringify(['450gsm cotton']),
                colors: JSON.stringify([{ name: 'Black', value: '#000000' }]),
                sizes: JSON.stringify(['M', 'L']),
                inventory: JSON.stringify({ 'Black-M': 5, 'Black-L': 3 }),
                tags: JSON.stringify(['drop'])
            },
            [
                {
                    field: 'images',
                    filename: 'tracksuit.jpg',
                    contentType: 'image/jpeg',
                    content: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
                }
            ]
        );

        const createRes = await fetch(`${base}/api/admin/products`, {
            method: 'POST',
            headers: {
                Cookie: adminCookie,
                'Content-Type': createPayload.contentType
            },
            body: createPayload.body
        });
        expect(createRes.status).toBe(201);
        const created = await createRes.json();
        expect(created.success).toBe(true);
        expect(created.product.slug).toBe('lagos-tracksuit');
        expect(created.product.badge).toBeNull();
        expect(created.product.compareAtPrice).toBeNull();
        expect(created.product.images).toHaveLength(1);
        expect(created.product.images[0].src).toBe('https://cdn.example.com/upload-1.webp');

        // Update product clearing badge & compareAtPrice with literal "null" strings
        const updatePayload = buildMultipart({
            name: 'Lagos Tracksuit',
            category: 'hoodies',
            price: '90000',
            compareAtPrice: 'null',
            badge: 'null',
            keepImages: JSON.stringify(['https://cdn.example.com/upload-1.webp'])
        });

        const updateRes = await fetch(`${base}/api/admin/products/${created.product.id}`, {
            method: 'PUT',
            headers: {
                Cookie: adminCookie,
                'Content-Type': updatePayload.contentType
            },
            body: updatePayload.body
        });
        expect(updateRes.status).toBe(200);
        const updated = await updateRes.json();
        expect(updated.product.price).toBe(90000);
        expect(updated.product.badge).toBeNull();
        expect(updated.product.compareAtPrice).toBeNull();
    });

    it('rejects unsupported file types with 400 instead of 500', async () => {
        const badPayload = buildMultipart(
            {
                name: 'Bad File Test',
                category: 'tees',
                price: '45000'
            },
            [
                {
                    field: 'images',
                    filename: 'spec.pdf',
                    contentType: 'application/pdf',
                    content: 'not-an-image'
                }
            ]
        );

        const res = await fetch(`${base}/api/admin/products`, {
            method: 'POST',
            headers: {
                Cookie: adminCookie,
                'Content-Type': badPayload.contentType
            },
            body: badPayload.body
        });
        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.success).toBe(false);
        expect(body.code).toBe('VALIDATION_ERROR');
    });

    it('falls back to a non-empty slug when name has only symbols', () => {
        expect(productService.generateSlug('!!!')).toBe('product');
        expect(productService.generateSlug('LA VAGUE Tee #1')).toBe('la-vague-tee-1');
    });

    it('maps MulterError size/count errors to HTTP 400 in globalErrorHandler', () => {
        const mockReq = { method: 'POST', path: '/api/admin/products', ip: '127.0.0.1', headers: {} };
        const status = vi.fn().mockReturnThis();
        const json = vi.fn();
        const mockRes = { status, json };

        const err = new Error('File too large');
        err.name = 'MulterError';
        err.code = 'LIMIT_FILE_SIZE';

        globalErrorHandler(err, mockReq, mockRes, () => {});
        expect(status).toHaveBeenCalledWith(400);
        expect(json).toHaveBeenCalledWith(
            expect.objectContaining({
                success: false,
                code: 'VALIDATION_ERROR',
                error: expect.stringContaining('10MB')
            })
        );
    });
});
