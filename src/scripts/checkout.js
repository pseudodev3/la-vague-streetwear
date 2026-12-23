/**
 * LA VAGUE - Checkout Page JavaScript
 */

const API_URL = '/api';

const DEFAULT_SHIPPING_RATES = {
    lagos_core_island: 3500,
    lagos_outer_island: 5000,
    lagos_central_mainland: 4500,
    lagos_outer_mainland: 6000,
    lagos_far_outskirts: 8000,
    interstate: 5000
};

const LAGOS_ZONES = [
    {
        id: 'lagos_core_island',
        label: 'Lagos Core Island',
        shortLabel: 'Core Island',
        areas: 'VI, Ikoyi, Lekki Phase 1, Oniru, Ikate'
    },
    {
        id: 'lagos_outer_island',
        label: 'Lagos Outer Island',
        shortLabel: 'Outer Island',
        areas: 'Chevron, VGC, Ajah, Sangotedo, Lakowe'
    },
    {
        id: 'lagos_central_mainland',
        label: 'Lagos Central Mainland',
        shortLabel: 'Central Mainland',
        areas: 'Ikeja, Yaba, Surulere, Maryland, Gbagada, Mushin, Oshodi, Festac'
    },
    {
        id: 'lagos_outer_mainland',
        label: 'Lagos Outer Mainland',
        shortLabel: 'Outer Mainland',
        areas: 'Ogba, Agege, Ojodu/Berger, Alimosho, Egbeda, Iyana Ipaja, Ikorodu, Ojo'
    },
    {
        id: 'lagos_far_outskirts',
        label: 'Lagos Far Outskirts',
        shortLabel: 'Far Outskirts',
        areas: 'Epe, Badagry, Ibeju-Lekki'
    }
];

let lagosZones = [...LAGOS_ZONES];
let lagosZoneMap = Object.fromEntries(lagosZones.map(zone => [zone.id, zone]));

const state = {
    cart: Array.isArray(window.CartState?.cart) ? window.CartState.cart : [],
    shipping: 0,
    shippingResolved: false,
    deliveryZone: '',
    deliveryLabel: 'Calculated by location',
    deliveryEta: 'Select your state above to view delivery fee and timeline',
    deliveryPendingHint: 'Select state',
    discount: 0,
    discountCode: null,
    isFreeShippingCoupon: false,
    settings: {
        shippingRates: { ...DEFAULT_SHIPPING_RATES },
        freeShippingThreshold: null,
        freeShipping: null
    }
};

let freeShippingExpiryTimer = null;

function isFreeShippingThresholdMet(subtotal) {
    const promo = state.settings.freeShipping;
    if (promo && typeof promo === 'object') {
        const now = Date.now();
        const startsAt = promo.startsAt ? Date.parse(promo.startsAt) : 0;
        const endsAt = promo.endsAt ? Date.parse(promo.endsAt) : Infinity;
        if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || startsAt > now || now >= endsAt) {
            return false;
        }
        const threshold = Number(promo.threshold);
        return Number.isFinite(threshold) && threshold >= 0 && (threshold === 0 || subtotal >= threshold);
    }
    const threshold = state.settings.freeShippingThreshold;
    if (threshold === null || threshold === undefined || threshold === '') return false;
    return threshold === 0 || subtotal >= threshold;
}

let elements = {};

const { escapeHTML: checkoutEscapeHTML, safeURL: checkoutSafeURL } = window.BrowserSecurity;

