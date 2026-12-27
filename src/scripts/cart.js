/**
 * LA VAGUE - Shared Cart & Wishlist System
 * Works across all pages
 */

const {
    escapeHTML: cartEscapeHTML,
    safeURL: cartSafeURL,
    safeColor: cartSafeColor,
    swatchBackground: cartSwatchBackground
} = window.BrowserSecurity;

// ==========================================
// CURRENCY CONFIGURATION (NGN ONLY)
// ==========================================
const ngnFormatter = new Intl.NumberFormat('en-NG', {
    maximumFractionDigits: 0
});

const CurrencyConfig = Object.freeze({
    getCurrentCurrency() {
        return 'NGN';
    },

    setCurrency(currency) {
        return currency === 'NGN';
    },

    convert(amount) {
        return Number(amount) || 0;
    },

    formatPrice(amount) {
        return `₦${ngnFormatter.format(Math.round(Number(amount) || 0))}`;
    },

    getSupportedCurrencies() {
        return ['NGN'];
    }
});

window.CurrencyConfig = CurrencyConfig;

// ==========================================
// SHARED STATE
// ==========================================
function readStoredArray(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(value) ? value : [];
    } catch {
        localStorage.removeItem(key);
        return [];
    }
}

const STOCK_CACHE_TTL_MS = 30 * 1000;

