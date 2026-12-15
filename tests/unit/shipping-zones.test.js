import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    DEFAULT_SHIPPING_RATES,
    normalizeShippingRates,
    validateShippingRatesPayload,
    resolveLocationShipping,
    getMinLagosRate
} from '../../src/utils/shippingZones.js';

describe('Location-based Nigeria shipping zones', () => {
    it('normalizes missing or invalid shipping rates cleanly to defaults', () => {
        expect(normalizeShippingRates(null)).toEqual(DEFAULT_SHIPPING_RATES);
        expect(normalizeShippingRates('not-json')).toEqual(DEFAULT_SHIPPING_RATES);
        expect(normalizeShippingRates({ lagos_core_island: 4000, interstate: -10 })).toEqual({
            ...DEFAULT_SHIPPING_RATES,
            lagos_core_island: 4000,
            interstate: 5000
        });
        expect(getMinLagosRate({ ...DEFAULT_SHIPPING_RATES, lagos_core_island: 2500 })).toBe(2500);
    });

    it('validates admin shipping rate payloads and rejects negative or excessive rates', () => {
        const valid = validateShippingRatesPayload({
            lagos_core_island: '4000',
            lagos_outer_island: 5500,
            lagos_central_mainland: 5000,
            lagos_outer_mainland: 6500,
            lagos_far_outskirts: 9000,
            interstate: 5000
        });
        expect(valid.lagos_core_island).toBe(4000);
        expect(valid.interstate).toBe(5000);

        expect(() => validateShippingRatesPayload({ interstate: -500 })).toThrow(/Invalid shipping rate/);
        expect(() => validateShippingRatesPayload({ lagos_core_island: 9999999 })).toThrow(/Invalid shipping rate/);
    });

    it('calculates Lagos zone fees (3-5 business days) and requires a Lagos area', () => {
        const missingArea = resolveLocationShipping({
            shippingAddress: { state: 'LA' },
            subtotal: 50000
        });
        expect(missingArea.resolved).toBe(false);
        expect(missingArea.requiresLagosArea).toBe(true);

        const coreIsland = resolveLocationShipping({
            shippingAddress: { state: 'LA', deliveryZone: 'lagos_core_island' },
            subtotal: 50000
        });
        expect(coreIsland).toMatchObject({
            resolved: true,
            zoneId: 'lagos_core_island',
            eta: '3-5 business days',
            shippingCost: 3500,
            isFree: false
        });

        const farOutskirts = resolveLocationShipping({
            shippingAddress: { state: 'Lagos', deliveryZone: 'lagos_far_outskirts' },
            subtotal: 50000
        });
        expect(farOutskirts).toMatchObject({
            resolved: true,
            zoneId: 'lagos_far_outskirts',
            eta: '3-5 business days',
            shippingCost: 8000,
            isFree: false
        });
    });

    it('applies fixed ₦5,000 interstate fee (5-7 business days) for all non-Lagos states', () => {
        for (const stateCode of ['AB', 'PH', 'IB', 'KN', 'EN', 'OG']) {
            const result = resolveLocationShipping({
                shippingAddress: { state: stateCode },
                subtotal: 80000
            });
            expect(result).toMatchObject({
                resolved: true,
                zoneId: 'interstate',
                eta: '5-7 business days',
                shippingCost: 5000,
                isFree: false
            });
        }
    });

    it('applies free shipping when subtotal meets threshold or free-shipping coupon is active', () => {
        const overThreshold = resolveLocationShipping({
            shippingAddress: { state: 'AB' },
            subtotal: 150000,
            freeShippingThreshold: 150000
        });
        expect(overThreshold.shippingCost).toBe(0);
        expect(overThreshold.isFree).toBe(true);

        const couponFree = resolveLocationShipping({
            shippingAddress: { state: 'LA', deliveryZone: 'lagos_far_outskirts' },
            subtotal: 30000,
            freeShippingThreshold: 150000,
            isFreeShippingCoupon: true
        });
        expect(couponFree.shippingCost).toBe(0);
        expect(couponFree.isFree).toBe(true);
    });

    it('never grants free shipping when freeShippingThreshold is null or blank unless a free-shipping coupon is used', () => {
        const disabledLagos = resolveLocationShipping({
            shippingAddress: { state: 'LA', deliveryZone: 'lagos_core_island' },
            subtotal: 500000,
            freeShippingThreshold: null
        });
        expect(disabledLagos.shippingCost).toBe(3500);
        expect(disabledLagos.isFree).toBe(false);

        const blankInterstate = resolveLocationShipping({
            shippingAddress: { state: 'FC' },
            subtotal: 500000,
            freeShippingThreshold: ''
        });
        expect(blankInterstate.shippingCost).toBe(5000);
        expect(blankInterstate.isFree).toBe(false);

        const disabledWithCoupon = resolveLocationShipping({
            shippingAddress: { state: 'FC' },
            subtotal: 25000,
            freeShippingThreshold: null,
            isFreeShippingCoupon: true
        });
        expect(disabledWithCoupon.shippingCost).toBe(0);
        expect(disabledWithCoupon.isFree).toBe(true);
    });
});

