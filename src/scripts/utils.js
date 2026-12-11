/**
 * LA VAGUE - Utility Functions
 * Shared browser safety, input masking, debouncing and UI helpers.
 */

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

        if (
            allowDataImage &&
            /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(raw)
        ) {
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
            sessionStorage.setItem(
                this.PRODUCTS_KEY,
                JSON.stringify({ ts: Date.now(), products })
            );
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
            let value = e.target.value.replace(/\D/g, '').substring(0, 16);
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
        freeShippingThreshold: 150000,
        shippingRate: 10000,
        expressShippingRate: 25000,
        storeName: 'LA VAGUE',
        announcement: null
    },

    hydrateCachedSettings() {
        try {
            const cached = JSON.parse(localStorage.getItem(this.cacheKey) || 'null');
            if (cached && typeof cached === 'object') {
                // A campaign may have been disabled since the last visit. Only
                // fresh API data can enable one; cached shipping remains useful.
                this.settings = { ...this.settings, ...cached, announcement: null };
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
            this.updateAnnouncements();
            if (!document.hidden) this.refreshSettings();
        };
        document.addEventListener('visibilitychange', refreshVisiblePage);
        window.addEventListener('focus', refreshVisiblePage);
        await this.refreshSettings();
        // A scheduled campaign can become active while someone keeps a page open.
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
                this.settings = { ...this.settings, ...data.settings };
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
        const { freeShippingThreshold, shippingRate, expressShippingRate } = this.settings;
        const format = value =>
            window.CurrencyConfig
                ? window.CurrencyConfig.formatPrice(value)
                : `₦${Number(value).toLocaleString()}`;

        document.querySelectorAll('.dynamic-free-shipping').forEach(element => {
            const message =
                Number(freeShippingThreshold) === 0
                    ? (element.classList.contains('product-free-shipping')
                        ? 'Free standard shipping on all orders'
                        : 'FREE STANDARD SHIPPING ON ALL ORDERS')
                    : element.classList.contains('product-free-shipping')
                    ? `Free standard shipping over ${format(freeShippingThreshold)}`
                    : `FREE SHIPPING ON ORDERS OVER ${format(freeShippingThreshold)}`;
            if (element.textContent !== message) element.textContent = message;
        });

        document.querySelectorAll('.dynamic-shipping-rate').forEach(element => {
            const rate = format(shippingRate);
            if (element.textContent !== rate) element.textContent = rate;
        });

        document.querySelectorAll('.dynamic-express-rate').forEach(element => {
            const rate = format(expressShippingRate);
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
        const active = typeof campaign?.message === 'string' && campaign.message.trim()
            && Number.isFinite(startsAt) && Number.isFinite(endsAt)
            && startsAt <= now && now < endsAt;
        const message = active ? campaign.message.trim() : '';

        // Toggle the bar visibility: when no campaign is active, hide the
        // announcement bar and lift the fixed nav to the top of the viewport
        // (see `body.no-announcement` rules in storefront-system.css). The
        // class is set on <body> by default in the HTML, so this only needs
        // to remove it while a campaign is live and restore it when it ends.
        document.body.classList.toggle('no-announcement', !active);

        document.querySelectorAll('.announcement-content').forEach(element => {
            // Use textContent so campaign copy cannot inject executable markup.
            if (element.textContent !== message) element.textContent = message;
        });
        const campaignMessage = active ? message : 'PREMIUM STREETWEAR. LIMITED RUNS.';
        document.querySelectorAll('[data-campaign-message]').forEach(element => {
            if (element.textContent !== campaignMessage) element.textContent = campaignMessage;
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
            window.location.pathname.includes('checkout') ||
            window.location.pathname.includes('order-confirmation');
        if (isCheckoutPage || document.getElementById('storeChatSupport')) return;

        if (!document.querySelector('link[data-chat-support-styles]')) {
            const stylesheet = document.createElement('link');
            stylesheet.rel = 'stylesheet';
            stylesheet.href = '/src/styles/chat-support.css';
            stylesheet.dataset.chatSupportStyles = 'true';
            document.head.appendChild(stylesheet);
        }

        const phone = '2348100864527';
        const message = encodeURIComponent(
            "Yo LA VAGUE! I'm checking out the store and had a question..."
        );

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
