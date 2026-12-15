/**
 * LA VAGUE - Utility Functions
 * Shared browser safety, input masking, debouncing and UI helpers.
 */

// CSP-safe activation for non-blocking stylesheets (e.g. Google Fonts loaded
// with media="print" data-async-stylesheet, since script-src-attr 'none'
// disallows inline onload handlers).
function activateAsyncStylesheets() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('link[data-async-stylesheet]').forEach(link => {
        if (link.media === 'all') return;
        const enable = () => {
            link.media = 'all';
        };
        if (link.sheet) {
            enable();
        } else {
            link.addEventListener('load', enable, { once: true });
            window.addEventListener('load', enable, { once: true });
        }
    });
}
activateAsyncStylesheets();
if (typeof window !== 'undefined') {
    window.activateAsyncStylesheets = activateAsyncStylesheets;
}

const BrowserSecurity = Object.freeze({
    escapeHTML(value) {
        return String(value ?? '')
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#039;');
    },

    safeURL(value, { allowDataImage = false } = {}) {
        const raw = String(value ?? '').trim();
        if (!raw) return '';

        if (allowDataImage && /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(raw)) {
            return raw;
        }

        try {
            const url = new URL(raw, window.location.origin);
            if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
            return url.href;
        } catch {
            return '';
        }
    },

    safeClassToken(value) {
        return String(value ?? '')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '');
    },

    safeColor(value, fallback = '#111111') {
        const color = String(value ?? '').trim();
        if (/^#[0-9a-f]{3,8}$/i.test(color)) return color;
        if (/^(?:rgb|hsl)a?\([0-9.%\s,+-]+\)$/i.test(color)) return color;
        if (/^[a-z]{3,24}$/i.test(color)) return color;
        return fallback;
    },

    swatchBackground(color, fallback = '#111111') {
        const NAMED_COLORS = {
            black: '#111111',
            'jet black': '#0a0a0a',
            'washed black': '#1f1f23',
            obsidian: '#111111',
            onyx: '#141416',
            white: '#f5f5f5',
            chalk: '#f0eee9',
            ivory: '#f4efe6',
            cream: '#ede6d6',
            ecru: '#e6dec8',
            bone: '#e7e2d5',
            'off white': '#f0ece2',
            'off-white': '#f0ece2',
            red: '#e3262e',
            crimson: '#c81e24',
            scarlet: '#dc2626',
            burgundy: '#6e1d2a',
            maroon: '#6b1d28',
            wine: '#6e1d2a',
            oxblood: '#5c1624',
            green: '#2d6a4f',
            'dark green': '#1b4332',
            forest: '#1f4d36',
            'forest green': '#1f4d36',
            'hunter green': '#1b4332',
            'kelly green': '#16a34a',
            'neon green': '#22c55e',
            olive: '#4b5320',
            'olive green': '#4b5320',
            army: '#4b5320',
            'army green': '#4b5320',
            sage: '#87987a',
            mint: '#74c69d',
            emerald: '#10b981',
            lime: '#84cc16',
            khaki: '#b8a98a',
            blue: '#2563eb',
            'dark blue': '#1e3a8a',
            navy: '#1e3a5f',
            'navy blue': '#1e3a5f',
            royal: '#1d4ed8',
            'royal blue': '#1d4ed8',
            cobalt: '#1d4ed8',
            sky: '#60a5fa',
            'sky blue': '#60a5fa',
            'light blue': '#60a5fa',
            'baby blue': '#93c5fd',
            denim: '#3b5998',
            slate: '#475569',
            indigo: '#4338ca',
            grey: '#6b7280',
            gray: '#6b7280',
            'light grey': '#d1d5db',
            'light gray': '#d1d5db',
            'dark grey': '#374151',
            'dark gray': '#374151',
            charcoal: '#374151',
            ash: '#9ca3af',
            silver: '#cbd5e1',
            heather: '#9ca3af',
            beige: '#d4c5a9',
            sand: '#c8b698',
            stone: '#a8a29e',
            taupe: '#8b7d6b',
            tan: '#c29b6c',
            camel: '#c19a6b',
            brown: '#5c4033',
            'dark brown': '#3e2723',
            chocolate: '#4a2c20',
            mocha: '#6f4e37',
            espresso: '#3b2314',
            coffee: '#6f4e37',
            orange: '#ea580c',
            'burnt orange': '#c2410c',
            rust: '#a44a2a',
            terracotta: '#c2593f',
            peach: '#fdba74',
            yellow: '#eab308',
            lemon: '#fde047',
            gold: '#ca8a04',
            mustard: '#ca8a04',
            purple: '#7c3aed',
            'dark purple': '#581c87',
            plum: '#581c87',
            violet: '#7c3aed',
            lilac: '#c4b5fd',
            lavender: '#c4b5fd',
            pink: '#ec4899',
            'hot pink': '#ec4899',
            'baby pink': '#f9a8d4',
            'light pink': '#f9a8d4',
            'pastel pink': '#fbcfe8',
            'dusty pink': '#d891a5',
            blush: '#f4acb7',
            magenta: '#db2777',
            fuchsia: '#d946ef',
            rose: '#f43f5e',
            coral: '#fb7185',
            teal: '#0d9488',
            cyan: '#06b6d4',
            turquoise: '#14b8a6'
        };

        const resolveNamed = token => {
            const key = String(token || '')
                .trim()
                .toLowerCase()
                .replace(/\s+/g, ' ');
            if (!key) return null;
            if (NAMED_COLORS[key]) return NAMED_COLORS[key];
            // Also check trailing word for compound labels like "Washed Pink" or "Deep Olive"
            const words = key.split(' ');
            if (words.length >= 2 && NAMED_COLORS[words[words.length - 1]]) {
                return NAMED_COLORS[words[words.length - 1]];
            }
            return null;
        };

        const resolveFromName = rawName => {
            const cleanName = String(rawName || '').trim();
            if (!cleanName) return null;
            const nameParts = cleanName
                .split(/\s*(?:&|\/|\+|\band\b|\s-\s)\s*/i)
                .map(part => part.trim())
                .filter(Boolean);
            if (nameParts.length >= 2) {
                const named1 = resolveNamed(nameParts[0]);
                const named2 = resolveNamed(nameParts[1]);
                if (named1 && named2) {
                    return named1.toLowerCase() !== named2.toLowerCase()
                        ? `linear-gradient(135deg, ${named1} 50%, ${named2} 50%)`
                        : named1;
                }
            }
            return resolveNamed(cleanName);
        };

        if (!color) return fallback;
        if (typeof color === 'string') {
            const fromStringName = resolveFromName(color);
            if (fromStringName) return fromStringName;
            const parts = color.split(/\s*(?:,|\/)\s*/).filter(Boolean);
            if (parts.length >= 2) {
                const c1 = BrowserSecurity.safeColor(parts[0], fallback);
                const c2 = BrowserSecurity.safeColor(parts[1], fallback);
                if (c1.toLowerCase() !== c2.toLowerCase()) {
                    return `linear-gradient(135deg, ${c1} 50%, ${c2} 50%)`;
                }
            }
            return BrowserSecurity.safeColor(color, fallback);
        }

        // 1. Prioritize color name so misconfigured pickers (e.g. name "Pink" with default #111111)
        //    always render the intended color or two-tone split.
        const name = String(color.name ?? '').trim();
        const fromName = resolveFromName(name);
        if (fromName) {
            return fromName;
        }

        // 2. Fallback to explicit picker hex values for custom / non-standard color names
        const rawPrimary = String(color.value ?? '').trim();
        const rawSecondary = String(color.secondaryValue ?? color.secondaryColor ?? '').trim();

        if (rawSecondary) {
            const c1 = BrowserSecurity.safeColor(rawPrimary, fallback);
            const c2 = BrowserSecurity.safeColor(rawSecondary, fallback);
            if (c1.toLowerCase() !== c2.toLowerCase()) {
                return `linear-gradient(135deg, ${c1} 50%, ${c2} 50%)`;
            }
            return c1;
        }
        if (rawPrimary.includes(',') || rawPrimary.includes('/')) {
            const parts = rawPrimary.split(/\s*(?:,|\/)\s*/).filter(Boolean);
            if (parts.length >= 2) {
                const c1 = BrowserSecurity.safeColor(parts[0], fallback);
                const c2 = BrowserSecurity.safeColor(parts[1], fallback);
                if (c1.toLowerCase() !== c2.toLowerCase()) {
                    return `linear-gradient(135deg, ${c1} 50%, ${c2} 50%)`;
                }
            }
        }

        return BrowserSecurity.safeColor(rawPrimary, fallback);
    }
});