const CartState = {
    cart: readStoredArray('cart'),
    wishlist: readStoredArray('wishlist'),
    stockCache: new Map(),
    pendingStockChecks: new Map(),
    stockRevalidateTimers: new Map(),

    getStockCacheKey(productId, color, size) {
        return `${String(productId || '')}|${String(color || '')}|${String(size || '')}`;
    },

    getCachedStock(productId, color, size) {
        const entry = this.stockCache.get(this.getStockCacheKey(productId, color, size));
        if (!entry) return null;
        if (Date.now() - entry.fetchedAt > STOCK_CACHE_TTL_MS) return null;
        return entry.stock;
    },

    setCachedStock(productId, color, size, stock) {
        const normalized = Math.max(0, Number.parseInt(stock, 10) || 0);
        this.stockCache.set(this.getStockCacheKey(productId, color, size), {
            stock: normalized,
            fetchedAt: Date.now()
        });
        return normalized;
    },

    persistCart({ render = true } = {}) {
        localStorage.setItem('cart', JSON.stringify(this.cart));
        this.updateCartCount();
        this.syncCartSummaryDOM();
        if (render && document.getElementById('cartSidebar')?.classList.contains('active')) {
            this.renderCart(false);
        }
    },

    saveCart() {
        this.persistCart({ render: true });
    },

    clearCart() {
        this.cart = [];
        localStorage.removeItem('cart');
        this.updateCartCount();
        this.syncCartSummaryDOM();
        if (document.getElementById('cartSidebar')?.classList.contains('active')) {
            this.renderCart(false);
        }
    },

    persistWishlist({ render = true } = {}) {
        localStorage.setItem('wishlist', JSON.stringify(this.wishlist));
        this.updateWishlistCount();
        if (render && document.getElementById('wishlistSidebar')?.classList.contains('active')) {
            this.renderWishlist(false);
        }
    },

    saveWishlist() {
        this.persistWishlist({ render: true });
    },

    updateCartCount() {
        const count = this.cart.reduce((sum, item) => sum + item.quantity, 0);
        document.querySelectorAll('.cart-count, #cartCount').forEach(el => {
            if (el) {
                el.textContent = count;
                el.classList.toggle('active', count > 0);
            }
        });
        const sheetCount = document.getElementById('cartSheetCount');
        if (sheetCount) {
            sheetCount.textContent = count > 0 ? `${count} ${count === 1 ? 'item' : 'items'}` : '';
        }
    },

    updateWishlistCount() {
        const count = this.wishlist.length;
        document.querySelectorAll('.wishlist-count, #wishlistCount').forEach(el => {
            if (el) {
                el.textContent = count;
                el.classList.toggle('active', count > 0);
            }
        });
        const sheetCount = document.getElementById('wishlistSheetCount');
        if (sheetCount) {
            sheetCount.textContent = count > 0 ? `${count} ${count === 1 ? 'item' : 'items'}` : '';
        }
    },

    syncCartSummaryDOM() {
        const cartSubtotal = document.getElementById('cartSubtotal');
        const subtotal = this.cart.reduce(
            (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
            0
        );
        if (cartSubtotal) cartSubtotal.textContent = CurrencyConfig.formatPrice(subtotal);

        const footer = document.getElementById('cartFooter');
        if (footer) footer.style.display = this.cart.length > 0 ? 'block' : 'none';
    },

    syncCartRowDOM(index) {
        const cartItems = document.getElementById('cartItems');
        const item = this.cart[index];
        if (!cartItems || !item) return false;

        const row = cartItems.querySelector(`.cart-item[data-cart-index="${index}"]`);
        if (!row) return false;

        const quantity = Math.max(0, Number.parseInt(item.quantity, 10) || 0);
        const qtySpan = row.querySelector('.cart-item-qty span');
        if (qtySpan) qtySpan.textContent = String(quantity);

        const priceEl = row.querySelector('.cart-item-price');
        if (priceEl) priceEl.textContent = CurrencyConfig.formatPrice((Number(item.price) || 0) * quantity);

        const incBtn = row.querySelector('[data-cart-action="increase"]');
        if (incBtn) {
            const cachedStock = this.getCachedStock(item.id, item.color, item.size);
            incBtn.disabled = cachedStock !== null && quantity >= cachedStock;
        }
        return true;
    },

    reindexCartRowsDOM() {
        const cartItems = document.getElementById('cartItems');
        if (!cartItems) return;
        cartItems.querySelectorAll('.cart-item').forEach((row, newIndex) => {
            row.dataset.cartIndex = String(newIndex);
            row.querySelectorAll('[data-index]').forEach(btn => {
                btn.dataset.index = String(newIndex);
            });
        });
    },

    reindexWishlistRowsDOM() {
        const wishlistItems = document.getElementById('wishlistItems');
        if (!wishlistItems) return;
        wishlistItems.querySelectorAll('.wishlist-row').forEach((row, newIndex) => {
            row.dataset.wishlistRowIndex = String(newIndex);
            row.querySelectorAll('[data-wishlist-index]').forEach(btn => {
                btn.dataset.wishlistIndex = String(newIndex);
            });
        });
    },

    async addToCart(item) {
        const existingItem = this.cart.find(i => i.id === item.id && i.color === item.color && i.size === item.size);

        const currentQty = existingItem ? existingItem.quantity : 0;
        const newTotalQty = currentQty + item.quantity;

        // Live inventory is authoritative. Never assume stock when the API is unavailable.
        try {
            const stock = await this.getAvailableStock(item.id, item.color, item.size, { force: true });
            if (newTotalQty > stock) {
                this.showToast(
                    stock <= 0 ? 'Sorry, this item is out of stock' : `Only ${stock} items available in stock`,
                    'error'
                );
                return false;
            }
        } catch (error) {
            console.error('[CART] Stock check failed:', error);
            this.showToast('Unable to verify stock right now', 'error');
            return false;
        }

        if (existingItem) {
            existingItem.quantity = newTotalQty;
        } else {
            this.cart.push(item);
        }

        this.saveCart();
        this.showToast(`${item.name} added to cart`, 'success', 'View Cart');
        return true;
    },

    /**
     * Read sellable stock from the live API only.
     * Fail closed so an outage can never create overselling.
     * Deduplicates concurrent requests and caches fresh results briefly for snappy cart controls.
     */
    async getAvailableStock(productId, color, size, { force = false } = {}) {
        const cacheKey = this.getStockCacheKey(productId, color, size);
        if (!force) {
            const cached = this.getCachedStock(productId, color, size);
            if (cached !== null) return cached;
        }

        if (this.pendingStockChecks.has(cacheKey)) {
            return this.pendingStockChecks.get(cacheKey);
        }

        const requestPromise = (async () => {
            try {
                const response = await fetch(
                    `/api/products/inventory/check/${encodeURIComponent(productId)}?color=${encodeURIComponent(color)}&size=${encodeURIComponent(size)}`
                );

                if (!response.ok) {
                    console.warn(`[CART] Live stock unavailable for ${productId}: ${response.status}`);
                    return 0;
                }

                const data = await response.json();
                const available = Number.parseInt(data.available, 10);
                const normalized = data.success && Number.isFinite(available) ? Math.max(0, available) : 0;
                if (data.success) {
                    this.setCachedStock(productId, color, size, normalized);
                }
                return normalized;
            } catch (error) {
                console.warn('[CART] Live stock check unavailable:', error);
                return 0;
            } finally {
                this.pendingStockChecks.delete(cacheKey);
            }
        })();

        this.pendingStockChecks.set(cacheKey, requestPromise);
        return requestPromise;
    },

    scheduleCartItemStockRevalidation(item) {
        const key = this.getStockCacheKey(item.id, item.color, item.size);
        const existingTimer = this.stockRevalidateTimers.get(key);
        if (existingTimer) clearTimeout(existingTimer);

        const timer = setTimeout(async () => {
            this.stockRevalidateTimers.delete(key);
            const liveStock = await this.getAvailableStock(item.id, item.color, item.size, { force: true });
            const currentIndex = this.cart.findIndex(
                candidate => candidate.id === item.id && candidate.color === item.color && candidate.size === item.size
            );
            if (currentIndex === -1) return;

            const currentItem = this.cart[currentIndex];
            if (currentItem.quantity > liveStock) {
                if (liveStock <= 0) {
                    this.removeFromCart(currentIndex);
                    this.showToast('Sorry, this item is out of stock', 'error');
                } else {
                    currentItem.quantity = liveStock;
                    this.persistCart({ render: false });
                    this.syncCartRowDOM(currentIndex);
                    this.showToast(`Only ${liveStock} items available in stock`, 'error');
                }
            } else {
                this.syncCartRowDOM(currentIndex);
            }
        }, 350);

        this.stockRevalidateTimers.set(key, timer);
    },

    refreshCartStockInBackground() {
        const snapshot = this.cart.slice();
        if (snapshot.length === 0) return;

        snapshot.forEach(item => {
            void this.getAvailableStock(item.id, item.color, item.size, { force: true }).then(liveStock => {
                const idx = this.cart.findIndex(
                    candidate =>
                        candidate.id === item.id && candidate.color === item.color && candidate.size === item.size
                );
                if (idx === -1) return;
                const row = document.querySelector(`#cartItems .cart-item[data-cart-index="${idx}"]`);
                const incBtn = row?.querySelector('[data-cart-action="increase"]');
                if (incBtn) {
                    incBtn.disabled = this.cart[idx].quantity >= liveStock;
                }
            });
        });
    },

    addToWishlist(productId) {
        const index = this.wishlist.indexOf(productId);

        if (index > -1) {
            this.wishlist.splice(index, 1);
            this.saveWishlist();
            this.showToast('Removed from wishlist', 'success');
            return false;
        } else {
            this.wishlist.push(productId);
            this.saveWishlist();
            this.showToast('Added to wishlist', 'success');
            return true;
        }
    },

    removeFromCart(index) {
        if (index < 0 || index >= this.cart.length) return;
        this.cart.splice(index, 1);
        this.persistCart({ render: false });

        const cartSidebar = document.getElementById('cartSidebar');
        const cartItems = document.getElementById('cartItems');
        if (!cartSidebar?.classList.contains('active') || !cartItems) return;

        if (this.cart.length === 0) {
            this.renderCartEmpty(cartItems);
            return;
        }

        const row = cartItems.querySelector(`.cart-item[data-cart-index="${index}"]`);
        if (row) {
            row.remove();
            this.reindexCartRowsDOM();
        } else {
            this.renderCart(false);
        }
    },

    removeFromWishlist(index) {
        if (index < 0 || index >= this.wishlist.length) return;
        this.wishlist.splice(index, 1);
        this.persistWishlist({ render: false });

        const wishlistSidebar = document.getElementById('wishlistSidebar');
        const wishlistItems = document.getElementById('wishlistItems');
        if (!wishlistSidebar?.classList.contains('active') || !wishlistItems) return;

        if (this.wishlist.length === 0) {
            this.renderWishlistEmpty(wishlistItems);
            return;
        }

        const row = wishlistItems.querySelector(`.wishlist-row[data-wishlist-row-index="${index}"]`);
        if (row) {
            row.remove();
            this.reindexWishlistRowsDOM();
        } else {
            void this.renderWishlist(false);
        }
    },

    async updateCartItemQuantity(index, delta) {
        const item = this.cart[index];
        if (!item) return;

        const newQty = item.quantity + delta;
        if (newQty < 1) {
            this.removeFromCart(index);
            return;
        }

        // Decreasing quantity never requires a stock round-trip: update synchronously.
        if (delta < 0) {
            item.quantity = newQty;
            this.persistCart({ render: false });
            if (!this.syncCartRowDOM(index)) {
                this.renderCart(false);
            }
            return;
        }

        // Increasing quantity: use warm stock cache for instant 0ms response, then revalidate in background.
        const cachedStock = this.getCachedStock(item.id, item.color, item.size);
        if (cachedStock !== null) {
            if (newQty > cachedStock) {
                this.showToast(`Only ${cachedStock} items available in stock`, 'error');
                this.syncCartRowDOM(index);
                return;
            }
            item.quantity = newQty;
            this.persistCart({ render: false });
            if (!this.syncCartRowDOM(index)) {
                this.renderCart(false);
            }
            this.scheduleCartItemStockRevalidation(item);
            return;
        }

        // Cold cache fallback: deduplicated live check so we never oversell.
        const row = document.querySelector(`#cartItems .cart-item[data-cart-index="${index}"]`);
        const incBtn = row?.querySelector('[data-cart-action="increase"]');
        if (incBtn) incBtn.classList.add('is-pending');

        try {
            const stock = await this.getAvailableStock(item.id, item.color, item.size);
            if (incBtn) incBtn.classList.remove('is-pending');

            // Re-verify item still exists at index after await
            const currentIndex = this.cart.indexOf(item);
            if (currentIndex === -1) return;

            if (item.quantity + delta > stock) {
                this.showToast(`Only ${stock} items available in stock`, 'error');
                this.syncCartRowDOM(currentIndex);
                return;
            }

            item.quantity += delta;
            this.persistCart({ render: false });
            if (!this.syncCartRowDOM(currentIndex)) {
                this.renderCart(false);
            }
        } catch (error) {
            if (incBtn) incBtn.classList.remove('is-pending');
            console.error('[CART] Quantity stock check failed:', error);
            this.showToast('Unable to verify stock right now', 'error');
        }
    },

    showToast(message, type = 'success', action = null) {
        let toastContainer = document.getElementById('toastContainer');
        if (!toastContainer) {
            toastContainer = document.createElement('div');
            toastContainer.id = 'toastContainer';
            toastContainer.className = 'toast-container';
            document.body.appendChild(toastContainer);
        }

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

        const messageElement = document.createElement('span');
        messageElement.className = 'toast-message';
        messageElement.textContent = String(message);
        toast.appendChild(messageElement);

        if (action) {
            const actionButton = document.createElement('button');
            actionButton.type = 'button';
            actionButton.className = 'toast-action';
            actionButton.textContent = String(action);
            actionButton.addEventListener('click', () => {
                window.openCart();
                toast.remove();
            });
            toast.appendChild(actionButton);
        }

        toastContainer.appendChild(toast);

        setTimeout(() => {
            toast.style.animation = 'lv-toast-out 160ms var(--lv-ease) forwards';
            setTimeout(() => toast.remove(), 180);
        }, 4000);
    },

    renderCartEmpty(cartItems) {
        cartItems.innerHTML = `
            <div class="cart-empty">
                <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M6 6h15l-1.5 9h-12z"></path>
                    <circle cx="9" cy="20" r="1"></circle>
                    <circle cx="18" cy="20" r="1"></circle>
                    <path d="M6 6L5 3H2"></path>
                </svg>
                <p>Your cart is empty</p>
                <a href="/shop" class="btn btn-primary">Continue Shopping</a>
            </div>
        `;
        this.syncCartSummaryDOM();
    },

    renderWishlistEmpty(wishlistItems) {
        wishlistItems.innerHTML = `
            <div class="wishlist-empty">
                <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                </svg>
                <h4>Nothing saved yet</h4>
                <p>Tap the heart on any piece to keep it here.</p>
                <a href="/shop" class="btn btn-primary">Explore Shop</a>
            </div>
        `;
    },

    formatWishlistCategory(category) {
        if (!category) return '';
        const text = String(category).replace(/[-_]+/g, ' ').trim();
        return text.charAt(0).toUpperCase() + text.slice(1);
    },

    renderCart(isInitialLoad = true) {
        const cartItems = document.getElementById('cartItems');
        if (!cartItems) return;

        if (this.cart.length === 0) {
            this.renderCartEmpty(cartItems);
            return;
        }

        // Paint cart immediately from local state (zero network blocking, zero artificial delay)
        cartItems.innerHTML = this.cart
            .map((item, index) => {
                const cachedStock = this.getCachedStock(item.id, item.color, item.size);
                const quantity = Math.max(0, Number.parseInt(item.quantity, 10) || 0);
                const isAtMaxStock = cachedStock !== null && quantity >= cachedStock;
                const validatedImg = cartSafeURL(item.image, { allowDataImage: true });
                const safeImage = cartEscapeHTML(
                    window.BrowserMedia?.optimizeImageURL(validatedImg, { width: 200 }) || validatedImg
                );
                const safeName = cartEscapeHTML(item.name);
                const safeColor = cartEscapeHTML(item.color);
                const safeSize = cartEscapeHTML(item.size);

                return `
                <div class="cart-item" data-cart-index="${index}">
                    <div class="cart-item-image">
                        <img src="${safeImage}" alt="${safeName}" loading="lazy" decoding="async">
                    </div>
                    <div class="cart-item-details">
                        <h4 class="cart-item-name">${safeName}</h4>
                        <p class="cart-item-variant">${safeColor} / ${safeSize}</p>
                        <div class="cart-item-actions">
                            <div class="cart-item-qty">
                                <button type="button" data-cart-action="decrease" data-index="${index}" aria-label="Decrease quantity">−</button>
                                <span>${quantity}</span>
                                <button type="button" data-cart-action="increase" data-index="${index}" aria-label="Increase quantity" ${isAtMaxStock ? 'disabled' : ''}>+</button>
                            </div>
                            <span class="cart-item-price">${CurrencyConfig.formatPrice(Number(item.price) * quantity)}</span>
                        </div>
                    </div>
                    <button type="button" class="cart-item-remove" data-cart-action="remove" data-index="${index}" aria-label="Remove item">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                            <path d="M18 6L6 18M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>
            `;
            })
            .join('');

        this.syncCartSummaryDOM();
        if (isInitialLoad) {
            this.refreshCartStockInBackground();
        }
    },

    async renderWishlist(isInitialLoad = true) {
        const wishlistItems = document.getElementById('wishlistItems');
        if (!wishlistItems) return;

        if (this.wishlist.length === 0) {
            this.renderWishlistEmpty(wishlistItems);
            return;
        }

        let apiProducts = window.StorefrontCache?.getProducts();
        const hasCachedProducts = Array.isArray(apiProducts) && apiProducts.length > 0;

        if (!hasCachedProducts && (isInitialLoad || wishlistItems.innerHTML.includes('wishlist-empty'))) {
            wishlistItems.innerHTML = Array(Math.min(this.wishlist.length, 4))
                .fill(0)
                .map(
                    () => `
                <div class="wishlist-skeleton">
                    <div class="skeleton-img"></div>
                    <div class="skeleton-info">
                        <div class="skeleton-text"></div>
                        <div class="skeleton-text short"></div>
                        <div class="skeleton-text shorter"></div>
                    </div>
                </div>
            `
                )
                .join('');
        }

        if (!hasCachedProducts) {
            try {
                const response = await fetch('/api/products');
                if (!response.ok) throw new Error(`Products unavailable: ${response.status}`);
                const data = await response.json();
                apiProducts = Array.isArray(data.products) ? data.products : [];
                if (apiProducts.length > 0) {
                    window.StorefrontCache?.setProducts(apiProducts);
                }
            } catch (error) {
                console.warn('[WISHLIST] Live products unavailable:', error);
                wishlistItems.innerHTML =
                    '<div class="wishlist-empty"><h4>Temporarily unavailable</h4><p>Please try again in a moment.</p><a href="/shop" class="btn btn-secondary">Back to Shop</a></div>';
                return;
            }
        }

        const resolvedProducts = this.wishlist
            .map(productId => {
                const product = apiProducts.find(candidate => candidate.id === productId);
                if (!product) return null;

                let colors = product.colors;
                let sizes = product.sizes;
                let inventory = product.inventory;
                if (typeof colors === 'string') {
                    try {
                        colors = JSON.parse(colors);
                    } catch {
                        colors = [];
                    }
                }
                if (typeof sizes === 'string') {
                    try {
                        sizes = JSON.parse(sizes);
                    } catch {
                        sizes = [];
                    }
                }
                if (typeof inventory === 'string') {
                    try {
                        inventory = JSON.parse(inventory);
                    } catch {
                        inventory = {};
                    }
                }

                // Prefer first in-stock variant so "Add to Cart" picks an available option
                let chosenColor = colors?.[0]?.name || colors?.[0] || 'Default';
                let chosenSize = sizes?.[0] || 'OS';
                let estimatedStock = Number(inventory?.[`${chosenColor}-${chosenSize}`] ?? 0);

                if (estimatedStock <= 0 && Array.isArray(colors) && Array.isArray(sizes) && inventory) {
                    outer: for (const c of colors) {
                        const cName = c?.name || c;
                        for (const s of sizes) {
                            const qty = Number(inventory[`${cName}-${s}`] ?? 0);
                            if (qty > 0) {
                                chosenColor = cName;
                                chosenSize = s;
                                estimatedStock = qty;
                                break outer;
                            }
                        }
                    }
                }

                const cachedStock = this.getCachedStock(product.id, chosenColor, chosenSize);
                const stock = cachedStock !== null ? cachedStock : estimatedStock;
                return { ...product, colors, sizes, color: chosenColor, size: chosenSize, stock };
            })
            .filter(Boolean);

        if (resolvedProducts.length === 0) {
            this.wishlist = [];
            this.persistWishlist({ render: false });
            this.renderWishlistEmpty(wishlistItems);
            return;
        }

        wishlistItems.innerHTML = resolvedProducts
            .map(product => {
                const isSoldOut = product.stock <= 0;
                const wishlistIndex = this.wishlist.indexOf(product.id);
                const rawImage = product.images?.[0]?.src || product.images?.[0] || '';
                const validatedWishImg = cartSafeURL(rawImage, { allowDataImage: true });
                const safeImage = cartEscapeHTML(
                    window.BrowserMedia?.optimizeImageURL(validatedWishImg, { width: 220 }) || validatedWishImg
                );
                const safeName = cartEscapeHTML(product.name);
                const safeCategory = cartEscapeHTML(this.formatWishlistCategory(product.category));
                const safeColor = cartEscapeHTML(product.color);
                const safeSize = cartEscapeHTML(product.size);
                const safeId = cartEscapeHTML(product.id);
                const safeSlug = encodeURIComponent(String(product.slug || product.id || ''));
                const price = Number(product.price) || 0;
                const compareAt = Number(product.compare_at_price || product.compareAtPrice) || 0;
                const metaParts = [
                    safeCategory,
                    safeColor !== 'Default' ? safeColor : '',
                    safeSize !== 'OS' ? safeSize : ''
                ].filter(Boolean);

                return `
                <div class="wishlist-row ${isSoldOut ? 'is-soldout' : ''}" data-wishlist-row-index="${wishlistIndex}" data-wishlist-product-id="${safeId}">
                    <a href="/product.html?slug=${safeSlug}" class="wishlist-row-media">
                        <img src="${safeImage}" alt="${safeName}" loading="lazy" decoding="async">
                        ${isSoldOut ? '<span class="wishlist-soldout-tag">Sold out</span>' : ''}
                    </a>
                    <div class="wishlist-row-body">
                        <div class="wishlist-row-top">
                            <h4 class="wishlist-row-name"><a href="/product.html?slug=${safeSlug}">${safeName}</a></h4>
                            <button type="button" class="wishlist-row-remove" data-wishlist-action="remove" data-wishlist-index="${wishlistIndex}" aria-label="Remove ${safeName} from wishlist">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                                    <path d="M18 6L6 18M6 6l12 12"></path>
                                </svg>
                            </button>
                        </div>
                        <p class="wishlist-row-meta">${metaParts.join(' · ')}</p>
                        <div class="wishlist-row-price-line">
                            <span class="wishlist-row-price">${CurrencyConfig.formatPrice(price)}</span>
                            ${compareAt > price ? `<span class="wishlist-row-compare">${CurrencyConfig.formatPrice(compareAt)}</span>` : ''}
                        </div>
                        <div class="wishlist-row-actions">
                            <button
                                type="button"
                                class="wishlist-add-btn ${isSoldOut ? 'is-disabled' : ''}"
                                data-wishlist-action="add"
                                data-wishlist-index="${wishlistIndex}"
                                data-product-id="${safeId}"
                                data-product-name="${safeName}"
                                data-product-price="${price}"
                                data-product-image="${safeImage}"
                                data-product-color="${safeColor}"
                                data-product-size="${safeSize}"
                                ${isSoldOut ? 'disabled' : ''}
                            >${isSoldOut ? 'Sold Out' : 'Add to Cart'}</button>
                            <a href="/product.html?slug=${safeSlug}" class="wishlist-view-link">View</a>
                        </div>
                    </div>
                </div>
            `;
            })
            .join('');

        // Silently verify live stock in background so availability stays authoritative
        resolvedProducts.forEach(product => {
            void this.getAvailableStock(product.id, product.color, product.size, { force: true }).then(liveStock => {
                const row = wishlistItems.querySelector(
                    `.wishlist-row[data-wishlist-product-id="${CSS.escape(product.id)}"]`
                );
                if (!row) return;
                const soldOut = liveStock <= 0;
                row.classList.toggle('is-soldout', soldOut);
                const addBtn = row.querySelector('[data-wishlist-action="add"]');
                if (addBtn && addBtn.dataset.loading !== 'true') {
                    addBtn.disabled = soldOut;
                    addBtn.classList.toggle('is-disabled', soldOut);
                    addBtn.textContent = soldOut ? 'Sold Out' : 'Add to Cart';
                }
            });
        });
    },

    /**
     * Abandoned Cart Reminder
     * Calm obsidian reminder on browsing pages only (never on checkout, confirmation, or admin).
     */
    isRecoverySuppressedPage() {
        const pathname = window.location?.pathname || '';
        return /^\/(checkout|order-confirmation|admin)(\.html)?(\/|$)/i.test(pathname);
    },

    hasBlockingOverlayOpen() {
        return Boolean(
            document.querySelector(
                '#cartSidebar.active, #wishlistSidebar.active, #mobileNavDrawer.active, #searchOverlay.active, #quickViewModal.active, #quickAddSheet.active, #cookie-consent-banner'
            )
        );
    },

    dismissRecoveryToast({ remember = false } = {}) {
        if (remember) {
            try {
                sessionStorage.setItem('lv_recovery_dismissed', '1');
            } catch {
                // Ignore private-mode storage errors
            }
        }
        const existing = document.getElementById('recoveryToast');
        if (!existing) return;
        if (existing.dataset.closing === 'true') return;
        existing.dataset.closing = 'true';
        existing.classList.add('is-leaving');
        setTimeout(() => existing.remove(), 180);
    },

    checkAbandonedCart() {
        if (this.cart.length === 0 || this.isRecoverySuppressedPage()) return;

        try {
            if (sessionStorage.getItem('lv_recovery_dismissed') === '1') return;
        } catch {
            // Ignore private-mode storage errors
        }

        const lastVisit = localStorage.getItem('lastVisit');
        const now = Date.now();
        try {
            localStorage.setItem('lastVisit', String(now));
        } catch {
            // Ignore storage errors
        }

        if (lastVisit && now - Number.parseInt(lastVisit, 10) > 60 * 60 * 1000) {
            setTimeout(() => {
                if (this.cart.length === 0 || this.isRecoverySuppressedPage() || this.hasBlockingOverlayOpen()) return;
                if (document.getElementById('recoveryToast')) return;

                const totalQty = this.cart.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
                if (totalQty <= 0) return;

                const subtotal = this.cart.reduce(
                    (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
                    0
                );
                const firstItem = this.cart[0] || {};
                const fallbackLogo = window.BrowserMedia?.FALLBACK_LOGO || '/assets/logo-wordmark.webp';
                const validatedImg = cartSafeURL(firstItem.image, { allowDataImage: true }) || fallbackLogo;
                const thumbSrc = window.BrowserMedia?.optimizeImageURL(validatedImg, { width: 120 }) || validatedImg;
                const itemCountLabel = totalQty === 1 ? '1 item' : `${totalQty} items`;

                const toast = document.createElement('aside');
                toast.id = 'recoveryToast';
                toast.className = 'recovery-toast';
                toast.setAttribute('role', 'status');
                toast.setAttribute('aria-live', 'polite');
                toast.setAttribute('aria-label', 'Saved cart reminder');

                const stickyBar = document.querySelector('.mobile-sticky-cta.is-visible');
                if (stickyBar) toast.classList.add('has-sticky-cta');

                const thumbWrap = document.createElement('div');
                thumbWrap.className = 'recovery-thumb';
                const thumbImg = document.createElement('img');
                thumbImg.src = thumbSrc;
                thumbImg.alt = firstItem.name || 'Saved item';
                thumbImg.width = 40;
                thumbImg.height = 50;
                thumbImg.decoding = 'async';
                thumbWrap.appendChild(thumbImg);

                const content = document.createElement('div');
                content.className = 'recovery-content';
                const title = document.createElement('p');
                title.className = 'recovery-title';
                title.textContent = 'Still in your cart';
                const copy = document.createElement('p');
                copy.className = 'recovery-meta';
                copy.textContent = `${itemCountLabel} · ${CurrencyConfig.formatPrice(subtotal)}`;
                content.append(title, copy);

                const actions = document.createElement('div');
                actions.className = 'recovery-actions';
                const viewButton = document.createElement('button');
                viewButton.type = 'button';
                viewButton.className = 'recovery-view-btn';
                viewButton.textContent = 'View Cart';
                viewButton.addEventListener('click', () => {
                    this.dismissRecoveryToast({ remember: true });
                    window.openCart(viewButton);
                });

                const dismissButton = document.createElement('button');
                dismissButton.type = 'button';
                dismissButton.className = 'recovery-close-btn';
                dismissButton.setAttribute('aria-label', 'Dismiss cart reminder');
                dismissButton.innerHTML =
                    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
                dismissButton.addEventListener('click', () => {
                    this.dismissRecoveryToast({ remember: true });
                });

                actions.append(viewButton, dismissButton);
                toast.append(thumbWrap, content, actions);
                document.body.appendChild(toast);

                let dismissTimer = setTimeout(() => this.dismissRecoveryToast(), 12000);
                const pauseTimer = () => {
                    clearTimeout(dismissTimer);
                };
                const resumeTimer = () => {
                    clearTimeout(dismissTimer);
                    dismissTimer = setTimeout(() => this.dismissRecoveryToast(), 6000);
                };
                toast.addEventListener('mouseenter', pauseTimer);
                toast.addEventListener('focusin', pauseTimer);
                toast.addEventListener('mouseleave', resumeTimer);
                toast.addEventListener('focusout', resumeTimer);
            }, 2200);
        }
    },

    /**
     * Professional Tab Reminder
     * Changes tab title when user navigates away with items in cart
     */
    initProfessionalFeatures() {
        this.checkAbandonedCart();

        const originalTitle = document.title;
        window.addEventListener('blur', () => {
            if (this.cart.length > 0) {
                document.title = 'LA VAGUE | Items in your cart';
            }
        });

        window.addEventListener('focus', () => {
            document.title = originalTitle;
        });
    }
};

window.CartState = CartState;
window.dismissRecoveryToast = options => CartState.dismissRecoveryToast(options);

// ==========================================
// UI FUNCTIONS & MOBILE SHEET INTERACTION
// ==========================================
let lastCartOpener = null;
let lastWishlistOpener = null;
let lastQuickAddOpener = null;

const quickAddState = {
    product: null,
    selectedColor: '',
    selectedSize: '',
    selectedQuantity: 1,
    submitting: false
};

function normalizeQuickAddColors(product) {
    const raw = Array.isArray(product?.colors) ? product.colors : [];
    return raw
        .map(color => {
            if (typeof color === 'string') {
                return { name: color.trim(), value: color.trim() };
            }
            if (color && typeof color === 'object') {
                return {
                    name: String(color.name || color.value || 'Default').trim(),
                    value: String(color.value || color.hex || color.name || '#111111').trim()
                };
            }
            return null;
        })
        .filter(color => color && color.name);
}

function normalizeQuickAddSizes(product) {
    const raw = Array.isArray(product?.sizes) && product.sizes.length ? product.sizes : ['OS'];
    return raw.map(size => String(size).trim()).filter(Boolean);
}

function getQuickAddVariantStock(product, colorName, size) {
    if (!product) return 0;
    const inv = product.inventory;
    if (!inv || typeof inv !== 'object' || Object.keys(inv).length === 0) {
        return Number.isFinite(Number(product.stock)) ? Math.max(0, Number(product.stock)) : 10;
    }
    const direct = inv[`${colorName}-${size}`];
    if (direct !== undefined) return Math.max(0, Number.parseInt(direct, 10) || 0);
    return 0;
}

function getQuickAddColorStock(product, colorName) {
    const sizes = normalizeQuickAddSizes(product);
    return sizes.reduce((sum, size) => sum + getQuickAddVariantStock(product, colorName, size), 0);
}

function ensureQuickAddSheet() {
    let overlay = document.getElementById('quickAddOverlay');
    let sheet = document.getElementById('quickAddSheet');
    if (overlay && sheet) return { overlay, sheet };

    overlay = document.createElement('div');
    overlay.id = 'quickAddOverlay';
    overlay.className = 'quick-add-overlay';

    sheet = document.createElement('div');
    sheet.id = 'quickAddSheet';
    sheet.className = 'quick-add-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'quickAddTitle');
    sheet.setAttribute('aria-hidden', 'true');
    sheet.innerHTML = `
        <div class="quick-add-handle" id="quickAddHandle" aria-hidden="true">
            <span class="quick-add-grabber"></span>
        </div>
        <div class="quick-add-body" id="quickAddBody"></div>
    `;

    document.body.append(overlay, sheet);

    overlay.addEventListener('click', () => window.closeQuickAdd());
    bindSheetDrag(sheet, overlay, {
        handleSelector: '.quick-add-handle, .quick-add-head',
        itemsId: 'quickAddBody',
        closeFn: () => window.closeQuickAdd()
    });

    sheet.addEventListener('click', async event => {
        const control = event.target.closest('[data-quick-add-action]');
        if (!control) return;
        const action = control.dataset.quickAddAction;

        if (action === 'close') {
            window.closeQuickAdd();
            return;
        }
        if (action === 'select-color') {
            const colorName = control.dataset.value || '';
            if (!colorName || !quickAddState.product) return;
            quickAddState.selectedColor = colorName;
            const sizes = normalizeQuickAddSizes(quickAddState.product);
            if (getQuickAddVariantStock(quickAddState.product, colorName, quickAddState.selectedSize) <= 0) {
                quickAddState.selectedSize =
                    sizes.find(sz => getQuickAddVariantStock(quickAddState.product, colorName, sz) > 0) || sizes[0];
            }
            quickAddState.selectedQuantity = 1;
            renderQuickAddSheet();
            return;
        }
        if (action === 'select-size') {
            const size = control.dataset.value || '';
            if (!size || !quickAddState.product || control.disabled) return;
            quickAddState.selectedSize = size;
            quickAddState.selectedQuantity = 1;
            renderQuickAddSheet();
            return;
        }
        if (action === 'qty') {
            if (!quickAddState.product) return;
            const delta = Number.parseInt(control.dataset.delta, 10) || 0;
            const stock = getQuickAddVariantStock(
                quickAddState.product,
                quickAddState.selectedColor,
                quickAddState.selectedSize
            );
            const next = quickAddState.selectedQuantity + delta;
            if (next >= 1 && next <= Math.max(1, stock)) {
                quickAddState.selectedQuantity = next;
                renderQuickAddSheet();
            }
            return;
        }
        if (action === 'submit') {
            if (!quickAddState.product || quickAddState.submitting || control.disabled) return;
            const product = quickAddState.product;
            quickAddState.submitting = true;
            control.disabled = true;
            control.textContent = 'Adding…';

            const firstImage = Array.isArray(product.images) ? product.images[0] : null;
            const imgSrc = typeof firstImage === 'string' ? firstImage : firstImage?.src || '';
            const added = await CartState.addToCart({
                id: product.id,
                name: product.name,
                price: Number(product.price) || 0,
                image: imgSrc,
                color: quickAddState.selectedColor || 'Default',
                size: quickAddState.selectedSize || 'OS',
                quantity: quickAddState.selectedQuantity
            });

            quickAddState.submitting = false;
            if (added) {
                window.closeQuickAdd();
            } else {
                renderQuickAddSheet();
            }
        }
    });

    return { overlay, sheet };
}

function renderQuickAddSheet() {
    const body = document.getElementById('quickAddBody');
    const product = quickAddState.product;
    if (!body || !product) return;

    const colors = normalizeQuickAddColors(product);
    const sizes = normalizeQuickAddSizes(product);
    const stock = getQuickAddVariantStock(product, quickAddState.selectedColor, quickAddState.selectedSize);
    const selectedColorStock = colors.length ? getQuickAddColorStock(product, quickAddState.selectedColor) : stock;
    const altColors = colors.filter(
        c => c.name !== quickAddState.selectedColor && getQuickAddColorStock(product, c.name) > 0
    );

    const fallbackLogo = window.BrowserMedia?.FALLBACK_LOGO || '/assets/logo-wordmark.webp';
    const rawFirst = Array.isArray(product.images) ? product.images[0] : null;
    const rawSrc = typeof rawFirst === 'string' ? rawFirst : rawFirst?.src || '';
    const validatedSrc = cartSafeURL(rawSrc, { allowDataImage: true }) || fallbackLogo;
    const thumbSrc = cartEscapeHTML(
        window.BrowserMedia?.optimizeImageURL(validatedSrc, { width: 220 }) || validatedSrc
    );
    const safeName = cartEscapeHTML(product.name || 'Product');
    const safeColor = cartEscapeHTML(quickAddState.selectedColor || 'Default');
    const safeSize = cartEscapeHTML(quickAddState.selectedSize || 'OS');
    const slug = encodeURIComponent(product.slug || product.id || '');
    const formattedPrice = CurrencyConfig.formatPrice(Number(product.price) || 0);
    const compareHtml =
        Number(product.compareAtPrice) > Number(product.price)
            ? `<span class="quick-add-compare">${CurrencyConfig.formatPrice(Number(product.compareAtPrice))}</span>`
            : '';

    const colorSectionHtml =
        colors.length > 0
            ? `
        <div class="quick-add-group">
            <div class="quick-add-label-row">
                <span class="quick-add-label">Color</span>
                <span class="quick-add-selected-val">${safeColor}${selectedColorStock <= 0 ? ' · Sold out' : ''}</span>
            </div>
            <div class="quick-add-swatches">
                ${colors
                    .map(color => {
                        const isSoldOut = getQuickAddColorStock(product, color.name) <= 0;
                        const isSelected = quickAddState.selectedColor === color.name;
                        const safeCName = cartEscapeHTML(color.name);
                        const bg = cartSwatchBackground
                            ? cartSwatchBackground(color)
                            : cartSafeColor
                              ? cartSafeColor(color.value)
                              : '#111111';
                        return `
                        <button type="button"
                            class="quick-add-swatch ${isSelected ? 'active' : ''} ${isSoldOut ? 'is-soldout' : ''}"
                            style="background: ${bg}"
                            data-quick-add-action="select-color"
                            data-value="${safeCName}"
                            aria-label="${safeCName}${isSoldOut ? ' (Sold out)' : ''}"
                            aria-pressed="${isSelected ? 'true' : 'false'}"
                            title="${safeCName}"></button>`;
                    })
                    .join('')}
            </div>
            ${
                selectedColorStock <= 0 && altColors.length > 0
                    ? `<div class="quick-add-alt-row" role="status">
                        <span>In stock in:</span>
                        ${altColors
                            .map(
                                c =>
                                    `<button type="button" class="quick-add-alt-btn" data-quick-add-action="select-color" data-value="${cartEscapeHTML(c.name)}">${cartEscapeHTML(c.name)}</button>`
                            )
                            .join('')}
                    </div>`
                    : ''
            }
        </div>`
            : '';

    const sizeSectionHtml = `
        <div class="quick-add-group">
            <div class="quick-add-label-row">
                <span class="quick-add-label">Size</span>
                <span class="quick-add-selected-val">${safeSize}</span>
            </div>
            <div class="quick-add-sizes">
                ${sizes
                    .map(size => {
                        const inStock = getQuickAddVariantStock(product, quickAddState.selectedColor, size) > 0;
                        const isSelected = quickAddState.selectedSize === size;
                        const safeSz = cartEscapeHTML(size);
                        return `
                        <button type="button"
                            class="quick-add-size ${isSelected ? 'active' : ''} ${!inStock ? 'disabled' : ''}"
                            data-quick-add-action="select-size"
                            data-value="${safeSz}"
                            aria-pressed="${isSelected ? 'true' : 'false'}"
                            ${!inStock ? 'disabled' : ''}>${safeSz}</button>`;
                    })
                    .join('')}
            </div>
        </div>
    `;

    body.innerHTML = `
        <div class="quick-add-head">
            <div class="quick-add-product-row">
                <div class="quick-add-thumb">
                    <img src="${thumbSrc}" alt="${safeName}" width="56" height="70" decoding="async">
                </div>
                <div class="quick-add-meta">
                    <h3 class="quick-add-title" id="quickAddTitle">${safeName}</h3>
                    <div class="quick-add-price-row">
                        <span class="quick-add-price">${formattedPrice}</span>
                        ${compareHtml}
                    </div>
                </div>
            </div>
            <button type="button" class="quick-add-close" id="quickAddClose" data-quick-add-action="close" aria-label="Close quick add">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            </button>
        </div>
        <div class="quick-add-options">
            ${colorSectionHtml}
            ${sizeSectionHtml}
        </div>
        <div class="quick-add-footer">
            <div class="quick-add-cta-row">
                <div class="quick-add-qty" aria-label="Quantity">
                    <button type="button" class="quick-add-qty-btn" data-quick-add-action="qty" data-delta="-1" aria-label="Decrease quantity" ${quickAddState.selectedQuantity <= 1 ? 'disabled' : ''}>−</button>
                    <span class="quick-add-qty-val">${quickAddState.selectedQuantity}</span>
                    <button type="button" class="quick-add-qty-btn" data-quick-add-action="qty" data-delta="1" aria-label="Increase quantity" ${quickAddState.selectedQuantity >= Math.max(1, stock) || stock <= 0 ? 'disabled' : ''}>+</button>
                </div>
                <button type="button" class="btn btn-primary quick-add-submit" id="quickAddSubmitBtn" data-quick-add-action="submit" ${stock <= 0 ? 'disabled' : ''}>
                    ${stock <= 0 ? 'Sold Out' : 'Add to Cart'}
                </button>
            </div>
            <a href="/product.html?slug=${slug}" class="quick-add-details-link">View full product details</a>
        </div>
    `;
}

window.openQuickAdd = function (product, opener) {
    if (!product) return;
    CartState.dismissRecoveryToast();
    if (document.getElementById('cartSidebar')?.classList.contains('active')) window.closeCart();
    if (document.getElementById('wishlistSidebar')?.classList.contains('active')) window.closeWishlist();

    const { overlay, sheet } = ensureQuickAddSheet();
    const colors = normalizeQuickAddColors(product);
    const sizes = normalizeQuickAddSizes(product);
    const preferredColor =
        colors.find(c => getQuickAddColorStock(product, c.name) > 0)?.name || colors[0]?.name || 'Default';
    const preferredSize =
        sizes.find(sz => getQuickAddVariantStock(product, preferredColor, sz) > 0) || sizes[0] || 'OS';

    quickAddState.product = product;
    quickAddState.selectedColor = preferredColor;
    quickAddState.selectedSize = preferredSize;
    quickAddState.selectedQuantity = 1;
    quickAddState.submitting = false;

    if (opener instanceof HTMLElement) {
        lastQuickAddOpener = opener;
    } else if (document.activeElement instanceof HTMLElement) {
        lastQuickAddOpener = document.activeElement;
    }

    resetSheetDragStyles(sheet, overlay);
    renderQuickAddSheet();
    sheet.setAttribute('aria-hidden', 'false');
    sheet.classList.add('active');
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';

    void sheet.offsetWidth;
    const closeBtn = document.getElementById('quickAddClose');
    if (closeBtn && typeof closeBtn.focus === 'function') {
        closeBtn.focus({ preventScroll: true });
    }
};

window.closeQuickAdd = function () {
    const sheet = document.getElementById('quickAddSheet');
    const overlay = document.getElementById('quickAddOverlay');
    if (!sheet || !overlay) return;
    const wasOpen = sheet.classList.contains('active');
    resetSheetDragStyles(sheet, overlay);
    sheet.classList.remove('active');
    overlay.classList.remove('active');
    sheet.setAttribute('aria-hidden', 'true');
    quickAddState.submitting = false;
    if (wasOpen) {
        if (
            !document.getElementById('cartSidebar')?.classList.contains('active') &&
            !document.getElementById('wishlistSidebar')?.classList.contains('active')
        ) {
            document.body.style.overflow = '';
        }
        if (lastQuickAddOpener && lastQuickAddOpener.isConnected && typeof lastQuickAddOpener.focus === 'function') {
            lastQuickAddOpener.focus({ preventScroll: true });
        }
        lastQuickAddOpener = null;
    }
};

function isMobileSheetViewport() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches;
}

function resetSheetDragStyles(sidebar, overlay) {
    if (sidebar) {
        sidebar.classList.remove('is-dragging');
        sidebar.style.transform = '';
    }
    if (overlay) {
        overlay.classList.remove('is-dragging');
        overlay.style.opacity = '';
    }
}

function getFocusableElements(container) {
    if (!container) return [];
    const selector =
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter(el => {
        return el.offsetParent !== null || el === document.activeElement;
    });
}

function bindSheetDrag(sidebar, overlay, { handleSelector, itemsId, closeFn }) {
    if (!sidebar || sidebar.dataset.sheetDragBound === 'true') return;
    sidebar.dataset.sheetDragBound = 'true';

    let tracking = false;
    let dragging = false;
    let startY = 0;
    let startX = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let currentDy = 0;

    const canStartDrag = target => {
        if (!isMobileSheetViewport() || !sidebar.classList.contains('active')) return false;
        if (!target || !(target instanceof Element)) return false;
        if (target.closest('button, a, input, select, textarea')) return false;
        if (target.closest(handleSelector)) return true;
        const itemsEl = document.getElementById(itemsId);
        if (itemsEl && target.closest(`#${itemsId}`) && itemsEl.scrollTop <= 0) {
            return true;
        }
        return false;
    };

    const onStart = (clientX, clientY, target) => {
        if (!canStartDrag(target)) return;
        tracking = true;
        dragging = false;
        startX = clientX;
        startY = clientY;
        lastY = clientY;
        lastTime = performance.now();
        velocityY = 0;
        currentDy = 0;
    };

    const onMove = (clientX, clientY, event) => {
        if (!tracking) return;
        const dx = clientX - startX;
        const dy = clientY - startY;

        if (!dragging) {
            if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
            if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
                tracking = false;
                return;
            }
            dragging = true;
            sidebar.classList.add('is-dragging');
            overlay?.classList.add('is-dragging');
        }

        if (event.cancelable) event.preventDefault();

        const now = performance.now();
        const dt = Math.max(1, now - lastTime);
        velocityY = (clientY - lastY) / dt;
        lastY = clientY;
        lastTime = now;

        currentDy = Math.max(0, dy);
        sidebar.style.transform = `translate3d(0, ${currentDy}px, 0)`;

        if (overlay) {
            const sheetHeight = Math.max(sidebar.offsetHeight || 0, 320);
            const progress = Math.min(1, currentDy / sheetHeight);
            overlay.style.opacity = String(Math.max(0.15, 1 - progress * 0.85));
        }
    };

    const onEnd = () => {
        if (!tracking) return;
        const wasDragging = dragging;
        const releasedDy = currentDy;
        const releasedVy = velocityY;
        tracking = false;
        dragging = false;

        if (!wasDragging) return;

        const sheetHeight = Math.max(sidebar.offsetHeight || 0, 320);
        const dismissThreshold = Math.min(110, sheetHeight * 0.28);
        const shouldDismiss = releasedDy >= dismissThreshold || (releasedDy >= 56 && releasedVy > 0.55);

        resetSheetDragStyles(sidebar, overlay);
        if (shouldDismiss) {
            closeFn();
        }
    };

    sidebar.addEventListener(
        'touchstart',
        event => {
            if (event.touches.length !== 1) return;
            const touch = event.touches[0];
            onStart(touch.clientX, touch.clientY, event.target);
        },
        { passive: true }
    );

    sidebar.addEventListener(
        'touchmove',
        event => {
            if (!tracking || event.touches.length !== 1) return;
            const touch = event.touches[0];
            onMove(touch.clientX, touch.clientY, event);
        },
        { passive: false }
    );

    sidebar.addEventListener('touchend', onEnd, { passive: true });
    sidebar.addEventListener(
        'touchcancel',
        () => {
            if (!tracking) return;
            tracking = false;
            dragging = false;
            resetSheetDragStyles(sidebar, overlay);
        },
        { passive: true }
    );
}

