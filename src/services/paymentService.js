import crypto from 'crypto';
import { query } from '../config/db.js';
import { logWebhookEvent } from '../utils/audit.js';
import { cacheService } from '../utils/cache.js';
import {
    sendOrderConfirmation,
    sendAdminNewOrderNotification,
    sendLowStockAlertNotification,
    isEmailConfigured,
    DEFAULT_SUPPORT_EMAIL
} from '../../email-templates/index.js';
import { captureException, captureMessage } from '../config/sentry.js';

const secretKey = process.env.PAYSTACK_SECRET_KEY;
export const LOW_STOCK_ALERT_THRESHOLD = 5;

async function getNotificationSettings() {
    const defaults = {
        supportEmail: DEFAULT_SUPPORT_EMAIL,
        notifyNewOrderEmail: true,
        notifyLowStockEmail: true
    };
    try {
        const result = await query(
            "SELECT key, value FROM settings WHERE key IN ('supportEmail', 'notifyNewOrderEmail', 'notifyLowStockEmail')"
        );
        const map = Object.fromEntries((result?.rows || []).map(row => [row.key, row.value]));
        return {
            supportEmail: map.supportEmail || DEFAULT_SUPPORT_EMAIL,
            notifyNewOrderEmail: map.notifyNewOrderEmail !== 'false',
            notifyLowStockEmail: map.notifyLowStockEmail !== 'false'
        };
    } catch (error) {
        console.warn('[EMAIL] Failed to read notification settings, using defaults:', error.message);
        return defaults;
    }
}

async function collectLowStockItemsForOrder(items, inventoryService, threshold = LOW_STOCK_ALERT_THRESHOLD) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const seen = new Set();
    const lowItems = [];

    for (const item of items) {
        if (!item?.id || !item?.color || !item?.size) continue;
        const variantKey = `${item.color}-${item.size}`;
        const dedupeKey = `${item.id}:${variantKey}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        try {
            let remaining = null;
            if (inventoryService && typeof inventoryService.getStock === 'function') {
                const stock = await inventoryService.getStock(item.id, item.color, item.size);
                remaining = Number(stock?.available);
            } else {
                const res = await query('SELECT inventory FROM products WHERE id = $1', [item.id]);
                const rawInv = res?.rows?.[0]?.inventory;
                const parsed = typeof rawInv === 'string' ? JSON.parse(rawInv || '{}') : rawInv || {};
                if (Object.hasOwn(parsed, variantKey)) {
                    remaining = Number(parsed[variantKey]);
                }
            }

            if (Number.isFinite(remaining) && remaining <= threshold) {
                lowItems.push({
                    productId: item.id,
                    productName: item.name || item.id,
                    color: item.color,
                    size: item.size,
                    variantKey,
                    remaining: Math.max(0, remaining)
                });
            }
        } catch (error) {
            console.warn(`[EMAIL] Could not inspect stock for ${dedupeKey}:`, error.message);
        }
    }

    return lowItems;
}

export async function notifyOrderPaid(order, inventoryService = null) {
    const emailTestMode = process.env.EMAIL_TEST_MODE === 'true';
    const emailEnabled = !emailTestMode && isEmailConfigured();
    const results = {
        customerConfirmation: { success: false },
        adminNewOrder: { success: false, skipped: false },
        lowStockAlert: { success: false, skipped: false, items: [] }
    };

    if (emailTestMode) {
        console.log('[EMAIL TEST MODE] Would send order confirmation:', {
            to: order.customer_email || order.customerEmail,
            orderId: order.id
        });
        results.customerConfirmation = { success: true, testMode: true };
    } else if (!emailEnabled) {
        results.customerConfirmation = { success: false, reason: 'email_not_configured' };
    } else {
        try {
            await sendOrderConfirmation(order);
            results.customerConfirmation = { success: true };
        } catch (error) {
            console.error('[EMAIL] Failed to send customer order confirmation:', error.message);
            results.customerConfirmation = { success: false, error: error.message };
        }
    }

    const notifSettings = await getNotificationSettings();

    if (notifSettings.notifyNewOrderEmail) {
        try {
            results.adminNewOrder = await sendAdminNewOrderNotification(order, {
                to: notifSettings.supportEmail
            });
        } catch (error) {
            console.error('[EMAIL] Failed to send admin new order alert:', error.message);
            results.adminNewOrder = { success: false, error: error.message };
        }
    } else {
        results.adminNewOrder = { success: false, skipped: true, reason: 'disabled_in_settings' };
    }

    if (notifSettings.notifyLowStockEmail) {
        try {
            const orderItems = parseOrderItems(order);
            const lowItems = await collectLowStockItemsForOrder(
                orderItems,
                inventoryService,
                LOW_STOCK_ALERT_THRESHOLD
            );
            if (lowItems.length > 0) {
                const lowResult = await sendLowStockAlertNotification({
                    items: lowItems,
                    orderId: order.id,
                    threshold: LOW_STOCK_ALERT_THRESHOLD,
                    to: notifSettings.supportEmail
                });
                results.lowStockAlert = { ...lowResult, items: lowItems };
            } else {
                results.lowStockAlert = { success: false, skipped: true, reason: 'stock_above_threshold', items: [] };
            }
        } catch (error) {
            console.error('[EMAIL] Failed to send low stock alert:', error.message);
            results.lowStockAlert = { success: false, error: error.message, items: [] };
        }
    } else {
        results.lowStockAlert = { success: false, skipped: true, reason: 'disabled_in_settings', items: [] };
    }

    return results;
}

function parseOrderItems(order) {
    return typeof order.items === 'string' ? JSON.parse(order.items) : order.items || [];
}

function parseShippingAddress(order) {
    return typeof order.shipping_address === 'string'
        ? JSON.parse(order.shipping_address)
        : order.shipping_address || {};
}

function affectedRows(result) {
    return Number(result?.rowCount ?? result?.changes ?? 0);
}

const PAYSTACK_TIMEOUT_MS = 15000;

async function paystackRequest(path, options = {}) {
    if (!secretKey) throw new Error('Paystack not configured');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAYSTACK_TIMEOUT_MS);

    let response;
    try {
        response = await fetch(`https://api.paystack.co${path}`, {
            ...options,
            signal: options.signal || controller.signal,
            headers: {
                Authorization: `Bearer ${secretKey}`,
                'Content-Type': 'application/json',
                ...options.headers
            }
        });
    } catch (error) {
        if (error?.name === 'AbortError') {
            throw new Error('Paystack request timed out');
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }

    let payload;
    try {
        payload = await response.json();
    } catch {
        throw new Error(`Paystack returned an invalid response (${response.status})`);
    }

    if (!response.ok || !payload?.status) {
        throw new Error(payload?.message || `Paystack request failed (${response.status})`);
    }

    return payload;
}