window.BrowserSecurity = BrowserSecurity;

const BrowserMedia = Object.freeze({
    FALLBACK_LOGO: '/assets/logo-wordmark.webp',

    optimizeImageURL(value, { width = 800, quality = 'auto:good' } = {}) {
        const raw = String(value ?? '').trim();
        if (!raw) return '';
        const marker = '/image/upload/';
        if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(raw)) {
            return raw;
        }
        const idx = raw.indexOf(marker);
        const prefix = raw.slice(0, idx + marker.length);
        const rest = raw.slice(idx + marker.length);
        const firstSegment = rest.split('/')[0] || '';
        if (/(?:^|,)(?:w_|c_|f_auto)/.test(firstSegment)) {
            return raw;
        }
        const safeWidth = Math.max(80, Math.min(2000, Number.parseInt(width, 10) || 800));
        return `${prefix}f_auto,q_${quality},c_limit,w_${safeWidth}/${rest}`;
    }
});

window.BrowserMedia = BrowserMedia;

const StorefrontCache = Object.freeze({
    PRODUCTS_KEY: 'lv_catalog_swr_v1',
    TTL_MS: 3 * 60 * 1000,

    getProducts() {
        try {
            const raw = sessionStorage.getItem(this.PRODUCTS_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !Array.isArray(parsed.products) || !Number.isFinite(parsed.ts)) {
                return null;
            }
            if (Date.now() - parsed.ts > this.TTL_MS) {
                return null;
            }
            return parsed.products;
        } catch {
            return null;
        }
    },

    setProducts(products) {
        if (!Array.isArray(products)) return;
        try {
            sessionStorage.setItem(this.PRODUCTS_KEY, JSON.stringify({ ts: Date.now(), products }));
        } catch {
            // Ignore storage quota or private-mode restrictions.
        }
    },

    clearProducts() {
        try {
            sessionStorage.removeItem(this.PRODUCTS_KEY);
        } catch {
            // Ignore storage restrictions.
        }
    }
});

