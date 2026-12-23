/**
 * LA VAGUE - Product Detail Page JavaScript
 */

const {
    escapeHTML: productEscapeHTML,
    safeURL: productSafeURL,
    safeClassToken: productSafeClassToken,
    safeColor: productSafeColor,
    swatchBackground: productSwatchBackground
} = window.BrowserSecurity;

// API Client for Product Detail
const ProductDetailAPI = {
    async getProductBySlug(slug) {
        try {
            const API_URL = '/api';
            const response = await fetch(`${API_URL}/products/${encodeURIComponent(slug)}`);
            if (!response.ok) throw new Error('Product not found');
            const data = await response.json();
            return data.product;
        } catch (error) {
            console.error('API error:', error);
            return null;
        }
    },

    async getAllProducts() {
        const cached = window.StorefrontCache?.getProducts();
        if (Array.isArray(cached) && cached.length > 0) {
            return cached;
        }
        try {
            const API_URL = '/api';
            const response = await fetch(`${API_URL}/products`);
            const data = await response.json();
            const products = data.products || [];
            window.StorefrontCache?.setProducts(products);
            return products;
        } catch (error) {
            return [];
        }
    },

    async checkStock(productId, color, size) {
        try {
            const API_URL = '/api';
            const response = await fetch(
                `${API_URL}/products/inventory/check/${productId}?color=${encodeURIComponent(color)}&size=${encodeURIComponent(size)}`
            );
            const data = await response.json();
            return data;
        } catch (error) {
            return { available: 0, inStock: false, unavailable: true };
        }
    }
};

// Transform database product to frontend format
function transformProduct(dbProduct) {
    return {
        id: dbProduct.id,
        name: dbProduct.name,
        slug: dbProduct.slug,
        category: dbProduct.category,
        price: dbProduct.price,
        compareAtPrice: dbProduct.compare_at_price || dbProduct.compareAtPrice,
        description: dbProduct.description,
        features: Array.isArray(dbProduct.features) ? dbProduct.features : JSON.parse(dbProduct.features || '[]'),
        images: Array.isArray(dbProduct.images) ? dbProduct.images : JSON.parse(dbProduct.images || '[]'),
        colors: Array.isArray(dbProduct.colors) ? dbProduct.colors : JSON.parse(dbProduct.colors || '[]'),
        sizes: Array.isArray(dbProduct.sizes) ? dbProduct.sizes : JSON.parse(dbProduct.sizes || '[]'),
        inventory:
            typeof dbProduct.inventory === 'object' ? dbProduct.inventory : JSON.parse(dbProduct.inventory || '{}'),
        tags: Array.isArray(dbProduct.tags) ? dbProduct.tags : JSON.parse(dbProduct.tags || '[]'),
        badge: dbProduct.badge,
        average_rating: Number.parseFloat(dbProduct.average_rating || 0),
        review_count: Number.parseInt(dbProduct.review_count || 0, 10),
        createdAt: dbProduct.created_at || dbProduct.createdAt,
        sizeGuide: getSizeGuideForCategory(dbProduct.category)
    };
}

function getColorStock(product, colorName) {
    if (!product || !colorName) return 0;
    const inventory =
        typeof product.inventory === 'string' ? JSON.parse(product.inventory || '{}') : product.inventory || {};
    const sizes = Array.isArray(product.sizes) && product.sizes.length ? product.sizes : ['OS'];
    return sizes.reduce((sum, size) => sum + (Number.parseInt(inventory[`${colorName}-${size}`], 10) || 0), 0);
}

function getAvailableColors(product) {
    return (product?.colors || []).filter(color => getColorStock(product, color.name) > 0);
}

function getPreferredColor(product) {
    const available = getAvailableColors(product);
    if (available.length > 0) return available[0].name;
    return product?.colors?.[0]?.name || 'Default';
}

function getSizeGuideForCategory(category) {
    const guides = {
        tracksuits: 'oversized',
        hoodies: 'oversized',
        tees: 'regular',
        bottoms: 'pants',
        accessories: 'none'
    };
    return guides[category] || 'regular';
}

// State
const state = {
    product: null,
    currentImageIndex: 0,
    selectedColor: null,
    selectedSize: null,
    quantity: 1,
    selectedRating: 0
};

let elements = {};
let productInitialized = false;

