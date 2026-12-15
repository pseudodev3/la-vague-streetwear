export const campaignKeys = [
    'announcementEnabled',
    'announcementMessage',
    'announcementStartsAt',
    'announcementEndsAt'
];

export const freeShippingKeys = [
    'freeShippingEnabled',
    'freeShippingThreshold',
    'freeShippingStartsAt',
    'freeShippingEndsAt'
];

const MAX_FREE_SHIPPING_THRESHOLD = 10000000;

function parseDate(value, label) {
    if (value === '' || value == null) return '';
    const parts =
        typeof value === 'string' &&
        value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/);
    if (!parts) throw new Error(`${label} must include a valid date, time and timezone.`);
    const date = new Date(value);
    const [, year, month, day, hour, minute, second = '0'] = parts;
    const daysInMonth = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    if (
        !Number.isFinite(date.getTime()) ||
        Number(month) < 1 ||
        Number(month) > 12 ||
        Number(day) < 1 ||
        Number(day) > daysInMonth ||
        Number(hour) > 23 ||
        Number(minute) > 59 ||
        Number(second) > 59
    ) {
        throw new Error(`${label} must be a valid date and time.`);
    }
    return date.toISOString();
}

function normalizeAnnouncement(settings) {
    const enabled = settings.announcementEnabled ?? 'false';
    if (![true, false, 'true', 'false'].includes(enabled)) {
        throw new Error('Announcement enabled must be true or false.');
    }
    const message = settings.announcementMessage ?? '';
    if (typeof message !== 'string' || message.trim().length > 80) {
        throw new Error('Announcement message must be text of 80 characters or fewer.');
    }
    const result = {
        announcementEnabled: String(enabled),
        announcementMessage: message.trim(),
        announcementStartsAt: parseDate(settings.announcementStartsAt, 'Announcement start'),
        announcementEndsAt: parseDate(settings.announcementEndsAt, 'Announcement end')
    };
    if (
        result.announcementStartsAt &&
        result.announcementEndsAt &&
        Date.parse(result.announcementStartsAt) >= Date.parse(result.announcementEndsAt)
    ) {
        throw new Error('Announcement end must be after its start.');
    }
    if (result.announcementEnabled === 'true' && (!result.announcementMessage || !result.announcementEndsAt)) {
        throw new Error('An enabled announcement needs a message and an end date.');
    }
    return result;
}

export function validateAnnouncementSettings(settings, now = Date.now()) {
    const result = normalizeAnnouncement(settings);
    if (result.announcementEnabled === 'true' && Date.parse(result.announcementEndsAt) <= Number(now)) {
        throw new Error('Announcement end must be in the future.');
    }
    return result;
}

export function getActiveAnnouncement(settings, now = Date.now()) {
    let campaign;
    try {
        campaign = normalizeAnnouncement(settings);
    } catch {
        return null;
    }
    const currentTime = Number(now);
    if (
        campaign.announcementEnabled !== 'true' ||
        !Number.isFinite(currentTime) ||
        (campaign.announcementStartsAt && Date.parse(campaign.announcementStartsAt) > currentTime) ||
        Date.parse(campaign.announcementEndsAt) <= currentTime
    )
        return null;

    return {
        message: campaign.announcementMessage,
        startsAt: campaign.announcementStartsAt,
        endsAt: campaign.announcementEndsAt
    };
}

function normalizeFreeShipping(settings) {
    const rawEnabled = settings.freeShippingEnabled;
    const rawThreshold = settings.freeShippingThreshold;

    let enabled;
    if (rawEnabled === undefined || rawEnabled === null || rawEnabled === '') {
        // Backward compatibility with existing DB rows that only store freeShippingThreshold:
        // blank/null means disabled; a stored number (or omitted default) stays active.
        enabled = rawThreshold === '' || rawThreshold === null ? 'false' : 'true';
    } else if ([true, false, 'true', 'false'].includes(rawEnabled)) {
        enabled = String(rawEnabled);
    } else {
        throw new Error('Free delivery enabled must be true or false.');
    }

    let thresholdStr = '';
    if (rawThreshold === undefined) {
        thresholdStr = enabled === 'true' ? '150000' : '';
    } else if (rawThreshold === null || String(rawThreshold).trim() === '') {
        thresholdStr = '';
    } else {
        const numeric = Number(rawThreshold);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > MAX_FREE_SHIPPING_THRESHOLD) {
            throw new Error(
                `Free delivery threshold must be a number between 0 and ${MAX_FREE_SHIPPING_THRESHOLD.toLocaleString()}.`
            );
        }
        thresholdStr = String(Math.round(numeric));
    }

    const result = {
        freeShippingEnabled: enabled,
        freeShippingThreshold: thresholdStr,
        freeShippingStartsAt: parseDate(settings.freeShippingStartsAt, 'Free delivery start'),
        freeShippingEndsAt: parseDate(settings.freeShippingEndsAt, 'Free delivery end')
    };

    if (
        result.freeShippingStartsAt &&
        result.freeShippingEndsAt &&
        Date.parse(result.freeShippingStartsAt) >= Date.parse(result.freeShippingEndsAt)
    ) {
        throw new Error('Free delivery end must be after its start.');
    }
    if (result.freeShippingEnabled === 'true' && result.freeShippingThreshold === '') {
        throw new Error('An enabled free delivery threshold needs an amount (0 or higher).');
    }

    return result;
}

export function validateFreeShippingSettings(settings, now = Date.now()) {
    const result = normalizeFreeShipping(settings);
    if (
        result.freeShippingEnabled === 'true' &&
        result.freeShippingEndsAt &&
        Date.parse(result.freeShippingEndsAt) <= Number(now)
    ) {
        throw new Error('Free delivery end must be in the future.');
    }
    return result;
}

export function getActiveFreeShipping(settings, now = Date.now()) {
    let policy;
    try {
        policy = normalizeFreeShipping(settings || {});
    } catch {
        return null;
    }
    const currentTime = Number(now);
    if (
        policy.freeShippingEnabled !== 'true' ||
        policy.freeShippingThreshold === '' ||
        !Number.isFinite(currentTime) ||
        (policy.freeShippingStartsAt && Date.parse(policy.freeShippingStartsAt) > currentTime) ||
        (policy.freeShippingEndsAt && Date.parse(policy.freeShippingEndsAt) <= currentTime)
    ) {
        return null;
    }

    return {
        threshold: Number.parseInt(policy.freeShippingThreshold, 10),
        startsAt: policy.freeShippingStartsAt,
        endsAt: policy.freeShippingEndsAt
    };
}