async function initCheckout() {
    elements = {
        nav: document.getElementById('nav'),
        summaryItems: document.getElementById('summaryItems'),
        summarySubtotal: document.getElementById('summarySubtotal'),
        summaryShipping: document.getElementById('summaryShipping'),
        summaryDiscount: document.getElementById('summaryDiscount'),
        summaryTotal: document.getElementById('summaryTotal'),
        discountLine: document.getElementById('discountLine'),
        discountCode: document.getElementById('discountCode'),
        applyDiscount: document.getElementById('applyDiscount'),
        stateSelect: document.getElementById('state'),
        lagosAreaGroup: document.getElementById('lagosAreaGroup'),
        deliveryZone: document.getElementById('deliveryZone'),
        deliverySummaryCard: document.getElementById('deliverySummaryCard'),
        deliveryMethodName: document.getElementById('deliveryMethodName'),
        deliveryMethodTime: document.getElementById('deliveryMethodTime'),
        deliveryMethodPrice: document.getElementById('deliveryMethodPrice'),
        placeOrderBtn: document.getElementById('placeOrderBtn'),
        errorSummary: document.getElementById('checkoutErrorSummary'),
        toastContainer: document.getElementById('toastContainer')
    };

    if (state.cart.length === 0) {
        window.location.href = 'shop.html';
        return;
    }

    await loadSettings();
    syncLagosAreaVisibility();
    updateShippingState();
    render();
    bindEvents();

    window.addEventListener(
        'scroll',
        () => {
            if (window.scrollY > 50) elements.nav?.classList.add('scrolled');
            else elements.nav?.classList.remove('scrolled');
        },
        { passive: true }
    );
}

function render() {
    if (!elements.summaryItems) return;

    const fallbackLogo = window.BrowserMedia?.FALLBACK_LOGO || '/assets/logo-wordmark.webp';
    elements.summaryItems.innerHTML = state.cart
        .map(item => {
            const validatedImg = checkoutSafeURL(item.image, { allowDataImage: true }) || fallbackLogo;
            const thumbImg = checkoutEscapeHTML(
                window.BrowserMedia?.optimizeImageURL(validatedImg, { width: 200 }) || validatedImg
            );
            return `
        <div class="summary-item">
            <div class="summary-item-image">
                <img src="${thumbImg}" alt="${checkoutEscapeHTML(item.name)}" loading="lazy" decoding="async">
                <span class="summary-item-qty">${Number(item.quantity) || 0}</span>
            </div>
            <div class="summary-item-details">
                <p class="summary-item-name">${checkoutEscapeHTML(item.name)}</p>
                <p class="summary-item-variant">${checkoutEscapeHTML(item.color)} / ${checkoutEscapeHTML(item.size)}</p>
            </div>
            <span class="summary-item-price">${CurrencyConfig.formatPrice(Number(item.price) * Number(item.quantity))}</span>
        </div>
    `;
        })
        .join('');

    const subtotal = state.cart.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);
    const total = Math.max(0, subtotal + (state.shippingResolved ? state.shipping : 0) - state.discount);

    elements.summarySubtotal.textContent = CurrencyConfig.formatPrice(subtotal);

    const shippingDisplayText = !state.shippingResolved
        ? state.deliveryPendingHint
        : state.shipping === 0
          ? 'FREE'
          : CurrencyConfig.formatPrice(state.shipping);

    elements.summaryShipping.textContent = shippingDisplayText;
    elements.summaryShipping.classList.toggle('is-muted', !state.shippingResolved);
    elements.summaryTotal.textContent = CurrencyConfig.formatPrice(total);

    if (state.discount > 0) {
        elements.summaryDiscount.textContent = `-${CurrencyConfig.formatPrice(state.discount)}`;
        elements.discountLine.style.display = 'flex';
    } else {
        elements.discountLine.style.display = 'none';
    }

    if (elements.deliverySummaryCard) {
        elements.deliverySummaryCard.classList.toggle('is-resolved', state.shippingResolved);
        elements.deliverySummaryCard.classList.toggle('is-pending', !state.shippingResolved);
    }
    if (elements.deliveryMethodName) {
        elements.deliveryMethodName.textContent = state.deliveryLabel;
    }
    if (elements.deliveryMethodTime) {
        elements.deliveryMethodTime.textContent = state.deliveryEta;
    }
    if (elements.deliveryMethodPrice) {
        elements.deliveryMethodPrice.textContent = shippingDisplayText;
        elements.deliveryMethodPrice.classList.toggle('is-free', state.shippingResolved && state.shipping === 0);
        elements.deliveryMethodPrice.classList.toggle('is-pending', !state.shippingResolved);
    }

    refreshLagosAreaOptions(subtotal);
}