export function verifyPaystackSignature(body, signature) {
    if (!secretKey || !signature) return false;

    const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const hash = crypto.createHmac('sha512', secretKey).update(payload).digest('hex');

    const expected = Buffer.from(hash, 'utf8');
    const received = Buffer.from(String(signature), 'utf8');
    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

export async function verifyTransaction(reference) {
    if (!reference) throw new Error('Payment reference is required');

    const payload = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, { method: 'GET' });

    if (!payload.data) throw new Error('Paystack verification response is missing transaction data');
    return payload.data;
}

export function transactionMatchesOrder(transaction, order) {
    if (!transaction || !order) return false;

    const expectedAmount = Math.round(Number(order.total) * 100);
    const paidAmount = Number(transaction.amount);
    const metadataOrderId = transaction.metadata?.order_id;
    const referenceMatches =
        transaction.reference === order.payment_reference || transaction.reference === String(order.id);
    const metadataMatches = !metadataOrderId || String(metadataOrderId) === String(order.id);
    const amountMatches = Number.isFinite(expectedAmount) && paidAmount === expectedAmount;
    const currencyMatches = String(transaction.currency || '').toUpperCase() === 'NGN';

    return transaction.status === 'success' && referenceMatches && metadataMatches && amountMatches && currencyMatches;
}

export async function finalizeInventoryForPayment(order, inventoryService) {
    const items = parseOrderItems(order);
    let confirmation = await inventoryService.confirmReservation(order.id);

    if (confirmation?.alreadyConfirmed && order.payment_status !== 'paid') {
        await inventoryService.reserveItems(items, order.id);
        confirmation = await inventoryService.confirmReservation(order.id);
    }

    return { items, confirmation };
}

export async function markOrderPaid(order, reference, inventoryService) {
    const items = parseOrderItems(order);

    // Claim the unpaid -> paid transition atomically BEFORE touching inventory so
    // concurrent Paystack webhook + client verify-payment calls can never double-deduct stock.
    const updateResult = await query(
        `UPDATE orders
         SET payment_status = 'paid',
             payment_reference = $1,
             order_status = CASE WHEN order_status = 'pending' THEN 'processing' ELSE order_status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND payment_status <> 'paid'`,
        [reference, order.id]
    );

    const transitioned = affectedRows(updateResult) > 0;
    if (!transitioned) {
        return {
            transitioned: false,
            items,
            shippingAddress: parseShippingAddress(order)
        };
    }

    try {
        await finalizeInventoryForPayment(order, inventoryService);
    } catch (error) {
        // Revert the payment_status claim if inventory confirmation failed before committing
        // so a subsequent retry can recover cleanly.
        await query(
            `UPDATE orders
             SET payment_status = $1,
                 order_status = $2,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $3 AND payment_status = 'paid'`,
            [order.payment_status || 'pending', order.order_status || 'pending', order.id]
        ).catch(() => {});
        throw error;
    }

    cacheService.del('products_all');
    cacheService.delByPrefix('product_');

    if (order.payment_method === 'paystack') {
        await query(
            `UPDATE coupons
             SET usage_count = usage_count + 1
             WHERE id IN (
                 SELECT coupon_id FROM coupon_usage WHERE order_id = $1
             )`,
            [order.id]
        );
    }

    return {
        transitioned: true,
        items,
        shippingAddress: parseShippingAddress(order)
    };
}

