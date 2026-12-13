import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/scripts/utils.js';
import { injectProductSEO } from '../../netlify/edge-functions/product-seo.js';

const BrowserMedia = window.BrowserMedia;
const StorefrontCache = window.StorefrontCache;

describe('Storefront performance optimizations', () => {
    beforeEach(() => {
        sessionStorage.clear();
    });

    describe('BrowserMedia.optimizeImageURL', () => {
        it('injects responsive Cloudinary transforms into raw upload URLs', () => {
            const raw = 'https://res.cloudinary.com/demo/image/upload/v1700000000/la-vague/products/tee.jpg';
            expect(BrowserMedia.optimizeImageURL(raw, { width: 600 })).toBe(
                'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:good,c_limit,w_600/v1700000000/la-vague/products/tee.jpg'
            );
        });

        it('is idempotent when Cloudinary width or format transforms already exist', () => {
            const transformed =
                'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_400/v1/products/hoodie.webp';
            expect(BrowserMedia.optimizeImageURL(transformed, { width: 800 })).toBe(transformed);
        });

        it('leaves local assets, data URIs, and non-Cloudinary URLs untouched', () => {
            expect(BrowserMedia.optimizeImageURL('/assets/downtown.webp', { width: 600 })).toBe(
                '/assets/downtown.webp'
            );
            expect(BrowserMedia.optimizeImageURL('data:image/png;base64,AAAA', { width: 200 })).toBe(
                'data:image/png;base64,AAAA'
            );
            expect(BrowserMedia.optimizeImageURL('https://example.com/pic.jpg', { width: 600 })).toBe(
                'https://example.com/pic.jpg'
            );
        });
    });

    describe('StorefrontCache (SWR session cache)', () => {
        it('returns fresh cached products and ignores expired entries', () => {
            const sample = [{ id: 'p1', name: 'Wave Tee' }];
            StorefrontCache.setProducts(sample);
            expect(StorefrontCache.getProducts()).toEqual(sample);

            sessionStorage.setItem(
                StorefrontCache.PRODUCTS_KEY,
                JSON.stringify({ ts: Date.now() - StorefrontCache.TTL_MS - 1000, products: sample })
            );
            expect(StorefrontCache.getProducts()).toBeNull();
        });
    });

    describe('GlobalSettings.fetchSettingsData deduplication', () => {
        it('coalesces concurrent /api/config/settings requests into a single fetch', async () => {
            const payload = {
                success: true,
                settings: { shippingRate: 10000, freeShippingThreshold: 150000 }
            };
            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
                ok: true,
                json: async () => payload
            });

            window.GlobalSettings.pendingFetch = null;
            window.GlobalSettings.lastPayload = null;
            window.GlobalSettings.lastFetchedAt = 0;

            const [a, b, c] = await Promise.all([
                window.GlobalSettings.fetchSettingsData(),
                window.GlobalSettings.fetchSettingsData(),
                window.GlobalSettings.fetchSettingsData()
            ]);

            expect(fetchSpy).toHaveBeenCalledTimes(1);
            expect(a).toEqual(payload);
            expect(b).toEqual(payload);
            expect(c).toEqual(payload);
        });
    });

    describe('Edge Function SEO literal dollar-sign safety', () => {
        it('preserves literal $& and $$ sequences in product descriptions without regex interpolation', () => {
            const baseHtml = `<!doctype html><html><head><title>Product</title><meta name="description" content="Default"></head><body><h1 class="product-title" id="productTitle">Loading</h1><span id="breadcrumbProduct">Item</span></body></html>`;
            const html = injectProductSEO(baseHtml, {
                id: 'lv-dollar',
                slug: 'wave-tee',
                name: 'Wave $$ Tee',
                description: 'Heavyweight tee — worth $& and $100 in quality.',
                price: 45000,
                category: 'tees',
                images: ['/assets/tshirts.webp'],
                inventory: { 'Black-M': 5 }
            });
            expect(html).toContain('Wave $$ Tee');
            expect(html).toContain('worth $&amp; and $100 in quality.');
        });
    });

    describe('BrowserSecurity.swatchBackground (color name priority & two-tone swatches)', () => {
        const swatchBackground = window.BrowserSecurity.swatchBackground;

        it('prioritizes standard color names over mismatched picker hex values (e.g. "Pink" with black #111111)', () => {
            expect(swatchBackground({ name: 'Pink', value: '#111111' })).toBe('#ec4899');
            expect(swatchBackground({ name: 'Baby Pink', value: '#000000' })).toBe('#f9a8d4');
            expect(swatchBackground({ name: 'White', value: '#111111' })).toBe('#f5f5f5');
            expect(swatchBackground({ name: 'Black & Pink', value: '#111111', secondaryValue: '#2d6a4f' })).toBe(
                'linear-gradient(135deg, #111111 50%, #ec4899 50%)'
            );
        });

        it('renders diagonal split gradient when secondaryValue is provided for custom color names', () => {
            expect(swatchBackground({ name: 'Black & Olive', value: '#111111', secondaryValue: '#4b5320' })).toBe(
                'linear-gradient(135deg, #111111 50%, #4b5320 50%)'
            );
            expect(swatchBackground({ name: 'Custom Drop', value: '#111111', secondaryValue: '#ff5500' })).toBe(
                'linear-gradient(135deg, #111111 50%, #ff5500 50%)'
            );
        });

        it('auto-detects two-tone split swatches from existing color names like "Black & green"', () => {
            expect(swatchBackground({ name: 'Black & green', value: '#0a0a0a' })).toBe(
                'linear-gradient(135deg, #111111 50%, #2d6a4f 50%)'
            );
            expect(swatchBackground({ name: 'Black & Red', value: '#111111' })).toBe(
                'linear-gradient(135deg, #111111 50%, #e3262e 50%)'
            );
            expect(swatchBackground({ name: 'Black / White', value: '#111111' })).toBe(
                'linear-gradient(135deg, #111111 50%, #f5f5f5 50%)'
            );
            expect(swatchBackground({ name: 'Red & White', value: '#111111' })).toBe(
                'linear-gradient(135deg, #e3262e 50%, #f5f5f5 50%)'
            );
        });

        it('preserves explicit picker hex for custom names and sanitizes unsafe values', () => {
            expect(swatchBackground({ name: 'Sunset Drop', value: '#e3262e' })).toBe('#e3262e');
            expect(swatchBackground({ name: 'Bad', value: 'red; background-image: url(javascript:alert(1))' })).toBe(
                '#111111'
            );
        });
    });

    describe('activateAsyncStylesheets (CSP-safe non-blocking font activation)', () => {
        it('switches media="print" async stylesheets to media="all" when load fires', () => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.media = 'print';
            link.setAttribute('data-async-stylesheet', '');
            document.head.appendChild(link);

            try {
                window.activateAsyncStylesheets();
                expect(link.media).toBe('print');

                link.dispatchEvent(new Event('load'));
                expect(link.media).toBe('all');
            } finally {
                link.remove();
            }
        });
    });
});