function isLagosSelected() {
    const selectedState = String(elements.stateSelect?.value || '')
        .trim()
        .toUpperCase();
    return selectedState === 'LA' || selectedState === 'LAGOS';
}

function syncLagosAreaVisibility() {
    if (!elements.lagosAreaGroup || !elements.deliveryZone) return;
    const isLagos = isLagosSelected();
    elements.lagosAreaGroup.hidden = !isLagos;
    elements.deliveryZone.required = isLagos;
    if (!isLagos) {
        elements.deliveryZone.value = '';
        clearFieldError(elements.deliveryZone);
        refreshErrorSummary();
    }
}

function refreshLagosAreaOptions(subtotal) {
    if (!elements.deliveryZone) return;
    const qualifiesFree = state.isFreeShippingCoupon || isFreeShippingThresholdMet(subtotal);
    Array.from(elements.deliveryZone.options).forEach(option => {
        const zone = lagosZoneMap[option.value];
        if (!zone) return;
        const rate = state.settings.shippingRates[zone.id] ?? DEFAULT_SHIPPING_RATES[zone.id];
        const feeText = qualifiesFree || rate === 0 ? 'FREE' : CurrencyConfig.formatPrice(rate);
        option.textContent = `${zone.shortLabel} (${zone.areas}) · ${feeText}`;
    });
}

function updateShippingState() {
    const subtotal = state.cart.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);
    const selectedState = String(elements.stateSelect?.value || '').trim();
    const qualifiesForFree = state.isFreeShippingCoupon || isFreeShippingThresholdMet(subtotal);

    if (!selectedState) {
        state.shippingResolved = false;
        state.shipping = 0;
        state.deliveryZone = '';
        state.deliveryLabel = 'Calculated by location';
        state.deliveryEta = 'Select your state above to view delivery fee and timeline';
        state.deliveryPendingHint = 'Select state';
        return;
    }

    if (isLagosSelected()) {
        const zoneKey = String(elements.deliveryZone?.value || '')
            .trim()
            .toLowerCase();
        const zone = lagosZoneMap[zoneKey];
        if (!zone) {
            state.shippingResolved = false;
            state.shipping = 0;
            state.deliveryZone = '';
            state.deliveryLabel = 'Lagos Delivery';
            state.deliveryEta = 'Select your Lagos area above · 3-5 business days';
            state.deliveryPendingHint = 'Select area';
            return;
        }
        const baseRate = state.settings.shippingRates[zone.id] ?? DEFAULT_SHIPPING_RATES[zone.id];
        const zoneEta = zone.eta || '3-5 business days';
        state.shippingResolved = true;
        state.deliveryZone = zone.id;
        state.shipping = qualifiesForFree ? 0 : baseRate;
        state.deliveryLabel = `${zone.label} Delivery`;
        state.deliveryEta = qualifiesForFree ? `${zoneEta} · Free delivery applied` : zoneEta;
        state.deliveryPendingHint = '';
        return;
    }

    const interstateRate = state.settings.shippingRates.interstate ?? DEFAULT_SHIPPING_RATES.interstate;
    state.shippingResolved = true;
    state.deliveryZone = 'interstate';
    state.shipping = qualifiesForFree ? 0 : interstateRate;
    state.deliveryLabel = 'Interstate Delivery';
    state.deliveryEta = qualifiesForFree ? '5-7 business days · Free delivery applied' : '5-7 business days';
    state.deliveryPendingHint = '';
}

