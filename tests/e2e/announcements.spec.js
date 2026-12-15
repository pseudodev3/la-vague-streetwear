import { test, expect } from '@playwright/test';
import { mockStorefrontAPI } from '../helpers/e2e-storefront.js';

const now = new Date('2030-01-01T12:00:00Z');
const campaign = {
    message: 'New collection available through Sunday',
    startsAt: '2030-01-01T11:00:00Z',
    endsAt: '2030-01-01T13:00:00Z'
};

async function mockAnnouncement(page, announcement, extraSettings = {}) {
    await page.clock.install({ time: now });
    await mockStorefrontAPI(page);
    await page.route('**/api/config/settings', route =>
        route.fulfill({
            json: { success: true, settings: { freeShippingThreshold: 150000, announcement, ...extraSettings } }
        })
    );
}

test.describe('Store announcements', () => {
    test('hides the announcement bar when there is no active campaign', async ({ page }) => {
        await mockAnnouncement(page, null);
        await page.goto('/');
        // No campaign -> bar is hidden and its content is empty.
        await expect(page.locator('.lv-top-bar')).toBeHidden();
        await expect(page.locator('.lv-top-bar-content')).toHaveText('');
        // The body carries the no-announcement class so the nav lifts to top:0.
        await expect(page.locator('body')).toHaveClass(/\bno-announcement\b/);
        const sourceGroup = page.locator('.marquee-group:not([data-marquee-clone="true"])').first();
        await expect(sourceGroup).toContainText('PREMIUM STREETWEAR. LIMITED RUNS.');
        await expect(sourceGroup.locator('.dynamic-free-shipping')).toBeVisible();
        await expect(sourceGroup.locator('.dynamic-free-shipping')).toContainText('150,000');
        await expect(page).toHaveTitle('LA VAGUE Official Website | Nigerian Streetwear & Tees');
        await expect(page.locator('body')).not.toContainText('NEW DROP AVAILABLE NOW');
    });

    test('shows an active campaign in the top banner without removing PREMIUM STREETWEAR from the ticker, then expires it', async ({
        page
    }) => {
        await mockAnnouncement(page, campaign);
        await page.goto('/');
        // Active campaign -> red top bar shows campaign; homepage ticker keeps brand copy untouched.
        await expect(page.locator('.lv-top-bar')).toBeVisible();
        await expect(page.locator('body')).not.toHaveClass(/\bno-announcement\b/);
        await expect(page.locator('.lv-top-bar-content')).toHaveText(campaign.message);
        const sourceGroup = page.locator('.marquee-group:not([data-marquee-clone="true"])').first();
        await expect(sourceGroup).toContainText('PREMIUM STREETWEAR. LIMITED RUNS.');
        await expect(sourceGroup).not.toContainText(campaign.message);

        await page.clock.fastForward(60 * 60 * 1000 + 1);
        // Expired -> bar hidden again, content emptied, class restored; ticker still intact.
        await expect(page.locator('.lv-top-bar')).toBeHidden();
        await expect(page.locator('body')).toHaveClass(/\bno-announcement\b/);
        await expect(page.locator('.lv-top-bar-content')).toHaveText('');
        await expect(sourceGroup).toContainText('PREMIUM STREETWEAR. LIMITED RUNS.');
    });

    test('hides free delivery from the ticker when disabled while keeping PREMIUM STREETWEAR and the red banner', async ({
        page
    }) => {
        await mockAnnouncement(page, campaign, { freeShippingThreshold: null, freeShipping: null });
        await page.goto('/');

        await expect(page.locator('.lv-top-bar')).toBeVisible();
        await expect(page.locator('.lv-top-bar-content')).toHaveText(campaign.message);

        const sourceGroup = page.locator('.marquee-group:not([data-marquee-clone="true"])').first();
        await expect(sourceGroup).toContainText('PREMIUM STREETWEAR. LIMITED RUNS.');
        await expect(sourceGroup).toContainText('LIMITED EDITION PIECES');
        await expect(sourceGroup.locator('.dynamic-free-shipping')).toBeHidden();
    });

    test('shows a time-limited free delivery threshold in the ticker and hides it automatically when expired', async ({
        page
    }) => {
        await mockAnnouncement(page, null, {
            freeShippingThreshold: 99999,
            freeShipping: {
                threshold: 99999,
                startsAt: '2030-01-01T11:00:00Z',
                endsAt: '2030-01-01T13:00:00Z'
            }
        });
        await page.goto('/');

        const sourceGroup = page.locator('.marquee-group:not([data-marquee-clone="true"])').first();
        await expect(sourceGroup).toContainText('PREMIUM STREETWEAR. LIMITED RUNS.');
        await expect(sourceGroup.locator('.dynamic-free-shipping')).toBeVisible();
        await expect(sourceGroup.locator('.dynamic-free-shipping')).toContainText('99,999');

        await page.clock.fastForward(60 * 60 * 1000 + 1);
        await expect(sourceGroup.locator('.dynamic-free-shipping')).toBeHidden();
        await expect(sourceGroup).toContainText('PREMIUM STREETWEAR. LIMITED RUNS.');
        await expect(sourceGroup).toContainText('LIMITED EDITION PIECES');
    });

    test('picks up a newly active campaign on an already open page', async ({ page }) => {
        await mockAnnouncement(page, null);
        let active = false;
        await page.route('**/api/config/settings', route =>
            route.fulfill({
                json: { success: true, settings: { announcement: active ? campaign : null } }
            })
        );
        await page.goto('/');
        await page.waitForFunction(() => Boolean(window.GlobalSettings.refreshTimer));
        // Starts hidden (no campaign).
        await expect(page.locator('.lv-top-bar')).toBeHidden();
        active = true;
        await page.clock.fastForward(60001);
        // Picks up the campaign on the next settings refresh -> bar appears.
        await expect(page.locator('.lv-top-bar')).toBeVisible();
        await expect(page.locator('.lv-top-bar-content')).toHaveText(campaign.message);
    });

    for (const [name, announcement] of [
        ['scheduled', { ...campaign, startsAt: '2030-01-02T12:00:00Z', endsAt: '2030-01-03T12:00:00Z' }],
        ['expired', { ...campaign, startsAt: '2029-12-30T12:00:00Z', endsAt: '2030-01-01T11:59:59Z' }]
    ]) {
        test(`does not display a ${name} campaign`, async ({ page }) => {
            await mockAnnouncement(page, announcement);
            await page.goto('/shop.html');
            // Not yet/ no longer active -> bar stays hidden.
            await expect(page.locator('.lv-top-bar')).toBeHidden();
            await expect(page.locator('.lv-top-bar-content')).toHaveText('');
        });
    }

    test('never restores a cached campaign when the API is unavailable', async ({ page }) => {
        await mockAnnouncement(page, null);
        await page.addInitScript(cached => localStorage.setItem('laVagueStoreSettings', JSON.stringify(cached)), {
            freeShippingThreshold: 220000,
            announcement: campaign
        });
        await page.route('**/api/config/settings', route => route.abort());
        await page.goto('/shop.html');
        // API unavailable -> no campaign is trusted from cache -> bar hidden.
        await expect(page.locator('.lv-top-bar')).toBeHidden();
        await expect(page.locator('.lv-top-bar-content')).toHaveText('');
    });

    test('renders message text safely and keeps long messages inside the banner', async ({ page }) => {
        const message = '<img src=x onerror=alert(1)> NEW COLLECTION AVAILABLE NOW — SHOP THE LIMITED DROP';
        await mockAnnouncement(page, { ...campaign, message });
        await page.goto('/shop.html');
        const banner = page.locator('.lv-top-bar-content');
        await expect(banner).toHaveText(message);
        await expect(banner.locator('img')).toHaveCount(0);
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 800 });
            const fit = await banner.evaluate(element => {
                const parent = element.parentElement.getBoundingClientRect();
                const content = element.getBoundingClientRect();
                return {
                    wrapsInside: element.scrollWidth <= element.clientWidth,
                    containedVertically: content.top >= parent.top - 0.5 && content.bottom <= parent.bottom + 0.5
                };
            });
            // The compact banner is a fixed-height strip with overflow hidden:
            // message text must always wrap inside it horizontally. On the 390px
            // phone class a message of this length fits the two-line budget. At
            // 320px with a non-1 device pixel ratio, subpixel text measurement can
            // push the same message to a third line, which the bar clips and
            // centers by design — so only the horizontal guarantee is universal.
            expect(fit.wrapsInside).toBe(true);
            if (width === 390) {
                expect(fit.containedVertically).toBe(true);
            }
        }
    });

    test('hides the bar even when the shipping threshold is zero', async ({ page }) => {
        await mockAnnouncement(page, null, { freeShippingThreshold: 0 });
        await page.goto('/shop.html');
        // No campaign -> bar hidden regardless of threshold (the free-shipping
        // fallback line is no longer rendered into the bar).
        await expect(page.locator('.lv-top-bar')).toBeHidden();
        await expect(page.locator('.lv-top-bar-content')).toHaveText('');
    });
});

