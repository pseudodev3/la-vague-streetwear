/**
 * LA VAGUE - Location-Based Nigeria Shipping Zones
 * Single source of truth for Lagos delivery corridors and Interstate flat-rate pricing.
 */

export const LAGOS_SHIPPING_ZONES = [
    {
        id: 'lagos_core_island',
        label: 'Lagos Core Island',
        shortLabel: 'Core Island',
        areas: 'VI, Ikoyi, Lekki Phase 1, Oniru, Ikate',
        eta: '3-5 business days',
        group: 'lagos',
        defaultRate: 3500
    },
    {
        id: 'lagos_outer_island',
        label: 'Lagos Outer Island',
        shortLabel: 'Outer Island',
        areas: 'Chevron, VGC, Ajah, Sangotedo, Lakowe',
        eta: '3-5 business days',
        group: 'lagos',
        defaultRate: 5000
    },
    {
        id: 'lagos_central_mainland',
        label: 'Lagos Central Mainland',
        shortLabel: 'Central Mainland',
        areas: 'Ikeja, Yaba, Surulere, Maryland, Gbagada, Mushin, Oshodi, Festac',
        eta: '3-5 business days',
        group: 'lagos',
        defaultRate: 4500
    },
    {
        id: 'lagos_outer_mainland',
        label: 'Lagos Outer Mainland',
        shortLabel: 'Outer Mainland',
        areas: 'Ogba, Agege, Ojodu/Berger, Alimosho, Egbeda, Iyana Ipaja, Ikorodu, Ojo',
        eta: '3-5 business days',
        group: 'lagos',
        defaultRate: 6000
    },
    {
        id: 'lagos_far_outskirts',
        label: 'Lagos Far Outskirts',
        shortLabel: 'Far Outskirts',
        areas: 'Epe, Badagry, Ibeju-Lekki',
        eta: '3-5 business days',
        group: 'lagos',
        defaultRate: 8000
    }
];

export const INTERSTATE_SHIPPING_ZONE = {
    id: 'interstate',
    label: 'Interstate Delivery (Outside Lagos)',
    shortLabel: 'Interstate',
    areas: 'All other Nigerian states & FCT',
    eta: '5-7 business days',
    group: 'interstate',
    defaultRate: 5000
};

export const SHIPPING_ZONES = [...LAGOS_SHIPPING_ZONES, INTERSTATE_SHIPPING_ZONE];

export const DEFAULT_SHIPPING_RATES = Object.freeze(
    Object.fromEntries(SHIPPING_ZONES.map(zone => [zone.id, zone.defaultRate]))
);

export const SHIPPING_ZONE_MAP = Object.freeze(Object.fromEntries(SHIPPING_ZONES.map(zone => [zone.id, zone])));

const MAX_RATE = 500000;

function parseRate(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > MAX_RATE) return fallback;
    return Math.round(numeric);
}

export function normalizeShippingRates(rawRates, legacyInterstateRate = null) {
    let parsed = rawRates;
    if (typeof rawRates === 'string' && rawRates.trim()) {
        try {
            parsed = JSON.parse(rawRates);
        } catch {
            parsed = null;
        }
    }
    const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    const fallbackInterstate = parseRate(legacyInterstateRate, DEFAULT_SHIPPING_RATES.interstate);

    const normalized = {};
    for (const zone of SHIPPING_ZONES) {
        const defaultVal = zone.id === 'interstate' ? fallbackInterstate : zone.defaultRate;
        normalized[zone.id] = parseRate(source[zone.id], defaultVal);
    }
    return normalized;
}