async function loadSettings() {
    try {
        let data = null;
        if (window.GlobalSettings && typeof window.GlobalSettings.fetchSettingsData === 'function') {
            data = await window.GlobalSettings.fetchSettingsData();
        } else {
            const response = await fetch(`${API_URL}/config/settings`);
            if (!response.ok) return;
            data = await response.json();
        }
        if (!data || !data.success || !data.settings) return;

        const parseAmount = (value, fallback) => {
            if (value === undefined || value === null || value === '') return fallback;
            const parsed = Number(value);
            return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : fallback;
        };

        if (Array.isArray(data.settings.shippingZones)) {
            const serverLagosZones = data.settings.shippingZones.filter(z => z && z.group === 'lagos' && z.id);
            if (serverLagosZones.length > 0) {
                lagosZones = serverLagosZones;
                lagosZoneMap = Object.fromEntries(lagosZones.map(zone => [zone.id, zone]));
                if (elements.deliveryZone) {
                    const currentVal = elements.deliveryZone.value;
                    elements.deliveryZone.innerHTML = '';
                    const placeholder = document.createElement('option');
                    placeholder.value = '';
                    placeholder.textContent = 'Select your Lagos area';
                    elements.deliveryZone.appendChild(placeholder);
                    lagosZones.forEach(zone => {
                        const opt = document.createElement('option');
                        opt.value = zone.id;
                        opt.textContent = `${zone.shortLabel} (${zone.areas})`;
                        elements.deliveryZone.appendChild(opt);
                    });
                    if (currentVal && lagosZoneMap[currentVal]) {
                        elements.deliveryZone.value = currentVal;
                    }
                }
            }
        }

        const incomingRates =
            data.settings.shippingRates && typeof data.settings.shippingRates === 'object'
                ? data.settings.shippingRates
                : {};
        const normalizedRates = {};
        const rateKeys = new Set([...Object.keys(DEFAULT_SHIPPING_RATES), ...lagosZones.map(z => z.id), 'interstate']);
        rateKeys.forEach(key => {
            const fallbackRate = lagosZoneMap[key]?.defaultRate ?? DEFAULT_SHIPPING_RATES[key] ?? 5000;
            normalizedRates[key] = parseAmount(incomingRates[key], fallbackRate);
        });
        state.settings.shippingRates = normalizedRates;
        const incomingFreeShipping = data.settings.freeShipping;
        const rawThreshold = data.settings.freeShippingThreshold;
        if (incomingFreeShipping === null || rawThreshold === null || rawThreshold === '') {
            state.settings.freeShipping = null;
            state.settings.freeShippingThreshold = null;
        } else if (incomingFreeShipping && typeof incomingFreeShipping === 'object') {
            state.settings.freeShipping = incomingFreeShipping;
            state.settings.freeShippingThreshold = parseAmount(incomingFreeShipping.threshold, null);
        } else if (rawThreshold !== undefined) {
            state.settings.freeShipping = null;
            state.settings.freeShippingThreshold = parseAmount(rawThreshold, null);
        } else {
            state.settings.freeShipping = null;
            state.settings.freeShippingThreshold = null;
        }

        window.clearTimeout(freeShippingExpiryTimer);
        if (state.settings.freeShipping?.endsAt) {
            const remaining = Date.parse(state.settings.freeShipping.endsAt) - Date.now();
            if (Number.isFinite(remaining) && remaining > 0) {
                freeShippingExpiryTimer = window.setTimeout(
                    () => {
                        updateShippingState();
                        render();
                    },
                    Math.min(remaining + 1, 2147483647)
                );
            }
        }
    } catch (error) {
        console.error('[CHECKOUT] Failed to load settings:', error);
    }
}

function bindEvents() {
    elements.stateSelect?.addEventListener('change', () => {
        syncLagosAreaVisibility();
        updateShippingState();
        render();
    });

    elements.deliveryZone?.addEventListener('change', () => {
        updateShippingState();
        render();
    });

    elements.applyDiscount?.addEventListener('click', applyDiscountCode);
    elements.discountCode?.addEventListener('keypress', event => {
        if (event.key === 'Enter') applyDiscountCode();
    });
    elements.placeOrderBtn?.addEventListener('click', handlePlaceOrder);

    CHECKOUT_FIELD_RULES.forEach(rule => {
        const input = document.getElementById(rule.id);
        if (!input) return;
        const handleFieldUpdate = () => {
            if (!input.classList.contains('error')) return;
            const errorMessage = validateCheckoutField(rule, input.value);
            if (!errorMessage) {
                clearFieldError(input);
                refreshErrorSummary();
            } else {
                setFieldError(input, errorMessage);
            }
        };
        input.addEventListener('input', handleFieldUpdate);
        input.addEventListener('change', handleFieldUpdate);
    });
}