async function initProduct() {
    if (productInitialized) return;

    const urlParams = new URLSearchParams(window.location.search);
    const slug = urlParams.get('slug');
    if (!slug) {
        window.location.href = 'shop.html';
        return;
    }

    const dbProduct = await ProductDetailAPI.getProductBySlug(slug);
    if (dbProduct) {
        state.product = transformProduct(dbProduct);
    } else {
        const loading = document.getElementById('productLoading');
        if (loading) {
            loading.innerHTML = `
                <div class="store-unavailable-state">
                    <h3>Product temporarily unavailable</h3>
                    <p>We could not verify this product against live inventory. Please refresh in a moment.</p>
                    <a class="btn btn-secondary" href="/shop">Back to shop</a>
                </div>
            `;
        }
        return;
    }

    elements = {
        productLoading: document.getElementById('productLoading'),
        productContent: document.getElementById('productContent'),
        breadcrumbProduct: document.getElementById('breadcrumbProduct'),
        mainImage: document.getElementById('mainImage'),
        galleryMain: document.querySelector('.gallery-main'),
        productGallery: document.getElementById('productGallery'),
        galleryThumbs: document.getElementById('galleryThumbs'),
        galleryPrev: document.getElementById('galleryPrev'),
        galleryNext: document.getElementById('galleryNext'),
        galleryCounter: document.getElementById('galleryCounter'),
        productCategory: document.getElementById('productCategory'),
        productTitle: document.getElementById('productTitle'),
        productPrice: document.getElementById('productPrice'),
        productOriginalPrice: document.getElementById('productOriginalPrice'),
        productShortDesc: document.getElementById('productShortDesc'),
        productDescription: document.getElementById('productDescription'),
        productFeatures: document.getElementById('productFeatures'),
        selectedColor: document.getElementById('selectedColor'),
        selectedSize: document.getElementById('selectedSize'),
        colorSelector: document.getElementById('colorSelector'),
        sizeSelector: document.getElementById('sizeSelector'),
        sizeGroup: document.getElementById('sizeGroup'),
        qtyMinus: document.getElementById('qtyMinus'),
        qtyPlus: document.getElementById('qtyPlus'),
        quantity: document.getElementById('quantity'),
        addToCartBtn: document.getElementById('addToCartBtn'),
        wishlistToggleBtn: document.getElementById('wishlistToggleBtn'),
        productActions: document.querySelector('.product-actions'),
        mobileStickyCta: document.getElementById('mobileStickyCta'),
        stickyProductPrice: document.getElementById('stickyProductPrice'),
        stickyProductMeta: document.getElementById('stickyProductMeta'),
        stickyAddToCartBtn: document.getElementById('stickyAddToCartBtn'),
        sizeGuideBtn: document.getElementById('sizeGuideBtn'),
        relatedGrid: document.getElementById('relatedGrid'),
        stockStatus: document.getElementById('stockStatus'),
        nav: document.getElementById('nav'),
        navLinks: document.getElementById('navLinks'),
        cartCount: document.getElementById('cartCount'),
        wishlistCount: document.getElementById('wishlistCount'),
        wishlistBtn: document.getElementById('wishlistBtn'),
        cartBtn: document.getElementById('cartBtn'),
        cartSidebar: document.getElementById('cartSidebar'),
        cartOverlay: document.getElementById('cartOverlay'),
        cartClose: document.getElementById('cartClose'),
        cartItems: document.getElementById('cartItems'),
        cartSubtotal: document.getElementById('cartSubtotal'),
        wishlistSidebar: document.getElementById('wishlistSidebar'),
        wishlistOverlay: document.getElementById('wishlistOverlay'),
        wishlistClose: document.getElementById('wishlistClose'),
        wishlistItems: document.getElementById('wishlistItems'),
        toastContainer: document.getElementById('toastContainer'),

        // Reviews elements
        reviewsList: document.getElementById('reviewsList'),
        averageRating: document.getElementById('averageRating'),
        averageStars: document.getElementById('averageStars'),
        ratingCount: document.getElementById('ratingCount'),
        reviewModal: document.getElementById('reviewModal'),
        writeReviewBtn: document.getElementById('writeReviewBtn'),
        reviewModalCloseX: document.getElementById('reviewModalCloseX'),
        reviewForm: document.getElementById('reviewForm'),
        starRatingInput: document.getElementById('starRatingInput')
    };

    state.selectedColor = getPreferredColor(state.product);
    state.selectedSize = state.product.sizes[0] === 'OS' ? 'OS' : null;

    renderProduct();
    renderGallery();
    renderRelatedProducts();
    loadReviews(state.product.id);

    if (typeof CartState !== 'undefined') {
        CartState.updateCartCount();
        CartState.updateWishlistCount();
    }

    bindEvents();
    // Nav scroll effect
    window.addEventListener(
        'scroll',
        () => {
            if (window.scrollY > 50) {
                elements.nav?.classList.add('scrolled');
            } else {
                elements.nav?.classList.remove('scrolled');
            }
        },
        { passive: true }
    );

    if (elements.productLoading) elements.productLoading.style.display = 'none';
    if (elements.productContent) elements.productContent.style.display = 'block';

    productInitialized = true;
}

function setProductMeta(selector, attribute, value) {
    let element = document.head.querySelector(selector);
    if (!element) {
        element = document.createElement('meta');
        if (selector.includes('property=')) {
            const property = selector.match(/property="([^"]+)"/)?.[1];
            if (property) element.setAttribute('property', property);
        } else {
            const name = selector.match(/name="([^"]+)"/)?.[1];
            if (name) element.setAttribute('name', name);
        }
        document.head.appendChild(element);
    }
    element.setAttribute(attribute, value);
}

function truncateProductDescription(value, maxLength = 158) {
    const clean = String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean || clean.length <= maxLength) return clean;
    const slice = clean.slice(0, Math.max(1, maxLength - 3));
    const lastSpace = slice.lastIndexOf(' ');
    const boundary = lastSpace >= Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice;
    return `${boundary.replace(/[,;:\-\s]+$/, '')}...`;
}