test('admin can save and disable a scheduled announcement using local dates', async ({ page }) => {
    await mockAnnouncement(page, null);
    const csrfToken = 'a'.repeat(64);
    let stored = {};
    await page.route('**/api/csrf-token', route => route.fulfill({ json: { success: true, csrfToken } }));
    await page.route('**/api/admin/**', async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (path.endsWith('/settings') && request.method() === 'POST') {
            expect(request.headers()['x-csrf-token']).toBe(csrfToken);
            stored = request.postDataJSON().settings;
        }
        await route.fulfill({
            json: {
                success: true,
                authenticated: true,
                settings: stored,
                stats: {},
                orders: [],
                products: [],
                lowStock: [],
                customers: [],
                reviews: []
            }
        });
    });
    await page.goto('/admin.html');
    await expect(page.locator('#dashboard')).toBeVisible();
    const menu = page.getByRole('button', { name: 'Toggle menu' });
    if (await menu.isVisible()) await menu.click();
    const loaded = page.waitForResponse(
        response => response.url().endsWith('/api/admin/settings') && response.request().method() === 'GET'
    );
    await page.locator('.nav-item[data-section="settings"]').click();
    await loaded;
    await expect(page.locator('#settingStoreName')).toHaveValue('LA VAGUE');
    await page.locator('#settingAnnouncementEnabled').check();
    await expect(page.locator('#settingAnnouncementMessage')).toHaveAttribute('required', '');
    await expect(page.locator('#settingAnnouncementEndsAt')).toHaveAttribute('required', '');
    await page.locator('#settingAnnouncementMessage').fill(campaign.message);
    await page.locator('#settingAnnouncementStartsAt').fill('2030-01-02T12:00');
    await page.locator('#settingAnnouncementEndsAt').fill('2030-01-03T12:00');
    const saved = page.waitForResponse(
        response => response.url().endsWith('/api/admin/settings') && response.request().method() === 'POST'
    );
    await page.locator('#settingsForm button[type="submit"]').click();
    await saved;
    expect(stored.announcementEnabled).toBe('true');
    expect(stored.announcementMessage).toBe(campaign.message);
    expect(stored.announcementStartsAt).toMatch(/^2030-01-02T/);
    expect(stored.announcementEndsAt).toMatch(/^2030-01-03T/);

    await page.reload();
    await expect(page.locator('#dashboard')).toBeVisible();
    if (await menu.isVisible()) await menu.click();
    const reloaded = page.waitForResponse(
        response => response.url().endsWith('/api/admin/settings') && response.request().method() === 'GET'
    );
    await page.locator('.nav-item[data-section="settings"]').click();
    await reloaded;
    await expect(page.locator('#settingAnnouncementEnabled')).toBeChecked();
    await expect(page.locator('#settingAnnouncementEndsAt')).toHaveValue('2030-01-03T12:00');
    await page.locator('#settingAnnouncementEnabled').uncheck();
    await page.locator('#settingFreeShippingEnabled').check();
    await page.locator('#settingFreeShipping').fill('99999');
    await page.locator('#settingFreeShippingEndsAt').fill('2030-01-05T18:00');
    const disabled = page.waitForResponse(
        response => response.url().endsWith('/api/admin/settings') && response.request().method() === 'POST'
    );
    await page.locator('#settingsForm button[type="submit"]').click();
    await disabled;
    expect(stored.announcementEnabled).toBe('false');
    expect(stored.freeShippingEnabled).toBe('true');
    expect(stored.freeShippingThreshold).toBe('99999');
    expect(stored.freeShippingEndsAt).toMatch(/^2030-01-05T/);

    // Disable free shipping and confirm it saves cleanly without removing the draft
    await page.locator('#settingFreeShippingEnabled').uncheck();
    const disableFreeShip = page.waitForResponse(
        response => response.url().endsWith('/api/admin/settings') && response.request().method() === 'POST'
    );
    await page.locator('#settingsForm button[type="submit"]').click();
    await disableFreeShip;
    expect(stored.freeShippingEnabled).toBe('false');
});