async function getCsrfToken() {
    const retryableStatuses = new Set([429, 502, 503, 504]);
    let lastError = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const response = await fetch(`${API_URL}/csrf-token`, {
                credentials: 'include',
                cache: 'no-store'
            });
            const data = await response.json().catch(() => null);

            if (response.ok && data?.csrfToken) {
                return data.csrfToken;
            }

            if (attempt === 0 && (retryableStatuses.has(response.status) || !data)) {
                await new Promise(resolve => setTimeout(resolve, response.status === 429 ? 800 : 600));
                continue;
            }

            if (response.status === 429) {
                throw new Error('Too many requests right now. Please wait a moment and try again.');
            }
            if (response.status === 502 || response.status === 503 || response.status === 504 || !data) {
                throw new Error('Connection interrupted. Please check your network and try again.');
            }
            throw new Error(data.error || 'Could not start secure checkout. Please try again.');
        } catch (error) {
            lastError = error;
            if (attempt === 0 && error instanceof TypeError) {
                await new Promise(resolve => setTimeout(resolve, 600));
                continue;
            }
            if (error instanceof TypeError) {
                throw new Error('Connection interrupted. Please check your network and try again.');
            }
            throw error;
        }
    }

    throw lastError || new Error('Could not start secure checkout. Please try again.');
}

async function applyDiscountCode() {
    const code = elements.discountCode.value.trim().toUpperCase();
    if (!code) {
        showToast('Please enter a discount code', 'error');
        return;
    }

    const subtotal = state.cart.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);
    // Percentage and min-order coupons apply to the items subtotal (matching backend orderService),
    // never to shipping fees.
    const cartTotal = subtotal;
    const customerEmail = document.getElementById('email')?.value?.trim() || null;

    try {
        const csrfToken = await getCsrfToken();
        const response = await fetch(`${API_URL}/orders/validate-coupon`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken
            },
            body: JSON.stringify({
                code,
                cartTotal,
                customerEmail,
                items: state.cart.map(item => ({ id: item.id }))
            })
        });
        const data = await response.json();

        if (!response.ok || !data.valid) {
            showToast(data.error || 'Invalid code', 'error');
            return;
        }

        state.discount = Number(data.coupon.discount) || 0;
        state.isFreeShippingCoupon = data.coupon.type === 'free_shipping';
        state.discountCode = code;
        updateShippingState();
        render();
        elements.discountCode.value = '';

        showToast(
            state.isFreeShippingCoupon
                ? 'Free shipping applied!'
                : `Coupon applied! ₦${state.discount.toLocaleString()} off`,
            'success'
        );
    } catch (error) {
        console.error('[CHECKOUT] Coupon validation failed:', error);
        showToast('Failed to validate coupon', 'error');
    }
}

const CHECKOUT_FIELD_RULES = [
    {
        id: 'email',
        label: 'Email',
        emptyMessage: 'Enter your email address',
        validate: value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
        invalidMessage: 'Enter a valid email address (e.g. name@example.com)'
    },
    {
        id: 'firstName',
        label: 'First Name',
        emptyMessage: 'Enter your first name'
    },
    {
        id: 'lastName',
        label: 'Last Name',
        emptyMessage: 'Enter your last name'
    },
    {
        id: 'address',
        label: 'Street Address',
        emptyMessage: 'Enter your street address',
        validate: value => value.length >= 5,
        invalidMessage: 'Enter a full street address (at least 5 characters)'
    },
    {
        id: 'city',
        label: 'City',
        emptyMessage: 'Enter your city',
        validate: value => value.length >= 2,
        invalidMessage: 'Enter a valid city name'
    },
    {
        id: 'state',
        label: 'State',
        emptyMessage: 'Select your state'
    },
    {
        id: 'deliveryZone',
        label: 'Lagos Area',
        emptyMessage: 'Select your Lagos delivery area',
        isRequired: () => isLagosSelected()
    },
    {
        id: 'zip',
        label: 'Postal / ZIP Code',
        emptyMessage: 'Enter your postal or ZIP code (e.g. 100001)',
        validate: value => /^[\w\-\s]{3,10}$/.test(value),
        invalidMessage: 'Use 3–10 letters or numbers (e.g. 100001)'
    },
    {
        id: 'phone',
        label: 'Phone',
        emptyMessage: 'Enter your phone number for delivery updates',
        validate: value => /^[\d\s\-+()]{7,20}$/.test(value),
        invalidMessage: 'Enter a valid phone number (7–20 digits)'
    }
];

