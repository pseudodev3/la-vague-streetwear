import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
    buildProductStructuredData,
    injectProductSEO,
    truncateMetaDescription
} from '../../netlify/edge-functions/product-seo.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '../..');

const readRootFile = relPath => readFileSync(resolve(rootDir, relPath), 'utf8');

const extractJsonLd = html => {
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(match, 'Expected JSON-LD script tag').toBeTruthy();
    return JSON.parse(match[1]);
};

const stripTags = html =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

describe('SEO landing pages, metadata, sitemaps, and structured data', () => {
    const categoryPages = [
        {
            file: 'tracksuits.html',
            slug: '/tracksuits',
            defaultCategory: 'tracksuits',
            expectedTitle: 'LA VAGUE Tracksuits'
        },
        {
            file: 'tops.html',
            slug: '/tops',
            defaultCategory: 'tees',
            expectedTitle: 'LA VAGUE Tops'
        },
        {
            file: 'hoodies.html',
            slug: '/hoodies',
            defaultCategory: 'hoodies',
            expectedTitle: 'LA VAGUE Hoodies'
        },
        {
            file: 'bottoms.html',
            slug: '/bottoms',
            defaultCategory: 'bottoms',
            expectedTitle: 'LA VAGUE Bottoms'
        },
        {
            file: 'accessories.html',
            slug: '/accessories',
            defaultCategory: 'accessories',
            expectedTitle: 'LA VAGUE Accessories'
        }
    ];

    it('provides dedicated static category pages with unique metadata, canonicals, JSON-LD, and editorial copy', () => {
        const titles = new Set();
        const descriptions = new Set();

        for (const page of categoryPages) {
            const fullPath = resolve(rootDir, page.file);
            expect(existsSync(fullPath), `${page.file} should exist`).toBe(true);

            const html = readRootFile(page.file);
            const titleMatch = html.match(/<title>(.*?)<\/title>/);
            const descMatch = html.match(/<meta name="description" content="([^"]+)"/);
            const canonicalMatch = html.match(/<link rel="canonical" href="([^"]+)"/);

            expect(titleMatch?.[1]).toContain(page.expectedTitle);
            expect(descMatch?.[1].length).toBeGreaterThan(80);
            expect(canonicalMatch?.[1]).toBe(`https://la-vague.store${page.slug}`);
            expect(html).toContain(`data-default-category="${page.defaultCategory}"`);

            titles.add(titleMatch[1]);
            descriptions.add(descMatch[1]);

            const schema = extractJsonLd(html);
            const graphTypes = schema['@graph'].map(node => node['@type']);
            expect(graphTypes).toContain('CollectionPage');
            expect(graphTypes).toContain('BreadcrumbList');

            const editorialMatch = html.match(/<section class="category-editorial"[\s\S]*?<\/section>/);
            expect(editorialMatch, `${page.file} should include editorial copy section`).toBeTruthy();
            const wordCount = stripTags(editorialMatch[0]).split(' ').length;
            expect(wordCount).toBeGreaterThanOrEqual(80);
        }

        expect(titles.size).toBe(categoryPages.length);
        expect(descriptions.size).toBe(categoryPages.length);
    });

    it('registers all category landing pages in Vite build config, static sitemap, and dynamic sitemap', () => {
        const viteConfig = readRootFile('vite.config.js');
        const staticSitemap = readRootFile('public/sitemap.xml');
        const serverSource = readRootFile('server.js');

        for (const page of categoryPages) {
            expect(viteConfig).toContain(`page('${page.file}')`);
            expect(staticSitemap).toContain(`<loc>https://la-vague.store${page.slug}</loc>`);
            expect(serverSource).toContain(`'${page.slug}'`);
        }
    });

    it('sharpens homepage brand metadata, JSON-LD alternateName, About copy, and category links', () => {
        const html = readRootFile('index.html');
        const titleMatch = html.match(/<title>(.*?)<\/title>/);
        expect(titleMatch?.[1]).toContain('Official Website');
        expect(titleMatch?.[1]).toContain('Nigerian Streetwear');

        const schema = extractJsonLd(html);
        const org = schema['@graph'].find(node => node['@type'] === 'Organization');
        expect(org.alternateName).toContain('The Wave');
        expect(org.foundingLocation?.name).toBe('Lagos, Nigeria');

        expect(html).toContain('French for "The Wave"');
        for (const page of categoryPages) {
            expect(html).toContain(`href="${page.slug}"`);
        }
    });

    it('publishes valid FAQPage JSON-LD in faq.html matching every visible FAQ question', () => {
        const html = readRootFile('faq.html');
        const schema = extractJsonLd(html);
        expect(schema['@type']).toBe('FAQPage');

        const visibleQuestions = [...html.matchAll(/<button class="faq-question">([\s\S]*?)<\/button>/g)].map(match =>
            stripTags(match[1])
        );

        expect(visibleQuestions.length).toBe(14);
        expect(schema.mainEntity).toHaveLength(visibleQuestions.length);

        const schemaQuestions = schema.mainEntity.map(item => item.name);
        expect(schemaQuestions).toEqual(visibleQuestions);
    });

    it('maps every shop category to its canonical URL in src/scripts/shop.js', () => {
        const shopScript = readRootFile('src/scripts/shop.js');
        expect(shopScript).toContain('CATEGORY_SEO');
        expect(shopScript).toContain('updateCategorySEO');
        expect(shopScript).toContain('document.body.dataset.defaultCategory');
        for (const page of categoryPages) {
            expect(shopScript).toContain(`https://la-vague.store${page.slug}`);
        }
    });

    it('injects server-side product metadata, canonical, H1, and Merchant JSON-LD via Netlify Edge Function', () => {
        const templateHtml = readRootFile('product.html');
        const mockProduct = {
            id: 42,
            name: 'Wave Crest Graphic Tee',
            slug: 'wave-crest-graphic-tee',
            category: 'tees',
            price: 45000,
            description: 'Heavyweight 100% organic cotton tee designed in Lagos.',
            images: JSON.stringify([{ src: '/assets/tshirts.jpg', alt: 'Wave Crest Tee' }]),
            inventory: JSON.stringify({ 'Black-M': 8, 'Black-L': 4 }),
            average_rating: 4.8,
            review_count: 12
        };

        const rewritten = injectProductSEO(templateHtml, mockProduct);
        expect(rewritten).toContain('<title>Wave Crest Graphic Tee | LA VAGUE</title>');
        expect(rewritten).toContain(
            '<link rel="canonical" href="https://la-vague.store/product?slug=wave-crest-graphic-tee">'
        );
        expect(rewritten).toContain('<meta property="og:image" content="https://la-vague.store/assets/tshirts.jpg">');
        expect(rewritten).toContain('<h1 class="product-title" id="productTitle">Wave Crest Graphic Tee</h1>');

        const schema = buildProductStructuredData(mockProduct);
        const productNode = schema['@graph'].find(node => node['@type'] === 'Product');
        expect(productNode.offers.priceCurrency).toBe('NGN');
        expect(productNode.offers.availability).toBe('https://schema.org/InStock');
        expect(productNode.offers.shippingDetails.shippingDestination.addressCountry).toBe('NG');
        expect(productNode.offers.hasMerchantReturnPolicy.returnPolicyCategory).toBe(
            'https://schema.org/MerchantReturnNotPermitted'
        );
        expect(productNode.aggregateRating.reviewCount).toBe(12);

        const breadcrumbNode = schema['@graph'].find(node => node['@type'] === 'BreadcrumbList');
        expect(breadcrumbNode.itemListElement.map(item => item.name)).toEqual([
            'Home',
            'Shop',
            'Tops',
            'Wave Crest Graphic Tee'
        ]);
    });

    it('exposes Google Shopping XML feed, Edge Function bindings, /size-guide page, WebP images, and crawl hygiene', () => {
        const netlifyToml = readRootFile('netlify.toml');
        expect(netlifyToml).toContain('function = "product-seo"');
        expect(netlifyToml).toContain('from = "/google-shopping-feed.xml"');

        const serverSource = readRootFile('server.js');
        expect(serverSource).toContain("app.get('/api/google-shopping-feed.xml'");
        expect(serverSource).toContain('<g:identifier_exists>no</g:identifier_exists>');
        expect(serverSource).toContain("'/size-guide'");

        const sizeGuideHtml = readRootFile('size-guide.html');
        expect(sizeGuideHtml).toContain('<link rel="canonical" href="https://la-vague.store/size-guide">');
        expect(sizeGuideHtml).toContain('Oversized Fit');
        expect(readRootFile('vite.config.js')).toContain("page('size-guide.html')");
        expect(readRootFile('public/sitemap.xml')).toContain('https://la-vague.store/size-guide');

        const robotsTxt = readRootFile('public/robots.txt');
        expect(robotsTxt).toContain('Disallow: /checkout');
        expect(robotsTxt).toContain('Disallow: /order-confirmation');
        expect(robotsTxt).toContain('Disallow: /track-order');

        const indexHtml = readRootFile('index.html');
        const webpMatches = [...indexHtml.matchAll(/srcset="(\/assets\/[^"]+\.webp)"/g)];
        expect(webpMatches.length).toBeGreaterThanOrEqual(10);
        for (const [, webpPath] of webpMatches) {
            expect(existsSync(resolve(rootDir, webpPath.slice(1))), `${webpPath} should exist`).toBe(true);
        }
    });

    it('truncates long product descriptions on word boundaries, collapses double spaces, and syncs live shipping & free-delivery thresholds', () => {
        const longDescription =
            'Cut long, worn loose. The Signature 3/4 Shorts sit below the knee with a relaxed, baggy leg and the La Vague script running down the side loud enough to carry the fit.';
        const truncated = truncateMetaDescription(longDescription, 158);
        expect(truncated.length).toBeLessThanOrEqual(158);
        expect(truncated.endsWith('...')).toBe(true);
        expect(truncated).not.toMatch(/carry t\b/);

        const product = {
            id: 'lv-76918acc',
            name: 'Signature  3/4 Baggy Shorts',
            slug: 'signature-3-4-baggy-shorts',
            category: 'bottoms',
            price: 27000,
            description: longDescription,
            images: JSON.stringify([{ src: '/assets/bottoms.jpg' }]),
            inventory: JSON.stringify({ 'Black-M': 5 })
        };

        const schema = buildProductStructuredData(product, {
            shippingRate: 5000,
            freeShippingThreshold: 99999
        });
        const productNode = schema['@graph'].find(node => node['@type'] === 'Product');
        expect(productNode.name).toBe('Signature 3/4 Baggy Shorts');
        expect(productNode.offers.shippingDetails.shippingRate.value).toBe('5000');
        expect(productNode.offers.shippingDetails.deliveryTime.transitTime.minValue).toBe(3);
        expect(productNode.offers.shippingDetails.deliveryTime.transitTime.maxValue).toBe(7);

        // Products at or above the free-delivery threshold report 0 NGN shipping
        const freeSchema = buildProductStructuredData(
            { ...product, price: 120000 },
            { shippingRate: 5000, freeShippingThreshold: 99999 }
        );
        const freeNode = freeSchema['@graph'].find(node => node['@type'] === 'Product');
        expect(freeNode.offers.shippingDetails.shippingRate.value).toBe('0');

        const html = injectProductSEO(readRootFile('product.html'), product, {
            shippingRate: 5000,
            freeShippingThreshold: 99999
        });
        expect(html).toContain('<title>Signature 3/4 Baggy Shorts | LA VAGUE</title>');
        expect(html).toContain('<h1 class="product-title" id="productTitle">Signature 3/4 Baggy Shorts</h1>');
        expect(html).not.toContain('carry t"');
    });

    it('keeps SERP titles/descriptions concise and publishes JSON-LD on shop, contact, shipping, and returns pages', () => {
        const expectedSchemas = [
            { file: 'shop.html', mainType: 'CollectionPage' },
            { file: 'contact.html', mainType: 'ContactPage' },
            { file: 'shipping.html', mainType: 'WebPage' },
            { file: 'returns.html', mainType: 'WebPage' }
        ];

        for (const { file, mainType } of expectedSchemas) {
            const html = readRootFile(file);
            const schema = extractJsonLd(html);
            const types = schema['@graph'].map(node => node['@type']);
            expect(types).toContain(mainType);
            expect(types).toContain('BreadcrumbList');
        }

        const checkedLengthPages = [
            'index.html',
            'shop.html',
            'tops.html',
            'tracksuits.html',
            'size-guide.html',
            'shipping.html'
        ];
        for (const file of checkedLengthPages) {
            const html = readRootFile(file);
            const title = (html.match(/<title>(.*?)<\/title>/)?.[1] || '').replace(/&amp;/g, '&');
            const desc = (html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '').replace(/&quot;/g, '"');
            expect(title.length, `${file} title length`).toBeLessThanOrEqual(60);
            expect(desc.length, `${file} description length`).toBeLessThanOrEqual(160);
        }

        for (const iconPath of [
            'public/favicon.ico',
            'public/favicon-32x32.png',
            'public/favicon-48x48.png',
            'public/favicon-192x192.png',
            'public/apple-touch-icon.png'
        ]) {
            expect(existsSync(resolve(rootDir, iconPath)), `${iconPath} should exist`).toBe(true);
        }
        const indexHtml = readRootFile('index.html');
        expect(indexHtml).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
        expect(indexHtml).toContain('<link rel="icon" href="/favicon-48x48.png" sizes="48x48" type="image/png">');
        expect(indexHtml).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">');
    });
});
