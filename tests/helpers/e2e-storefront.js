export const mockStoreProduct = {
    id: 'lv-hoodie-001',
    name: 'Classic Oversized Hoodie',
    slug: 'classic-oversized-hoodie',
    category: 'hoodies',
    price: 145000,
    compare_at_price: null,
    description: 'Heavyweight oversized hoodie with embroidered LA VAGUE branding.',
    features: ['450gsm cotton', 'Double-layered hood', 'Embroidered logo'],
    images: [
        { src: '/assets/hoodie.jpg', alt: 'Classic Oversized Hoodie' },
        { src: '/assets/hoodie2.jpg', alt: 'Classic Oversized Hoodie detail' }
    ],
    colors: [
        { name: 'Black', value: '#0a0a0a', imageIndex: 0 },
        { name: 'White', value: '#ffffff', imageIndex: 1 }
    ],
    sizes: ['M', 'L'],
    inventory: { 'Black-M': 12, 'Black-L': 8, 'White-M': 6, 'White-L': 4 },
    tags: ['bestseller'],
    badge: 'Bestseller',
    average_rating: 4.8,
    review_count: 2
};

export const mockStoreProducts = [
    mockStoreProduct,
    {
        ...mockStoreProduct,
        id: 'lv-tee-001',
        name: 'Wave Box Logo Tee',
        slug: 'wave-box-logo-tee',
        category: 'tees',
        price: 65000,
        images: [{ src: '/assets/tshirts.jpg', alt: 'Wave Box Logo Tee' }],
        colors: [{ name: 'White', value: '#ffffff', imageIndex: 0 }],
        sizes: ['M'],
        inventory: { 'White-M': 20 },
        badge: null
    },
    {
        ...mockStoreProduct,
        id: 'lv-hoodie-002',
        name: 'Zip Hoodie',
        slug: 'zip-hoodie',
        price: 160000,
        compare_at_price: 180000,
        tags: ['sale'],
        badge: 'Sale'
    },
    {
        ...mockStoreProduct,
        id: 'lv-bottoms-001',
        name: 'Cargo Pants',
        slug: 'cargo-pants',
        category: 'bottoms',
        price: 95000,
        badge: null
    },
    {
        ...mockStoreProduct,
        id: 'lv-accessory-001',
        name: 'Wave Cap',
        slug: 'wave-cap',
        category: 'accessories',
        price: 30000,
        sizes: ['OS'],
        inventory: { 'Black-OS': 10, 'White-OS': 5 },
        badge: null
    },
    {
        ...mockStoreProduct,
        id: 'lv-tracksuit-001',
        name: 'Lagos Piped Tracksuit',
        slug: 'lagos-piped-tracksuit',
        category: 'tracksuits',
        price: 155000,
        images: [{ src: '/assets/hero-tracksuit.jpg', alt: 'Lagos Piped Tracksuit' }],
        tags: ['new'],
        badge: 'New'
    }
];

export async function mockStorefrontAPI(page) {
    await page.route('https://fonts.googleapis.com/**', route =>
        route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    );
    await page.route('https://fonts.gstatic.com/**', route =>
        route.fulfill({ status: 200, contentType: 'font/woff2', body: '' })
    );

    await page.route('**/api/products**', async route => {
        const url = new URL(route.request().url());
        const path = url.pathname;

        if (path.includes('/inventory/check/')) {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ success: true, available: 12, inStock: true })
            });
            return;
        }

        if (path.endsWith('/reviews')) {
            const isWrite = route.request().method() !== 'GET';
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(
                    isWrite ? { success: true } : { success: true, reviews: [], summary: { total: 0, average: 0 } }
                )
            });
            return;
        }

        const slug = path.split('/').filter(Boolean).at(-1);
        const product = mockStoreProducts.find(item => item.slug === slug || item.id === slug);

        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(product ? { success: true, product } : { success: true, products: mockStoreProducts })
        });
    });

    await page.route('**/api/config/settings', async route => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                success: true,
                settings: {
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
                    freeShippingThreshold: 150000,
                    storeName: 'LA VAGUE'
                }
            })
        });
    });

    await page.route('**/api/csrf-token', async route => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                success: true,
                csrfToken: 'e2e-mock-csrf-token'
            })
        });
    });

    await page.route('**/api/config/paystack', async route => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                success: true,
                configured: false,
                publicKey: ''
            })
        });
    });
}

export async function seedCheckoutCart(page) {
    await page.addInitScript(product => {
        if (sessionStorage.getItem('checkoutCartSeeded')) return;
        sessionStorage.setItem('checkoutCartSeeded', 'true');
        localStorage.setItem(
            'cart',
            JSON.stringify([
                {
                    id: product.id,
                    name: product.name,
                    price: product.price,
                    image: product.images[0].src,
                    color: 'Black',
                    size: 'M',
                    quantity: 1
                }
            ])
        );
    }, mockStoreProduct);
}
