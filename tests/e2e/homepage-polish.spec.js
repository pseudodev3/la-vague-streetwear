import { test, expect } from '@playwright/test';
import { mockStoreProducts, mockStorefrontAPI } from '../helpers/e2e-storefront.js';

test.describe('Homepage visual polish', () => {
    for (const count of [2, 3]) {
        test(`lays out ${count} bestsellers as a ranked grid`, async ({ page }) => {
            await mockStorefrontAPI(page);
            await page.route('**/api/products', route =>
                route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        success: true,
                        products: mockStoreProducts.slice(0, count).map(product => ({
                            ...product,
                            tags: ['bestseller']
                        }))
                    })
                })
            );

            await page.goto('/');
            const featured = page.locator('#featuredProducts');
            await expect(featured.locator('.product-card')).toHaveCount(count);
            await expect(featured).toHaveClass(/featured-grid-ranked/);
            // The ranked shelf gives every piece its own tile: one column per
            // product on wide viewports, a two-up shelf below 1024px
            // (home-styles.css), so the column count is the layout invariant.
            const isCompactViewport = await page.evaluate(() => window.matchMedia('(max-width: 1024px)').matches);
            const columnCount = await featured.evaluate(
                element => getComputedStyle(element).gridTemplateColumns.split(' ').length
            );
            expect(columnCount).toBe(isCompactViewport ? Math.min(count, 2) : count);
            // Big rank numbers are removed; lead piece still gets the Most Wanted pill.
            await expect(featured.locator('.product-rank')).toHaveCount(0);
            await expect(featured.locator('.product-rank-flag')).toHaveCount(1);
            await expect(featured.locator('.product-rank-flag')).toHaveText('Most Wanted');
            await expect(featured.locator('.product-rank-flag')).toHaveCSS('position', 'absolute');
        });
    }

    test('centers the section cleanly when there is only one bestseller', async ({ page }) => {
        await mockStorefrontAPI(page);
        await page.route('**/api/products', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    products: [{ ...mockStoreProducts[0], badge: 'sale', tags: ['bestseller'] }]
                })
            })
        );

        await page.goto('/');
        const featured = page.locator('#featuredProducts');
        await expect(featured.locator('.product-card')).toHaveCount(1);
        await expect(featured).toHaveClass(/featured-grid-single/);
        await expect(featured).not.toHaveClass(/featured-grid-ranked/);
        await expect(featured.locator('.product-rank')).toHaveCount(0);
        await expect(featured.locator('.product-rank-flag')).toHaveCount(1);
        await expect(featured.locator('.product-rank-flag')).toHaveText('Most Wanted');
        await expect(featured.locator('.product-rank-flag')).toHaveCSS('position', 'absolute');
        // Lead card shows Most Wanted without a colliding SALE badge
        await expect(featured.locator('.product-card').first().locator('.product-badge')).toHaveCount(0);
    });

    test('ranks the bestseller shelf and keeps lookbook titles out of the UI', async ({ page }) => {
        await mockStorefrontAPI(page);
        await page.route('**/api/products', route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    success: true,
                    products: mockStoreProducts.slice(0, 4).map(product => ({
                        ...product,
                        tags: ['bestseller']
                    }))
                })
            })
        );

        await page.goto('/');
        const featured = page.locator('#featuredProducts');
        await expect(featured.locator('.product-card')).toHaveCount(4);
        await expect(featured).toHaveClass(/featured-grid-ranked/);
        // Four equal tiles on a wide viewport, a two-up shelf below 1024px
        // (home-styles.css). Every card auto-places into the grid — no card
        // spans rows the way the old editorial lead card did.
        const isCompactViewport = await page.evaluate(() => window.matchMedia('(max-width: 1024px)').matches);
        const columnCount = await featured.evaluate(
            element => getComputedStyle(element).gridTemplateColumns.split(' ').length
        );
        expect(columnCount).toBe(isCompactViewport ? 2 : 4);
        await expect(featured.locator('.product-card').first()).toHaveCSS('grid-row-start', 'auto');
        // Big rank numbers are removed; lead piece carries the Most Wanted pill.
        await expect(featured.locator('.product-rank')).toHaveCount(0);
        await expect(featured.locator('.product-rank-flag')).toHaveCount(1);
        await expect(featured.locator('.product-rank-flag')).toHaveText('Most Wanted');
        await expect(featured.locator('.product-rank-flag')).toHaveCSS('position', 'absolute');
        await expect(featured.locator('.product-card').first().locator('.product-badge')).toHaveCount(0);

        await expect(page.locator('.lookbook-item')).toHaveCount(7);
        await expect(page.locator('.lookbook-info h3')).toHaveCount(0);
        await expect(page.locator('#lightboxTitle')).toHaveCount(0);
        await page.locator('.lookbook-item').first().click();
        await expect(page.locator('#lightbox')).toHaveClass(/active/);
        await expect(page.locator('.lightbox-info h3')).toHaveCount(0);

        // The marquee clones its group to fill the viewport width, so the final
        // .marquee-group count is dynamic (home.js initMarquee rebuilds based on
        // viewport/group width). The real invariant is a seamless loop: at least two
        // groups, all carrying identical copy so the wrap is invisible.
        const groups = page.locator('.marquee-group');
        const count = await groups.count();
        expect(count).toBeGreaterThanOrEqual(2);
        const groupCopy = await groups.evaluateAll(items =>
            items.map(item => item.textContent.replace(/\s+/g, ' ').trim())
        );
        expect(groupCopy.every(copy => copy === groupCopy[0])).toBe(true);
    });

    test('does not rewrite unchanged ticker copy during the settings refresh', async ({ page }) => {
        await page.clock.install({ time: new Date('2030-01-01T12:00:00Z') });
        await mockStorefrontAPI(page);
        await page.goto('/');
        await page.waitForFunction(() => Boolean(window.GlobalSettings?.refreshTimer));

        // Watch the marquee SOURCE group only. initMarquee rebuilds the clone
        // groups whenever the source resizes (e.g. a web font swapping in late),
        // and those rebuilds legitimately mutate the track — they are not copy
        // rewrites and landed after earlier observers were installed, which made
        // this test flake on WebKit. The settings refresh may only touch the
        // source copy when a value actually changed, so the source subtree is
        // both the precise and the race-free thing to observe.
        await page.evaluate(() => {
            const source = document.querySelector('.marquee-group:not([data-marquee-clone="true"])');
            window.__marqueeMutationCount = 0;
            window.__marqueeObserver = new MutationObserver(records => {
                window.__marqueeMutationCount += records.length;
            });
            window.__marqueeObserver.observe(source, {
                childList: true,
                subtree: true,
                characterData: true
            });
        });

        await page.clock.fastForward(60000);
        await expect.poll(() => page.evaluate(() => window.__marqueeMutationCount)).toBe(0);
    });

    test('aligns all three About stat labels horizontally and uses a swipe filmstrip on mobile only', async ({
        page
    }) => {
        await mockStorefrontAPI(page);
        await page.goto('/');

        await page.locator('#about').scrollIntoViewIfNeeded();
        const labelTops = await page
            .locator('#about .about-stats .stat-label')
            .evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
        expect(labelTops).toHaveLength(3);
        expect(Math.abs(labelTops[1] - labelTops[0])).toBeLessThanOrEqual(1);
        expect(Math.abs(labelTops[2] - labelTops[0])).toBeLessThanOrEqual(1);

        const isMobileLookbook = await page.evaluate(() => window.matchMedia('(max-width: 600px)').matches);
        const collageDisplay = await page.locator('.lookbook-collage').evaluate(el => getComputedStyle(el).display);
        const kickerDisplay = await page
            .locator('.lookbook-mobile-kicker')
            .evaluate(el => getComputedStyle(el).display);

        if (isMobileLookbook) {
            expect(collageDisplay).toBe('flex');
            expect(kickerDisplay).toBe('flex');
        } else {
            expect(collageDisplay).toBe('grid');
            expect(kickerDisplay).toBe('none');
        }
    });

    test('enforces Ultimate UI/UX Floor invariants (overflow-x clip, solid announcement bar, tabular-nums, touch targets)', async ({
        page
    }) => {
        await mockStorefrontAPI(page);
        await page.goto('/');

        const floorState = await page.evaluate(() => {
            const htmlOverflowX = getComputedStyle(document.documentElement).overflowX;
            const bodyOverflowX = getComputedStyle(document.body).overflowX;
            const announcementBgImage = getComputedStyle(document.querySelector('.lv-top-bar')).backgroundImage;
            const logoOutlineStyle = getComputedStyle(document.querySelector('.nav-logo-img')).outlineStyle;
            const cartCountNumeric = getComputedStyle(document.getElementById('cartCount')).fontVariantNumeric;
            const statNumberNumeric = getComputedStyle(document.querySelector('.stat-number')).fontVariantNumeric;
            const visibleNavBtn =
                Array.from(document.querySelectorAll('.nav-actions .nav-btn')).find(
                    el => getComputedStyle(el).display !== 'none'
                ) || document.querySelector('.nav-btn');
            const navBtnRect = visibleNavBtn.getBoundingClientRect();
            const isTouchOrMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
            return {
                htmlOverflowX,
                bodyOverflowX,
                announcementBgImage,
                logoOutlineStyle,
                cartCountNumeric,
                statNumberNumeric,
                navBtnWidth: Math.round(navBtnRect.width),
                navBtnHeight: Math.round(navBtnRect.height),
                isTouchOrMobile
            };
        });

        expect(floorState.htmlOverflowX).toBe('clip');
        expect(floorState.bodyOverflowX).toBe('clip');
        expect(floorState.announcementBgImage).toBe('none');
        expect(floorState.logoOutlineStyle).toBe('none');
        expect(floorState.cartCountNumeric).toContain('tabular-nums');
        expect(floorState.statNumberNumeric).toContain('tabular-nums');
        if (floorState.isTouchOrMobile) {
            expect(floorState.navBtnWidth).toBeGreaterThanOrEqual(44);
            expect(floorState.navBtnHeight).toBeGreaterThanOrEqual(44);

            await expect(page.locator('#searchBtn')).toBeHidden();
            const menuBtn = page.locator('#mobileMenuBtn');
            await expect(menuBtn).toBeVisible();
            await menuBtn.click();
            await expect(page.locator('#mobileNavDrawer')).toHaveClass(/\bactive\b/);
            await expect(page.locator('#mobileNavDrawer .mobile-nav-title')).toHaveText('Menu');
            await expect(page.locator('#mobileNavDrawer .mobile-nav-logo')).toHaveCount(0);
            await expect(page.locator('#mobileNavSearchBtn')).toBeVisible();
            await expect(page.locator('#mobileNavDrawer a[href="/tops"]')).toBeVisible();
            await page.locator('#mobileNavClose').click();
            await expect(page.locator('#mobileNavDrawer')).not.toHaveClass(/\bactive\b/);
        } else {
            await expect(page.locator('#mobileMenuBtn')).toBeHidden();
            await expect(page.locator('#searchBtn')).toBeVisible();
        }
    });
});