export async function processWebhook(event, inventoryService) {
    const eventType = event?.event;
    const data = event?.data;

    if (!eventType || !data) throw new Error('Invalid Paystack webhook payload');

    await logWebhookEvent(eventType, data);

    switch (eventType) {
        case 'charge.success':
            await handleChargeSuccess(data, inventoryService);
            break;
        case 'charge.failed':
            await handleChargeFailed(data, inventoryService);
            break;
        case 'refund.processed':
            await handleRefundProcessed(data);
            break;
        default:
            break;
    }
}

async function findOrderForTransaction(reference, metadataOrderId) {
    if (metadataOrderId) {
        const byId = await query('SELECT * FROM orders WHERE id = $1', [metadataOrderId]);
        if (byId.rows.length > 0) return byId.rows[0];
    }

    const byReference = await query('SELECT * FROM orders WHERE payment_reference = $1', [reference]);
    return byReference.rows[0] || null;
}

async function handleChargeSuccess(data, inventoryService) {
    const { reference, amount, metadata } = data;
    const order = await findOrderForTransaction(reference, metadata?.order_id);

    if (!order) {
        captureMessage(`Payment received but order not found: ${reference}`, {
            level: 'warning',
            extra: { reference, amount }
        });
        return;
    }

    if (!transactionMatchesOrder(data, order)) {
        captureMessage(`Rejected mismatched payment for order ${order.id}`, {
            level: 'warning',
            extra: {
                orderId: order.id,
                reference,
                expectedAmount: Math.round(Number(order.total) * 100),
                paidAmount: amount,
                currency: data.currency,
                metadataOrderId: metadata?.order_id
            }
        });
        return;
    }

    try {
        const result = await markOrderPaid(order, reference, inventoryService);

        if (result.transitioned) {
            await notifyOrderPaid(
                {
                    ...order,
                    items: result.items,
                    shipping_address: result.shippingAddress,
                    payment_status: 'paid',
                    payment_reference: reference
                },
                inventoryService
            );
            captureMessage(`Payment confirmed for order ${order.id}`, { level: 'info' });
        }
    } catch (error) {
        captureException(error, { extra: { orderId: order.id, reference } });
        throw error;
    }
}

async function handleChargeFailed(data, inventoryService) {
    const { reference, metadata } = data;
    const order = await findOrderForTransaction(reference, metadata?.order_id);
    if (!order || order.payment_status === 'paid') return;

    await query(
        "UPDATE orders SET payment_status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND payment_status <> 'paid'",
        [order.id]
    );
    await inventoryService.cancelReservation(order.id);
}

async function handleRefundProcessed(data) {
    const { reference, transaction_reference } = data;
    const orderResult = await query('SELECT * FROM orders WHERE payment_reference = $1', [transaction_reference]);
    if (orderResult.rows.length === 0) return;
    const order = orderResult.rows[0];
    if (order.order_status === 'refunded' && order.payment_status === 'refunded') return;

    const refundRef = String(reference || '').trim();
    const existingNotes = String(order.notes || '');
    const nextNotes =
        refundRef && existingNotes.includes(refundRef)
            ? existingNotes
            : `${existingNotes} | Refund processed: ${refundRef || 'unknown'}`;

    await query(
        `UPDATE orders
         SET order_status = 'refunded',
             payment_status = 'refunded',
             notes = $1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND (order_status <> 'refunded' OR payment_status <> 'refunded')`,
        [nextNotes, order.id]
    );
}

export async function initializeTransaction(orderId, email, amount, origin) {
    const amountInKobo = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(amountInKobo) || amountInKobo <= 0) {
        throw new Error('Invalid transaction amount');
    }

    const frontendOrigin = process.env.FRONTEND_URL || origin;
    if (!frontendOrigin) throw new Error('Frontend URL is not configured');

    const payload = await paystackRequest('/transaction/initialize', {
        method: 'POST',
        body: JSON.stringify({
            email,
            amount: amountInKobo,
            currency: 'NGN',
            reference: String(orderId),
            callback_url: `${frontendOrigin.replace(/\/$/, '')}/order-confirmation?order=${encodeURIComponent(orderId)}&status=success`,
            metadata: {
                order_id: orderId,
                custom_fields: [{ display_name: 'Order ID', variable_name: 'order_id', value: orderId }]
            }
        })
    });

    if (!payload.data?.reference) {
        throw new Error('Paystack initialization response is missing transaction data');
    }

    await query('UPDATE orders SET payment_reference = $1 WHERE id = $2', [payload.data.reference, orderId]);

    return {
        access_code: payload.data.access_code,
        authorization_url: payload.data.authorization_url,
        publicKey: process.env.PAYSTACK_PUBLIC_KEY
    };
}
