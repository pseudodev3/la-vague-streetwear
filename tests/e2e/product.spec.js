import { test, expect } from '@playwright/test';
import { mockStoreProduct, mockStorefrontAPI } from '../helpers/e2e-storefront.js';

test.describe('Product page', () => {
    test.beforeEach(async ({ page }) => {
        await mockStorefrontAPI(page);
        await page.goto(`/product.html?slug=${mockStoreProduct.slug}`);
        await expect(page.locator('#productContent')).toBeVisible();
    });

    test('renders live product data in NGN', async ({ page }) => {
        await expect(page.locator('#productTitle')).toHaveText(mockStoreProduct.name);
        await expect(page.locator('#productPrice')).toContainText('₦145,000');
        await expect(page.locator('#mainImage')).toHaveAttribute('src', /hoodie\.jpg/);
    });

    test('renders color and size controls without inline script handlers', async ({ page }) => {
        const color = page.locator('#colorSelector [data-product-action="select-color"]').first();
        const size = page.locator('#sizeSelector [data-product-action="select-size"]').first();

        await expect(color).toBeVisible();
        await expect(size).toBeVisible();
        await expect(color).not.toHaveAttribute('onclick');
        await expect(size).not.toHaveAttribute('onclick');
    });

    test('adds an in-stock product through the shared cart gate', async ({ page }) => {
        await page.locator('#sizeSelector [data-product-action="select-size"]').first().click();
        await page.locator('#addToCartBtn').click();

        await expect(page.locator('#cartCount')).toHaveText('1');
        const cart = await page.evaluate(() => JSON.parse(localStorage.getItem('cart') || '[]'));
        expect(cart).toHaveLength(1);
        expect(cart[0]).toMatchObject({ id: mockStoreProduct.id, color: 'Black', quantity: 1 });
    });

    test('opens the size guide through event listeners', async ({ page }) => {
        await page.locator('#sizeGuideBtn').click();
        await expect(page.locator('#sizeGuideModal')).toHaveClass(/active/);
        await expect(page.locator('#sizeGuideContent')).toContainText('Oversized Fit');
        await page.locator('#sizeGuideClose').click();
        await expect(page.locator('#sizeGuideModal')).not.toHaveClass(/active/);
        await page.locator('#sizeGuideBtn').click();
        await page.keyboard.press('Escape');
        await expect(page.locator('#sizeGuideModal')).not.toHaveClass(/active/);
    });

    test('renders related products as safe links', async ({ page }) => {
        const related = page.locator('#relatedGrid .product-card').first();
        await expect(related).toBeVisible();
        await expect(related).toHaveAttribute('href', /product\.html\?slug=/);
        await expect(related).not.toHaveAttribute('onclick');
    });

    test('scrolls the review modal cleanly so the Submit Review button is reachable on desktop and mobile', async ({
        page
    }) => {
        await page.locator('#writeReviewBtn').scrollIntoViewIfNeeded();
        await page.locator('#writeReviewBtn').click();

        const modal = page.locator('#reviewModal');
        const content = page.locator('#reviewModal .review-modal-content');
        const submitBtn = page.locator('#reviewForm button[type="submit"]');

        await expect(modal).toHaveClass(/active/);
        await expect(content).toHaveCSS('overflow-y', 'auto');

        await submitBtn.scrollIntoViewIfNeeded();
        await expect(submitBtn).toBeVisible();

        const bounds = await page.evaluate(() => {
            const m = document.getElementById('reviewModal').getBoundingClientRect();
            const b = document.querySelector('#reviewForm button[type="submit"]').getBoundingClientRect();
            const h = document.querySelector('#reviewModal .review-modal-header h3').getBoundingClientRect();
            const x = document.getElementById('reviewModalCloseX').getBoundingClientRect();
            return {
                modalBottom: m.bottom,
                btnTop: b.top,
                btnBottom: b.bottom,
                viewportHeight: window.innerHeight,
                titleCenterY: h.top + h.height / 2,
                closeCenterY: x.top + x.height / 2
            };
        });

        expect(bounds.btnBottom).toBeLessThanOrEqual(bounds.modalBottom + 2);
        expect(bounds.btnBottom).toBeLessThanOrEqual(bounds.viewportHeight + 2);
        expect(Math.abs(bounds.closeCenterY - bounds.titleCenterY)).toBeLessThanOrEqual(2);

        await page.locator('#reviewModalCloseX').click();
        await expect(modal).not.toHaveClass(/active/);
    });

    test('defaults to an in-stock color, marks sold-out swatches, and shows a clear switch message when a sold-out color is clicked', async ({
        page
    }) => {
        const partialProduct = {
            ...mockStoreProduct,
            slug: 'partial-color-hoodie',
            colors: [
                { name: 'White', value: '#ffffff' },
                { name: 'Black', value: '#0a0a0a' }
            ],
            sizes: ['M', 'L'],
            inventory: {
                'White-M': 0,
                'White-L': 0,
                'Black-M': 4,
                'Black-L': 2
            }
        };

        await page.route('**/api/products/partial-color-hoodie', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, product: partialProduct })
            })
        );

        await page.goto('/product.html?slug=partial-color-hoodie');
        await expect(page.locator('#productContent')).toBeVisible();

        // Automatically defaults to Black (in-stock) instead of White (sold out)
        await expect(page.locator('#selectedColor')).toHaveText('Black');
        const whiteBtn = page.locator('#colorSelector [data-value="White"]');
        const blackBtn = page.locator('#colorSelector [data-value="Black"]');
        await expect(blackBtn).toHaveClass(/\bactive\b/);
        await expect(whiteBtn).toHaveClass(/\bis-soldout\b/);

        // Clicking White keeps it inspectable and immediately explains it's sold out + offers Black
        await whiteBtn.click();
        await expect(page.locator('#selectedColor')).toContainText('White');
        await expect(page.locator('#selectedColor')).toContainText('Sold out');
        await expect(page.locator('#stockStatus')).toContainText('White is currently sold out');
        await expect(page.locator('#stockStatus')).toContainText('Available in');
        await expect(page.locator('#addToCartBtn')).toBeDisabled();
        await expect(page.locator('#addToCartBtn')).toContainText('Sold Out');

        // One-click switch inside the status notice returns to Black
        await page.locator('#stockStatus .stock-alt-switch[data-value="Black"]').click();
        await expect(page.locator('#selectedColor')).toHaveText('Black');
        await expect(page.locator('#sizeSelector [data-value="M"]')).toBeEnabled();
    });

    test('shows sticky Add to Cart bar on mobile when scrolled past actions and hides it on desktop', async ({
        page
    }) => {
        const isMobile = await page.evaluate(() => window.matchMedia('(max-width: 768px)').matches);
        const stickyBar = page.locator('#mobileStickyCta');
        const cookieAccept = page.locator('#cookie-accept-btn');
        if (await cookieAccept.isVisible()) await cookieAccept.click();

        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        if (isMobile) {
            await expect(stickyBar).toHaveClass(/\bis-visible\b/);
            await expect(page.locator('#stickyAddToCartBtn')).toHaveText('Select Size');

            await page.locator('#stickyAddToCartBtn').click();
            await page.locator('#sizeSelector [data-product-action="select-size"]').first().click();
            await expect(page.locator('#stickyAddToCartBtn')).toHaveText('Add to Cart');
        } else {
            await expect(stickyBar).toBeHidden();
        }
    });

    test('hides gallery prev/next controls on single-image products and cycles cleanly on multi-image products', async ({
        page
    }) => {
        // Default mockStoreProduct has 2 images: prev/next/counter must be visible and cycle cleanly
        const prevBtn = page.locator('#galleryPrev');
        const nextBtn = page.locator('#galleryNext');
        const counter = page.locator('#galleryCounter');

        await expect(prevBtn).toBeVisible();
        await expect(nextBtn).toBeVisible();
        await expect(prevBtn).toHaveAttribute('aria-label', 'Previous image');
        await expect(nextBtn).toHaveAttribute('aria-label', 'Next image');
        await expect(counter).toHaveText('1 / 2');

        await nextBtn.click();
        await expect(counter).toHaveText('2 / 2');
        await expect(page.locator('#mainImage')).toHaveAttribute('src', /hoodie2\.jpg/);

        await prevBtn.click();
        await expect(counter).toHaveText('1 / 2');
        await expect(page.locator('#mainImage')).toHaveAttribute('src', /hoodie\.jpg/);

        // Keyboard ArrowRight wraps cleanly
        await nextBtn.focus();
        await page.keyboard.press('ArrowRight');
        await expect(counter).toHaveText('2 / 2');

        // Single-image product hides prev/next/counter cleanly
        await page.goto('/product.html?slug=wave-box-logo-tee');
        await expect(page.locator('#productContent')).toBeVisible();
        await expect(prevBtn).toBeHidden();
        await expect(nextBtn).toBeHidden();
        await expect(counter).toBeHidden();
    });
});