window.openCart = function (opener) {
    CartState.dismissRecoveryToast();
    const cartSidebar = document.getElementById('cartSidebar');
    const cartOverlay = document.getElementById('cartOverlay');
    if (cartSidebar && cartOverlay) {
        if (document.getElementById('quickAddSheet')?.classList.contains('active')) {
            window.closeQuickAdd();
        }
        if (document.getElementById('wishlistSidebar')?.classList.contains('active')) {
            window.closeWishlist();
        }
        if (!cartSidebar.classList.contains('active')) {
            if (opener instanceof HTMLElement) {
                lastCartOpener = opener;
            } else if (document.activeElement instanceof HTMLElement) {
                lastCartOpener = document.activeElement;
            }
        }
        resetSheetDragStyles(cartSidebar, cartOverlay);
        CartState.renderCart(true);
        cartSidebar.setAttribute('aria-hidden', 'false');
        cartSidebar.classList.add('active');
        cartOverlay.classList.add('active');
        document.body.style.overflow = 'hidden';

        // Force visibility update synchronously so focus moves reliably into the dialog
        void cartSidebar.offsetWidth;
        const closeBtn = document.getElementById('cartClose');
        if (closeBtn && typeof closeBtn.focus === 'function') {
            closeBtn.focus({ preventScroll: true });
            setTimeout(() => {
                if (cartSidebar.classList.contains('active') && !cartSidebar.contains(document.activeElement)) {
                    closeBtn.focus({ preventScroll: true });
                }
            }, 25);
        }
    }
};

