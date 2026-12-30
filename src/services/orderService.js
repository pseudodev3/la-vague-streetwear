import crypto from 'crypto';
import { db, query, USE_POSTGRES } from '../config/db.js';
import { APIError } from '../middleware/errorHandler.js';
import { initializeTransaction } from './paymentService.js';
import { normalizeEmail, legacyGmailDotStripped } from '../utils/sanitization.js';
import { RESERVATION_TTL_MINUTES } from './inventory.js';
import { normalizeShippingRates, resolveLocationShipping } from '../utils/shippingZones.js';
import { getActiveFreeShipping } from '../utils/announcements.js';

async function getCheckoutSettings() {
    const result = await query(
        "SELECT key, value FROM settings WHERE key IN ('shippingRates', 'freeShippingThreshold', 'freeShippingEnabled', 'freeShippingStartsAt', 'freeShippingEndsAt')"
    );
    const settings = Object.fromEntries(result.rows.map(row => [row.key, row.value]));

    const shippingRates = normalizeShippingRates(settings.shippingRates);
    const activeFreeShipping = getActiveFreeShipping(settings);

    return {
        shippingRates,
        freeShippingThreshold: activeFreeShipping ? activeFreeShipping.threshold : null
    };
}

function parseJsonArray(value) {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function countActiveCouponUses(couponId, customerEmail = null, runner = query) {
    const activePendingClause = USE_POSTGRES
        ? `(o.payment_status = 'pending' AND o.created_at > NOW() - INTERVAL '${RESERVATION_TTL_MINUTES} minutes')`
        : `(o.payment_status = 'pending' AND o.created_at > datetime('now', '-${RESERVATION_TTL_MINUTES} minutes'))`;

    let sql = `
        SELECT COUNT(*) AS count
        FROM coupon_usage cu
        JOIN orders o ON o.id = cu.order_id
        WHERE cu.coupon_id = $1
          AND (
              o.payment_method <> 'paystack'
              OR o.payment_status = 'paid'
              OR ${activePendingClause}
          )
    `;
    const params = [couponId];

    if (customerEmail) {
        sql += ' AND LOWER(cu.customer_email) = LOWER($2)';
        params.push(customerEmail);
    }

    const result = await runner(sql, params);
    return Number(result.rows[0]?.count || 0);
}

function assertCouponApplicableToItems(coupon, validatedItems = []) {
    if (!Array.isArray(validatedItems) || validatedItems.length === 0) return;

    const allowedCategories = parseJsonArray(coupon.applicable_categories)
        .map(c =>
            String(c || '')
                .trim()
                .toLowerCase()
        )
        .filter(Boolean);
    if (allowedCategories.length > 0) {
        const matchesCategory = validatedItems.some(item =>
            allowedCategories.includes(
                String(item.category || '')
                    .trim()
                    .toLowerCase()
            )
        );
        if (!matchesCategory) {
            throw new APIError('Coupon does not apply to items in your cart.', 400, 'INVALID_COUPON');
        }
    }

    const allowedProducts = parseJsonArray(coupon.applicable_products)
        .map(id => String(id || '').trim())
        .filter(Boolean);
    if (allowedProducts.length > 0) {
        const matchesProduct = validatedItems.some(item => allowedProducts.includes(String(item.id || '').trim()));
        if (!matchesProduct) {
            throw new APIError('Coupon does not apply to items in your cart.', 400, 'INVALID_COUPON');
        }
    }
}

export async function getValidCoupon(
    discountCode,
    subtotal,
    customerEmail,
    validatedItems = [],
    { runner = query, lockRow = false } = {}
) {
    if (!discountCode) return null;

    const isActive = USE_POSTGRES ? true : 1;
    const lockClause = USE_POSTGRES && lockRow ? ' FOR UPDATE' : '';
    const result = await runner(`SELECT * FROM coupons WHERE code = $1 AND is_active = $2${lockClause}`, [
        String(discountCode).trim().toUpperCase(),
        isActive
    ]);
    const coupon = result.rows[0];
    if (!coupon) throw new APIError('Invalid coupon code.', 400, 'INVALID_COUPON');

    const now = new Date();
    if (coupon.start_date && new Date(coupon.start_date) > now) {
        throw new APIError('Coupon is not yet active.', 400, 'INVALID_COUPON');
    }
    if (coupon.end_date && new Date(coupon.end_date) < now) {
        throw new APIError('Coupon has expired.', 400, 'INVALID_COUPON');
    }
    if (subtotal < Number(coupon.min_order_amount || 0)) {
        throw new APIError('Order does not meet the coupon minimum.', 400, 'INVALID_COUPON');
    }

    assertCouponApplicableToItems(coupon, validatedItems);

    if (coupon.usage_limit) {
        const activeUses = await countActiveCouponUses(coupon.id, null, runner);
        if (activeUses >= Number(coupon.usage_limit)) {
            throw new APIError('Coupon usage limit has been reached.', 400, 'INVALID_COUPON');
        }
    }

    if (coupon.per_customer_limit && customerEmail) {
        const customerUses = await countActiveCouponUses(coupon.id, customerEmail, runner);
        if (customerUses >= Number(coupon.per_customer_limit)) {
            throw new APIError('Coupon usage limit reached for this customer.', 400, 'INVALID_COUPON');
        }
    }

    return coupon;
}

function calculateCouponDiscount(coupon, subtotal) {
    if (!coupon || coupon.type === 'free_shipping') return 0;

    let discount =
        coupon.type === 'percentage' ? Math.round(subtotal * (Number(coupon.value) / 100)) : Number(coupon.value);

    if (coupon.max_discount_amount) {
        discount = Math.min(discount, Number(coupon.max_discount_amount));
    }

    return Math.max(0, Math.min(discount, subtotal));
}

async function rollbackCreatedOrder(orderId, couponId, couponCountIncremented, inventoryService) {
    await inventoryService.cancelReservation(orderId).catch(() => {});
    await query('DELETE FROM coupon_usage WHERE order_id = $1', [orderId]).catch(() => {});

    if (couponId && couponCountIncremented) {
        await query(
            'UPDATE coupons SET usage_count = CASE WHEN usage_count > 0 THEN usage_count - 1 ELSE 0 END WHERE id = $1',
            [couponId]
        ).catch(() => {});
    }

    await query('DELETE FROM orders WHERE id = $1', [orderId]).catch(() => {});
}

function resolveTrustedProductImage(product, requestedImage) {
    const productImages = Array.isArray(product?.images) ? product.images : [];
    const trustedSrcs = productImages
        .map(img => (typeof img === 'string' ? img : img?.src))
        .filter(src => typeof src === 'string' && src.trim().length > 0)
        .map(src => src.trim());

    if (typeof requestedImage === 'string') {
        const trimmed = requestedImage.trim();
        if (trimmed && trustedSrcs.includes(trimmed)) {
            return trimmed;
        }
    }

    return trustedSrcs[0] || '';
}

export async function createOrder(orderData, productService, inventoryService, origin) {
    const orderId = `LV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const {
        customerName,
        customerEmail,
        customerPhone,
        shippingAddress,
        items,
        total: requestTotal,
        paymentMethod,
        discountCode,
        notes
    } = orderData;

    let calculatedSubtotal = 0;
    const validatedItems = [];

    for (const item of items) {
        const product = await productService.getById(item.id);
        if (!product) {
            throw new APIError(`Product not found: ${item.id}`, 400, 'INVALID_PRODUCT');
        }

        const quantity = Number(item.quantity);
        calculatedSubtotal += Number(product.price) * quantity;
        validatedItems.push({
            id: product.id,
            name: product.name,
            category: product.category || '',
            price: Number(product.price),
            quantity,
            color: item.color,
            size: item.size,
            image: resolveTrustedProductImage(product, item.image)
        });
    }

    const settings = await getCheckoutSettings();
    const coupon = await getValidCoupon(discountCode, calculatedSubtotal, customerEmail, validatedItems);
    const calculatedDiscount = calculateCouponDiscount(coupon, calculatedSubtotal);

    const shippingResolution = resolveLocationShipping({
        shippingAddress,
        subtotal: calculatedSubtotal,
        shippingRates: settings.shippingRates,
        freeShippingThreshold: settings.freeShippingThreshold,
        isFreeShippingCoupon: coupon?.type === 'free_shipping'
    });

    if (shippingResolution.requiresState) {
        throw new APIError('Please select a delivery state.', 400, 'VALIDATION_ERROR');
    }
    if (shippingResolution.requiresLagosArea) {
        throw new APIError('Please select your Lagos delivery area.', 400, 'VALIDATION_ERROR');
    }

    const calculatedShipping = shippingResolution.shippingCost;
    const persistedShippingAddress = {
        ...shippingAddress,
        deliveryZone: shippingResolution.zoneId,
        deliveryZoneLabel: shippingResolution.zoneLabel,
        deliveryEta: shippingResolution.eta
    };

    const calculatedTotal = Math.max(0, calculatedSubtotal + calculatedShipping - calculatedDiscount);
    if (Number(requestTotal) !== calculatedTotal) {
        throw new APIError('Price mismatch detected. Please refresh checkout.', 400, 'PRICE_MISMATCH');
    }

    let couponCountIncremented = false;

    try {
        await inventoryService.reserveItems(validatedItems, orderId);

        if (USE_POSTGRES && coupon) {
            // Serialize concurrent checkouts claiming a limited-use coupon via FOR UPDATE
            const client = await db.connect();
            const txQuery = (text, params = []) => client.query(text, params);
            try {
                await client.query('BEGIN');
                await getValidCoupon(discountCode, calculatedSubtotal, customerEmail, validatedItems, {
                    runner: txQuery,
                    lockRow: true
                });
                await txQuery(
                    `INSERT INTO orders (
                        id, customer_name, customer_email, customer_phone, shipping_address,
                        items, subtotal, shipping_cost, discount, total, payment_method, notes
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                    [
                        orderId,
                        customerName,
                        customerEmail,
                        customerPhone,
                        JSON.stringify(persistedShippingAddress),
                        JSON.stringify(validatedItems),
                        calculatedSubtotal,
                        calculatedShipping,
                        calculatedDiscount,
                        calculatedTotal,
                        paymentMethod,
                        notes || ''
                    ]
                );
                await txQuery(
                    'INSERT INTO coupon_usage (coupon_id, order_id, customer_email, discount_amount) VALUES ($1, $2, $3, $4)',
                    [coupon.id, orderId, customerEmail, calculatedDiscount]
                );
                await client.query('COMMIT');
            } catch (txError) {
                await client.query('ROLLBACK').catch(() => {});
                throw txError;
            } finally {
                client.release();
            }
        } else {
            if (coupon) {
                await getValidCoupon(discountCode, calculatedSubtotal, customerEmail, validatedItems);
            }
            await query(
                `INSERT INTO orders (
                    id, customer_name, customer_email, customer_phone, shipping_address,
                    items, subtotal, shipping_cost, discount, total, payment_method, notes
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                [
                    orderId,
                    customerName,
                    customerEmail,
                    customerPhone,
                    JSON.stringify(persistedShippingAddress),
                    JSON.stringify(validatedItems),
                    calculatedSubtotal,
                    calculatedShipping,
                    calculatedDiscount,
                    calculatedTotal,
                    paymentMethod,
                    notes || ''
                ]
            );

            if (coupon) {
                await query(
                    'INSERT INTO coupon_usage (coupon_id, order_id, customer_email, discount_amount) VALUES ($1, $2, $3, $4)',
                    [coupon.id, orderId, customerEmail, calculatedDiscount]
                );
            }
        }

        let paystackData = null;
        if (paymentMethod === 'paystack') {
            paystackData = await initializeTransaction(orderId, customerEmail, calculatedTotal, origin);
        } else {
            await inventoryService.confirmReservation(orderId);
            if (coupon) {
                await query('UPDATE coupons SET usage_count = usage_count + 1 WHERE id = $1', [coupon.id]);
                couponCountIncremented = true;
            }
        }

        return {
            orderId,
            paystack: paystackData,
            totals: {
                subtotal: calculatedSubtotal,
                shipping: calculatedShipping,
                discount: calculatedDiscount,
                total: calculatedTotal
            }
        };
    } catch (error) {
        await rollbackCreatedOrder(orderId, coupon?.id || null, couponCountIncremented, inventoryService);
        throw error;
    }
}

export async function lookupOrder(orderId, email) {
    // Run the email through the same normalization used at write time. New
    // orders store the email verbatim (dots and `+tag` preserved), so this
    // exact match is the common path.
    const normalizedEmail = normalizeEmail(email);
    let order = (await query('SELECT * FROM orders WHERE id = $1 AND customer_email = $2', [orderId, normalizedEmail]))
        .rows[0];

    // Legacy fallback: orders created before the normalizeEmail fix were stored
    // with Gmail dots stripped (e.g. `prvda.xo@gmail.com` -> `prvdaxo@gmail.com`).
    // Gmail ignores dots in the local part, so stripping is safe here and lets
    // existing customers track orders they placed before the fix. See
    // legacyGmailDotStripped() in src/utils/sanitization.js.
    if (!order) {
        const legacyEmail = legacyGmailDotStripped(normalizedEmail);
        if (legacyEmail && legacyEmail !== normalizedEmail) {
            order = (await query('SELECT * FROM orders WHERE id = $1 AND customer_email = $2', [orderId, legacyEmail]))
                .rows[0];
        }
    }

    if (!order) throw new APIError('Order not found.', 404, 'ORDER_NOT_FOUND');

    return {
        ...order,
        items: typeof order.items === 'string' ? JSON.parse(order.items) : order.items,
        shippingAddress:
            typeof order.shipping_address === 'string' ? JSON.parse(order.shipping_address) : order.shipping_address
    };
}
