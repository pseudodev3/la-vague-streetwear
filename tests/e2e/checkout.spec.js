import { test, expect } from '@playwright/test';
import { mockStorefrontAPI, seedCheckoutCart } from '../helpers/e2e-storefront.js';

test.describe('Checkout', () => {
    test.beforeEach(async ({ page }) => {
        await mockStorefrontAPI(page);
        await seedCheckoutCart(page);
        await page.goto('/checkout.html');
        await expect(page.locator('#orderSummary')).toBeVisible();
    });

    test('renders the cart summary and calculates single location-based delivery fees for Lagos and Interstate', async ({
        page
    }) => {
        await expect(page.locator('#summaryItems')).toContainText('Classic Oversized Hoodie');
        await expect(page.locator('#summarySubtotal')).toHaveText('₦145,000');
        await expect(page.locator('input[name="shipping"]')).toHaveCount(0);
        await expect(page.locator('#summaryShipping')).toHaveText('Select state');
        await expect(page.locator('#summaryTotal')).toHaveText('₦145,000');
        await expect(page.locator('#lagosAreaGroup')).toBeHidden();

        // Selecting Lagos reveals the Lagos area dropdown and shows 3-5 business days
        await page.locator('#state').selectOption('LA');
        await expect(page.locator('#lagosAreaGroup')).toBeVisible();
        await expect(page.locator('#deliveryMethodTime')).toContainText('3-5 business days');

        await page.locator('#deliveryZone').selectOption('lagos_core_island');
        await expect(page.locator('#deliveryMethodName')).toContainText('Lagos Core Island');
        await expect(page.locator('#deliveryMethodPrice')).toHaveText('₦3,500');
        await expect(page.locator('#summaryShipping')).toHaveText('₦3,500');
        await expect(page.locator('#summaryTotal')).toHaveText('₦148,500');

        await page.locator('#deliveryZone').selectOption('lagos_outer_mainland');
        await expect(page.locator('#deliveryMethodPrice')).toHaveText('₦6,000');
        await expect(page.locator('#summaryShipping')).toHaveText('₦6,000');
        await expect(page.locator('#summaryTotal')).toHaveText('₦151,000');

        // Switching to Interstate hides Lagos area and applies fixed ₦5,000 (5-7 business days)
        await page.locator('#state').selectOption('AB');
        await expect(page.locator('#lagosAreaGroup')).toBeHidden();
        await expect(page.locator('#deliveryMethodName')).toHaveText('Interstate Delivery');
        await expect(page.locator('#deliveryMethodTime')).toContainText('5-7 business days');
        await expect(page.locator('#deliveryMethodPrice')).toHaveText('₦5,000');
        await expect(page.locator('#summaryShipping')).toHaveText('₦5,000');
        await expect(page.locator('#summaryTotal')).toHaveText('₦150,000');
    });

    test('keeps invalid checkout on the page and shows an error', async ({ page }) => {
        await page.locator('#placeOrderBtn').click();
        await expect(page).toHaveURL(/checkout\.html/);
        await expect(page.locator('.toast.error')).toContainText('Please fill in all required fields');
        await expect(page.locator('#checkoutErrorSummary')).toBeVisible();
        await expect(page.locator('#checkoutErrorSummary')).toContainText('State');
        await expect(page.locator('#email')).toBeFocused();
        await expect(page.locator('#state')).toHaveClass(/\berror\b/);
        await expect(page.locator('#state-error')).toHaveText('Select your state');
    });

    test('highlights a single missed field (like State), focuses it, and clears error live when fixed', async ({
        page
    }) => {
        await page.locator('#email').fill('buyer@example.com');
        await page.locator('#firstName').fill('Tunde');
        await page.locator('#lastName').fill('Adeyemi');
        await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1');
        await page.locator('#city').fill('Lagos');
        await page.locator('#zip').fill('100001');
        await page.locator('#phone').fill('08012345678');

        await page.locator('#placeOrderBtn').click();
        await expect(page.locator('#state')).toHaveClass(/\berror\b/);
        await expect(page.locator('#state')).toBeFocused();
        await expect(page.locator('#state-error')).toBeVisible();
        await expect(page.locator('#checkoutErrorSummary')).toContainText('1 field needs your attention');
        await expect(page.locator('#checkoutErrorSummary')).toContainText('State');

        await page.locator('#state').selectOption('LA');
        await expect(page.locator('#state')).not.toHaveClass(/\berror\b/);
        await expect(page.locator('#state-error')).toHaveCount(0);
        await expect(page.locator('#checkoutErrorSummary')).toBeHidden();

        // Submitting for Lagos without choosing a Lagos Area highlights and focuses #deliveryZone
        await page.locator('#placeOrderBtn').click();
        await expect(page.locator('#deliveryZone')).toHaveClass(/\berror\b/);
        await expect(page.locator('#deliveryZone')).toBeFocused();
        await expect(page.locator('#deliveryZone-error')).toHaveText('Select your Lagos delivery area');
        await expect(page.locator('#checkoutErrorSummary')).toContainText('Lagos Area');

        await page.locator('#deliveryZone').selectOption('lagos_core_island');
        await expect(page.locator('#deliveryZone')).not.toHaveClass(/\berror\b/);
        await expect(page.locator('#checkoutErrorSummary')).toBeHidden();
    });

    test('renders the redesigned Paystack transaction confirmation modal cleanly across pending and failed states', async ({
        page
    }) => {
        await page.route('**/api/config/paystack', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, configured: true, publicKey: 'pk_test_1234567890' })
            })
        );
        await page.route('**/api/csrf-token', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, csrfToken: 'test-csrf-token' })
            })
        );
        await page.route('**/api/orders', route =>
            route.fulfill({
                status: 201,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    orderId: 'LV-MODAL99',
                    paystack: { access_code: 'ac_test_123' }
                })
            })
        );
        let lookupStatus = 'pending';
        await page.route('**/api/orders/lookup', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    order: { id: 'LV-MODAL99', payment_status: lookupStatus }
                })
            })
        );
        await page.route('**/api/orders/verify-payment', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ verified: false, status: 'pending' })
            })
        );

        await page.addInitScript(() => {
            window.PAYSTACK_PUBLIC_KEY = 'pk_test_1234567890';
            window.PaystackPop = class {
                resumeTransaction(_code, callbacks) {
                    setTimeout(() => callbacks.onSuccess({ reference: 'ref_test_123' }), 50);
                }
            };
        });

        await page.goto('/checkout.html');
        await expect(page.locator('#orderSummary')).toBeVisible();

        await page.locator('#email').fill('buyer@example.com');
        await page.locator('#firstName').fill('Tunde');
        await page.locator('#lastName').fill('Adeyemi');
        await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1');
        await page.locator('#city').fill('Lagos');
        await page.locator('#state').selectOption('LA');
        await page.locator('#deliveryZone').selectOption('lagos_core_island');
        await page.locator('#zip').fill('100001');
        await page.locator('#phone').fill('08012345678');

        await page.locator('#placeOrderBtn').click();

        const dialog = page.locator('#paystack-modal [role="dialog"]');
        await expect(dialog).toBeVisible();
        await expect(page.locator('#paystack-status-title')).toHaveText('Confirming your payment');
        await expect(page.locator('.paystack-modal-ledger')).toContainText('#LV-MODAL99');
        await expect(page.locator('.paystack-modal-ledger')).toContainText('₦148,500');
        await expect(page.locator('#paystack-status-badge')).toHaveText('Verifying with Paystack');
        await expect(page.locator('#paystack-progress-wrap')).toBeVisible();

        // Flip lookup response to failed and verify clean transition (no stale pending icon or progress bar)
        lookupStatus = 'failed';
        await expect(page.locator('#paystack-status-title')).toHaveText('Payment not completed', { timeout: 6000 });
        await expect(page.locator('#paystack-status-icon')).toHaveClass(/\bis-error\b/);
        await expect(page.locator('#paystack-status-icon')).not.toHaveClass(/\bis-pending\b/);
        await expect(page.locator('#paystack-progress-wrap')).toBeHidden();
        await expect(page.locator('#paystack-modal-actions')).toContainText('Try again');

        await page.locator('.paystack-modal-close').click();
        await expect(page.locator('#paystack-modal')).toHaveCount(0);
    });

    test('keeps the single confirmation modal on payment success without jumping to a second confirmation screen', async ({
        page
    }) => {
        await page.route('**/api/config/paystack', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, configured: true, publicKey: 'pk_test_1234567890' })
            })
        );
        await page.route('**/api/csrf-token', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, csrfToken: 'test-csrf-token' })
            })
        );
        await page.route('**/api/orders', route =>
            route.fulfill({
                status: 201,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    orderId: 'LV-DONE77',
                    paystack: { access_code: 'ac_test_done' }
                })
            })
        );
        await page.route('**/api/orders/verify-payment', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ verified: true, status: 'paid' })
            })
        );
        await page.route('**/api/orders/lookup', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    order: {
                        id: 'LV-DONE77',
                        payment_status: 'paid',
                        order_status: 'processing',
                        total: 155000,
                        shippingAddress: {
                            address: '14 Admiralty Way',
                            apartment: 'Suite 4',
                            city: 'Lekki',
                            state: 'LA',
                            zip: '100001'
                        },
                        created_at: '2026-12-10T15:00:00Z',
                        items: [
                            {
                                name: 'Classic Oversized Hoodie',
                                color: 'Black',
                                size: 'L',
                                quantity: 1,
                                price: 145000,
                                image: '/assets/hoodie.jpg'
                            }
                        ]
                    }
                })
            })
        );

        await page.addInitScript(() => {
            window.PAYSTACK_PUBLIC_KEY = 'pk_test_1234567890';
            window.PaystackPop = class {
                resumeTransaction(_code, callbacks) {
                    setTimeout(() => callbacks.onSuccess({ reference: 'ref_done_77' }), 50);
                }
            };
        });

        await page.goto('/checkout.html');
        await expect(page.locator('#orderSummary')).toBeVisible();

        await page.locator('#email').fill('buyer@example.com');
        await page.locator('#firstName').fill('Tunde');
        await page.locator('#lastName').fill('Adeyemi');
        await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1');
        await page.locator('#city').fill('Lagos');
        await page.locator('#state').selectOption('LA');
        await page.locator('#deliveryZone').selectOption('lagos_core_island');
        await page.locator('#zip').fill('100001');
        await page.locator('#phone').fill('08012345678');

        await page.locator('#placeOrderBtn').click();

        await expect(page.locator('#paystack-status-title')).toHaveText('You’re all set.');
        await expect(page.locator('#paystack-status-badge')).toHaveText('Paid');
        await expect(page.locator('#paystack-progress-wrap')).toBeHidden();

        const trackBtn = page.locator('#paystack-modal-actions a[href="/track-order?order=LV-DONE77"]');
        const continueBtn = page.locator('#paystack-modal-actions a[href="/shop"]');
        await expect(trackBtn).toBeVisible();
        await expect(continueBtn).toBeVisible();

        const btnHeight = await continueBtn.evaluate(el => el.getBoundingClientRect().height);
        expect(btnHeight).toBeLessThanOrEqual(48);

        // Ensure it stays on this single modal and does not auto-redirect to /order-confirmation
        await page.waitForTimeout(1600);
        await expect(page).toHaveURL(/checkout\.html/);
        await expect(page.locator('#paystack-modal [role="dialog"]')).toBeVisible();

        // Clicking Track order carries order ID + sessionStorage email and auto-loads order tracking
        const trackHref = await trackBtn.getAttribute('href');
        expect(trackHref).toBe('/track-order?order=LV-DONE77');
        await page.goto('/track-order.html?order=LV-DONE77');
        await expect(page.locator('#orderId')).toHaveValue('LV-DONE77');
        await expect(page.locator('#email')).toHaveValue('buyer@example.com');
        await expect(page.locator('#orderResult')).toHaveClass(/\bactive\b/);
        await expect(page.locator('#resultOrderId')).toHaveText('Order #LV-DONE77');
        await expect(page.locator('#resultItems')).toHaveText('1 item');
        await expect(page.locator('#resultShipping')).toHaveText(
            '14 Admiralty Way, Suite 4, Lekki, Lagos, 100001, Nigeria'
        );
        await expect(page.locator('#resultTracking')).toHaveCount(0);

        const thumbBox = await page
            .locator('#orderItems .order-item-image')
            .first()
            .evaluate(el => {
                const rect = el.getBoundingClientRect();
                return { width: rect.width, height: rect.height };
            });
        expect(thumbBox.width).toBeLessThanOrEqual(66);
        expect(thumbBox.height).toBeLessThanOrEqual(82);
    });

    test('escapes persisted cart data in the order summary', async ({ page }) => {
        await page.evaluate(() => {
            const cart = JSON.parse(localStorage.getItem('cart') || '[]');
            cart[0].name = '<img src=x onerror="window.__checkoutXss=true">';
            cart[0].color = '<script>window.__checkoutXss=true</script>';
            localStorage.setItem('cart', JSON.stringify(cart));
        });

        await page.reload();

        await expect(page.locator('.summary-item-name')).toContainText('<img');
        expect(await page.locator('#summaryItems [onerror]').count()).toBe(0);
        expect(await page.locator('#summaryItems script').count()).toBe(0);
        expect(await page.evaluate(() => window.__checkoutXss === true)).toBe(false);
    });

    test('redirects to Shop when the cart is empty', async ({ page }) => {
        await page.evaluate(() => localStorage.removeItem('cart'));
        await page.goto('/checkout.html');
        await expect(page).toHaveURL(/shop\.html/);
    });

    test('uses clean /checkout link in the cart sidebar and clears cart on order confirmation', async ({ page }) => {
        await expect(page.locator('#cartFooter a.btn-primary')).toHaveAttribute('href', '/checkout');

        await page.goto('/order-confirmation.html?order=LV-TEST1234&status=success');
        await expect(page.locator('#orderNumber')).toHaveText('LV-TEST1234');
        await expect(page.locator('#cartCount')).toHaveText('0');
        const remainingCart = await page.evaluate(() => JSON.parse(localStorage.getItem('cart') || '[]'));
        expect(remainingCart).toEqual([]);
    });

    test('renders mobile delivery and payment cards cleanly and removes white footer payment pads', async ({
        page
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('#state').selectOption('AB');

        const deliveryLayout = await page.locator('#deliverySummaryCard').evaluate(card => {
            const info = card.querySelector('.delivery-summary-info').getBoundingClientRect();
            const price = card.querySelector('.delivery-summary-price').getBoundingClientRect();
            return {
                infoRight: info.right,
                priceLeft: price.left,
                infoTop: info.top,
                priceTop: price.top,
                infoBottom: info.bottom
            };
        });
        expect(deliveryLayout.priceLeft).toBeGreaterThanOrEqual(deliveryLayout.infoRight - 1);
        expect(deliveryLayout.priceTop).toBeLessThan(deliveryLayout.infoBottom);

        const paymentLayout = await page
            .locator('.payment-method')
            .first()
            .evaluate(method => {
                const radio = method.querySelector('input[type="radio"]').getBoundingClientRect();
                const title = method.querySelector('.payment-method-title').getBoundingClientRect();
                const icons = method.querySelector('.payment-icons').getBoundingClientRect();
                const sub = method.querySelector('.payment-method-sub').getBoundingClientRect();
                return {
                    radioTop: radio.top,
                    titleTop: title.top,
                    titleBottom: title.bottom,
                    titleWidth: title.width,
                    iconsLeft: icons.left,
                    titleRight: title.right,
                    subTop: sub.top,
                    subWidth: sub.width
                };
            });
        expect(paymentLayout.iconsLeft).toBeGreaterThanOrEqual(paymentLayout.titleRight - 1);
        expect(paymentLayout.subTop).toBeGreaterThanOrEqual(paymentLayout.titleBottom - 1);
        expect(paymentLayout.subWidth).toBeGreaterThan(paymentLayout.titleWidth);

        await expect
            .poll(() =>
                page
                    .locator('.payment-method')
                    .first()
                    .evaluate(method => {
                        const imgs = Array.from(method.querySelectorAll('img'));
                        return imgs.length >= 4 && imgs.every(img => img.complete && img.naturalWidth > 0);
                    })
            )
            .toBe(true);

        const paymentTrust = await page
            .locator('.payment-method')
            .first()
            .evaluate(method => {
                const borderColor = getComputedStyle(method).borderTopColor;
                const radio = method.querySelector('input[type="radio"]');
                return {
                    radioChecked: Boolean(radio && radio.checked && radio.value === 'paystack'),
                    borderColor
                };
            });
        expect(paymentTrust.radioChecked).toBe(true);
        expect(paymentTrust.borderColor).not.toContain('227, 38, 46');
        await expect(page.locator('.payment-note-lock')).toBeVisible();
        await expect(page.locator('.payment-accepted-brands')).toBeVisible();

        const footerPaystack = page.locator('.footer-bottom .payment-paystack');
        await footerPaystack.scrollIntoViewIfNeeded();
        await expect
            .poll(() =>
                footerPaystack.evaluate(el => {
                    const img = el.querySelector('img');
                    return Boolean(img && img.complete && img.naturalWidth > 0);
                })
            )
            .toBe(true);

        const footerPayments = await footerPaystack.evaluate(el => {
            const style = getComputedStyle(el);
            return {
                bg: style.backgroundColor,
                paddingTop: style.paddingTop
            };
        });
        expect(footerPayments.bg).toBe('rgba(0, 0, 0, 0)');
        expect(footerPayments.paddingTop).toBe('0px');

        const footerSections = page.locator('.footer .footer-links');
        await expect(footerSections.first().locator('ul')).toBeHidden();
        const collapsedHeight = await page.locator('footer.footer').evaluate(el => el.getBoundingClientRect().height);
        expect(collapsedHeight).toBeLessThan(520);

        await footerSections.nth(0).locator('h4').click();
        await expect(footerSections.nth(0)).toHaveClass(/is-open/);
        await expect(footerSections.nth(0).locator('ul')).toBeVisible();

        await footerSections.nth(1).locator('h4').click();
        await expect(footerSections.nth(1)).toHaveClass(/is-open/);
        await expect(footerSections.nth(0)).not.toHaveClass(/is-open/);
    });

    test('computes percentage coupon discount on subtotal only so checkout total matches backend', async ({ page }) => {
        let couponValidationPayload = null;
        let submittedOrderPayload = null;

        await page.route('**/api/config/paystack', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, configured: false, publicKey: '' })
            })
        );
        await page.route('**/api/csrf-token', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, csrfToken: 'test-csrf-token' })
            })
        );

        await page.route('**/api/orders/validate-coupon', async route => {
            couponValidationPayload = route.request().postDataJSON();
            const discount = Math.round(Number(couponValidationPayload.cartTotal) * 0.1);
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    valid: true,
                    coupon: { id: 'cpn-10', code: 'SAVE10', type: 'percentage', discount }
                })
            });
        });

        await page.route('**/api/orders', async route => {
            submittedOrderPayload = route.request().postDataJSON();
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    orderId: 'LV-COUPON10',
                    totals: { subtotal: 145000, shipping: 3500, discount: 14500, total: 134000 }
                })
            });
        });

        await page.locator('#state').selectOption('LA');
        await page.locator('#deliveryZone').selectOption('lagos_core_island');

        await expect(page.locator('#summarySubtotal')).toHaveText('₦145,000');
        await expect(page.locator('#summaryShipping')).toHaveText('₦3,500');

        await page.locator('#discountCode').fill('SAVE10');
        await page.locator('#applyDiscount').click();

        // Discount must be calculated on subtotal (145000), not subtotal + shipping (148500)
        await expect(page.locator('#summaryDiscount')).toHaveText('-₦14,500');
        await expect(page.locator('#summaryTotal')).toHaveText('₦134,000');
        expect(couponValidationPayload.cartTotal).toBe(145000);

        await page.locator('#email').fill('buyer@example.com');
        await page.locator('#firstName').fill('Tunde');
        await page.locator('#lastName').fill('Adeyemi');
        await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1');
        await page.locator('#city').fill('Lagos');
        await page.locator('#zip').fill('100001');
        await page.locator('#phone').fill('08012345678');

        await page.locator('#placeOrderBtn').click();

        await expect.poll(() => submittedOrderPayload).not.toBeNull();
        expect(submittedOrderPayload.discountCode).toBe('SAVE10');
        expect(submittedOrderPayload.subtotal).toBe(145000);
        expect(submittedOrderPayload.shippingAddress.deliveryZone).toBe('lagos_core_island');
        expect(submittedOrderPayload.shippingCost).toBe(3500);
        expect(submittedOrderPayload.discount).toBe(14500);
        expect(submittedOrderPayload.total).toBe(134000);
    });

    test('retries transient 503 CSRF response automatically and starts Paystack checkout', async ({ page }) => {
        let csrfAttempts = 0;
        let orderCreated = false;

        await page.addInitScript(() => {
            window.PaystackPop = class {
                resumeTransaction(accessCode, callbacks) {
                    window.__paystackResumed = accessCode;
                    callbacks.onCancel?.();
                }
            };
        });

        await page.route('https://js.paystack.co/**', route =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
        );
        await page.route('**/api/config/paystack', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, configured: true, publicKey: 'pk_test_retry' })
            })
        );
        await page.route('**/api/csrf-token', route => {
            csrfAttempts += 1;
            if (csrfAttempts === 1) {
                return route.fulfill({
                    status: 503,
                    contentType: 'application/json',
                    body: JSON.stringify({ success: false, error: 'Network error. Please check your connection.' })
                });
            }
            return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, csrfToken: 'recovered-csrf-token' })
            });
        });
        await page.route('**/api/orders', route => {
            orderCreated = true;
            return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    orderId: 'LV-RETRY1',
                    paystack: { access_code: 'ac_retry_ok' }
                })
            });
        });

        await page.goto('/checkout.html');
        await page.locator('#state').selectOption('LA');
        await page.locator('#deliveryZone').selectOption('lagos_core_island');
        await page.locator('#email').fill('buyer@example.com');
        await page.locator('#firstName').fill('Emmy');
        await page.locator('#lastName').fill('Test');
        await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1');
        await page.locator('#city').fill('Lagos');
        await page.locator('#zip').fill('100001');
        await page.locator('#phone').fill('08012345678');

        // Count only CSRF requests triggered by clicking Complete Order
        csrfAttempts = 0;
        await page.locator('#placeOrderBtn').click();

        await expect.poll(() => orderCreated).toBe(true);
        expect(csrfAttempts).toBe(2);
    });

    test('shows a clear rate-limit message if CSRF token stays 429 after retry', async ({ page }) => {
        let csrfAttempts = 0;

        await page.route('https://js.paystack.co/**', route =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
        );
        await page.route('**/api/config/paystack', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, configured: true, publicKey: 'pk_test_429' })
            })
        );
        await page.route('**/api/csrf-token', route => {
            csrfAttempts += 1;
            return route.fulfill({
                status: 429,
                contentType: 'application/json',
                body: JSON.stringify({ success: false, error: 'Too many requests.', code: 'RATE_LIMIT' })
            });
        });

        await page.goto('/checkout.html');
        await page.locator('#state').selectOption('LA');
        await page.locator('#deliveryZone').selectOption('lagos_core_island');
        await page.locator('#email').fill('buyer@example.com');
        await page.locator('#firstName').fill('Emmy');
        await page.locator('#lastName').fill('Test');
        await page.locator('#address').fill('14 Admiralty Way, Lekki Phase 1');
        await page.locator('#city').fill('Lagos');
        await page.locator('#zip').fill('100001');
        await page.locator('#phone').fill('08012345678');

        // Count only CSRF requests triggered by clicking Complete Order
        csrfAttempts = 0;
        await page.locator('#placeOrderBtn').click();

        await expect(page.locator('#toastContainer .toast-message').last()).toContainText(
            'Too many requests right now'
        );
        expect(csrfAttempts).toBe(2);
    });
});