window.StorefrontCache = StorefrontCache;

const InputMasks = {
    creditCard(input) {
        input.addEventListener('input', e => {
            const value = e.target.value.replace(/\D/g, '').substring(0, 16);
            e.target.value = (value.match(/.{1,4}/g) || []).join(' ');
        });
    },

    expiryDate(input) {
        input.addEventListener('input', e => {
            let value = e.target.value.replace(/\D/g, '').substring(0, 4);
            if (value.length >= 2) value = `${value.substring(0, 2)}/${value.substring(2)}`;
            e.target.value = value;
        });
    },

    phone(input) {
        input.addEventListener('input', e => {
            let value = e.target.value.replace(/\D/g, '');
            if (value.length > 15) value = value.substring(0, 15);
            e.target.value = value;
        });
    },

    phoneNumber(value) {
        if (value?.tagName) return this.phone(value);
        let digits = String(value).replace(/\D/g, '');
        if (digits.length > 15) digits = digits.substring(0, 15);
        return digits;
    },

    cvv(input) {
        input.addEventListener('input', e => {
            e.target.value = e.target.value.replace(/\D/g, '').substring(0, 4);
        });
    }
};

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func(...args), wait);
    };
}

const ButtonState = {
    setLoading(button, text = 'Loading...') {
        button.disabled = true;
        button.dataset.originalText = button.textContent;
        button.textContent = text;
        button.classList.add('loading');
    },

    setSuccess(button, text = 'Success!') {
        button.textContent = text;
        button.classList.remove('loading');
        button.classList.add('success');
        setTimeout(() => this.reset(button), 2000);
    },

    setError(button, text = 'Error') {
        button.textContent = text;
        button.classList.remove('loading');
        button.classList.add('error');
        setTimeout(() => this.reset(button), 2000);
    },

    reset(button) {
        button.disabled = false;
        button.textContent = button.dataset.originalText || 'Submit';
        button.classList.remove('loading', 'success', 'error');
    }
};

