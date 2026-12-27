import { test, expect } from '@playwright/test';
import { mockStorefrontAPI } from '../helpers/e2e-storefront.js';

async function addFirstProduct(page) {
    await page.goto('/shop.html');
    const viewport = page.viewportSize();
    if (viewport && viewport.width <= 768) {
        const quickAddBtn = page.locator('.card-quick-add-btn').first();
        await expect(quickAddBtn).toBeVisible();
        await quickAddBtn.click();
        await expect(page.locator('#quickAddSheet')).toHaveClass(/\bactive\b/);
        await page.locator('#quickAddSubmitBtn').click();
        await expect(page.locator('#cartCount')).toHaveText('1');
        await expect(page.locator('#quickAddSheet')).not.toHaveClass(/\bactive\b/);
        return;
    }
    const addButton = page.locator('[data-shop-action="add-to-cart"]').first();
    await expect(addButton).toBeVisible();
    await addButton.click();
    await expect(page.locator('#cartCount')).toHaveText('1');
}

test.describe('Shopping cart', () => {
    test.beforeEach(async ({ page }) => {
        await mockStorefrontAPI(page);
    });

    test('adds a product from Shop and persists it', async ({ page }) => {
        await addFirstProduct(page);

        const before = await page.evaluate(() => JSON.parse(localStorage.getItem('cart') || '[]'));
        expect(before).toHaveLength(1);

        await page.reload();
        await expect(page.locator('#cartCount')).toHaveText('1');
    });

    test('opens the cart and updates quantity with delegated actions', async ({ page }) => {
        await addFirstProduct(page);
        await page.locator('#cartBtn').click();
        await expect(page.locator('#cartSidebar')).toHaveClass(/active/);

        await page.locator('[data-cart-action="increase"]').first().click();
        await expect(page.locator('#cartCount')).toHaveText('2');
        await expect(page.locator('.cart-item-qty span').first()).toHaveText('2');
    });

    test('removes a cart line with a delegated action', async ({ page }) => {
        await addFirstProduct(page);
        await page.locator('#cartBtn').click();
        await page.locator('[data-cart-action="remove"]').first().click();

        await expect(page.locator('#cartCount')).toHaveText('0');
        await expect(page.locator('.cart-empty')).toBeVisible();
    });

    test('does not render executable product attributes in the cart', async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.setItem(
                'cart',
                JSON.stringify([
                    {
                        id: 'lv-hoodie-001',
                        name: '<img src=x onerror="window.__xss=true">',
                        price: 145000,
                        image: '/assets/hoodie.jpg',
                        color: '<script>window.__xss=true</script>',
                        size: 'M',
                        quantity: 1
                    }
                ])
            );
        });

        await page.goto('/shop.html');
        await page.locator('#cartBtn').click();

        await expect(page.locator('.cart-item-name').first()).toContainText('<img');
        expect(await page.locator('#cartItems [onerror]').count()).toBe(0);
        expect(await page.locator('#cartItems script').count()).toBe(0);
        expect(await page.evaluate(() => window.__xss === true)).toBe(false);
    });

    test('renders as a compact bottom sheet on mobile and closes via backdrop, handle, or Escape', async ({ page }) => {
        const viewport = page.viewportSize();
        await addFirstProduct(page);
        await page.locator('#cartBtn').click();

        const sidebar = page.locator('#cartSidebar');
        await expect(sidebar).toHaveClass(/active/);
        await expect(sidebar).toHaveAttribute('aria-hidden', 'false');
        await expect(page.locator('.cart-item').first()).toBeVisible();

        // Wait for sheet entrance transition to settle before measuring bounding box
        if (viewport && viewport.width <= 768) {
            await expect
                .poll(async () => {
                    const currentBox = await sidebar.boundingBox();
                    return currentBox ? Math.abs(currentBox.y + currentBox.height - viewport.height) : Infinity;
                })
                .toBeLessThanOrEqual(2);
        } else {
            await page.waitForTimeout(350);
        }
        const box = await sidebar.boundingBox();
        expect(box).not.toBeNull();

        if (viewport && viewport.width <= 768) {
            // Bottom sheet must never take up the entire viewport height on mobile
            expect(box.y).toBeGreaterThan(viewport.height * 0.16);
            expect(box.height).toBeLessThan(viewport.height * 0.84);
            expect(Math.abs(box.y + box.height - viewport.height)).toBeLessThanOrEqual(2);
            await expect(page.locator('#cartSheetHandle')).toBeVisible();
            await expect(page.locator('#cartFooter a.btn-primary')).toBeInViewport();

            // Tapping the visible dimmed backdrop above the sheet closes it
            await page.locator('#cartOverlay').click({
                position: {
                    x: Math.round(viewport.width / 2),
                    y: Math.max(12, Math.round(box.y / 2))
                }
            });
            await expect(sidebar).not.toHaveClass(/active/);
            await expect(sidebar).toHaveAttribute('aria-hidden', 'true');
        } else if (viewport) {
            // Desktop keeps the right-hand slide-over drawer
            expect(box.width).toBeLessThanOrEqual(425);
            expect(box.height).toBeGreaterThanOrEqual(viewport.height - 2);
            await expect(page.locator('#cartSheetHandle')).toBeHidden();

            await page.keyboard.press('Escape');
            await expect(sidebar).not.toHaveClass(/active/);
        }
    });

    test('caps mobile bottom sheet height with many items and keeps checkout reachable', async ({ page }) => {
        const viewport = page.viewportSize();
        test.skip(!viewport || viewport.width > 768, 'Mobile-only sheet height cap assertion');

        await page.addInitScript(() => {
            const items = Array.from({ length: 6 }, (_, i) => ({
                id: `lv-hoodie-00${i + 1}`,
                name: `La Vague Heavyweight Piece #${i + 1}`,
                price: 45000 + i * 5000,
                image: '/assets/hoodie.jpg',
                color: 'Black',
                size: ['S', 'M', 'L', 'XL', 'M', 'L'][i],
                quantity: 1
            }));
            localStorage.setItem('cart', JSON.stringify(items));
        });

        await page.goto('/shop.html');
        await page.locator('#cartBtn').click();

        const sidebar = page.locator('#cartSidebar');
        await expect(sidebar).toHaveClass(/active/);
        await expect(page.locator('.cart-item')).toHaveCount(6);
        await expect(page.locator('#cartSheetCount')).toHaveText('6 items');

        await expect
            .poll(async () => {
                const currentBox = await sidebar.boundingBox();
                return currentBox ? Math.abs(currentBox.y + currentBox.height - viewport.height) : Infinity;
            })
            .toBeLessThanOrEqual(2);
        const box = await sidebar.boundingBox();
        expect(box).not.toBeNull();
        expect(box.y).toBeGreaterThanOrEqual(viewport.height * 0.16);
        expect(box.height).toBeLessThanOrEqual(viewport.height * 0.82 + 2);
        await expect(page.locator('#cartFooter a.btn-primary')).toBeInViewport();
    });

    test('respects reduced motion and restores focus on Escape', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await addFirstProduct(page);

        const opener = page.locator('#cartBtn');
        await opener.focus();
        await opener.click();

        const sidebar = page.locator('#cartSidebar');
        await expect(sidebar).toHaveClass(/active/);
        await expect(page.locator('#cartClose')).toBeFocused();

        const transform = await sidebar.evaluate(el => getComputedStyle(el).transform);
        expect(transform).toBe('none');

        await page.keyboard.press('Escape');
        await expect(sidebar).not.toHaveClass(/active/);
        await expect(opener).toBeFocused();
    });

    test('updates quantity and removes items snappily without waiting on slow stock checks', async ({ page }) => {
        await addFirstProduct(page);

        // Hold all subsequent stock checks open until explicitly released.
        // If +, -, and remove all update the UI while the stock API is still unresolved,
        // that deterministically proves none of them block on network latency.
        const heldRoutes = [];
        let inventoryRequests = 0;

        await page.route('**/api/products/inventory/check/**', async route => {
            inventoryRequests += 1;
            await new Promise(resolve => {
                heldRoutes.push(resolve);
            });
            if (page.isClosed()) return;
            try {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({ success: true, available: 5, inStock: true })
                });
            } catch {
                // Page/context already closed
            }
        });

        await page.locator('#cartBtn').click();
        await expect(page.locator('.cart-item').first()).toBeVisible();

        // Increase, decrease, and remove must all complete while the background stock check is still held
        await page.locator('[data-cart-action="increase"]').first().click();
        await expect(page.locator('.cart-item-qty span').first()).toHaveText('2');
        await expect(page.locator('#cartCount')).toHaveText('2');

        await page.locator('[data-cart-action="decrease"]').first().click();
        await expect(page.locator('.cart-item-qty span').first()).toHaveText('1');
        await expect(page.locator('#cartCount')).toHaveText('1');

        await page.locator('[data-cart-action="remove"]').first().click();
        await expect(page.locator('.cart-empty')).toBeVisible();
        await expect(page.locator('#cartCount')).toHaveText('0');

        // Confirm at least one background stock check was intercepted and stayed held throughout
        expect(inventoryRequests).toBeGreaterThanOrEqual(1);

        // Release held routes cleanly before context teardown
        while (heldRoutes.length > 0) {
            heldRoutes.pop()();
        }
        await page.unrouteAll({ behavior: 'ignoreErrors' });
    });

    test('renders redesigned wishlist sheet, supports instant remove, and restores focus on Escape', async ({
        page
    }) => {
        const viewport = page.viewportSize();
        await page.addInitScript(() => {
            localStorage.setItem('wishlist', JSON.stringify(['lv-hoodie-001']));
        });

        await page.goto('/shop.html');
        const opener = page.locator('#wishlistBtn');
        await opener.click();

        const sidebar = page.locator('#wishlistSidebar');
        await expect(sidebar).toHaveClass(/active/);
        await expect(sidebar).toHaveAttribute('aria-hidden', 'false');
        await expect(page.locator('#wishlistSheetCount')).toHaveText('1 item');
        await expect(page.locator('.wishlist-row')).toHaveCount(1);

        if (viewport && viewport.width <= 768) {
            await expect
                .poll(async () => {
                    const currentBox = await sidebar.boundingBox();
                    return currentBox ? Math.abs(currentBox.y + currentBox.height - viewport.height) : Infinity;
                })
                .toBeLessThanOrEqual(2);
        } else {
            await page.waitForTimeout(350);
        }
        const box = await sidebar.boundingBox();
        expect(box).not.toBeNull();
        if (viewport && viewport.width <= 768) {
            expect(box.y).toBeGreaterThan(viewport.height * 0.16);
            expect(box.height).toBeLessThan(viewport.height * 0.84);
            await expect(page.locator('#wishlistSheetHandle')).toBeVisible();
        } else if (viewport) {
            expect(box.width).toBeLessThanOrEqual(425);
            await expect(page.locator('#wishlistSheetHandle')).toBeHidden();
        }

        // Instant remove with zero lag
        await page.locator('[data-wishlist-action="remove"]').first().click();
        await expect(page.locator('#wishlistCount')).toHaveText('0');
        await expect(page.locator('.wishlist-empty')).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(sidebar).not.toHaveClass(/active/);
        await expect(sidebar).toHaveAttribute('aria-hidden', 'true');
        await expect(opener).toBeFocused();
    });

    test('opens mobile Quick Add bottom sheet from product cards to pick variant and add to cart', async ({ page }) => {
        const viewport = page.viewportSize();
        if (!viewport || viewport.width > 768) {
            await page.setViewportSize({ width: 390, height: 844 });
        }
        const activeViewport = page.viewportSize();

        await page.goto('/shop.html');
        const firstCard = page.locator('#productsGrid .product-card').first();
        const quickAddBtn = firstCard.locator('.card-quick-add-btn');
        await expect(quickAddBtn).toBeVisible();

        // Ensure the + trigger sits inside the card image frame as a subtle 30px architectural square
        const bounds = await firstCard.evaluate(card => {
            const img = card.querySelector('.product-image-wrapper').getBoundingClientRect();
            const btnEl = card.querySelector('.card-quick-add-btn');
            const btn = btnEl.getBoundingClientRect();
            const style = window.getComputedStyle(btnEl);
            return {
                insideX: btn.left >= img.left && btn.right <= img.right + 1,
                insideY: btn.top >= img.top && btn.bottom <= img.bottom + 1,
                width: Math.round(btn.width),
                height: Math.round(btn.height),
                borderRadius: style.borderRadius
            };
        });
        expect(bounds.insideX).toBe(true);
        expect(bounds.insideY).toBe(true);
        expect(bounds.width).toBeLessThanOrEqual(32);
        expect(bounds.height).toBeLessThanOrEqual(32);
        expect(bounds.borderRadius).toBe('8px');

        await quickAddBtn.click();
        const sheet = page.locator('#quickAddSheet');
        await expect(sheet).toHaveClass(/\bactive\b/);
        await expect(sheet).toHaveAttribute('aria-hidden', 'false');

        await expect
            .poll(async () => {
                const box = await sheet.boundingBox();
                return box ? Math.abs(box.y + box.height - activeViewport.height) : Infinity;
            })
            .toBeLessThanOrEqual(2);

        const sheetBox = await sheet.boundingBox();
        expect(sheetBox.y).toBeGreaterThan(activeViewport.height * 0.14);

        const sizeL = sheet.locator('.quick-add-size', { hasText: /^L$/ });
        if (await sizeL.isVisible()) {
            await sizeL.click();
            await expect(sizeL).toHaveClass(/\bactive\b/);
        }

        await expect(sheet.locator('#quickAddSubmitBtn')).toHaveText('Add to Cart');
        await sheet.locator('#quickAddSubmitBtn').click();
        await expect(page.locator('#cartCount')).toHaveText('1');
        await expect(sheet).not.toHaveClass(/\bactive\b/);

        const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cart') || '[]'));
        expect(stored).toHaveLength(1);
        expect(stored[0].size).toBe('L');

        // Also verify homepage featured product cards expose Quick Add on mobile
        await page.goto('/');
        const homeQuickAdd = page.locator('#featuredProducts .card-quick-add-btn').first();
        await expect(homeQuickAdd).toBeVisible();
        await homeQuickAdd.click();
        await expect(page.locator('#quickAddSheet')).toHaveClass(/\bactive\b/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#quickAddSheet')).not.toHaveClass(/\bactive\b/);
    });

    test('shows redesigned cart reminder on browsing pages and suppresses it on checkout', async ({ page }) => {
        await page.addInitScript(() => {
            localStorage.setItem('la-vague-storage-notice', '3.0');
            localStorage.setItem(
                'cart',
                JSON.stringify([
                    {
                        id: 'lv-hoodie-001',
                        name: 'Classic Oversized Hoodie',
                        price: 145000,
                        image: '/assets/hoodie.jpg',
                        color: 'Black',
                        size: 'L',
                        quantity: 1
                    }
                ])
            );
            localStorage.setItem('lastVisit', String(Date.now() - 2 * 60 * 60 * 1000));
        });

        // Must never appear on checkout
        await page.goto('/checkout.html');
        await expect(page.locator('#orderSummary')).toBeVisible();
        await page.waitForTimeout(2600);
        await expect(page.locator('#recoveryToast')).toHaveCount(0);

        // Re-age lastVisit and open Shop to verify calm obsidian reminder with proper singular copy
        await page.evaluate(() => {
            localStorage.setItem('lastVisit', String(Date.now() - 2 * 60 * 60 * 1000));
        });
        await page.goto('/shop.html');
        const toast = page.locator('#recoveryToast');
        await expect(toast).toBeVisible({ timeout: 5000 });
        await expect(toast).toContainText('Still in your cart');
        await expect(toast).toContainText('1 item');
        await expect(toast).not.toContainText('1 items');
        await expect(toast.locator('.recovery-view-btn')).toHaveText('View Cart');

        // Clicking View Cart opens the cart and dismisses the reminder for the session
        await toast.locator('.recovery-view-btn').click();
        await expect(page.locator('#cartSidebar')).toHaveClass(/\bactive\b/);
        await expect(toast).toHaveCount(0);

        await page.evaluate(() => {
            localStorage.setItem('lastVisit', String(Date.now() - 2 * 60 * 60 * 1000));
        });
        await page.reload();
        await page.waitForTimeout(2600);
        await expect(page.locator('#recoveryToast')).toHaveCount(0);
    });
});