describe('OrderService location shipping enforcement', () => {
    let tempDir;
    let db;

    beforeEach(async () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavague-ship-'));
        process.env.DATABASE_PATH = path.join(tempDir, 'test.db');
        delete process.env.DATABASE_URL;
        delete process.env.PAYSTACK_SECRET_KEY;
        vi.resetModules();

        const dbModule = await import('../../src/config/db.js');
        db = dbModule.db;
        db.exec(`
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY, name TEXT, slug TEXT, category TEXT, price INTEGER,
                images TEXT, colors TEXT, sizes TEXT, inventory TEXT, tags TEXT
            );
            CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY, customer_name TEXT, customer_email TEXT, customer_phone TEXT,
                shipping_address TEXT, items TEXT, subtotal INTEGER, shipping_cost INTEGER,
                discount INTEGER, total INTEGER, payment_method TEXT, payment_status TEXT DEFAULT 'pending',
                order_status TEXT DEFAULT 'pending', notes TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS coupons (
                id TEXT PRIMARY KEY, code TEXT, type TEXT, value INTEGER, min_order_amount INTEGER,
                max_discount_amount INTEGER, usage_limit INTEGER, per_customer_limit INTEGER,
                usage_count INTEGER DEFAULT 0, applicable_categories TEXT, applicable_products TEXT,
                start_date TEXT, end_date TEXT, is_active INTEGER DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS coupon_usage (
                id INTEGER PRIMARY KEY AUTOINCREMENT, coupon_id TEXT, order_id TEXT,
                customer_email TEXT, discount_amount INTEGER, used_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
        `);
    });

    afterEach(() => {
        if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('computes Lagos and Interstate shipping server-side and rejects missing Lagos area or tampered totals', async () => {
        const { createOrder } = await import('../../src/services/orderService.js');
        const productService = {
            async getById() {
                return {
                    id: 'prod-tee',
                    name: 'Wave Tee',
                    category: 'tees',
                    price: 30000,
                    images: [{ src: '/assets/tshirts.jpg' }]
                };
            }
        };
        const inventoryService = {
            async reserveItems() {},
            async confirmReservation() {},
            async cancelReservation() {}
        };

        const basePayload = {
            customerName: 'Tunde Adeyemi',
            customerEmail: 'tunde@example.com',
            customerPhone: '08012345678',
            paymentMethod: 'manual',
            items: [{ id: 'prod-tee', quantity: 1, color: 'Black', size: 'L' }]
        };

        // 1. Lagos without deliveryZone rejected
        await expect(
            createOrder(
                {
                    ...basePayload,
                    shippingAddress: { address: '14 Admiralty Way', city: 'Lagos', state: 'LA', zip: '100001' },
                    total: 33500
                },
                productService,
                inventoryService,
                'https://la-vague.store'
            )
        ).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });

        // 2. Lagos Core Island with tampered lower total rejected
        await expect(
            createOrder(
                {
                    ...basePayload,
                    shippingAddress: {
                        address: '14 Admiralty Way',
                        city: 'Lagos',
                        state: 'LA',
                        deliveryZone: 'lagos_core_island',
                        zip: '100001'
                    },
                    total: 30000
                },
                productService,
                inventoryService,
                'https://la-vague.store'
            )
        ).rejects.toMatchObject({ statusCode: 400, code: 'PRICE_MISMATCH' });

        // 3. Valid Lagos Core Island order (₦30,000 + ₦3,500 = ₦33,500)
        const lagosOrder = await createOrder(
            {
                ...basePayload,
                shippingAddress: {
                    address: '14 Admiralty Way',
                    city: 'Lekki',
                    state: 'LA',
                    deliveryZone: 'lagos_core_island',
                    zip: '100001'
                },
                total: 33500
            },
            productService,
            inventoryService,
            'https://la-vague.store'
        );
        expect(lagosOrder.totals).toEqual({ subtotal: 30000, shipping: 3500, discount: 0, total: 33500 });
        const savedLagos = db
            .prepare('SELECT shipping_address, shipping_cost FROM orders WHERE id = ?')
            .get(lagosOrder.orderId);
        expect(savedLagos.shipping_cost).toBe(3500);
        expect(JSON.parse(savedLagos.shipping_address)).toMatchObject({
            state: 'LA',
            deliveryZone: 'lagos_core_island',
            deliveryZoneLabel: 'Lagos Core Island',
            deliveryEta: '3-5 business days'
        });

        // 4. Valid Interstate Abuja order (₦30,000 + ₦5,000 = ₦35,000)
        const abujaOrder = await createOrder(
            {
                ...basePayload,
                shippingAddress: {
                    address: '10 Aminu Kano Crescent',
                    city: 'Wuse 2',
                    state: 'AB',
                    zip: '900288'
                },
                total: 35000
            },
            productService,
            inventoryService,
            'https://la-vague.store'
        );
        expect(abujaOrder.totals).toEqual({ subtotal: 30000, shipping: 5000, discount: 0, total: 35000 });
        const savedAbuja = db
            .prepare('SELECT shipping_address, shipping_cost FROM orders WHERE id = ?')
            .get(abujaOrder.orderId);
        expect(savedAbuja.shipping_cost).toBe(5000);
        expect(JSON.parse(savedAbuja.shipping_address)).toMatchObject({
            state: 'AB',
            deliveryZone: 'interstate',
            deliveryEta: '5-7 business days'
        });
    });
});