const FormValidation = {
    email(value) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    },

    phone(value) {
        return /^[\d\s\-+()]{7,20}$/.test(value);
    },

    creditCard(value) {
        const clean = value.replace(/\s/g, '');
        if (!/^\d{13,19}$/.test(clean)) return false;

        let sum = 0;
        let isEven = false;
        for (let i = clean.length - 1; i >= 0; i -= 1) {
            let digit = Number.parseInt(clean.charAt(i), 10);
            if (isEven) {
                digit *= 2;
                if (digit > 9) digit -= 9;
            }
            sum += digit;
            isEven = !isEven;
        }
        return sum % 10 === 0;
    },

    expiryDate(value) {
        if (!/^\d{2}\/\d{2}$/.test(value)) return false;
        const [month, year] = value.split('/');
        const now = new Date();
        const currentYear = now.getFullYear() % 100;
        const currentMonth = now.getMonth() + 1;
        const expMonth = Number.parseInt(month, 10);
        const expYear = Number.parseInt(year, 10);

        if (expMonth < 1 || expMonth > 12) return false;
        if (expYear < currentYear) return false;
        if (expYear === currentYear && expMonth < currentMonth) return false;
        return true;
    }
};

const SearchHelper = {
    init(inputElement, callback, delay = 300) {
        if (!inputElement) return;
        const debouncedCallback = debounce(callback, delay);
        inputElement.addEventListener('input', e => debouncedCallback(e.target.value));
    }
};

const API_BASE_URL = '/api';

const CSRFProtection = {
    token: null,

    async init() {
        try {
            const response = await fetch(`${API_BASE_URL}/csrf-token`, {
                credentials: 'include'
            });

            if (response.ok) {
                const data = await response.json();
                this.token = data.csrfToken;
            }
        } catch (error) {
            console.error('[CSRF] Failed to initialize token:', error);
        }
    },

    getToken() {
        return this.token;
    },

    async refreshToken() {
        return this.init();
    },

    async fetch(url, options = {}) {
        if (!this.token) await this.init();

        const fetchOptions = {
            ...options,
            credentials: 'include',
            headers: {
                ...options.headers,
                'X-CSRF-Token': this.token
            }
        };

        const response = await fetch(url, fetchOptions);
        if (response.status !== 403) return response;

        try {
            const data = await response.clone().json();
            if (data.code === 'CSRF_INVALID' || data.code === 'CSRF_MISSING') {
                await this.refreshToken();
                fetchOptions.headers['X-CSRF-Token'] = this.token;
                return fetch(url, fetchOptions);
            }
        } catch {
            // Return the original response if the body is not JSON.
        }

        return response;
    }
};