function updateProductSEO(product) {
    const baseUrl = 'https://la-vague.store';
    const cleanName = String(product.name || '')
        .replace(/\s+/g, ' ')
        .trim();
    const canonicalUrl = `${baseUrl}/product?slug=${encodeURIComponent(product.slug)}`;
    const plainDescription = truncateProductDescription(
        product.description || 'Official LA VAGUE streetwear crafted in Nigeria.',
        158
    );
    const title = `${cleanName} | LA VAGUE`;
    const images = (product.images || [])
        .map(image => image?.src)
        .filter(Boolean)
        .map(src => new URL(src, baseUrl).href);
    const primaryImage = images[0] || `${baseUrl}/la-vague-red-wordmark.png`;
    const inventory =
        typeof product.inventory === 'string' ? JSON.parse(product.inventory || '{}') : product.inventory || {};
    const totalStock = Object.values(inventory).reduce((sum, value) => sum + (Number.parseInt(value, 10) || 0), 0);

    document.title = title;

    const descriptionMeta = document.head.querySelector('meta[name="description"]');
    if (descriptionMeta) descriptionMeta.setAttribute('content', plainDescription);

    let canonical = document.head.querySelector('link[rel="canonical"]');
    if (!canonical) {
        canonical = document.createElement('link');
        canonical.rel = 'canonical';
        document.head.appendChild(canonical);
    }
    canonical.href = canonicalUrl;

    setProductMeta('meta[property="og:title"]', 'content', title);
    setProductMeta('meta[property="og:description"]', 'content', plainDescription);
    setProductMeta('meta[property="og:type"]', 'content', 'product');
    setProductMeta('meta[property="og:url"]', 'content', canonicalUrl);
    setProductMeta('meta[property="og:image"]', 'content', primaryImage);
    setProductMeta('meta[property="og:image:alt"]', 'content', cleanName);
    setProductMeta('meta[property="product:price:amount"]', 'content', String(product.price));
    setProductMeta('meta[property="product:price:currency"]', 'content', 'NGN');
    setProductMeta('meta[name="twitter:title"]', 'content', title);
    setProductMeta('meta[name="twitter:description"]', 'content', plainDescription);
    setProductMeta('meta[name="twitter:image"]', 'content', primaryImage);

    const liveSettings = window.GlobalSettings?.settings || {};
    const parsedRate = Number(liveSettings.shippingRate);
    const baseShippingRate = Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : 5000;
    const activeFreeShipping = window.GlobalSettings?.getActiveFreeShippingState?.();
    const freeThreshold =
        activeFreeShipping !== undefined
            ? activeFreeShipping
                ? activeFreeShipping.threshold
                : null
            : liveSettings.freeShippingThreshold === null || liveSettings.freeShippingThreshold === ''
              ? null
              : liveSettings.freeShippingThreshold !== undefined &&
                  Number.isFinite(Number(liveSettings.freeShippingThreshold)) &&
                  Number(liveSettings.freeShippingThreshold) >= 0
                ? Number(liveSettings.freeShippingThreshold)
                : null;
    const effectiveShipping =
        freeThreshold !== null &&
        (freeThreshold === 0 || (Number(product.price) > 0 && Number(product.price) >= freeThreshold))
            ? 0
            : baseShippingRate;

    const productNode = {
        '@type': 'Product',
        name: cleanName,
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
                    value: String(effectiveShipping),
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

    const categoryPaths = {
        tracksuits: { name: 'Tracksuits', path: '/tracksuits' },
        tees: { name: 'Tops', path: '/tops' },
        hoodies: { name: 'Hoodies', path: '/hoodies' },
        bottoms: { name: 'Bottoms', path: '/bottoms' },
        accessories: { name: 'Accessories', path: '/accessories' }
    };
    const catMeta = categoryPaths[product.category];
    const breadcrumbItems = [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Shop', item: `${baseUrl}/shop` }
    ];
    if (catMeta) {
        breadcrumbItems.push({
            '@type': 'ListItem',
            position: 3,
            name: catMeta.name,
            item: `${baseUrl}${catMeta.path}`
        });
    }
    breadcrumbItems.push({
        '@type': 'ListItem',
        position: breadcrumbItems.length + 1,
        name: cleanName,
        item: canonicalUrl
    });

    const structuredData = {
        '@context': 'https://schema.org',
        '@graph': [
            productNode,
            {
                '@type': 'BreadcrumbList',
                itemListElement: breadcrumbItems
            }
        ]
    };

    let schema = document.getElementById('productStructuredData');
    if (!schema) {
        schema = document.createElement('script');
        schema.id = 'productStructuredData';
        schema.type = 'application/ld+json';
        document.head.appendChild(schema);
    }
    schema.textContent = JSON.stringify(structuredData);
}

function renderProduct() {
    const p = state.product;
    if (!elements.productTitle) return;
    updateProductSEO(p);
    elements.breadcrumbProduct.textContent = p.name;
    elements.productCategory.textContent = CATEGORIES.find(c => c.id === p.category)?.name || p.category;
    elements.productTitle.textContent = p.name;
    elements.productPrice.textContent = CurrencyConfig.formatPrice(p.price);
    elements.productOriginalPrice.textContent = p.compareAtPrice ? CurrencyConfig.formatPrice(p.compareAtPrice) : '';
    elements.productShortDesc.textContent = p.description;
    elements.productDescription.textContent = p.description;
    elements.productFeatures.innerHTML = p.features.map(feature => `<li>${productEscapeHTML(feature)}</li>`).join('');

    // Render badge with sold-out priority.
    const badgeContainer = document.getElementById('productBadgeContainer');
    if (badgeContainer) {
        const inventory = typeof p.inventory === 'string' ? JSON.parse(p.inventory || '{}') : p.inventory || {};
        const totalStock = Object.values(inventory).reduce(
            (total, value) => total + (Number.parseInt(value, 10) || 0),
            0
        );
        const isSoldOut = totalStock === 0;
        const badge = String(p.badge || '').trim();

        if (isSoldOut) {
            badgeContainer.innerHTML = '<span class="product-badge soldout">Sold Out</span>';
        } else if (badge && badge.toLowerCase() !== 'null') {
            badgeContainer.innerHTML = `<span class="product-badge ${productSafeClassToken(badge)}">${productEscapeHTML(badge)}</span>`;
        } else {
            badgeContainer.replaceChildren();
        }
    }

    if (p.colors.length > 1) {
        const selectedColorStock = getColorStock(p, state.selectedColor);
        if (elements.selectedColor) {
            elements.selectedColor.innerHTML =
                selectedColorStock > 0
                    ? productEscapeHTML(state.selectedColor)
                    : `${productEscapeHTML(state.selectedColor)} <span class="color-soldout-note">Sold out</span>`;
        }
        elements.colorSelector.innerHTML = p.colors
            .map(color => {
                const isColorSoldOut = getColorStock(p, color.name) <= 0;
                const safeName = productEscapeHTML(color.name);
                const label = isColorSoldOut ? `${safeName} — Sold out` : safeName;
                const swatchBg = productSwatchBackground
                    ? productSwatchBackground(color)
                    : productSafeColor(color.value);
                return `
                    <button type="button"
                            class="color-btn ${state.selectedColor === color.name ? 'active' : ''} ${isColorSoldOut ? 'is-soldout' : ''}"
                            style="background: ${swatchBg}"
                            data-product-action="select-color"
                            data-value="${safeName}"
                            aria-label="${label}"
                            aria-pressed="${state.selectedColor === color.name ? 'true' : 'false'}"
                            title="${label}"></button>
                `;
            })
            .join('');
    } else {
        elements.colorSelector.parentElement.style.display = 'none';
    }

    // Set wishlist active state
    if (elements.wishlistToggleBtn && typeof CartState !== 'undefined') {
        const inWishlist = CartState.wishlist.includes(p.id);
        elements.wishlistToggleBtn.classList.toggle('active', inWishlist);
    }

    renderSizes();
}

function renderSizes() {
    const p = state.product;
    if (p.sizes.length === 1 && p.sizes[0] === 'OS') {
        elements.sizeGroup.style.display = 'none';
        updateStockStatus();
        return;
    }

    elements.sizeSelector.innerHTML = p.sizes
        .map(size => {
            const inStock = Number(p.inventory[`${state.selectedColor}-${size}`] || 0) > 0;
            return `<button type="button"
                class="size-btn ${state.selectedSize === size ? 'active' : ''} ${!inStock ? 'disabled' : ''}"
                data-product-action="select-size"
                data-value="${productEscapeHTML(size)}"
                ${!inStock ? 'disabled' : ''}>${productEscapeHTML(size)}</button>`;
        })
        .join('');

    elements.selectedSize.textContent = state.selectedSize || 'Select';
    updateStockStatus();
}

function syncMobileStickyBar({ selectedColorStock, isOneSize, stock }) {
    const bar = elements.mobileStickyCta;
    const priceEl = elements.stickyProductPrice;
    const metaEl = elements.stickyProductMeta;
    const btn = elements.stickyAddToCartBtn;
    const p = state.product;
    if (!bar || !p || !btn) return;

    if (priceEl) {
        priceEl.textContent = CurrencyConfig.formatPrice(Number(p.price) || 0);
    }

    const colorLabel = p.colors?.length > 1 ? state.selectedColor : '';

    if (selectedColorStock <= 0) {
        if (metaEl) metaEl.textContent = colorLabel ? `${colorLabel} · Sold out` : 'Sold out';
        btn.disabled = true;
        btn.textContent = 'Sold Out';
        btn.dataset.stickyMode = 'soldout';
        return;
    }

    if (!state.selectedSize && !isOneSize) {
        if (metaEl) metaEl.textContent = colorLabel ? `${colorLabel} · Choose size` : 'Choose size';
        btn.disabled = false;
        btn.textContent = 'Select Size';
        btn.dataset.stickyMode = 'select-size';
        return;
    }

    if (stock <= 0) {
        if (metaEl) metaEl.textContent = colorLabel ? `${colorLabel} · Sold out` : 'Sold out';
        btn.disabled = true;
        btn.textContent = 'Sold Out';
        btn.dataset.stickyMode = 'soldout';
        return;
    }

    const sizeLabel = isOneSize ? 'One size' : `Size ${state.selectedSize}`;
    if (metaEl) metaEl.textContent = colorLabel ? `${colorLabel} · ${sizeLabel}` : sizeLabel;
    btn.disabled = false;
    btn.textContent = 'Add to Cart';
    btn.dataset.stickyMode = 'add';
}

function updateStockStatus() {
    if (!elements.stockStatus) return;
    const p = state.product;
    const isOneSize = p.sizes.length === 1 && p.sizes[0] === 'OS';
    const selectedColorStock = getColorStock(p, state.selectedColor);

    if (selectedColorStock <= 0) {
        const availableAlternatives = getAvailableColors(p).filter(color => color.name !== state.selectedColor);
        const safeColor = productEscapeHTML(state.selectedColor);

        if (availableAlternatives.length > 0) {
            const altControls = availableAlternatives
                .map(color => {
                    const safeAlt = productEscapeHTML(color.name);
                    return `<button type="button" class="stock-alt-switch" data-product-action="select-color" data-value="${safeAlt}">${safeAlt}</button>`;
                })
                .join('');
            elements.stockStatus.innerHTML = `
                <div class="stock-color-unavailable" role="status" aria-live="polite">
                    <span class="stock-out"><span class="stock-dot"></span> ${safeColor} is currently sold out</span>
                    <span class="stock-alt-prompt">Available in ${altControls}</span>
                </div>
            `;
        } else {
            elements.stockStatus.innerHTML =
                '<span class="stock-out"><span class="stock-dot"></span> Currently sold out</span>';
        }

        elements.addToCartBtn.disabled = true;
        elements.addToCartBtn.innerHTML = '<span>Sold Out</span>';
        state.quantity = 1;
        if (elements.quantity) elements.quantity.textContent = state.quantity;
        syncMobileStickyBar({ selectedColorStock, isOneSize, stock: 0 });
        return;
    }

    const size = isOneSize ? 'OS' : state.selectedSize;
    const variantKey = `${state.selectedColor}-${size}`;
    const stock = p.inventory[variantKey] || 0;

    // Reset quantity if it exceeds stock
    if (stock > 0 && state.quantity > stock) {
        state.quantity = stock;
        if (elements.quantity) elements.quantity.textContent = state.quantity;
    }

    if (!state.selectedSize && !isOneSize) {
        elements.stockStatus.innerHTML = '';
        elements.addToCartBtn.disabled = true;
        elements.addToCartBtn.innerHTML = `<span>Add to Cart</span>`;
        syncMobileStickyBar({ selectedColorStock, isOneSize, stock: 0 });
        return;
    }

    if (stock <= 0) {
        elements.stockStatus.innerHTML = `<span class="stock-out"><span class="stock-dot"></span> Out of Stock</span>`;
        elements.addToCartBtn.disabled = true;
        elements.addToCartBtn.innerHTML = `<span>Sold Out</span>`;
        state.quantity = 1;
        if (elements.quantity) elements.quantity.textContent = state.quantity;
    } else if (stock <= 5) {
        elements.stockStatus.innerHTML = `<span class="stock-low"><span class="stock-dot"></span> Low Stock: Only ${stock} left</span>`;
        elements.addToCartBtn.disabled = false;
        elements.addToCartBtn.innerHTML = `<span>Add to Cart</span>`;
    } else {
        elements.stockStatus.innerHTML = `<span class="stock-in"><span class="stock-dot"></span> In Stock</span>`;
        elements.addToCartBtn.disabled = false;
        elements.addToCartBtn.innerHTML = `<span>Add to Cart</span>`;
    }
    syncMobileStickyBar({ selectedColorStock, isOneSize, stock });
}

function renderGallery() {
    const images = state.product.images || [];
    const fallbackLogo = window.BrowserMedia?.FALLBACK_LOGO || '/assets/logo-wordmark.webp';
    const fallbackImage = { src: fallbackLogo, alt: state.product.name };
    const optimizeImg = (url, width) => window.BrowserMedia?.optimizeImageURL(url, { width }) || url;
    const hasMultiple = images.length > 1;

    if (elements.galleryPrev) elements.galleryPrev.hidden = !hasMultiple;
    if (elements.galleryNext) elements.galleryNext.hidden = !hasMultiple;
    if (elements.galleryCounter) {
        elements.galleryCounter.hidden = !hasMultiple;
        if (hasMultiple) {
            elements.galleryCounter.textContent = `${state.currentImageIndex + 1} / ${images.length}`;
        }
    }

    if (images.length === 0) {
        elements.mainImage.src = fallbackImage.src;
        elements.mainImage.alt = state.product.name;
        elements.galleryThumbs.replaceChildren();
        elements.galleryThumbs.dataset.gallerySignature = '';
        return;
    }

    const safeIndex = Math.max(0, Math.min(state.currentImageIndex, images.length - 1));
    state.currentImageIndex = safeIndex;
    const currentImage = images[safeIndex] || images[0] || fallbackImage;
    const validatedMain = productSafeURL(currentImage.src, { allowDataImage: true }) || fallbackImage.src;
    elements.mainImage.src = optimizeImg(validatedMain, 1000);
    elements.mainImage.alt = currentImage.alt || state.product.name;

    // Preload adjacent gallery images so next/prev taps feel instant
    if (hasMultiple) {
        const adjacentIndices = [(safeIndex + 1) % images.length, (safeIndex - 1 + images.length) % images.length];
        adjacentIndices.forEach(adjIdx => {
            const adj = images[adjIdx];
            if (!adj?.src) return;
            const adjValid = productSafeURL(adj.src, { allowDataImage: true });
            if (adjValid) {
                const preloader = new Image();
                preloader.src = optimizeImg(adjValid, 1000);
            }
        });
    }

    const signature = images.map(img => img?.src || '').join('|');
    if (elements.galleryThumbs.dataset.gallerySignature !== signature) {
        elements.galleryThumbs.dataset.gallerySignature = signature;
        elements.galleryThumbs.innerHTML = images
            .map((image, index) => {
                const validatedThumb = productSafeURL(image.src, { allowDataImage: true }) || fallbackImage.src;
                const src = productEscapeHTML(optimizeImg(validatedThumb, 200));
                const alt = productEscapeHTML(image.alt || state.product.name);
                const isActive = index === safeIndex;
                return `
            <button type="button" class="gallery-thumb-button" data-product-action="set-image" data-index="${index}" aria-label="View image ${index + 1}" aria-current="${isActive ? 'true' : 'false'}">
                <img src="${src}" alt="${alt}" class="gallery-thumb ${isActive ? 'active' : ''}" loading="lazy" decoding="async">
            </button>
        `;
            })
            .join('');
    } else {
        elements.galleryThumbs.querySelectorAll('.gallery-thumb-button').forEach((btn, index) => {
            const isActive = index === safeIndex;
            btn.setAttribute('aria-current', isActive ? 'true' : 'false');
            btn.querySelector('.gallery-thumb')?.classList.toggle('active', isActive);
            if (isActive && typeof btn.scrollIntoView === 'function') {
                btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
            }
        });
    }
}

async function renderRelatedProducts() {
    const all = await ProductDetailAPI.getAllProducts();
    const related = all
        .filter(product => product.category === state.product.category && product.id !== state.product.id)
        .slice(0, 4);
    if (!elements.relatedGrid) return;

    const fallbackLogo = window.BrowserMedia?.FALLBACK_LOGO || '/assets/logo-wordmark.webp';
    const optimizeCardImg = url => window.BrowserMedia?.optimizeImageURL(url, { width: 600 }) || url;

    elements.relatedGrid.innerHTML = related
        .map(product => {
            const slug = encodeURIComponent(String(product.slug || product.id || ''));
            const validated = productSafeURL(product.images?.[0]?.src, { allowDataImage: true }) || fallbackLogo;
            const image = productEscapeHTML(optimizeCardImg(validated));
            const name = productEscapeHTML(product.name);
            return `
            <a class="product-card" href="/product.html?slug=${slug}">
                <img src="${image}" alt="${name}" loading="lazy" decoding="async">
                <div class="product-info"><h3>${name}</h3><p>${CurrencyConfig.formatPrice(Number(product.price) || 0)}</p></div>
            </a>
        `;
        })
        .join('');
}

window.selectColor = name => {
    state.selectedColor = name;
    const p = state.product;
    const isOneSize = p?.sizes?.length === 1 && p.sizes[0] === 'OS';
    if (!isOneSize && state.selectedSize) {
        const nextStock = Number(p?.inventory?.[`${name}-${state.selectedSize}`] || 0);
        if (nextStock <= 0) state.selectedSize = null;
    }
    renderProduct();
};
window.selectSize = size => {
    state.selectedSize = size;
    renderSizes();
};
window.setImage = idx => {
    state.currentImageIndex = idx;
    renderGallery();
};

function bindEvents() {
    elements.colorSelector?.addEventListener('click', event => {
        const control = event.target.closest('[data-product-action="select-color"]');
        if (control?.dataset.value) window.selectColor(control.dataset.value);
    });

    elements.stockStatus?.addEventListener('click', event => {
        const control = event.target.closest('[data-product-action="select-color"]');
        if (control?.dataset.value) window.selectColor(control.dataset.value);
    });

    elements.stickyAddToCartBtn?.addEventListener('click', () => {
        const mode = elements.stickyAddToCartBtn.dataset.stickyMode;
        if (mode === 'select-size') {
            elements.sizeGroup?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const firstEnabledSize = elements.sizeSelector?.querySelector('button:not(:disabled)');
            firstEnabledSize?.focus({ preventScroll: true });
            return;
        }
        if (mode === 'add') {
            elements.addToCartBtn?.click();
        }
    });

    if (elements.mobileStickyCta && elements.productActions) {
        const updateStickyVisibility = () => {
            if (!elements.productContent || elements.productContent.style.display === 'none') {
                elements.mobileStickyCta.classList.remove('is-visible');
                elements.mobileStickyCta.setAttribute('aria-hidden', 'true');
                return;
            }
            const rect = elements.productActions.getBoundingClientRect();
            const scrolledPastActions = rect.height > 0 && rect.bottom < 72;
            elements.mobileStickyCta.classList.toggle('is-visible', scrolledPastActions);
            elements.mobileStickyCta.setAttribute('aria-hidden', String(!scrolledPastActions));
        };

        window.addEventListener('scroll', updateStickyVisibility, { passive: true });
        window.addEventListener('resize', updateStickyVisibility, { passive: true });
        requestAnimationFrame(updateStickyVisibility);
    }

    elements.sizeSelector?.addEventListener('click', event => {
        const control = event.target.closest('[data-product-action="select-size"]');
        if (control?.dataset.value && !control.disabled) window.selectSize(control.dataset.value);
    });

    elements.galleryThumbs?.addEventListener('click', event => {
        const control = event.target.closest('[data-product-action="set-image"]');
        if (!control) return;
        const index = Number.parseInt(control.dataset.index, 10);
        if (Number.isInteger(index)) window.setImage(index);
    });

    const navigateGallery = direction => {
        const images = state.product?.images || [];
        if (images.length < 2) return;

        state.currentImageIndex = (state.currentImageIndex + direction + images.length) % images.length;
        renderGallery();
    };

    elements.galleryPrev?.addEventListener('click', () => navigateGallery(-1));
    elements.galleryNext?.addEventListener('click', () => navigateGallery(1));

    // Keyboard Left/Right support inside gallery
    elements.productGallery?.addEventListener('keydown', event => {
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            navigateGallery(-1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            navigateGallery(1);
        }
    });

    // Horizontal swipe on mobile product gallery
    if (elements.galleryMain) {
        let swipeStartX = 0;
        let swipeStartY = 0;
        let swipeActive = false;

        elements.galleryMain.addEventListener(
            'touchstart',
            event => {
                if (event.touches.length !== 1 || (state.product?.images?.length || 0) < 2) return;
                swipeStartX = event.touches[0].clientX;
                swipeStartY = event.touches[0].clientY;
                swipeActive = true;
            },
            { passive: true }
        );

        elements.galleryMain.addEventListener(
            'touchend',
            event => {
                if (!swipeActive || event.changedTouches.length !== 1) return;
                swipeActive = false;
                const dx = event.changedTouches[0].clientX - swipeStartX;
                const dy = event.changedTouches[0].clientY - swipeStartY;
                if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    navigateGallery(dx < 0 ? 1 : -1);
                }
            },
            { passive: true }
        );
    }

    elements.qtyMinus?.addEventListener('click', () => {
        if (state.quantity > 1) {
            state.quantity--;
            elements.quantity.textContent = state.quantity;
        }
    });

    elements.qtyPlus?.addEventListener('click', () => {
        const p = state.product;
        const size = p.sizes.length === 1 && p.sizes[0] === 'OS' ? 'OS' : state.selectedSize;

        if (!size && !(p.sizes.length === 1 && p.sizes[0] === 'OS')) {
            showToast('Please select a size first', 'error');
            return;
        }

        const variantKey = `${state.selectedColor}-${size}`;
        const stock = p.inventory[variantKey] || 0;

        if (state.quantity < stock) {
            state.quantity++;
            elements.quantity.textContent = state.quantity;
        } else {
            showToast(`Only ${stock} items available in stock`, 'error');
        }
    });

    elements.addToCartBtn?.addEventListener('click', async () => {
        const size = state.selectedSize || 'OS';

        await CartState.addToCart({
            id: state.product.id,
            name: state.product.name,
            price: state.product.price,
            image: state.product.images?.[0]?.src || '',
            color: state.selectedColor,
            size,
            quantity: state.quantity
        });
    });
    elements.wishlistToggleBtn?.addEventListener('click', () => {
        const active = CartState.addToWishlist(state.product.id);
        elements.wishlistToggleBtn.classList.toggle('active', active);
    });

    // UI Event listeners
    const sizeGuideModal = document.getElementById('sizeGuideModal');
    const sizeGuideOverlay = document.getElementById('sizeGuideOverlay');
    const closeSizeGuide = () => {
        sizeGuideModal?.classList.remove('active');
        sizeGuideOverlay?.classList.remove('active');
        document.body.style.overflow = '';
    };
    elements.sizeGuideBtn?.addEventListener('click', () => {
        const guide = ProductAPI.getSizeGuide(state.product.sizeGuide);
        const content = document.getElementById('sizeGuideContent');
        if (!guide || !content || !sizeGuideModal || !sizeGuideOverlay) return;
        const columns = Object.keys(guide.measurements[0] || {});
        content.innerHTML = `
            <h4>${productEscapeHTML(guide.name)}</h4>
            <p>Measurements in ${productEscapeHTML(guide.unit)}</p>
            <table class="size-table">
                <thead><tr>${columns.map(column => `<th scope="col">${productEscapeHTML(column)}</th>`).join('')}</tr></thead>
                <tbody>${guide.measurements.map(row => `<tr>${columns.map(column => `<td>${productEscapeHTML(row[column])}</td>`).join('')}</tr>`).join('')}</tbody>
            </table>`;
        sizeGuideModal.classList.add('active');
        sizeGuideOverlay.classList.add('active');
        document.body.style.overflow = 'hidden';
    });
    document.getElementById('sizeGuideClose')?.addEventListener('click', closeSizeGuide);
    sizeGuideOverlay?.addEventListener('click', closeSizeGuide);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && sizeGuideModal?.classList.contains('active')) closeSizeGuide();
    });

    // Reviews events
    console.log('[PRODUCT] Binding events, writeReviewBtn:', !!elements.writeReviewBtn);

    const btn = document.getElementById('writeReviewBtn');
    const modal = document.getElementById('reviewModal');
    const backdrop = document.getElementById('reviewModalBackdrop');

    if (btn && modal && backdrop) {
        btn.addEventListener('click', event => {
            event.preventDefault();
            modal.classList.add('active');
            backdrop.classList.add('active');
            document.body.style.overflow = 'hidden';
        });

        const closeReviewModal = () => {
            modal.classList.remove('active');
            backdrop.classList.remove('active');
            document.body.style.overflow = '';
        };

        const closeX = document.getElementById('reviewModalCloseX');
        closeX?.addEventListener('click', closeReviewModal);
        backdrop.addEventListener('click', closeReviewModal);
    } else {
        console.error('[PRODUCT] Review elements not found:', { btn: !!btn, modal: !!modal, backdrop: !!backdrop });
    }

    if (elements.starRatingInput) {
        const stars = elements.starRatingInput.querySelectorAll('span');
        stars.forEach(star => {
            star.addEventListener('click', () => {
                const rating = parseInt(star.dataset.rating);
                state.selectedRating = rating;
                stars.forEach(s => {
                    s.classList.toggle('active', parseInt(s.dataset.rating) <= rating);
                });
            });
        });
    }

    elements.reviewForm?.addEventListener('submit', handleReviewSubmit);

    // Accordions
    document.querySelectorAll('.accordion-header').forEach(header => {
        header.addEventListener('click', () => {
            header.parentElement.classList.toggle('active');
        });
    });
}