export function validateShippingRatesPayload(rawRates) {
    let parsed = rawRates;
    if (typeof rawRates === 'string') {
        try {
            parsed = JSON.parse(rawRates);
        } catch {
            throw new Error('Shipping rates must be valid JSON.');
        }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Shipping rates must be an object.');
    }

    const validated = {};
    for (const zone of SHIPPING_ZONES) {
        const rawValue = parsed[zone.id];
        if (rawValue === undefined || rawValue === null || rawValue === '') {
            validated[zone.id] = zone.defaultRate;
            continue;
        }
        const numeric = Number(rawValue);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > MAX_RATE) {
            throw new Error(
                `Invalid shipping rate for ${zone.label}. Enter an amount between 0 and ${MAX_RATE.toLocaleString()}.`
            );
        }
        validated[zone.id] = Math.round(numeric);
    }
    return validated;
}

export function isLagosState(stateValue) {
    const normalized = String(stateValue || '')
        .trim()
        .toUpperCase();
    return normalized === 'LA' || normalized === 'LAGOS';
}

export function isValidLagosZone(zoneId) {
    const key = String(zoneId || '')
        .trim()
        .toLowerCase();
    return Boolean(SHIPPING_ZONE_MAP[key] && SHIPPING_ZONE_MAP[key].group === 'lagos');
}

export function getMinLagosRate(shippingRates) {
    const rates = normalizeShippingRates(shippingRates);
    return Math.min(...LAGOS_SHIPPING_ZONES.map(zone => rates[zone.id]));
}

export function resolveLocationShipping({
    shippingAddress = {},
    subtotal = 0,
    shippingRates = DEFAULT_SHIPPING_RATES,
    freeShippingThreshold = 150000,
    isFreeShippingCoupon = false
} = {}) {
    const rates = normalizeShippingRates(shippingRates);
    const state = String(shippingAddress?.state || '').trim();
    const numericSubtotal = Math.max(0, Number(subtotal) || 0);
    // null or '' explicitly indicates free-shipping threshold is disabled/expired.
    // undefined retains the legacy 150000 default for callers that omit the option.
    const numericThreshold =
        freeShippingThreshold === null || freeShippingThreshold === ''
            ? null
            : freeShippingThreshold === undefined
              ? 150000
              : Number.isFinite(Number(freeShippingThreshold)) && Number(freeShippingThreshold) >= 0
                ? Math.max(0, Number(freeShippingThreshold))
                : null;
    const qualifiesForFree =
        Boolean(isFreeShippingCoupon) ||
        (numericThreshold !== null && (numericThreshold === 0 || numericSubtotal >= numericThreshold));

    if (!state) {
        return {
            resolved: false,
            requiresState: true,
            requiresLagosArea: false,
            zoneId: null,
            zoneLabel: null,
            eta: null,
            baseRate: 0,
            shippingCost: 0,
            isFree: false
        };
    }

    if (isLagosState(state)) {
        const zoneKey = String(shippingAddress?.deliveryZone || '')
            .trim()
            .toLowerCase();
        if (!isValidLagosZone(zoneKey)) {
            return {
                resolved: false,
                requiresState: false,
                requiresLagosArea: true,
                zoneId: null,
                zoneLabel: null,
                eta: '3-5 business days',
                baseRate: 0,
                shippingCost: 0,
                isFree: false
            };
        }
        const zone = SHIPPING_ZONE_MAP[zoneKey];
        const baseRate = rates[zone.id];
        return {
            resolved: true,
            requiresState: false,
            requiresLagosArea: false,
            zoneId: zone.id,
            zoneLabel: zone.label,
            eta: zone.eta,
            baseRate,
            shippingCost: qualifiesForFree ? 0 : baseRate,
            isFree: qualifiesForFree || baseRate === 0
        };
    }

    const baseRate = rates.interstate;
    return {
        resolved: true,
        requiresState: false,
        requiresLagosArea: false,
        zoneId: INTERSTATE_SHIPPING_ZONE.id,
        zoneLabel: INTERSTATE_SHIPPING_ZONE.label,
        eta: INTERSTATE_SHIPPING_ZONE.eta,
        baseRate,
        shippingCost: qualifiesForFree ? 0 : baseRate,
        isFree: qualifiesForFree || baseRate === 0
    };
}
