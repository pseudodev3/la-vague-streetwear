#!/usr/bin/env node

import { cp, copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { minify } from 'terser';

const root = process.cwd();
const dist = resolve(root, 'dist');

const files = [
    'la-vague-red-wordmark.png',
    'favicon.png',
    'src/config/sentry-env.js',
    'src/config/sentry-browser.js'
];

const directories = [
    ['assets', 'assets'],
    ['src/scripts', 'src/scripts'],
    ['src/styles', 'src/styles']
];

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

        if (result.code) {
            await writeFile(fullPath, result.code, 'utf8');
            afterBytes += Buffer.byteLength(result.code, 'utf8');
            count += 1;
        } else {
            afterBytes += Buffer.byteLength(source, 'utf8');
        }
    }

    return { beforeBytes, afterBytes, count };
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
const savedPct = scriptStats.beforeBytes
    ? (((scriptStats.beforeBytes - scriptStats.afterBytes) / scriptStats.beforeBytes) * 100).toFixed(1)
    : '0.0';

console.log(
    `Copied ${files.length} non-public runtime files and ${directories.length} browser asset directories to dist/`
);
console.log(
    `Minified ${scriptStats.count} runtime scripts: ${(scriptStats.beforeBytes / 1024).toFixed(1)} KB -> ${(scriptStats.afterBytes / 1024).toFixed(1)} KB (-${savedPct}%)`
);
