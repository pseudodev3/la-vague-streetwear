import express from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler, APIError } from '../middleware/errorHandler.js';
import { csrfProtection } from '../middleware/csrf.js';
import { validateCreateOrder } from '../middleware/validation.js';
import { createOrder, lookupOrder, getValidCoupon } from '../services/orderService.js';
import {
    markOrderPaid,
    verifyTransaction,
    transactionMatchesOrder,
    notifyOrderPaid
} from '../services/paymentService.js';
import { query } from '../config/db.js';

const router = express.Router();

// Customer order lookups, checkouts, and payment verifications contain private PII/state and must never be cached.
router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Netlify-CDN-Cache-Control', 'private, no-store');
    next();
});

const orderLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: { success: false, error: 'Too many orders, please try again later.' }
});

const lookupLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { success: false, error: 'Too many lookup attempts, please try again later.' }
});

export default function orderRoutes(productService, inventoryService) {
    router.post(
        '/',
        orderLimiter,
        csrfProtection,
        validateCreateOrder,
        asyncHandler(async (req, res) => {
            const result = await createOrder(req.body, productService, inventoryService, req.headers.origin);
            res.json({ success: true, ...result });
        })
    );

    router.post(
        '/lookup',
        lookupLimiter,
        asyncHandler(async (req, res) => {
            const { orderId, email } = req.body;
            const order = await lookupOrder(orderId, email);
            res.json({ success: true, order });
        })
    );

    router.post(
        '/validate-coupon',
        orderLimiter,
        csrfProtection,
        asyncHandler(async (req, res) => {
            const { code, cartTotal, customerEmail = null, items = [] } = req.body;
            const numericCartTotal = Number(cartTotal);
            if (!code || !Number.isFinite(numericCartTotal) || numericCartTotal < 0) {
                throw new APIError('Coupon code and valid cart total are required', 400);
            }

            const validatedItems = [];
            if (
                Array.isArray(items) &&
                items.length > 0 &&
                productService &&
                typeof productService.getById === 'function'
            ) {
                for (const item of items.slice(0, 50)) {
                    const itemId = String(item?.id || '').trim();
                    if (!itemId) continue;
                    const product = await productService.getById(itemId).catch(() => null);
                    if (product) {
                        validatedItems.push({
                            id: product.id,
                            category: product.category || ''
                        });
                    }
                }
            }

            let coupon;
            try {
                coupon = await getValidCoupon(code, numericCartTotal, customerEmail, validatedItems);
            } catch (error) {
                if (error instanceof APIError) {
                    return res.status(400).json({ valid: false, error: error.message });
                }
                throw error;
            }

            let discount = 0;
            if (coupon.type === 'percentage') {
                discount = Math.round(numericCartTotal * (Number(coupon.value) / 100));
            } else if (coupon.type !== 'free_shipping') {
                discount = Number(coupon.value) || 0;
            }

            if (coupon.max_discount_amount) {
                discount = Math.min(discount, Number(coupon.max_discount_amount));
            }

            res.json({
                valid: true,
                coupon: {
                    id: coupon.id,
                    code: coupon.code,
                    type: coupon.type,
                    discount: Math.max(0, Math.min(discount, numericCartTotal))
                }
            });
        })
    );

    router.post(
        '/verify-payment',
        orderLimiter,
        csrfProtection,
        asyncHandler(async (req, res) => {
            const { orderId, reference } = req.body;
            if (!orderId) throw new APIError('Order ID is required', 400);

            const orderResult = await query('SELECT * FROM orders WHERE id = $1', [orderId]);
            const order = orderResult.rows[0];
            if (!order) throw new APIError('Order not found', 404);

            if (!process.env.PAYSTACK_SECRET_KEY) {
                return res.json({
                    success: true,
                    status: order.payment_status,
                    orderId: order.id,
                    verified: false,
                    message: 'Paystack not configured'
                });
            }

            const paystackRef = reference || order.payment_reference || String(order.id);
            if (
                order.payment_reference &&
                paystackRef !== order.payment_reference &&
                paystackRef !== String(order.id)
            ) {
                throw new APIError('Payment reference does not belong to this order', 400, 'PAYMENT_MISMATCH');
            }

            let transaction;
            try {
                transaction = await verifyTransaction(paystackRef);
            } catch (error) {
                console.error('[PAYMENT VERIFY] Paystack verification failed:', error.message);
                throw new APIError('Payment verification failed', 502, 'PAYMENT_VERIFY_ERROR');
            }

            if (!transactionMatchesOrder(transaction, order)) {
                throw new APIError('Payment details do not match this order', 400, 'PAYMENT_MISMATCH');
            }

            const result = await markOrderPaid(order, transaction.reference, inventoryService);

            if (result.transitioned) {
                await notifyOrderPaid(
                    {
                        ...order,
                        items: result.items,
                        shipping_address: result.shippingAddress,
                        payment_status: 'paid',
                        payment_reference: transaction.reference
                    },
                    inventoryService
                );
            }

            return res.json({
                success: true,
                status: 'paid',
                orderId: order.id,
                verified: true
            });
        })
    );

    return router;
}