window.closeCart = function () {
    const cartSidebar = document.getElementById('cartSidebar');
    const cartOverlay = document.getElementById('cartOverlay');
    if (cartSidebar && cartOverlay) {
        const wasOpen = cartSidebar.classList.contains('active');
        resetSheetDragStyles(cartSidebar, cartOverlay);
        cartSidebar.classList.remove('active');
        cartOverlay.classList.remove('active');
        cartSidebar.setAttribute('aria-hidden', 'true');
        if (wasOpen) {
            if (!document.getElementById('wishlistSidebar')?.classList.contains('active')) {
                document.body.style.overflow = '';
            }
            if (lastCartOpener && lastCartOpener.isConnected && typeof lastCartOpener.focus === 'function') {
                lastCartOpener.focus({ preventScroll: true });
            }
            lastCartOpener = null;
        }
    }
};

window.openWishlist = function (opener) {
    CartState.dismissRecoveryToast();
    const wishlistSidebar = document.getElementById('wishlistSidebar');
    const wishlistOverlay = document.getElementById('wishlistOverlay');
    if (wishlistSidebar && wishlistOverlay) {
        if (document.getElementById('quickAddSheet')?.classList.contains('active')) {
            window.closeQuickAdd();
        }
        if (document.getElementById('cartSidebar')?.classList.contains('active')) {
            window.closeCart();
        }
        if (!wishlistSidebar.classList.contains('active')) {
            if (opener instanceof HTMLElement) {
                lastWishlistOpener = opener;
            } else if (document.activeElement instanceof HTMLElement) {
                lastWishlistOpener = document.activeElement;
            }
        }
        resetSheetDragStyles(wishlistSidebar, wishlistOverlay);
        wishlistSidebar.setAttribute('aria-hidden', 'false');
        wishlistSidebar.classList.add('active');
        wishlistOverlay.classList.add('active');
        document.body.style.overflow = 'hidden';

        void wishlistSidebar.offsetWidth;
        const closeBtn = document.getElementById('wishlistClose');
        if (closeBtn && typeof closeBtn.focus === 'function') {
            closeBtn.focus({ preventScroll: true });
            setTimeout(() => {
                if (wishlistSidebar.classList.contains('active') && !wishlistSidebar.contains(document.activeElement)) {
                    closeBtn.focus({ preventScroll: true });
                }
            }, 25);
        }

        void CartState.renderWishlist(true);
    }
};

