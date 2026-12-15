/**
 * Netlify Edge Function — Server-side SEO injection for /product?slug=...
 * Injects real product title, meta description, Open Graph / Twitter tags,
 * canonical URL, Product + BreadcrumbList JSON-LD, and initial H1/breadcrumb
 * into the HTML response before sending it to Googlebot and social link scrapers.
 *
 * Fails open to the static product.html response on timeout or API error so
 * shoppers are never blocked.
 */

const SITE_URL = 'https://la-vague.store';
const DEFAULT_API_URL = 'https://la-vague-api.onrender.com';
const FETCH_TIMEOUT_MS = 2500;

const CATEGORY_MAP = {
    tracksuits: { name: 'Tracksuits', path: '/tracksuits' },
    tees: { name: 'Tops', path: '/tops' },
    hoodies: { name: 'Hoodies', path: '/hoodies' },
    bottoms: { name: 'Bottoms', path: '/bottoms' },
    accessories: { name: 'Accessories', path: '/accessories' }
};

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function normalizeText(value) {
    return String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function truncateMetaDescription(value, maxLength = 158) {
    const clean = normalizeText(value);
    if (!clean || clean.length <= maxLength) return clean;
    const slice = clean.slice(0, Math.max(1, maxLength - 3));
    const lastSpace = slice.lastIndexOf(' ');
    const boundary = lastSpace >= Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice;
    return `${boundary.replace(/[,;:\-\s]+$/, '')}...`;
}

function safeJsonLd(data) {
    return JSON.stringify(data).replace(/</g, '\\u003c');
}

function parseJsonField(value, fallback) {
    if (Array.isArray(value) || (value && typeof value === 'object')) return value;
    if (typeof value !== 'string') return fallback;
    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

function resolveAbsoluteImage(src, baseUrl = SITE_URL) {
    if (!src) return `${baseUrl}/la-vague-red-wordmark.png`;
    try {
        const parsed = new URL(src, baseUrl);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return parsed.href;
        }
    } catch {
        // Fall back to default logo
    }
    return `${baseUrl}/la-vague-red-wordmark.png`;
}

function replaceMetaTag(html, attrName, attrValue, newContent) {
    const escapedAttr = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`<meta\\s+${attrName}=["']${escapedAttr}["']\\s+content=["'][^"']*["']\\s*/?>`, 'i');
    const replacement = `<meta ${attrName}="${attrValue}" content="${escapeHtml(newContent)}">`;
    if (pattern.test(html)) {
        return html.replace(pattern, () => replacement);
    }
    return html.replace('</head>', () => `    ${replacement}\n</head>`);
}