const GlobalSettings = {
    cacheKey: 'laVagueStoreSettings',
    settings: {
        freeShippingThreshold: null,
        freeShipping: null,
        shippingRate: 5000,
        minLagosShippingRate: 3500,
        shippingRates: {
            lagos_core_island: 3500,
            lagos_outer_island: 5000,
            lagos_central_mainland: 4500,
            lagos_outer_mainland: 6000,
            lagos_far_outskirts: 8000,
            interstate: 5000
        },
        storeName: 'LA VAGUE',
        announcement: null
    },

    getActiveFreeShippingState(now = Date.now()) {
        const promo = this.settings.freeShipping;
        if (promo && typeof promo === 'object') {
            const threshold = Number(promo.threshold);
            if (!Number.isFinite(threshold) || threshold < 0) return null;
            const startsAt = promo.startsAt ? Date.parse(promo.startsAt) : 0;
            const endsAt = promo.endsAt ? Date.parse(promo.endsAt) : Infinity;
            if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return null;
            if (startsAt > now || now >= endsAt) return null;
            return { threshold, startsAt: promo.startsAt || '', endsAt: promo.endsAt || '' };
        }
        if (promo === null) {
            return null;
        }
        const rawThreshold = this.settings.freeShippingThreshold;
        if (rawThreshold === null || rawThreshold === undefined || rawThreshold === '') {
            return null;
        }
        const threshold = Number(rawThreshold);
        if (!Number.isFinite(threshold) || threshold < 0) return null;
        return { threshold, startsAt: '', endsAt: '' };
    },

    hydrateCachedSettings() {
        try {
            const cached = JSON.parse(localStorage.getItem(this.cacheKey) || 'null');
            if (cached && typeof cached === 'object') {
                // A campaign may have been disabled since the last visit. Only
                // fresh API data can enable one; cached shipping remains useful
                // unless its scheduled end date has already passed.
                const next = { ...this.settings, ...cached, announcement: null };
                if (next.freeShipping && typeof next.freeShipping === 'object') {
                    const endsAt = next.freeShipping.endsAt ? Date.parse(next.freeShipping.endsAt) : Infinity;
                    const startsAt = next.freeShipping.startsAt ? Date.parse(next.freeShipping.startsAt) : 0;
                    if (
                        !Number.isFinite(endsAt) ||
                        !Number.isFinite(startsAt) ||
                        startsAt > Date.now() ||
                        Date.now() >= endsAt
                    ) {
                        next.freeShipping = null;
                        next.freeShippingThreshold = null;
                    }
                }
                this.settings = next;
            }
        } catch {
            localStorage.removeItem(this.cacheKey);
        }
    },

    async init() {
        // Paint synchronously from the last known settings (or safe defaults),
        // then revalidate against the API without flashing zero/placeholder values.
        this.hydrateCachedSettings();
        this.updateDynamicElements();
        const refreshVisiblePage = () => {
            this.updateDynamicElements();
            if (!document.hidden) this.refreshSettings();
        };
        document.addEventListener('visibilitychange', refreshVisiblePage);
        window.addEventListener('focus', refreshVisiblePage);
        await this.refreshSettings();
        // A scheduled campaign or free-delivery window can change while a page stays open.
        this.refreshTimer = window.setInterval(() => {
            if (!document.hidden) this.refreshSettings();
        }, 60000);
    },

    async fetchSettingsData({ force = false } = {}) {
        const now = Date.now();
        if (!force && this.lastPayload && now - (this.lastFetchedAt || 0) < 5000) {
            return this.lastPayload;
        }
        if (this.pendingFetch) {
            return this.pendingFetch;
        }
        this.pendingFetch = (async () => {
            try {
                const response = await fetch(`${API_BASE_URL}/config/settings`, {
                    cache: 'no-store',
                    credentials: 'include'
                });
                if (!response.ok) return null;
                const data = await response.json();
                if (data && data.success && data.settings) {
                    this.lastPayload = data;
                    this.lastFetchedAt = Date.now();
                    return data;
                }
                return null;
            } finally {
                this.pendingFetch = null;
            }
        })();
        return this.pendingFetch;
    },

    async refreshSettings() {
        if (this.refreshing) return;
        this.refreshing = true;
        try {
            const data = await this.fetchSettingsData({ force: true });
            if (data && data.success && data.settings) {
                const incoming = { ...data.settings };
                // When an API/mock omits `freeShipping` but sends a concrete threshold,
                // avoid keeping a stale `freeShipping: null` from an earlier state.
                if (!Object.hasOwn(incoming, 'freeShipping') && Object.hasOwn(incoming, 'freeShippingThreshold')) {
                    incoming.freeShipping = undefined;
                }
                this.settings = { ...this.settings, ...incoming };
                localStorage.setItem(this.cacheKey, JSON.stringify(this.settings));
            }
        } catch (error) {
            console.error('[SETTINGS] Failed to load global settings:', error);
        } finally {
            this.refreshing = false;
        }

        this.updateDynamicElements();
    },

    updateDynamicElements() {
        window.clearTimeout(this.freeShippingTimer);
        const { shippingRate, minLagosShippingRate, shippingRates } = this.settings;
        const activeFreeShipping = this.getActiveFreeShippingState();
        const format = value =>
            window.CurrencyConfig ? window.CurrencyConfig.formatPrice(value) : `₦${Number(value).toLocaleString()}`;
        const interstateRate =
            shippingRates && Number.isFinite(Number(shippingRates.interstate))
                ? Number(shippingRates.interstate)
                : Number.isFinite(Number(shippingRate))
                  ? Number(shippingRate)
                  : 5000;
        const lagosStartRate = Number.isFinite(Number(minLagosShippingRate))
            ? Number(minLagosShippingRate)
            : shippingRates && typeof shippingRates === 'object'
              ? Math.min(
                    ...[
                        shippingRates.lagos_core_island,
                        shippingRates.lagos_outer_island,
                        shippingRates.lagos_central_mainland,
                        shippingRates.lagos_outer_mainland,
                        shippingRates.lagos_far_outskirts
                    ]
                        .map(Number)
                        .filter(Number.isFinite)
                )
              : 3500;

        document.querySelectorAll('.dynamic-free-shipping').forEach(element => {
            // The top red announcement bar is owned exclusively by updateAnnouncements().
            if (element.closest('.lv-top-bar, .announcement-bar')) return;

            const isMarquee = Boolean(element.closest('.marquee'));
            const isProductMeta = element.classList.contains('product-free-shipping');
            const isFaqAnswer = Boolean(element.closest('.faq-answer'));

            if (!activeFreeShipping) {
                if (isMarquee) {
                    if (!element.hidden) element.hidden = true;
                    const trailingDot = element.nextElementSibling;
                    if (trailingDot && trailingDot.classList.contains('marquee-dot') && !trailingDot.hidden) {
                        trailingDot.hidden = true;
                    }
                    return;
                }
                if (isProductMeta) {
                    const metaItem = element.closest('.meta-item');
                    if (metaItem && !metaItem.hidden) metaItem.hidden = true;
                    return;
                }
                if (isFaqAnswer) {
                    const fallbackCopy =
                        'Delivery fees are calculated by location at checkout. Watch our top banner for limited-time free delivery promotions.';
                    if (element.textContent !== fallbackCopy) element.textContent = fallbackCopy;
                    return;
                }
                if (!element.hidden) element.hidden = true;
                return;
            }

            const threshold = activeFreeShipping.threshold;
            const message =
                threshold === 0
                    ? isProductMeta
                        ? 'Free delivery on all orders'
                        : isFaqAnswer
                          ? 'Free delivery on all orders nationwide.'
                          : 'FREE DELIVERY ON ALL ORDERS'
                    : isProductMeta
                      ? `Free delivery on orders over ${format(threshold)}`
                      : isFaqAnswer
                        ? `Free delivery on orders over ${format(threshold)} nationwide.`
                        : `FREE DELIVERY ON ORDERS OVER ${format(threshold)}`;

            if (element.textContent !== message) element.textContent = message;

            if (isMarquee) {
                if (element.hidden) element.hidden = false;
                const trailingDot = element.nextElementSibling;
                if (trailingDot && trailingDot.classList.contains('marquee-dot') && trailingDot.hidden) {
                    trailingDot.hidden = false;
                }
            } else if (isProductMeta) {
                const metaItem = element.closest('.meta-item');
                if (metaItem && metaItem.hidden) metaItem.hidden = false;
            } else if (element.hidden) {
                element.hidden = false;
            }
        });

        if (activeFreeShipping?.endsAt) {
            const endsAtMs = Date.parse(activeFreeShipping.endsAt);
            if (Number.isFinite(endsAtMs)) {
                const remaining = endsAtMs - Date.now();
                if (remaining > 0) {
                    this.freeShippingTimer = window.setTimeout(
                        () => this.updateDynamicElements(),
                        Math.min(remaining + 1, 2147483647)
                    );
                }
            }
        }

        document.querySelectorAll('.dynamic-shipping-rate, .dynamic-interstate-rate').forEach(element => {
            const rate = format(interstateRate);
            if (element.textContent !== rate) element.textContent = rate;
        });

        document.querySelectorAll('.dynamic-lagos-rate').forEach(element => {
            const rate = Number.isFinite(lagosStartRate) ? `From ${format(lagosStartRate)}` : 'Calculated at checkout';
            if (element.textContent !== rate) element.textContent = rate;
        });
        this.updateAnnouncements();
    },

    updateAnnouncements() {
        window.clearTimeout(this.announcementTimer);
        const campaign = this.settings.announcement;
        const now = Date.now();
        const startsAt = campaign?.startsAt ? Date.parse(campaign.startsAt) : 0;
        const endsAt = Date.parse(campaign?.endsAt || '');
        const active =
            typeof campaign?.message === 'string' &&
            campaign.message.trim() &&
            Number.isFinite(startsAt) &&
            Number.isFinite(endsAt) &&
            startsAt <= now &&
            now < endsAt;
        const message = active ? campaign.message.trim() : '';

        // Toggle the standalone top announcement bar only; the homepage marquee
        // keeps its brand copy ("PREMIUM STREETWEAR. LIMITED RUNS.") intact.
        document.body.classList.toggle('no-announcement', !active);

        document.querySelectorAll('.lv-top-bar-content, .announcement-content').forEach(element => {
            // Use textContent so campaign copy cannot inject executable markup.
            if (element.textContent !== message) element.textContent = message;
        });

        if (active) {
            this.announcementTimer = window.setTimeout(
                () => this.updateAnnouncements(),
                Math.min(endsAt - now + 1, 2147483647)
            );
        }
    }
};