function validateCheckoutField(rule, rawValue) {
    const value = String(rawValue || '').trim();
    if (!value) return rule.emptyMessage;
    if (typeof rule.validate === 'function' && !rule.validate(value)) {
        return rule.invalidMessage;
    }
    return '';
}

function setFieldError(input, message) {
    const group = input.closest('.form-group');
    const errorId = `${input.id}-error`;
    input.classList.add('error');
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', errorId);
    group?.classList.add('has-error');

    if (group) {
        let errorEl = document.getElementById(errorId);
        if (!errorEl) {
            errorEl = document.createElement('p');
            errorEl.id = errorId;
            errorEl.className = 'field-error-message';
            errorEl.setAttribute('role', 'alert');
            group.appendChild(errorEl);
        }
        errorEl.textContent = message;
    }
}

function clearFieldError(input) {
    const group = input.closest('.form-group');
    const errorEl = document.getElementById(`${input.id}-error`);
    input.classList.remove('error');
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    group?.classList.remove('has-error');
    errorEl?.remove();
}

function focusInvalidField(input) {
    if (!input) return;
    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    input.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'center'
    });
    input.focus({ preventScroll: true });
}

function renderErrorSummary(invalidEntries) {
    const summary = elements.errorSummary;
    if (!summary) return;

    if (!invalidEntries.length) {
        summary.hidden = true;
        summary.replaceChildren();
        return;
    }

    summary.hidden = false;
    summary.replaceChildren();

    const title = document.createElement('p');
    title.className = 'checkout-error-summary-title';
    title.textContent =
        invalidEntries.length === 1
            ? '1 field needs your attention before completing your order:'
            : `${invalidEntries.length} fields need your attention before completing your order:`;
    summary.appendChild(title);

    const list = document.createElement('ul');
    list.className = 'checkout-error-summary-list';

    invalidEntries.forEach(({ rule, input }) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'checkout-error-summary-link';
        btn.textContent = rule.label;
        btn.addEventListener('click', () => focusInvalidField(input));
        li.appendChild(btn);
        list.appendChild(li);
    });

    summary.appendChild(list);
}

function refreshErrorSummary() {
    const remainingInvalid = [];
    CHECKOUT_FIELD_RULES.forEach(rule => {
        const input = document.getElementById(rule.id);
        if (input?.classList.contains('error')) {
            remainingInvalid.push({ rule, input });
        }
    });
    renderErrorSummary(remainingInvalid);
}