async function handleReviewSubmit(e) {
    e.preventDefault();
    if (state.selectedRating === 0) {
        showToast('Please select a rating', 'error');
        return;
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Submitting...';
    }

    const API_URL = '/api';

    // Always refresh token before sensitive POST actions for mobile compatibility
    if (window.CSRFProtection) {
        console.log('[PRODUCT] Refreshing security token...');
        await window.CSRFProtection.refreshToken();
    }

    const formData = {
        productId: state.product.id,
        orderId: document.getElementById('orderId')?.value?.trim() || null,
        rating: state.selectedRating,
        title: document.getElementById('reviewTitle').value,
        reviewText: document.getElementById('reviewText').value,
        customerName: document.getElementById('reviewerName').value,
        customerEmail: document.getElementById('reviewerEmail').value
    };

    const fetchOptions = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
    };

    try {
        const response = await (window.CSRFProtection
            ? window.CSRFProtection.fetch(`${API_URL}/products/${state.product.id}/reviews`, fetchOptions)
            : fetch(`${API_URL}/products/${state.product.id}/reviews`, fetchOptions));

        const result = await response.json();
        if (result.success) {
            showToast('Review submitted for approval!', 'success');
            const modal = document.getElementById('reviewModal');
            const backdrop = document.getElementById('reviewModalBackdrop');
            if (modal) modal.classList.remove('active');
            if (backdrop) backdrop.classList.remove('active');
            document.body.style.overflow = '';
            elements.reviewForm.reset();
        } else {
            showToast(result.error || 'Failed to submit review', 'error');
        }
    } catch (error) {
        console.error('[PRODUCT] Submission error:', error);
        showToast('Error submitting review. Please try again.', 'error');
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Submit Review';
        }
    }
}