export function buildProductStructuredData(product, options = {}) {
    const baseUrl = (options.baseUrl || SITE_URL).replace(/\/$/, '');
    const parsedRate = Number(options.shippingRate);
    const baseShippingRate = Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : 5000;
    const parsedThreshold = Number(options.freeShippingThreshold);
    const freeShippingThreshold =
        options.freeShippingThreshold === null || options.freeShippingThreshold === ''
            ? null
            : options.freeShippingThreshold === undefined
              ? 150000
              : Number.isFinite(parsedThreshold) && parsedThreshold >= 0
                ? parsedThreshold
                : null;
    const productPrice = Number(product.price) || 0;
    const shippingRate =
        freeShippingThreshold !== null &&
        (freeShippingThreshold === 0 || (productPrice > 0 && productPrice >= freeShippingThreshold))
            ? 0
            : baseShippingRate;
    const productName = normalizeText(product.name);
    const canonicalUrl = `${baseUrl}/product?slug=${encodeURIComponent(product.slug)}`;
    const plainDescription = truncateMetaDescription(
        product.description || 'Official LA VAGUE streetwear crafted in Nigeria.',
        158
    );

    const rawImages = parseJsonField(product.images, []);
    const images = rawImages
        .map(img => (typeof img === 'string' ? img : img?.src))
        .filter(Boolean)
        .map(src => resolveAbsoluteImage(src, baseUrl));
    const primaryImage = images[0] || `${baseUrl}/la-vague-red-wordmark.png`;

    const inventory = parseJsonField(product.inventory, {});
    const totalStock = Object.values(inventory).reduce((sum, count) => sum + (Number.parseInt(count, 10) || 0), 0);

    const categoryMeta = CATEGORY_MAP[product.category] || { name: 'Shop', path: '/shop' };

    const productNode = {
        '@type': 'Product',
        name: productName,
        description: plainDescription,
        image: images.length ? images : [primaryImage],
        sku: String(product.id),
        brand: {
            '@type': 'Brand',
            name: 'LA VAGUE'
        },
        offers: {
            '@type': 'Offer',
            url: canonicalUrl,
            priceCurrency: 'NGN',
            price: String(product.price),
            availability: totalStock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            itemCondition: 'https://schema.org/NewCondition',
            seller: {
                '@type': 'Organization',
                name: 'LA VAGUE'
            },
            shippingDetails: {
                '@type': 'OfferShippingDetails',
                shippingRate: {
                    '@type': 'MonetaryAmount',
                    value: String(shippingRate),
                    currency: 'NGN'
                },
                shippingDestination: {
                    '@type': 'DefinedRegion',
                    addressCountry: 'NG'
                },
                deliveryTime: {
                    '@type': 'ShippingDeliveryTime',
                    handlingTime: {
                        '@type': 'QuantitativeValue',
                        minValue: 0,
                        maxValue: 1,
                        unitCode: 'DAY'
                    },
                    transitTime: {
                        '@type': 'QuantitativeValue',
                        minValue: 3,
                        maxValue: 7,
                        unitCode: 'DAY'
                    }
                }
            },
            hasMerchantReturnPolicy: {
                '@type': 'MerchantReturnPolicy',
                applicableCountry: 'NG',
                returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted'
            }
        }
    };

    const rating = Number.parseFloat(product.average_rating || 0);
    const reviewCount = Number.parseInt(product.review_count || 0, 10);
    if (rating > 0 && reviewCount > 0) {
        productNode.aggregateRating = {
            '@type': 'AggregateRating',
            ratingValue: rating,
            reviewCount
        };
    }

    const breadcrumbItems = [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Shop', item: `${baseUrl}/shop` }
    ];
    if (categoryMeta.path !== '/shop') {
        breadcrumbItems.push({
            '@type': 'ListItem',
            position: 3,
            name: categoryMeta.name,
            item: `${baseUrl}${categoryMeta.path}`
        });
    }
    breadcrumbItems.push({
        '@type': 'ListItem',
        position: breadcrumbItems.length + 1,
        name: productName,
        item: canonicalUrl
    });

    return {
        '@context': 'https://schema.org',
        '@graph': [
            productNode,
            {
                '@type': 'BreadcrumbList',
                itemListElement: breadcrumbItems
            }
        ]
    };
}