window.closeWishlist = function () {
    const wishlistSidebar = document.getElementById('wishlistSidebar');
    const wishlistOverlay = document.getElementById('wishlistOverlay');
    if (wishlistSidebar && wishlistOverlay) {
        const wasOpen = wishlistSidebar.classList.contains('active');
        resetSheetDragStyles(wishlistSidebar, wishlistOverlay);
        wishlistSidebar.classList.remove('active');
        wishlistOverlay.classList.remove('active');
        wishlistSidebar.setAttribute('aria-hidden', 'true');
        if (wasOpen) {
            if (!document.getElementById('cartSidebar')?.classList.contains('active')) {
                document.body.style.overflow = '';
            }
            if (
                lastWishlistOpener &&
                lastWishlistOpener.isConnected &&
                typeof lastWishlistOpener.focus === 'function'
            ) {
                lastWishlistOpener.focus({ preventScroll: true });
            }
            lastWishlistOpener = null;
        }
    }
};

// ==========================================
// INITIALIZATION
// ==========================================
function bindOnce(element, key, eventName, handler) {
    if (!element || element.dataset[key] === 'true') return;
    element.dataset[key] = 'true';
    element.addEventListener(eventName, handler);
}

function initCartUI() {
    CartState.updateCartCount();
    CartState.updateWishlistCount();

    document.querySelectorAll('#cartBtn, .cart-btn').forEach(button => {
        bindOnce(button, 'cartOpenBound', 'click', event => {
            event.preventDefault();
            window.openCart(button);
        });
    });

    document.querySelectorAll('#wishlistBtn, .wishlist-btn').forEach(button => {
        bindOnce(button, 'wishlistOpenBound', 'click', event => {
            event.preventDefault();
            window.openWishlist(button);
        });
    });

    bindOnce(document.getElementById('cartClose'), 'cartCloseBound', 'click', window.closeCart);
    bindOnce(document.getElementById('cartOverlay'), 'cartOverlayBound', 'click', window.closeCart);
    bindSheetDrag(document.getElementById('cartSidebar'), document.getElementById('cartOverlay'), {
        handleSelector: '.cart-sheet-handle, .cart-header',
        itemsId: 'cartItems',
        closeFn: window.closeCart
    });
    bindOnce(document.getElementById('wishlistClose'), 'wishlistCloseBound', 'click', window.closeWishlist);
    bindOnce(document.getElementById('wishlistOverlay'), 'wishlistOverlayBound', 'click', window.closeWishlist);
    bindSheetDrag(document.getElementById('wishlistSidebar'), document.getElementById('wishlistOverlay'), {
        handleSelector: '.wishlist-sheet-handle, .wishlist-header',
        itemsId: 'wishlistItems',
        closeFn: window.closeWishlist
    });

    bindOnce(document.getElementById('cartSidebar'), 'cartActionsBound', 'click', event => {
        const control = event.target.closest('[data-cart-action]');
        if (!control) return;

        const index = Number.parseInt(control.dataset.index, 10);
        if (!Number.isInteger(index)) return;

        if (control.dataset.cartAction === 'decrease') void CartState.updateCartItemQuantity(index, -1);
        if (control.dataset.cartAction === 'increase') void CartState.updateCartItemQuantity(index, 1);
        if (control.dataset.cartAction === 'remove') CartState.removeFromCart(index);
    });

    bindOnce(document.getElementById('wishlistSidebar'), 'wishlistActionsBound', 'click', async event => {
        const control = event.target.closest('[data-wishlist-action]');
        if (!control) return;

        const index = Number.parseInt(control.dataset.wishlistIndex, 10);
        if (!Number.isInteger(index)) return;

        if (control.dataset.wishlistAction === 'remove') {
            CartState.removeFromWishlist(index);
            return;
        }

        if (control.dataset.wishlistAction === 'add') {
            if (control.disabled || control.dataset.loading === 'true') return;
            const prevLabel = control.textContent;
            control.dataset.loading = 'true';
            control.disabled = true;
            control.textContent = 'Adding…';

            const productId = control.dataset.productId || '';
            const added = await CartState.addToCart({
                id: productId,
                name: control.dataset.productName || '',
                price: Number(control.dataset.productPrice) || 0,
                image: control.dataset.productImage || '',
                color: control.dataset.productColor || '',
                size: control.dataset.productSize || '',
                quantity: 1
            });

            if (added) {
                const currentIdx = CartState.wishlist.indexOf(productId);
                if (currentIdx > -1) CartState.removeFromWishlist(currentIdx);
            } else {
                control.dataset.loading = 'false';
                control.disabled = false;
                control.textContent = prevLabel || 'Add to Cart';
            }
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    // Initialize UI
    initCartUI();

    // Initialize Professional features (Abandoned cart, Tab reminder)
    CartState.initProfessionalFeatures();

    // Keyboard shortcuts & dialog focus trap
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            window.closeQuickAdd();
            window.closeCart();
            window.closeWishlist();
            return;
        }
        if (e.key === 'Tab') {
            const quickAddSheet = document.getElementById('quickAddSheet');
            const cartSidebar = document.getElementById('cartSidebar');
            const wishlistSidebar = document.getElementById('wishlistSidebar');
            const activeDialog = quickAddSheet?.classList.contains('active')
                ? quickAddSheet
                : cartSidebar?.classList.contains('active')
                  ? cartSidebar
                  : wishlistSidebar?.classList.contains('active')
                    ? wishlistSidebar
                    : null;
            if (!activeDialog) return;
            const focusables = getFocusableElements(activeDialog);
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && (document.activeElement === first || !activeDialog.contains(document.activeElement))) {
                e.preventDefault();
                last.focus();
            } else if (
                !e.shiftKey &&
                (document.activeElement === last || !activeDialog.contains(document.activeElement))
            ) {
                e.preventDefault();
                first.focus();
            }
        }
    });

    // Clear stale open/scroll-lock state if restored from browser back-forward cache
    window.addEventListener('pageshow', event => {
        if (event.persisted) {
            window.closeQuickAdd();
            window.closeCart();
            window.closeWishlist();
        }
    });

    // Cross-tab synchronization
    window.addEventListener('storage', e => {
        if (e.key === 'cart') {
            CartState.cart = JSON.parse(e.newValue || '[]');
            CartState.updateCartCount();
            if (document.getElementById('cartSidebar')?.classList.contains('active')) {
                CartState.renderCart(false);
            }
        }
        if (e.key === 'wishlist') {
            CartState.wishlist = JSON.parse(e.newValue || '[]');
            CartState.updateWishlistCount();
            if (document.getElementById('wishlistSidebar')?.classList.contains('active')) {
                CartState.renderWishlist(false);
            }
        }
    });
});

// Re-initialize UI when shared components are loaded (for other pages)
window.addEventListener('componentsLoaded', initCartUI);
