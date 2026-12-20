import express from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../middleware/errorHandler.js';
import { verifyPaystackSignature, processWebhook } from '../services/paymentService.js';

const router = express.Router();

const webhookLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many webhook requests.', code: 'RATE_LIMIT' }
});

export default function (inventoryService) {
    router.post(
        '/webhook',
        webhookLimiter,
        asyncHandler(async (req, res) => {
            const signature = req.headers['x-paystack-signature'];
            const payload = req.rawBody || req.body;

            if (!signature || !verifyPaystackSignature(payload, signature)) {
                console.error('[PAYSTACK WEBHOOK] Invalid signature');
                return res.status(401).json({ error: 'Unauthorized' });
            }

            let event = req.body;
            if (typeof event !== 'object' || event === null) {
                event = JSON.parse(payload.toString());
            }

            await processWebhook(event, inventoryService);
            res.json({ received: true });
        })
    );

    return router;
}