// REVIEWS LOADING
async function loadReviews(productId) {
    try {
        const API_URL = '/api';
        const response = await fetch(`${API_URL}/products/${productId}/reviews?status=approved`);
        if (!response.ok) {
            displayReviews([], { total: 0, average: 0 });
            return;
        }
        const data = await response.json();
        if (data.success) displayReviews(data.reviews, data.summary);
    } catch (e) {
        displayReviews([], { total: 0, average: 0 });
    }
}

function displayReviews(reviews, summary) {
    if (!elements.reviewsList) return;
    if (elements.averageRating)
        elements.averageRating.textContent = summary?.average ? parseFloat(summary.average).toFixed(1) : '0.0';
    if (elements.ratingCount) elements.ratingCount.textContent = `${summary?.total || 0} reviews`;
    if (elements.averageStars) elements.averageStars.innerHTML = renderStars(parseFloat(summary?.average) || 0);

    if (reviews.length === 0) {
        elements.reviewsList.innerHTML =
            '<p class="text-center" style="color: var(--color-text-muted); padding: 2rem;">No reviews yet. Be the first to review!</p>';
        return;
    }

    elements.reviewsList.innerHTML = reviews
        .map(
            r => `
        <div class="review-card">
            <div class="review-header">
                <div class="review-meta">
                    <span class="review-author">${productEscapeHTML(r.customer_name)}</span>
                    ${r.verified_purchase ? '<span class="verified-badge">Verified Purchase</span>' : ''}
                </div>
                <span class="review-date">${new Date(r.created_at).toLocaleDateString()}</span>
            </div>
            <div class="stars">${renderStars(r.rating)}</div>
            <h4 class="review-title">${productEscapeHTML(r.title)}</h4>
            <p class="review-text">${productEscapeHTML(r.review_text)}</p>
            ${
                r.admin_response
                    ? `
                <div class="admin-response">
                    <div class="admin-response-label">Response from LA VAGUE</div>
                    <p>${productEscapeHTML(r.admin_response)}</p>
                </div>
            `
                    : ''
            }
        </div>
    `
        )
        .join('');
}

