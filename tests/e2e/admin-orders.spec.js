import { test, expect } from '@playwright/test';

const CSRF_TOKEN = 'c'.repeat(64);

test.describe('Admin paid vs. unpaid orders workflow', () => {
    test('separates paid and unpaid orders into tabs and reconciles a verified Paystack payment', async ({ page }) => {
        let orders = [
            {
                id: 'LV-UNPAID-101',
                customer_name: 'Chidi Nwosu',
                customer_email: 'chidi@example.com',
                customer_phone: '08030001111',
                shipping_address: { state: 'Lagos', city: 'Lekki', address: '14 Admiralty Way' },
                items: [{ id: 'p1', name: 'Classic Tracksuit', color: 'Black', size: 'L', quantity: 1, price: 70000 }],
                subtotal: 70000,
                shipping_cost: 5000,
                discount: 0,
                total: 75000,
                payment_method: 'paystack',
                payment_status: 'pending',
                payment_reference: 'LV-UNPAID-101',
                order_status: 'pending',
                created_at: '2026-12-27T13:15:00Z'
            },
            {
                id: 'LV-PAID-202',
                customer_name: 'Ada Okafor',
                customer_email: 'ada@example.com',
                customer_phone: '08011112222',
                shipping_address: { state: 'Lagos', city: 'VI', address: '22 Adeola Odeku' },
                items: [{ id: 'p1', name: 'Classic Tracksuit', color: 'Black', size: 'L', quantity: 1, price: 70000 }],
                subtotal: 70000,
                shipping_cost: 5000,
                discount: 0,
                total: 75000,
                payment_method: 'paystack',
                payment_status: 'paid',
                payment_reference: 'LV-PAID-202',
                order_status: 'processing',
                created_at: '2026-12-26T18:20:00Z'
            }
        ];

        await page.route('https://fonts.googleapis.com/**', route => route.abort());
        await page.route('https://fonts.gstatic.com/**', route => route.abort());
        await page.route('**/api/csrf-token', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, csrfToken: CSRF_TOKEN })
            })
        );

        await page.route('**/api/admin/**', async route => {
            const url = new URL(route.request().url());
            const pathname = url.pathname;

            if (pathname.endsWith('/session')) {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ success: true, authenticated: true, customPasswordConfigured: true })
                });
                return;
            }

            if (pathname.endsWith('/stats')) {
                const paid = orders.filter(o => o.payment_status === 'paid');
                const toFulfill = paid.filter(o => o.order_status === 'pending' || o.order_status === 'processing');
                const unpaid = orders.filter(o => o.payment_status !== 'paid' && o.payment_status !== 'refunded');
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        success: true,
                        stats: {
                            totalOrders: paid.length,
                            pendingOrders: toFulfill.length,
                            unpaidOrders: unpaid.length,
                            totalRevenue: paid.reduce((sum, o) => sum + o.total, 0),
                            recentOrders: paid.slice(0, 5)
                        }
                    })
                });
                return;
            }

            if (pathname.endsWith('/verify-paystack')) {
                orders = orders.map(o =>
                    o.id === 'LV-UNPAID-101' ? { ...o, payment_status: 'paid', order_status: 'processing' } : o
                );
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        success: true,
                        reconciled: true,
                        paystackStatus: 'success',
                        paymentStatus: 'paid',
                        orderStatus: 'processing',
                        message: 'Payment confirmed on Paystack. Order moved to Paid Orders.'
                    })
                });
                return;
            }

            if (pathname.endsWith('/orders')) {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ success: true, orders })
                });
                return;
            }

            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    stats: { totalProducts: 6 },
                    notes: [],
                    products: [],
                    lowStock: [],
                    customers: [],
                    reviews: [],
                    settings: {}
                })
            });
        });

        await page.goto('/admin.html');
        await expect(page.locator('#dashboard')).toBeVisible();

        // Dashboard Overview shows only paid Recent Orders and accurate To Fulfill count
        await expect(page.locator('#statOrders')).toHaveText('1');
        await expect(page.locator('#statPending')).toHaveText('1');
        await expect(page.locator('#recentOrdersTable')).toContainText('LV-PAID-202');
        await expect(page.locator('#recentOrdersTable')).not.toContainText('LV-UNPAID-101');

        // Navigate to Orders (handles both desktop sidebar and mobile bottom nav)
        const mobileOrdersTab = page.locator('#mobileBottomNav [data-mobile-section="orders"]');
        if (await mobileOrdersTab.isVisible()) {
            await mobileOrdersTab.click();
        } else {
            await page.locator('.nav-item[data-section="orders"]').click();
        }

        // Paid Orders tab is active by default and hides unpaid noise
        await expect(page.locator('#paidOrdersTabCount')).toHaveText('1');
        await expect(page.locator('#unpaidOrdersTabCount')).toHaveText('1');
        await expect(page.locator('#ordersTable')).toContainText('LV-PAID-202');
        await expect(page.locator('#ordersTable')).not.toContainText('LV-UNPAID-101');

        // Switch to Unpaid tab and verify Check Paystack reconciles order into Paid Orders
        await page.locator('#ordersTabUnpaid').click();
        await expect(page.locator('#unpaidOrdersHint')).toBeVisible();
        await expect(page.locator('#ordersTable')).toContainText('LV-UNPAID-101');
        await expect(page.locator('#ordersTable .payment-badge')).toHaveText('Pending');

        await page.locator('#ordersTable button', { hasText: 'Check Paystack' }).click();
        await expect(page.locator('#paidOrdersTabCount')).toHaveText('2');
        await expect(page.locator('#unpaidOrdersTabCount')).toHaveText('0');
        await expect(page.locator('#ordersTable')).toContainText('No unpaid checkout attempts');

        await page.locator('#ordersTabPaid').click();
        await expect(page.locator('#ordersTable')).toContainText('LV-UNPAID-101');
        await expect(page.locator('#ordersTable')).toContainText('LV-PAID-202');
    });
});
