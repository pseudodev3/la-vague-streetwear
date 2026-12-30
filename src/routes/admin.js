import express from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { asyncHandler, APIError } from '../middleware/errorHandler.js';
import { verifyAdminSession, setAdminSessionCookie, clearAdminSessionCookie } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { query, USE_POSTGRES } from '../config/db.js';
import { logAudit } from '../utils/audit.js';
import { cacheService } from '../utils/cache.js';
import { normalizeShippingRates, validateShippingRatesPayload } from '../utils/shippingZones.js';
import {
    validateUpdateOrderStatus,
    validateAdminLogin,
    validateAdminPasswordChange
} from '../middleware/validation.js';
import { upload, validateUploadedImages } from '../middleware/upload.js';
import {
    campaignKeys,
    freeShippingKeys,
    validateAnnouncementSettings,
    validateFreeShippingSettings
} from '../utils/announcements.js';
import {
    sendOrderConfirmation,
    sendOrderStatusUpdate,
    previewEmail,
    testEmailConfig,
    getEmailQueueStats,
    getEmailConfig,
    sendReviewConfirmationEmail,
    sendNewReviewNotification,
    isEmailConfigured,
    sendTestEmail
} from '../../email-templates/index.js';

const router = express.Router();

// Never allow browsers, shared proxies, or edge CDNs to cache authenticated admin responses.
router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Netlify-CDN-Cache-Control', 'private, no-store');
    next();
});

// Cookie-authenticated admin mutations use the same double-submit CSRF protection as checkout.
router.use(csrfProtection);

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    skipSuccessfulRequests: true,
    message: { success: false, error: 'Too many login attempts.', code: 'RATE_LIMIT' }
});

const ALLOWED_REVIEW_STATUSES = new Set(['pending', 'approved', 'rejected']);

const ALLOWED_ADMIN_SETTING_KEYS = new Set([
    'storeName',
    'supportEmail',
    'shippingRates',
    'standardShippingRate',
    'notifyNewOrderEmail',
    'notifyLowStockEmail',
    'launchCountdownEnabled',
    'launchCountdownTitle',
    'launchCountdownTarget',
    'prelaunchLockEnabled',
    'prelaunchTitle',
    'prelaunchTarget',
    ...campaignKeys,
    ...freeShippingKeys
]);
const IGNORED_READONLY_SETTING_KEYS = new Set(['prelaunchPasswordConfigured']);

function clampInt(raw, fallback, min, max) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
}

export function escapeCsvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) {
        text = `'${text}`;
    }
    if (/[",\r\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
}

const safeParseJSON = (str, defaultValue = null) => {
    if (!str || str === 'null' || str === 'undefined') return defaultValue;
    if (typeof str === 'object') return str;
    try {
        return JSON.parse(str);
    } catch (e) {
        return defaultValue;
    }
};

const EMAIL_ENABLED = process.env.EMAIL_TEST_MODE !== 'true' && isEmailConfigured();
const EMAIL_TEST_MODE = process.env.EMAIL_TEST_MODE === 'true';

async function sendOrderEmailSafely(order, type = 'confirmation', status = null) {
    if (EMAIL_TEST_MODE) {
        console.log('[EMAIL TEST MODE] Would send email:', {
            to: order.customer_email || order.customerEmail,
            type,
            status,
            orderId: order.id
        });
        return { success: true, testMode: true };
    }
    if (!EMAIL_ENABLED) return { success: false, reason: 'email_not_configured' };
    try {
        if (type === 'confirmation') await sendOrderConfirmation(order);
        else if (type === 'status_update') await sendOrderStatusUpdate(order, status);
        return { success: true };
    } catch (error) {
        console.error('[EMAIL] Failed to send:', error.message);
        return { success: false, error: error.message };
    }
}

async function getStoredAdminPasswordRecord() {
    const result = await query('SELECT value FROM settings WHERE key = $1', ['admin_password_hash']);
    const raw = result.rows[0]?.value;
    if (!raw) return null;
    const parsed = safeParseJSON(raw, null);
    if (!parsed || typeof parsed.salt !== 'string' || typeof parsed.hash !== 'string') return null;
    return parsed;
}

async function verifyAdminPassword(candidatePassword) {
    const stored = await getStoredAdminPasswordRecord();
    if (stored) {
        const expected = Buffer.from(stored.hash, 'hex');
        const derived = crypto.scryptSync(candidatePassword, stored.salt, 64);
        if (expected.length !== derived.length) return false;
        return crypto.timingSafeEqual(derived, expected);
    }

    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword) {
        console.error('[AUTH] ADMIN_PASSWORD environment variable is not set');
        throw new APIError('Server configuration error', 500, 'CONFIG_ERROR');
    }

    const passwordHash = crypto.createHash('sha256').update(candidatePassword).digest();
    const adminHash = crypto.createHash('sha256').update(adminPassword).digest();
    return crypto.timingSafeEqual(passwordHash, adminHash);
}