function renderStars(rating) {
    let html = '';
    for (let i = 1; i <= 5; i++) html += i <= rating ? '★' : '<span class="empty">★</span>';
    return html;
}

function showToast(message, type = 'success') {
    if (!elements.toastContainer) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

    const content = document.createElement('span');
    content.className = 'toast-message';
    content.textContent = String(message);
    toast.appendChild(content);

    elements.toastContainer.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'lv-toast-out 160ms var(--lv-ease) forwards';
        setTimeout(() => toast.remove(), 180);
    }, 3000);
}

window.addEventListener('componentsLoaded', initProduct);

// Fix for browser back/forward cache (bfcache)
window.addEventListener('pageshow', event => {
    const navEntry = window.performance?.getEntriesByType?.('navigation')?.[0];
    const isBackForward =
        event.persisted ||
        navEntry?.type === 'back_forward' ||
        (window.performance && window.performance.navigation?.type === 2);
    if (!isBackForward) return;

    const loadingEl = elements.productLoading || document.getElementById('productLoading');
    const contentEl = elements.productContent || document.getElementById('productContent');
    if (state.product) {
        if (loadingEl) loadingEl.style.display = 'none';
        if (contentEl) contentEl.style.display = 'block';
    } else {
        productInitialized = false;
        void initProduct();
    }
});

if (document.readyState === 'complete' && window.Components && document.getElementById('nav')?.innerHTML) initProduct();
