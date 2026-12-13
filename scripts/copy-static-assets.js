#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { cp, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { minify } from 'terser';

const root = process.cwd();
const dist = resolve(root, 'dist');

const files = ['la-vague-red-wordmark.png', 'favicon.png', 'src/config/sentry-env.js', 'src/config/sentry-browser.js'];

const directories = [
    ['assets', 'assets'],
    ['src/scripts', 'src/scripts'],
    ['src/styles', 'src/styles']
];

const SENTRY_BUNDLE_SOURCES = ['src/config/sentry-env.js', 'src/config/sentry-browser.js'];

const STOREFRONT_CORE_SOURCES = [
    'src/scripts/products.js',
    'src/scripts/utils.js',
    'src/scripts/cart.js',
    'src/scripts/components.js',
    'src/scripts/cookie-consent.js',
    'src/scripts/pwa-register.js'
];

async function minifyClassicJs(source) {
    // Classic <script> files share top-level globals (CATEGORIES, CartState, etc.),
    // so keep top-level declarations unmangled while stripping comments/whitespace
    // and minifying local scopes safely.
    const result = await minify(source, {
        compress: {
            dead_code: true,
            drop_debugger: true,
            passes: 2
        },
        mangle: {
            toplevel: false
        },
        format: {
            comments: false
        }
    });
    return result.code || source;
}

async function minifyJsDirectory(dirPath) {
    let beforeBytes = 0;
    let afterBytes = 0;
    let count = 0;

    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = resolve(dirPath, entry.name);
        if (entry.isDirectory()) {
            const sub = await minifyJsDirectory(fullPath);
            beforeBytes += sub.beforeBytes;
            afterBytes += sub.afterBytes;
            count += sub.count;
            continue;
        }
        if (extname(entry.name) !== '.js') continue;

        const source = await readFile(fullPath, 'utf8');
        beforeBytes += Buffer.byteLength(source, 'utf8');

        const minified = await minifyClassicJs(source);
        await writeFile(fullPath, minified, 'utf8');
        afterBytes += Buffer.byteLength(minified, 'utf8');
        count += 1;
    }

    return { beforeBytes, afterBytes, count };
}

async function createHashedBundle(bundleName, relativePaths) {
    const parts = [];
    for (const relPath of relativePaths) {
        const code = await readFile(resolve(dist, relPath), 'utf8');
        parts.push(code.trim().replace(/;?$/, ';'));
    }
    const combined = parts.join('\n');
    const hash = createHash('sha256').update(combined).digest('hex').slice(0, 8);
    const publicPath = `/assets/${bundleName}-${hash}.js`;
    const outputPath = resolve(dist, `assets/${bundleName}-${hash}.js`);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, combined, 'utf8');
    return { publicPath, bytes: Buffer.byteLength(combined, 'utf8') };
}

async function rewriteDistHtml(sentryBundlePath, coreBundlePath) {
    const entries = await readdir(dist, { withFileTypes: true });
    let rewrittenCount = 0;

    for (const entry of entries) {
        if (!entry.isFile() || extname(entry.name) !== '.html') continue;
        const htmlPath = resolve(dist, entry.name);
        let html = await readFile(htmlPath, 'utf8');
        const original = html;

        // 1. Replace Sentry env + browser script pair with one immutable hashed bundle
        html = html.replace(
            /[ \t]*<script defer src="src\/config\/sentry-env\.js"><\/script>\r?\n[ \t]*<script defer src="src\/config\/sentry-browser\.js"><\/script>/g,
            `    <script defer src="${sentryBundlePath}"></script>`
        );

        // 2. Replace shared core storefront scripts with one immutable hashed bundle
        const hasCoreScripts =
            /<script defer src="src\/scripts\/utils\.js(?:\?[^"]*)?"><\/script>/.test(html) &&
            /<script defer src="src\/scripts\/cart\.js(?:\?[^"]*)?"><\/script>/.test(html) &&
            /<script defer src="src\/scripts\/components\.js(?:\?[^"]*)?"><\/script>/.test(html);

        if (hasCoreScripts) {
            const coreBlockPattern =
                /(?:[ \t]*<script defer src="src\/scripts\/products\.js(?:\?[^"]*)?"><\/script>\r?\n)?[ \t]*<script defer src="src\/scripts\/utils\.js(?:\?[^"]*)?"><\/script>\r?\n[ \t]*<script defer src="src\/scripts\/cart\.js(?:\?[^"]*)?"><\/script>\r?\n[ \t]*<script defer src="src\/scripts\/components\.js(?:\?[^"]*)?"><\/script>/;

            if (coreBlockPattern.test(html)) {
                html = html.replace(coreBlockPattern, `    <script defer src="${coreBundlePath}"></script>`);
                html = html.replace(
                    /[ \t]*<script defer src="src\/scripts\/cookie-consent\.js(?:\?[^"]*)?"><\/script>\r?\n?/g,
                    ''
                );
                html = html.replace(
                    /[ \t]*<script defer src="src\/scripts\/pwa-register\.js(?:\?[^"]*)?"><\/script>\r?\n?/g,
                    ''
                );
            }
        }

        // 3. Align preloaded wordmark URL with components.js (/assets/logo-wordmark.webp)
        //    so browsers never fetch both the Vite-hashed preload and the runtime path.
        html = html.replace(
            /(<link rel="preload" as="image" type="image\/webp" href=")\/assets\/logo-wordmark-[A-Za-z0-9_-]+\.webp(")/g,
            '$1/assets/logo-wordmark.webp$2'
        );

        if (html !== original) {
            await writeFile(htmlPath, html, 'utf8');
            rewrittenCount += 1;
        }
    }

    return rewrittenCount;
}

await mkdir(dist, { recursive: true });

for (const file of files) {
    const destination = resolve(dist, file);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(resolve(root, file), destination);
}

for (const [source, destination] of directories) {
    await cp(resolve(root, source), resolve(dist, destination), {
        recursive: true,
        force: true
    });
}

const scriptStats = await minifyJsDirectory(resolve(dist, 'src/scripts'));
const configStats = await minifyJsDirectory(resolve(dist, 'src/config'));
const totalBefore = scriptStats.beforeBytes + configStats.beforeBytes;
const totalAfter = scriptStats.afterBytes + configStats.afterBytes;
const savedPct = totalBefore ? (((totalBefore - totalAfter) / totalBefore) * 100).toFixed(1) : '0.0';

const sentryBundle = await createHashedBundle('sentry-init', SENTRY_BUNDLE_SOURCES);
const coreBundle = await createHashedBundle('storefront-core', STOREFRONT_CORE_SOURCES);
const rewrittenHtmlCount = await rewriteDistHtml(sentryBundle.publicPath, coreBundle.publicPath);

console.log(
    `Copied ${files.length} non-public runtime files and ${directories.length} browser asset directories to dist/`
);
console.log(
    `Minified ${scriptStats.count + configStats.count} runtime scripts: ${(totalBefore / 1024).toFixed(1)} KB -> ${(totalAfter / 1024).toFixed(1)} KB (-${savedPct}%)`
);
console.log(
    `Bundled shared scripts into ${sentryBundle.publicPath} (${(sentryBundle.bytes / 1024).toFixed(1)} KB) and ${coreBundle.publicPath} (${(coreBundle.bytes / 1024).toFixed(1)} KB) across ${rewrittenHtmlCount} HTML pages`
);