window.GlobalSettings = GlobalSettings;

window.initRevealAnimations = function () {
    const revealElements = document.querySelectorAll(
        '.reveal-up:not(.visible), .reveal-scale:not(.visible), .reveal-left:not(.visible), .reveal-right:not(.visible)'
    );
    if (revealElements.length === 0) return;

    const revealObserver = new IntersectionObserver(
        entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('visible');
                    revealObserver.unobserve(entry.target);
                }
            });
        },
        { threshold: 0.1, rootMargin: '0px 0px -50px 0px' }
    );

    revealElements.forEach(element => revealObserver.observe(element));
};

const ChatSupport = {
    init() {
        const isCheckoutPage =
            window.location.pathname.includes('checkout') || window.location.pathname.includes('order-confirmation');
        if (isCheckoutPage || document.getElementById('storeChatSupport')) return;

        if (!document.querySelector('link[data-chat-support-styles]')) {
            const stylesheet = document.createElement('link');
            stylesheet.rel = 'stylesheet';
            stylesheet.href = '/src/styles/chat-support.css';
            stylesheet.dataset.chatSupportStyles = 'true';
            document.head.appendChild(stylesheet);
        }

        const phone = '2348100864527';
        const message = encodeURIComponent("Yo LA VAGUE! I'm checking out the store and had a question...");

        const chatBtn = document.createElement('a');
        chatBtn.id = 'storeChatSupport';
        chatBtn.href = `https://wa.me/${phone}?text=${message}`;
        chatBtn.className = 'chat-support';
        chatBtn.target = '_blank';
        chatBtn.rel = 'noopener noreferrer';
        chatBtn.setAttribute('aria-label', 'Chat with LA VAGUE support');
        chatBtn.innerHTML = `
            <span class="chat-support-prompt" aria-hidden="true">Chat with us now</span>
            <svg class="chat-support-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M7.2 18.4 3.8 20l1.05-3.5A8 8 0 1 1 7.2 18.4Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M8 11.5h.01M12 11.5h.01M16 11.5h.01" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
            </svg>
        `;
        document.body.appendChild(chatBtn);

        window.setTimeout(() => chatBtn.classList.add('prompt-visible'), 900);
        window.setTimeout(() => chatBtn.classList.remove('prompt-visible'), 5200);
    }
};

if (!window.utilsInitialized) {
    window.utilsInitialized = true;
    document.addEventListener('DOMContentLoaded', async () => {
        if (window.Components) {
            try {
                await window.Components.init();
            } catch (error) {
                console.error('[UTILS] Component injection failed:', error);
            }
        }

        CSRFProtection.init();
        ChatSupport.init();
        GlobalSettings.init();
    });
}

window.CSRFProtection = CSRFProtection;

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        BrowserSecurity,
        BrowserMedia,
        StorefrontCache,
        InputMasks,
        debounce,
        ButtonState,
        FormValidation,
        SearchHelper,
        CSRFProtection
    };
}