export function injectProductSEO(html, product, options = {}) {
    if (!product || !product.name || !product.slug) return html;

    const baseUrl = (options.baseUrl || SITE_URL).replace(/\/$/, '');
    const productName = normalizeText(product.name);
    const canonicalUrl = `${baseUrl}/product?slug=${encodeURIComponent(product.slug)}`;
    const title = `${productName} | LA VAGUE`;
    const plainDescription = truncateMetaDescription(
        product.description || 'Official LA VAGUE streetwear crafted in Nigeria.',
        158
    );

    const rawImages = parseJsonField(product.images, []);
    const primarySrc = rawImages.map(img => (typeof img === 'string' ? img : img?.src)).find(Boolean);
    const primaryImage = resolveAbsoluteImage(primarySrc, baseUrl);
    const structuredData = buildProductStructuredData(product, options);

    let updated = html;
    updated = updated.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);
    updated = replaceMetaTag(updated, 'name', 'description', plainDescription);
    updated = replaceMetaTag(updated, 'property', 'og:title', title);
    updated = replaceMetaTag(updated, 'property', 'og:description', plainDescription);
    updated = replaceMetaTag(updated, 'property', 'og:type', 'product');
    updated = replaceMetaTag(updated, 'property', 'og:url', canonicalUrl);
    updated = replaceMetaTag(updated, 'property', 'og:image', primaryImage);
    updated = replaceMetaTag(updated, 'property', 'og:image:alt', productName);
    updated = replaceMetaTag(updated, 'property', 'product:price:amount', String(product.price));
    updated = replaceMetaTag(updated, 'property', 'product:price:currency', 'NGN');
    updated = replaceMetaTag(updated, 'name', 'twitter:title', title);
    updated = replaceMetaTag(updated, 'name', 'twitter:description', plainDescription);
    updated = replaceMetaTag(updated, 'name', 'twitter:image', primaryImage);

    const canonicalTag = `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`;
    if (/<link\s+rel=["']canonical["'][^>]*>/i.test(updated)) {
        updated = updated.replace(/<link\s+rel=["']canonical["'][^>]*>/i, () => canonicalTag);
    } else {
        updated = updated.replace('</head>', () => `    ${canonicalTag}\n</head>`);
    }

    const schemaScript = `<script id="productStructuredData" type="application/ld+json">${safeJsonLd(structuredData)}</script>`;
    if (/<script\s+id=["']productStructuredData["'][^>]*>[\s\S]*?<\/script>/i.test(updated)) {
        updated = updated.replace(
            /<script\s+id=["']productStructuredData["'][^>]*>[\s\S]*?<\/script>/i,
            () => schemaScript
        );
    } else {
        updated = updated.replace('</head>', () => `    ${schemaScript}\n</head>`);
    }

    // Hydrate initial visible semantic headings for crawlers
    updated = updated.replace(
        /<h1\s+class="product-title"\s+id="productTitle">[^<]*<\/h1>/i,
        () => `<h1 class="product-title" id="productTitle">${escapeHtml(productName)}</h1>`
    );
    updated = updated.replace(
        /<span\s+id="breadcrumbProduct">[^<]*<\/span>/i,
        () => `<span id="breadcrumbProduct">${escapeHtml(productName)}</span>`
    );

    return updated;
}

export default async function handler(request, context) {
    const response = await context.next();
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('text/html')) {
        return response;
    }

    const url = new URL(request.url);
    const slug = url.searchParams.get('slug')?.trim();
    if (!slug || !/^[\w-]+$/.test(slug)) {
        return response;
    }

    const apiUrl = (globalThis.Netlify?.env?.get?.('API_URL') || DEFAULT_API_URL).replace(/\/$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
        const [apiRes, settingsRes] = await Promise.all([
            fetch(`${apiUrl}/api/products/${encodeURIComponent(slug)}`, {
                headers: { Accept: 'application/json' },
                signal: controller.signal
            }),
            fetch(`${apiUrl}/api/config/settings`, {
                headers: { Accept: 'application/json' },
                signal: controller.signal
            }).catch(() => null)
        ]);
        clearTimeout(timer);

        if (!apiRes.ok) {
            return response;
        }

        const payload = await apiRes.json();
        const product = payload?.product;
        if (!product) {
            return response;
        }

        let settings = null;
        if (settingsRes?.ok) {
            try {
                const settingsPayload = await settingsRes.json();
                settings = settingsPayload?.settings || null;
            } catch {
                settings = null;
            }
        }

        const html = await response.text();
        const rewritten = injectProductSEO(html, product, {
            baseUrl: SITE_URL,
            shippingRate: settings?.shippingRate,
            freeShippingThreshold: settings?.freeShippingThreshold
        });
        const headers = new Headers(response.headers);
        headers.delete('content-length');
        headers.set('cache-control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600');

        return new Response(rewritten, {
            status: response.status,
            statusText: response.statusText,
            headers
        });
    } catch {
        clearTimeout(timer);
        return response;
    }
}