async function handlePlaceOrder(event) {
    event.preventDefault();
    const invalidEntries = [];

    CHECKOUT_FIELD_RULES.forEach(rule => {
        const input = document.getElementById(rule.id);
        if (!input) return;
        if (typeof rule.isRequired === 'function' && !rule.isRequired()) {
            clearFieldError(input);
            return;
        }
        const errorMessage = validateCheckoutField(rule, input.value);
        if (errorMessage) {
            setFieldError(input, errorMessage);
            invalidEntries.push({ rule, input, errorMessage });
        } else {
            clearFieldError(input);
        }
    });

    if (invalidEntries.length > 0) {
        renderErrorSummary(invalidEntries);
        focusInvalidField(invalidEntries[0].input);
        const missingLabels = invalidEntries
            .slice(0, 3)
            .map(entry => entry.rule.label)
            .join(', ');
        const suffix = invalidEntries.length > 3 ? ` (+${invalidEntries.length - 3} more)` : '';
        showToast(`Please fill in all required fields: ${missingLabels}${suffix}`, 'error');
        return;
    }

    renderErrorSummary([]);

    updateShippingState();
    const selectedPayment = document.querySelector('input[name="payment"]:checked')?.value || 'paystack';
    const subtotal = state.cart.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0);

    const orderData = {
        customerEmail: document.getElementById('email').value.trim(),
        customerName: `${document.getElementById('firstName').value.trim()} ${document.getElementById('lastName').value.trim()}`,
        customerPhone: document.getElementById('phone').value.trim(),
        shippingAddress: {
            address: document.getElementById('address').value.trim(),
            apartment: document.getElementById('apartment')?.value.trim() || '',
            city: document.getElementById('city').value.trim(),
            state: document.getElementById('state').value.trim(),
            deliveryZone: state.deliveryZone || '',
            zip: document.getElementById('zip').value.trim()
        },
        shippingMethod: 'standard',
        shippingCost: state.shipping,
        subtotal,
        discount: state.discount,
        discountCode: state.discountCode,
        total: Math.max(0, subtotal + state.shipping - state.discount),
        items: state.cart,
        paymentMethod: selectedPayment
    };

    elements.placeOrderBtn.textContent = 'Processing...';
    elements.placeOrderBtn.disabled = true;

    if ((selectedPayment === 'paystack' || selectedPayment === 'card') && window.PaystackCheckout?.isConfigured()) {
        try {
            await window.PaystackCheckout.processOrder(orderData);
            return;
        } catch (error) {
            console.error('[CHECKOUT] Paystack error:', error);
            showToast(error.message || 'Payment initialization failed. Please try again.', 'error');
        } finally {
            elements.placeOrderBtn.textContent = 'Complete Order';
            elements.placeOrderBtn.disabled = false;
        }
        return;
    }

    try {
        const csrfToken = await getCsrfToken();
        const response = await fetch(`${API_URL}/orders`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken
            },
            body: JSON.stringify(orderData)
        });
        const result = await response.json();

        if (!response.ok || !result.success) {
            const detailMsg = Array.isArray(result.details) && result.details[0]?.message;
            throw new Error(detailMsg || result.error || 'Could not place order');
        }

        state.cart = [];
        if (window.CartState && typeof window.CartState.clearCart === 'function') {
            window.CartState.clearCart();
        } else {
            localStorage.removeItem('cart');
        }
        try {
            sessionStorage.setItem(
                'lv_last_order',
                JSON.stringify({
                    orderId: String(result.orderId || '')
                        .trim()
                        .toUpperCase(),
                    email: orderData.customerEmail || ''
                })
            );
        } catch {
            // Ignore private-mode storage errors
        }
        window.location.href = `/order-confirmation?order=${encodeURIComponent(result.orderId)}`;
    } catch (error) {
        showToast(error.message || 'Could not place order', 'error');
        elements.placeOrderBtn.disabled = false;
        elements.placeOrderBtn.textContent = 'Complete Order';
    }
}

function showToast(message, type = 'success') {
    if (!elements.toastContainer) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const span = document.createElement('span');
    span.className = 'toast-message';
    span.textContent = String(message);
    toast.appendChild(span);
    elements.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

window.addEventListener('pageshow', event => {
    const navEntry = window.performance?.getEntriesByType?.('navigation')?.[0];
    if (event.persisted || navEntry?.type === 'back_forward') {
        const btn = elements.placeOrderBtn || document.getElementById('placeOrderBtn');
        if (btn && btn.disabled) {
            btn.disabled = false;
            btn.textContent = 'Complete Order';
        }
    }
});

window.addEventListener('componentsLoaded', initCheckout);
if (document.readyState === 'complete' && window.Components && document.getElementById('nav')?.innerHTML) {
    initCheckout();
}