export default function (productService, inventoryService, paymentService = null) {
    // Admin login
    router.post(
        '/login',
        authLimiter,
        validateAdminLogin,
        asyncHandler(async (req, res) => {
            const { password } = req.body;
            const isValid = await verifyAdminPassword(password);

            if (!isValid) {
                // Add a small random delay to further mitigate timing attacks
                await new Promise(resolve => setTimeout(resolve, Math.random() * 100));
                throw new APIError('Invalid credentials', 401, 'AUTH_ERROR');
            }

            const token = crypto.randomBytes(32).toString('hex');
            const expiresAt = new Date();
            expiresAt.setHours(expiresAt.getHours() + 24);

            if (USE_POSTGRES) {
                await query('INSERT INTO admin_sessions (session_key, expires_at) VALUES ($1, $2)', [token, expiresAt]);
            } else {
                await query('INSERT INTO admin_sessions (session_key, expires_at) VALUES (?, ?)', [
                    token,
                    expiresAt.toISOString()
                ]);
            }

            setAdminSessionCookie(res, token);
            res.json({ success: true });
        })
    );

    // Session state
    router.get(
        '/session',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const stored = await getStoredAdminPasswordRecord();
            res.json({
                success: true,
                authenticated: true,
                customPasswordConfigured: Boolean(stored)
            });
        })
    );

    // Change admin password (handover / owner credential rotation)
    router.post(
        '/change-password',
        verifyAdminSession,
        authLimiter,
        validateAdminPasswordChange,
        asyncHandler(async (req, res) => {
            const { currentPassword, newPassword } = req.body;
            const isValid = await verifyAdminPassword(currentPassword);
            if (!isValid) {
                await new Promise(resolve => setTimeout(resolve, Math.random() * 100));
                throw new APIError('Current password is incorrect', 401, 'AUTH_ERROR');
            }

            const salt = crypto.randomBytes(16).toString('hex');
            const hash = crypto.scryptSync(newPassword, salt, 64).toString('hex');
            const payload = JSON.stringify({
                salt,
                hash,
                updatedAt: new Date().toISOString()
            });

            if (USE_POSTGRES) {
                await query(
                    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP',
                    ['admin_password_hash', payload]
                );
                await query('DELETE FROM admin_sessions WHERE session_key != $1', [req.adminSessionKey]);
            } else {
                await query("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))", [
                    'admin_password_hash',
                    payload
                ]);
                await query('DELETE FROM admin_sessions WHERE session_key != ?', [req.adminSessionKey]);
            }

            await logAudit('ADMIN_PASSWORD_CHANGED', 'settings', 'admin_password_hash', null, { rotated: true }, req);
            res.json({ success: true, message: 'Admin password updated. Other sessions have been signed out.' });
        })
    );

    // Logout
    router.post(
        '/logout',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            if (USE_POSTGRES) {
                await query('DELETE FROM admin_sessions WHERE session_key = $1', [req.adminSessionKey]);
            } else {
                await query('DELETE FROM admin_sessions WHERE session_key = ?', [req.adminSessionKey]);
            }
            clearAdminSessionCookie(res);
            res.json({ success: true });
        })
    );

    // Orders
    router.get(
        '/orders',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const paymentFilter = String(req.query.payment || 'all').toLowerCase();
            let sql = 'SELECT * FROM orders';
            if (paymentFilter === 'paid') {
                sql += " WHERE payment_status IN ('paid', 'refunded')";
            } else if (paymentFilter === 'unpaid') {
                sql += " WHERE COALESCE(payment_status, 'pending') NOT IN ('paid', 'refunded')";
            }
            sql += ' ORDER BY created_at DESC';

            const result = await query(sql);
            const orders = result.rows.map(o => ({
                ...o,
                shippingAddress: safeParseJSON(o.shipping_address, {}),
                items: safeParseJSON(o.items, [])
            }));
            res.json({ success: true, orders });
        })
    );

    router.post(
        '/orders/:id/status',
        verifyAdminSession,
        validateUpdateOrderStatus,
        asyncHandler(async (req, res) => {
            const { status } = req.body;
            const { id } = req.params;

            const orderResult = await query('SELECT * FROM orders WHERE id = $1', [id]);
            if (orderResult.rows.length === 0) throw new APIError('Order not found', 404);
            const order = orderResult.rows[0];
            const oldStatus = order.order_status;
            const isPaidOrder = order.payment_status === 'paid' || order.payment_status === 'refunded';

            await query('UPDATE orders SET order_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
                status,
                id
            ]);
            if (status === 'cancelled' && !isPaidOrder && inventoryService?.cancelReservation) {
                await inventoryService.cancelReservation(id).catch(() => {});
            }
            await logAudit('UPDATE_STATUS', 'order', id, { status: oldStatus }, { status }, req);

            let emailSent = false;
            const emailSkippedUnpaid = oldStatus !== status && !isPaidOrder;
            if (oldStatus !== status && isPaidOrder) {
                const orderData = {
                    ...order,
                    shipping_address: safeParseJSON(order.shipping_address, {}),
                    items: safeParseJSON(order.items, [])
                };
                const emailResult = await sendOrderEmailSafely(orderData, 'status_update', status);
                emailSent = emailResult.success;
            }

            res.json({ success: true, emailSent, emailSkippedUnpaid });
        })
    );

    router.post(
        '/orders/:id/verify-paystack',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const id = String(req.params.id || '').trim();
            if (!/^[\w-]{3,50}$/.test(id)) {
                throw new APIError('Invalid order ID format', 400, 'VALIDATION_ERROR');
            }

            const orderResult = await query('SELECT * FROM orders WHERE id = $1', [id]);
            if (orderResult.rows.length === 0) throw new APIError('Order not found', 404);
            const order = orderResult.rows[0];

            if (order.payment_status === 'paid') {
                return res.json({
                    success: true,
                    alreadyPaid: true,
                    reconciled: false,
                    paystackStatus: 'success',
                    paymentStatus: 'paid',
                    orderStatus: order.order_status,
                    message: 'Order is already marked as paid.'
                });
            }

            if (order.payment_method !== 'paystack') {
                throw new APIError('Only Paystack orders can be verified with Paystack.', 400, 'VALIDATION_ERROR');
            }

            if (!paymentService && !process.env.PAYSTACK_SECRET_KEY) {
                throw new APIError('Paystack verification is not configured on this server.', 503, 'CONFIG_ERROR');
            }

            const paySvc = paymentService || (await import('../services/paymentService.js'));
            const paystackRef = order.payment_reference || String(order.id);

            let transaction;
            try {
                transaction = await paySvc.verifyTransaction(paystackRef);
            } catch (error) {
                if (/not\s+found/i.test(String(error?.message || ''))) {
                    return res.json({
                        success: true,
                        reconciled: false,
                        paystackStatus: 'not_found',
                        paymentStatus: order.payment_status || 'pending',
                        orderStatus: order.order_status,
                        message: 'No transaction was found on Paystack for this reference. Payment was not completed.'
                    });
                }
                throw new APIError(
                    `Could not verify payment with Paystack: ${error?.message || 'Unknown error'}`,
                    502,
                    'PAYMENT_VERIFY_ERROR'
                );
            }

            const psStatus = String(transaction?.status || '').toLowerCase();

            if (psStatus === 'success') {
                if (!paySvc.transactionMatchesOrder(transaction, order)) {
                    throw new APIError(
                        'Paystack transaction amount or reference does not match this order.',
                        400,
                        'PAYMENT_MISMATCH'
                    );
                }

                const resolvedRef = transaction.reference || paystackRef;
                const result = await paySvc.markOrderPaid(order, resolvedRef, inventoryService);
                const nextOrderStatus = order.order_status === 'pending' ? 'processing' : order.order_status;

                if (result.transitioned && typeof paySvc.notifyOrderPaid === 'function') {
                    await paySvc
                        .notifyOrderPaid(
                            {
                                ...order,
                                items: result.items,
                                shipping_address: result.shippingAddress,
                                payment_status: 'paid',
                                payment_reference: resolvedRef
                            },
                            inventoryService
                        )
                        .catch(err => {
                            console.warn('[ADMIN PAYSTACK VERIFY] Confirmation email error:', err?.message);
                        });
                }

                await logAudit(
                    'VERIFY_PAYSTACK_PAID',
                    'order',
                    order.id,
                    { payment_status: order.payment_status, order_status: order.order_status },
                    { payment_status: 'paid', order_status: nextOrderStatus, reference: resolvedRef },
                    req
                );

                return res.json({
                    success: true,
                    reconciled: Boolean(result.transitioned),
                    paystackStatus: 'success',
                    paymentStatus: 'paid',
                    orderStatus: nextOrderStatus,
                    message: 'Payment confirmed on Paystack. Order moved to Paid Orders.'
                });
            }

            if (psStatus === 'abandoned' || psStatus === 'failed' || psStatus === 'reversed') {
                const nextPaymentStatus = psStatus === 'abandoned' ? 'abandoned' : 'failed';
                await query(
                    "UPDATE orders SET payment_status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND payment_status <> 'paid'",
                    [nextPaymentStatus, order.id]
                );
                if (inventoryService?.cancelReservation) {
                    await inventoryService.cancelReservation(order.id).catch(() => {});
                }
                await logAudit(
                    'VERIFY_PAYSTACK_STATUS',
                    'order',
                    order.id,
                    { payment_status: order.payment_status },
                    { payment_status: nextPaymentStatus, paystackStatus: psStatus },
                    req
                );

                return res.json({
                    success: true,
                    reconciled: false,
                    paystackStatus: psStatus,
                    paymentStatus: nextPaymentStatus,
                    orderStatus: order.order_status,
                    message:
                        nextPaymentStatus === 'abandoned'
                            ? 'Paystack reports this checkout was abandoned (unpaid). Marked as Abandoned with no email sent.'
                            : 'Paystack reports this payment failed. Marked as Failed with no email sent.'
                });
            }

            return res.json({
                success: true,
                reconciled: false,
                paystackStatus: psStatus || 'pending',
                paymentStatus: order.payment_status || 'pending',
                orderStatus: order.order_status,
                message:
                    'Paystack reports this payment is still in progress (e.g. a bank transfer awaiting settlement). Check again shortly.'
            });
        })
    );

    // Order Notes
    router.get(
        '/orders/:id/notes',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await query('SELECT * FROM order_notes WHERE order_id = $1 ORDER BY created_at DESC', [
                req.params.id
            ]);
            res.json({ success: true, notes: result.rows });
        })
    );

    router.post(
        '/orders/:id/notes',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { id } = req.params;
            const { note, isInternal = true } = req.body;
            if (!note?.trim()) throw new APIError('Note is required', 400);

            await query('INSERT INTO order_notes (order_id, note, is_internal) VALUES ($1, $2, $3)', [
                id,
                note,
                isInternal
            ]);
            await logAudit('ADD_NOTE', 'order', id, null, { note }, req);
            res.json({ success: true, message: 'Note added' });
        })
    );

    // Stats & Analytics
    router.get(
        '/stats',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const [paidOrdersRes, toFulfillRes, unpaidOrdersRes, totalRevenueRes, recentOrdersResult] =
                await Promise.all([
                    query("SELECT COUNT(*) AS count FROM orders WHERE payment_status = 'paid'"),
                    query(
                        "SELECT COUNT(*) AS count FROM orders WHERE payment_status = 'paid' AND order_status IN ('pending', 'processing')"
                    ),
                    query(
                        "SELECT COUNT(*) AS count FROM orders WHERE COALESCE(payment_status, 'pending') NOT IN ('paid', 'refunded')"
                    ),
                    query("SELECT COALESCE(SUM(total), 0) AS revenue FROM orders WHERE payment_status = 'paid'"),
                    query(
                        "SELECT * FROM orders WHERE payment_status IN ('paid', 'refunded') ORDER BY created_at DESC LIMIT 5"
                    )
                ]);

            res.json({
                success: true,
                stats: {
                    totalOrders: parseInt(paidOrdersRes.rows[0]?.count || 0, 10),
                    pendingOrders: parseInt(toFulfillRes.rows[0]?.count || 0, 10),
                    unpaidOrders: parseInt(unpaidOrdersRes.rows[0]?.count || 0, 10),
                    totalRevenue: parseInt(totalRevenueRes.rows[0]?.revenue || 0, 10),
                    recentOrders: recentOrdersResult.rows
                }
            });
        })
    );

    router.get(
        '/analytics/sales',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { period = '30d' } = req.query;
            const days = clampInt(period, 30, 1, 365);
            const dateFormat = USE_POSTGRES ? 'DATE(created_at)' : 'date(created_at)';
            const interval = USE_POSTGRES ? `NOW() - INTERVAL '${days} days'` : `datetime('now', '-${days} days')`;

            const result = await query(`
            SELECT ${dateFormat} as date, COUNT(*) as orders, COALESCE(SUM(total), 0) as revenue
            FROM orders WHERE payment_status = 'paid' AND created_at > ${interval}
            GROUP BY ${dateFormat} ORDER BY date DESC
        `);
            res.json({ success: true, data: result.rows });
        })
    );

    router.get(
        '/analytics/top-products',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { limit = 10 } = req.query;
            let orders;
            const interval = USE_POSTGRES ? "NOW() - INTERVAL '30 days'" : "datetime('now', '-30 days')";
            orders = (
                await query(`SELECT items FROM orders WHERE payment_status = 'paid' AND created_at > ${interval}`)
            ).rows;

            const productSales = {};
            orders.forEach(order => {
                const items = safeParseJSON(order.items, []);
                items.forEach(item => {
                    if (!productSales[item.id]) productSales[item.id] = { ...item, totalQty: 0, totalRevenue: 0 };
                    productSales[item.id].totalQty += item.quantity;
                    productSales[item.id].totalRevenue += item.price * item.quantity;
                });
            });
            const topProducts = Object.values(productSales)
                .sort((a, b) => b.totalQty - a.totalQty)
                .slice(0, clampInt(limit, 10, 1, 100));
            res.json({ success: true, products: topProducts });
        })
    );

    router.get(
        '/analytics/customers',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const interval = USE_POSTGRES ? "NOW() - INTERVAL '30 days'" : "datetime('now', '-30 days')";
            const interval7 = USE_POSTGRES ? "NOW() - INTERVAL '7 days'" : "datetime('now', '-7 days')";

            const result = await query(`
            SELECT
                COUNT(DISTINCT customer_email) as total_customers,
                COUNT(DISTINCT CASE WHEN created_at > ${interval} THEN customer_email END) as new_customers,
                COUNT(DISTINCT CASE WHEN created_at > ${interval7} THEN customer_email END) as recent_customers
            FROM orders
            WHERE payment_status = 'paid'
        `);
            res.json({ success: true, stats: result.rows[0] });
        })
    );

    // Product Management
    router.get(
        '/products',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { category, search, limit, offset } = req.query;
            const products = await productService.getAll({
                category,
                search,
                limit: clampInt(limit, 100, 1, 200),
                offset: clampInt(offset, 0, 0, 100000)
            });
            res.json({ success: true, products });
        })
    );

    router.get(
        '/products/stats',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const stats = await productService.getStats();
            res.json({ success: true, stats });
        })
    );

    router.get(
        '/products/:id',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const product = await productService.getById(req.params.id);
            if (!product) throw new APIError('Product not found', 404);
            res.json({ success: true, product });
        })
    );

    router.get(
        '/products/:id/images',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await query('SELECT id, name, images FROM products WHERE id = $1', [req.params.id]);
            if (result.rows.length === 0) throw new APIError('Product not found', 404);
            const p = result.rows[0];
            res.json({
                success: true,
                product: { id: p.id, name: p.name, rawImages: p.images, parsedImages: safeParseJSON(p.images, []) }
            });
        })
    );

    router.post(
        '/products',
        verifyAdminSession,
        upload.array('images', 5),
        validateUploadedImages,
        asyncHandler(async (req, res) => {
            const product = await productService.create(req.body, req.files);
            cacheService.del('products_all');
            res.status(201).json({ success: true, product });
        })
    );

    router.put(
        '/products/:id',
        verifyAdminSession,
        upload.array('images', 5),
        validateUploadedImages,
        asyncHandler(async (req, res) => {
            const product = await productService.update(req.params.id, req.body, req.files);
            cacheService.del('products_all');
            cacheService.del(`product_${req.params.id}`);
            if (product.slug) cacheService.del(`product_${product.slug}`);
            res.json({ success: true, product });
        })
    );

    router.delete(
        '/products/:id',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await productService.delete(req.params.id);
            cacheService.del('products_all');
            cacheService.delByPrefix('product_');
            res.json({ success: true, ...result });
        })
    );

    // Inventory
    router.get(
        '/inventory/low-stock',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const threshold = parseInt(req.query.threshold) || 5;
            const lowStock = await inventoryService.getLowStock(threshold);
            res.json({ success: true, lowStock, threshold });
        })
    );

    router.post(
        '/inventory/release/:orderId',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { orderId } = req.params;
            await inventoryService.cancelReservation(orderId);
            res.json({ success: true, message: 'Reservation released' });
        })
    );

    router.get(
        '/inventory/movements',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { productId, limit = 50, offset = 0 } = req.query;
            let sql = 'SELECT * FROM inventory_movements';
            const params = [];
            if (productId) {
                sql += ' WHERE product_id = $1';
                params.push(productId);
            }
            sql += ` ORDER BY created_at DESC LIMIT ${USE_POSTGRES ? `$${params.length + 1}` : '?'} OFFSET ${USE_POSTGRES ? `$${params.length + 2}` : '?'}`;
            params.push(clampInt(limit, 50, 1, 200), clampInt(offset, 0, 0, 100000));
            const result = await query(sql, params);
            res.json({ success: true, movements: result.rows });
        })
    );

    // Settings
    router.get(
        '/settings',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await query('SELECT * FROM settings');
            const settings = {};
            let prelaunchPasswordConfigured = false;
            result.rows.forEach(row => {
                if (row.key === 'prelaunch_password_hash') {
                    prelaunchPasswordConfigured = Boolean(row.value);
                    return;
                }
                if (row.key !== 'admin_password_hash') {
                    settings[row.key] = row.value;
                }
            });
            settings.prelaunchPasswordConfigured = String(prelaunchPasswordConfigured);
            settings.shippingRates = normalizeShippingRates(settings.shippingRates);
            settings.supportEmail =
                settings.supportEmail && settings.supportEmail !== 'support@la-vague.store'
                    ? settings.supportEmail
                    : 'lavaguewears@gmail.com';
            settings.notifyNewOrderEmail = settings.notifyNewOrderEmail !== 'false' ? 'true' : 'false';
            settings.notifyLowStockEmail = settings.notifyLowStockEmail !== 'false' ? 'true' : 'false';
            res.json({ success: true, settings });
        })
    );

    router.post(
        '/settings',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { settings } = req.body || {};
            if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
                throw new APIError('Settings must be an object.', 400, 'VALIDATION_ERROR');
            }

            const safeSettings = {};
            let prelaunchPassword = '';

            for (const key of Object.keys(settings)) {
                if (IGNORED_READONLY_SETTING_KEYS.has(key)) continue;

                const value = settings[key];
                if (key === 'prelaunchPassword') {
                    if (value !== undefined && value !== null && typeof value !== 'string') {
                        throw new APIError('Pre-launch access password must be text.', 400, 'VALIDATION_ERROR');
                    }
                    prelaunchPassword = typeof value === 'string' ? value : '';
                    continue;
                }

                if (!ALLOWED_ADMIN_SETTING_KEYS.has(key)) {
                    throw new APIError(`Unknown or disallowed setting key: ${key}`, 400, 'VALIDATION_ERROR');
                }

                if (key !== 'shippingRates' && value !== null && value !== undefined && typeof value === 'object') {
                    throw new APIError(`Invalid value for setting: ${key}`, 400, 'VALIDATION_ERROR');
                }

                safeSettings[key] = value;
            }

            let settingsToSave = { ...safeSettings };
            if (prelaunchPassword.trim().length > 0) {
                const salt = crypto.randomBytes(16).toString('hex');
                const hash = crypto.scryptSync(prelaunchPassword.trim(), salt, 64).toString('hex');
                settingsToSave = {
                    ...settingsToSave,
                    prelaunch_password_hash: JSON.stringify({ salt, hash, updatedAt: new Date().toISOString() }),
                    prelaunch_password_version: String(Date.now())
                };
            }
            if (Object.hasOwn(safeSettings, 'notifyNewOrderEmail')) {
                settingsToSave = {
                    ...settingsToSave,
                    notifyNewOrderEmail: String(safeSettings.notifyNewOrderEmail) === 'false' ? 'false' : 'true'
                };
            }
            if (Object.hasOwn(safeSettings, 'notifyLowStockEmail')) {
                settingsToSave = {
                    ...settingsToSave,
                    notifyLowStockEmail: String(safeSettings.notifyLowStockEmail) === 'false' ? 'false' : 'true'
                };
            }
            if (Object.hasOwn(safeSettings, 'shippingRates')) {
                try {
                    const validatedRates = validateShippingRatesPayload(safeSettings.shippingRates);
                    settingsToSave = {
                        ...settingsToSave,
                        shippingRates: JSON.stringify(validatedRates),
                        standardShippingRate: String(validatedRates.interstate)
                    };
                } catch (error) {
                    throw new APIError(error.message, 400, 'VALIDATION_ERROR');
                }
            }
            const needsExisting =
                campaignKeys.some(key => Object.hasOwn(safeSettings, key)) ||
                freeShippingKeys.some(key => Object.hasOwn(safeSettings, key));
            let existing = null;
            if (needsExisting) {
                const result = await query('SELECT * FROM settings');
                existing = Object.fromEntries(result.rows.map(row => [row.key, row.value]));
            }
            if (campaignKeys.some(key => Object.hasOwn(safeSettings, key))) {
                try {
                    settingsToSave = {
                        ...settingsToSave,
                        ...validateAnnouncementSettings({ ...existing, ...safeSettings })
                    };
                } catch (error) {
                    throw new APIError(error.message, 400, 'VALIDATION_ERROR');
                }
            }
            if (freeShippingKeys.some(key => Object.hasOwn(safeSettings, key))) {
                try {
                    settingsToSave = {
                        ...settingsToSave,
                        ...validateFreeShippingSettings({ ...existing, ...safeSettings })
                    };
                } catch (error) {
                    throw new APIError(error.message, 400, 'VALIDATION_ERROR');
                }
            }
            for (const [key, value] of Object.entries(settingsToSave)) {
                if (USE_POSTGRES) {
                    await query(
                        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP',
                        [key, value]
                    );
                } else {
                    await query(
                        "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))",
                        [key, value]
                    );
                }
            }
            cacheService.del('store_settings_all');
            res.json({ success: true, message: 'Settings updated' });
        })
    );

    // Coupons
    router.get(
        '/coupons',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await query('SELECT * FROM coupons ORDER BY created_at DESC');
            const coupons = result.rows.map(c => ({
                ...c,
                applicable_categories: safeParseJSON(c.applicable_categories, []),
                applicable_products: safeParseJSON(c.applicable_products, [])
            }));
            res.json({ success: true, coupons });
        })
    );

    router.post(
        '/coupons',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const {
                code,
                type,
                value,
                min_order_amount,
                max_discount_amount,
                usage_limit,
                per_customer_limit,
                start_date,
                end_date,
                applicable_categories,
                applicable_products
            } = req.body;
            const normalizedCode = String(code || '')
                .trim()
                .toUpperCase();
            if (!normalizedCode || !/^[A-Z0-9_-]{2,50}$/.test(normalizedCode)) {
                throw new APIError(
                    'Coupon code must be 2–50 letters, numbers, hyphens, or underscores',
                    400,
                    'VALIDATION_ERROR'
                );
            }
            if (!['percentage', 'fixed', 'free_shipping'].includes(type)) {
                throw new APIError('Invalid coupon discount type', 400, 'VALIDATION_ERROR');
            }
            const numericValue = type === 'free_shipping' ? 0 : Number(value);
            if (type === 'percentage' && (!Number.isFinite(numericValue) || numericValue <= 0 || numericValue > 100)) {
                throw new APIError('Percentage discount must be between 1 and 100', 400, 'VALIDATION_ERROR');
            }
            if (type === 'fixed' && (!Number.isFinite(numericValue) || numericValue <= 0)) {
                throw new APIError('Fixed discount amount must be greater than 0', 400, 'VALIDATION_ERROR');
            }
            const safeMaxDiscount =
                type === 'percentage' && Number(max_discount_amount) > 0
                    ? Math.round(Number(max_discount_amount))
                    : null;
            const id = `cpn-${Date.now()}`;
            const isActive = USE_POSTGRES ? true : 1;
            await query(
                `
            INSERT INTO coupons (id, code, type, value, min_order_amount, max_discount_amount, usage_limit, per_customer_limit, start_date, end_date, applicable_categories, applicable_products, is_active)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        `,
                [
                    id,
                    normalizedCode,
                    type,
                    Math.round(numericValue),
                    Math.max(0, Number(min_order_amount) || 0),
                    safeMaxDiscount,
                    usage_limit ? Math.max(1, Number.parseInt(usage_limit, 10)) : null,
                    per_customer_limit ? Math.max(1, Number.parseInt(per_customer_limit, 10)) : 1,
                    start_date || null,
                    end_date || null,
                    JSON.stringify(applicable_categories || []),
                    JSON.stringify(applicable_products || []),
                    isActive
                ]
            );
            await logAudit(
                'CREATE_COUPON',
                'coupon',
                id,
                null,
                { code: normalizedCode, type, value: numericValue },
                req
            );
            res.json({ success: true, coupon: { id, code: normalizedCode } });
        })
    );

    router.delete(
        '/coupons/:id',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { id } = req.params;
            if (USE_POSTGRES) {
                await query('DELETE FROM coupons WHERE id = $1', [id]);
            } else {
                await query('DELETE FROM coupons WHERE id = ?', [id]);
            }
            await logAudit('DELETE_COUPON', 'coupon', id, null, null, req);
            res.json({ success: true, message: 'Coupon deleted' });
        })
    );

    // Reviews
    router.get(
        '/reviews',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { status, productId } = req.query;
            let sql =
                'SELECT r.*, p.name as product_name FROM reviews r JOIN products p ON r.product_id = p.id WHERE 1=1';
            const params = [];
            if (status) {
                sql += ` AND r.status = ${USE_POSTGRES ? '$1' : '?'}`;
                params.push(status);
            }
            if (productId) {
                sql += ` AND r.product_id = ${USE_POSTGRES ? `$${params.length + 1}` : '?'}`;
                params.push(productId);
            }
            sql += ' ORDER BY r.created_at DESC';
            const result = await query(sql, params);
            res.json({ success: true, reviews: result.rows.map(r => ({ ...r, photos: safeParseJSON(r.photos, []) })) });
        })
    );

    router.put(
        '/reviews/:id/status',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { id } = req.params;
            const status = String(req.body?.status || '')
                .trim()
                .toLowerCase();
            if (!ALLOWED_REVIEW_STATUSES.has(status)) {
                throw new APIError('Invalid review status', 400, 'VALIDATION_ERROR');
            }

            // Get the review to find the product_id
            const reviewResult = await query('SELECT product_id FROM reviews WHERE id = $1', [id]);
            if (reviewResult.rows.length === 0) {
                throw new APIError('Review not found', 404, 'NOT_FOUND');
            }
            const productId = reviewResult.rows[0].product_id;

            // Update review status
            await query('UPDATE reviews SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [status, id]);

            // Recalculate product rating
            await recalculateProductRating(productId);

            res.json({ success: true, message: `Review ${status}` });
        })
    );

    // Helper function to recalculate product rating
    async function recalculateProductRating(productId) {
        // Get product to find slug for both matching and cache clearing
        const productResult = await query('SELECT slug FROM products WHERE id = $1', [productId]);
        const slug = productResult.rows[0]?.slug;

        const statsResult = await query(
            `
            SELECT 
                COALESCE(AVG(rating), 0) as average_rating,
                COUNT(*) as review_count
            FROM reviews 
            WHERE (product_id = $1 OR product_id = $2) AND status = 'approved'
        `,
            [productId, slug || '']
        );

        const averageRating = parseFloat(statsResult.rows[0].average_rating) || 0;
        const reviewCount = parseInt(statsResult.rows[0].review_count) || 0;

        await query(
            `
            UPDATE products 
            SET average_rating = $1, review_count = $2 
            WHERE id = $3
        `,
            [averageRating, reviewCount, productId]
        );

        // Clear cache
        cacheService.del('products_all');
        cacheService.del(`product_${productId}`);
        if (slug) cacheService.del(`product_${slug}`);
    }
    // Bulk recalculate all product ratings (useful for fixing existing data)
    router.post(
        '/reviews/recalculate-all',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const productsResult = await query('SELECT id FROM products');
            let updated = 0;

            for (const product of productsResult.rows) {
                await recalculateProductRating(product.id);
                updated++;
            }

            res.json({ success: true, message: `Recalculated ratings for ${updated} products` });
        })
    );

    router.put(
        '/reviews/:id/verified',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { id } = req.params;
            const { verified } = req.body;

            await query('UPDATE reviews SET verified_purchase = $1 WHERE id = $2', [verified, id]);
            res.json({ success: true, message: `Review marked as ${verified ? 'verified' : 'unverified'}` });
        })
    );

    router.delete(
        '/reviews/:id',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { id } = req.params;

            // Capture the product_id before deleting so ratings can be recalculated.
            const reviewResult = await query('SELECT product_id FROM reviews WHERE id = $1', [id]);
            if (reviewResult.rows.length === 0) {
                throw new APIError('Review not found', 404, 'NOT_FOUND');
            }
            const productId = reviewResult.rows[0].product_id;

            await query('DELETE FROM reviews WHERE id = $1', [id]);

            await recalculateProductRating(productId);

            res.json({ success: true, message: 'Review deleted' });
        })
    );

    // Waitlist
    router.get(
        '/products/:id/waitlist',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await query('SELECT * FROM waitlist WHERE product_id = $1 ORDER BY created_at DESC', [
                req.params.id
            ]);
            res.json({ success: true, waitlist: result.rows });
        })
    );

    router.post(
        '/products/:id/notify-waitlist',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { id } = req.params;
            const waitlist = (await query("SELECT * FROM waitlist WHERE product_id = $1 AND status = 'waiting'", [id]))
                .rows;
            await query(
                "UPDATE waitlist SET status = 'notified', notified_at = CURRENT_TIMESTAMP WHERE product_id = $1 AND status = 'waiting'",
                [id]
            );
            res.json({ success: true, notified: waitlist.length });
        })
    );

    // Customers
    router.get(
        '/customers',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { search, limit = 50, offset = 0 } = req.query;
            const includeUnpaid = req.query.includeUnpaid === 'true';
            // Group by email only - grouping also by name/phone would split one
            // customer into several rows when details vary across orders, and
            // rows[0] would then undercount orders and lifetime value.
            let sql =
                "SELECT customer_email, MAX(customer_name) as customer_name, MAX(customer_phone) as customer_phone, SUM(CASE WHEN payment_status IN ('paid', 'refunded') THEN 1 ELSE 0 END) as order_count, COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN total ELSE 0 END), 0) as lifetime_value, MAX(created_at) as last_order_date FROM orders";
            const clauses = [];
            const params = [];
            if (!includeUnpaid) {
                clauses.push("payment_status IN ('paid', 'refunded')");
            }
            if (search) {
                clauses.push('(LOWER(customer_email) LIKE LOWER($1) OR LOWER(customer_name) LIKE LOWER($1))');
                params.push(`%${search}%`);
            }
            if (clauses.length > 0) {
                sql += ` WHERE ${clauses.join(' AND ')}`;
            }
            sql += ` GROUP BY customer_email ORDER BY last_order_date DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
            params.push(clampInt(limit, 50, 1, 200), clampInt(offset, 0, 0, 100000));
            const result = await query(sql, params);
            res.json({ success: true, customers: result.rows });
        })
    );

    router.get(
        '/customers/:email',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const email = decodeURIComponent(req.params.email);
            // One row per customer: aggregate by email only (name/phone via MAX)
            // and include first/last order dates for the detail modal.
            const customer = (
                await query(
                    "SELECT customer_email, MAX(customer_name) as customer_name, MAX(customer_phone) as customer_phone, SUM(CASE WHEN payment_status IN ('paid', 'refunded') THEN 1 ELSE 0 END) as order_count, COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN total ELSE 0 END), 0) as lifetime_value, MIN(created_at) as first_order_date, MAX(created_at) as last_order_date FROM orders WHERE customer_email = $1 GROUP BY customer_email",
                    [email]
                )
            ).rows[0];
            const orders = (
                await query('SELECT * FROM orders WHERE customer_email = $1 ORDER BY created_at DESC', [email])
            ).rows;
            if (!customer) throw new APIError('Customer not found', 404);
            res.json({ success: true, customer, orders });
        })
    );

    // Exports
    router.get(
        '/export/orders',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { startDate, endDate } = req.query;
            const includeUnpaid = req.query.includeUnpaid === 'true';
            let sql = includeUnpaid
                ? 'SELECT * FROM orders WHERE 1=1'
                : "SELECT * FROM orders WHERE payment_status IN ('paid', 'refunded')";
            const params = [];
            if (startDate) {
                sql += ` AND created_at >= $${params.length + 1}`;
                params.push(startDate);
            }
            if (endDate) {
                sql += ` AND created_at <= $${params.length + 1}`;
                params.push(endDate);
            }
            sql += ' ORDER BY created_at DESC';
            const result = await query(sql, params);
            const csvRows = result.rows.map(o =>
                [o.id, o.customer_name, o.total, o.order_status, o.payment_status || 'pending', o.created_at]
                    .map(escapeCsvCell)
                    .join(',')
            );
            const csv = `Order ID,Customer,Total,Status,Payment Status,Date\n${csvRows.join('\n')}`;
            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', 'attachment; filename=orders.csv');
            res.send(csv);
        })
    );

    // Reports
    router.get(
        '/reports/sales',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { startDate, endDate } = req.query;
            let sql =
                "SELECT COUNT(*) as total_orders, COALESCE(SUM(total), 0) as total_revenue, COALESCE(SUM(subtotal), 0) as total_subtotal, COALESCE(SUM(shipping_cost), 0) as total_shipping, COALESCE(SUM(discount), 0) as total_discount, COALESCE(AVG(total), 0) as average_order_value FROM orders WHERE payment_status = 'paid'";
            const params = [];
            if (startDate) {
                sql += ' AND created_at >= $1';
                params.push(startDate);
            }
            if (endDate) {
                sql += ` AND created_at <= $${params.length + 1}`;
                params.push(endDate);
            }
            const result = await query(sql, params);
            res.json({ success: true, report: result.rows[0] });
        })
    );

    router.get(
        '/reports/sales-daily',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { startDate, endDate } = req.query;
            const dateFormat = USE_POSTGRES ? 'DATE(created_at)' : 'date(created_at)';
            let sql = `SELECT ${dateFormat} as date, COUNT(*) as orders, COALESCE(SUM(total), 0) as revenue FROM orders WHERE payment_status = 'paid'`;
            const params = [];
            if (startDate) {
                sql += ' AND created_at >= $1';
                params.push(startDate);
            }
            if (endDate) {
                sql += ` AND created_at <= $${params.length + 1}`;
                params.push(endDate);
            }
            sql += ` GROUP BY ${dateFormat} ORDER BY date`;
            const result = await query(sql, params);
            res.json({ success: true, daily: result.rows });
        })
    );

    router.get(
        '/reports/top-products',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { startDate, endDate, limit = 10 } = req.query;
            // Using a similar logic to analytics/top-products but with date filtering
            let sql = "SELECT items FROM orders WHERE payment_status = 'paid'";
            const params = [];
            if (startDate) {
                sql += ' AND created_at >= $1';
                params.push(startDate);
            }
            if (endDate) {
                sql += ` AND created_at <= $${params.length + 1}`;
                params.push(endDate);
            }
            const orders = (await query(sql, params)).rows;
            const productSales = {};
            orders.forEach(order => {
                const items = safeParseJSON(order.items, []);
                items.forEach(item => {
                    if (!productSales[item.id])
                        productSales[item.id] = {
                            id: item.id,
                            name: item.name,
                            order_count: 0,
                            units_sold: 0,
                            revenue: 0
                        };
                    productSales[item.id].order_count++;
                    productSales[item.id].units_sold += item.quantity;
                    productSales[item.id].revenue += item.price * item.quantity;
                });
            });
            const products = Object.values(productSales)
                .sort((a, b) => b.revenue - a.revenue)
                .slice(0, clampInt(limit, 10, 1, 100));
            res.json({ success: true, products });
        })
    );

    router.get(
        '/reports/sales-by-category',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { startDate, endDate } = req.query;
            // This is complex due to JSON items, using simplified logic similar to top-products
            const orders = (await query("SELECT items, total FROM orders WHERE payment_status = 'paid'")).rows;
            const catSales = {};
            // Note: category isn't in items in original DB, needs join usually.
            // For now returning empty to avoid crash if join is complex.
            res.json({ success: true, categories: [] });
        })
    );

    router.get(
        '/reports/export',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { startDate, endDate, type = 'orders' } = req.query;
            const includeUnpaid = req.query.includeUnpaid === 'true';
            let sql = includeUnpaid
                ? 'SELECT * FROM orders WHERE 1=1'
                : "SELECT * FROM orders WHERE payment_status IN ('paid', 'refunded')";
            const params = [];
            if (startDate) {
                sql += ` AND created_at >= $${params.length + 1}`;
                params.push(startDate);
            }
            if (endDate) {
                sql += ` AND created_at <= $${params.length + 1}`;
                params.push(endDate);
            }
            sql += ' ORDER BY created_at DESC';
            const result = await query(sql, params);
            res.json({ success: true, data: result.rows });
        })
    );

    // Audit Logs
    router.get(
        '/audit-logs',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { entityType, entityId, action, limit = 50, offset = 0 } = req.query;
            let sql = 'SELECT * FROM audit_logs WHERE 1=1';
            const params = [];
            if (entityType) {
                sql += ` AND entity_type = $${params.length + 1}`;
                params.push(entityType);
            }
            if (entityId) {
                sql += ` AND entity_id = $${params.length + 1}`;
                params.push(entityId);
            }
            if (action) {
                sql += ` AND action = $${params.length + 1}`;
                params.push(action);
            }
            sql += ` ORDER BY created_at DESC LIMIT ${USE_POSTGRES ? `$${params.length + 1}` : '?'} OFFSET ${USE_POSTGRES ? `$${params.length + 2}` : '?'}`;
            params.push(clampInt(limit, 50, 1, 200), clampInt(offset, 0, 0, 100000));
            const result = await query(sql, params);
            res.json({ success: true, logs: result.rows });
        })
    );

    // Email Operations
    router.post(
        '/email/test-config',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await testEmailConfig();
            res.json(result);
        })
    );

    router.get('/email/preview/:status', verifyAdminSession, (req, res) => {
        const { status } = req.params;
        const result = previewEmail(status);
        res.json({ success: true, status, ...result });
    });

    router.post(
        '/email/send-test',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { email, status } = req.body;
            await sendTestEmail(email, status);
            res.json({ success: true, message: 'Test email sent' });
        })
    );

    router.get('/email/queue-stats', verifyAdminSession, (req, res) => {
        res.json({ success: true, stats: getEmailQueueStats() });
    });

    // Inventory Updates
    router.get(
        '/inventory/:productId',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { color, size } = req.query;
            const stock = await inventoryService.getStock(req.params.productId, color, size);
            res.json({ success: true, stock });
        })
    );

    router.post(
        '/inventory/:productId',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const { color, size, quantity } = req.body;
            const result = await inventoryService.updateStock(req.params.productId, color, size, quantity);
            cacheService.del('products_all');
            cacheService.delByPrefix('product_');
            res.json({ success: true, ...result });
        })
    );

    // Reports Extension
    router.get(
        '/export/products',
        verifyAdminSession,
        asyncHandler(async (req, res) => {
            const result = await query('SELECT * FROM products ORDER BY name');
            const csvRows = result.rows.map(p => [p.id, p.name, p.price, p.inventory].map(escapeCsvCell).join(','));
            const csv = `ID,Name,Price,Inventory\n${csvRows.join('\n')}`;
            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', 'attachment; filename=products.csv');
            res.send(csv);
        })
    );

    return router;
}
