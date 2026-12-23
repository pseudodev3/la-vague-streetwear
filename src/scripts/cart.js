/**
 * LA VAGUE - Shared Cart & Wishlist System
 * Works across all pages
 */

const { escapeHTML: cartEscapeHTML, safeURL: cartSafeURL } = window.BrowserSecurity;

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

const CartState = {
    cart: readStoredArray('cart'),
    wishlist: readStoredArray('wishlist'),

    saveCart() {
        localStorage.setItem('cart', JSON.stringify(this.cart));
        this.updateCartCount();
        if (document.getElementById('cartSidebar')?.classList.contains('active')) {
            this.renderCart(false);
        }
    },

    clearCart() {
        this.cart = [];
        localStorage.removeItem('cart');
        this.updateCartCount();
        if (document.getElementById('cartSidebar')?.classList.contains('active')) {
            this.renderCart(false);
        }
    },

    saveWishlist() {
        localStorage.setItem('wishlist', JSON.stringify(this.wishlist));
        this.updateWishlistCount();
        if (document.getElementById('wishlistSidebar')?.classList.contains('active')) {
            this.renderWishlist(false);
        }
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
    },

    async addToCart(item) {
        const existingItem = this.cart.find(i => i.id === item.id && i.color === item.color && i.size === item.size);

        const currentQty = existingItem ? existingItem.quantity : 0;
        const newTotalQty = currentQty + item.quantity;

        // Live inventory is authoritative. Never assume stock when the API is unavailable.
        try {
            const stock = await this.getAvailableStock(item.id, item.color, item.size);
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
     */
    async getAvailableStock(productId, color, size) {
        try {
            const response = await fetch(
                `/api/products/inventory/check/${productId}?color=${encodeURIComponent(color)}&size=${encodeURIComponent(size)}`
            );

            if (!response.ok) {
                console.warn(`[CART] Live stock unavailable for ${productId}: ${response.status}`);
                return 0;
            }

            const data = await response.json();
            const available = Number.parseInt(data.available, 10);
            return data.success && Number.isFinite(available) ? Math.max(0, available) : 0;
        } catch (error) {
            console.warn('[CART] Live stock check unavailable:', error);
            return 0;
        }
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
        this.cart.splice(index, 1);
        this.saveCart();
        // renderCart is called inside saveCart(false)
    },

    removeFromWishlist(index) {
        this.wishlist.splice(index, 1);
        this.saveWishlist();
        // renderWishlist is called inside saveWishlist(false)
    },

    async updateCartItemQuantity(index, delta) {
        const item = this.cart[index];
        if (!item) return;

        const newQty = item.quantity + delta;
        if (newQty < 1) {
            this.removeFromCart(index);
            return;
        }

        // Stock check
        try {
            const stock = await this.getAvailableStock(item.id, item.color, item.size);
            if (newQty > stock) {
                this.showToast(`Only ${stock} items available in stock`, 'error');
                return;
            }
        } catch (error) {
            console.error('[CART] Quantity stock check failed:', error);
            this.showToast('Unable to verify stock right now', 'error');
            return;
        }

        item.quantity = newQty;
        this.saveCart();
        // renderCart is called inside saveCart(false)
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

    async renderCart(isInitialLoad = true) {
        const cartItems = document.getElementById('cartItems');
        const cartSubtotal = document.getElementById('cartSubtotal');
        if (!cartItems) return;

        if (this.cart.length === 0) {
            cartItems.innerHTML = `
                <div class="cart-empty">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M6 6h15l-1.5 9h-12z"></path>
                        <circle cx="9" cy="20" r="1"></circle>
                        <circle cx="18" cy="20" r="1"></circle>
                        <path d="M6 6L5 3H2"></path>
                    </svg>
                    <p>Your cart is empty</p>
                    <a href="shop.html" class="btn btn-primary">Continue Shopping</a>
                </div>
            `;
            if (cartSubtotal) cartSubtotal.textContent = CurrencyConfig.formatPrice(0);

            const footer = document.getElementById('cartFooter');
            if (footer) footer.style.display = 'none';
            return;
        }

        const footer = document.getElementById('cartFooter');
        if (footer) footer.style.display = 'block';

        // Only show skeletons on first open, not when adjusting quantity
        if (isInitialLoad || cartItems.innerHTML.includes('cart-empty')) {
            cartItems.innerHTML = Array(this.cart.length)
                .fill(0)
                .map(
                    () => `
                <div class="wishlist-skeleton wishlist-item-fade">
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

        // Remove artificial delay if it's an update
        const waitTime = isInitialLoad ? 400 : 0;
        const minWait = new Promise(resolve => setTimeout(resolve, waitTime));

        // Batch fetch stock for all items
        const [cartWithStock] = await Promise.all([
            Promise.all(
                this.cart.map(async item => {
                    const stock = await this.getAvailableStock(item.id, item.color, item.size);
                    return { ...item, stock };
                })
            ),
            minWait
        ]);

        cartItems.innerHTML = cartWithStock
            .map((item, index) => {
                const isAtMaxStock = item.quantity >= item.stock;
                const validatedImg = cartSafeURL(item.image, { allowDataImage: true });
                const safeImage = cartEscapeHTML(
                    window.BrowserMedia?.optimizeImageURL(validatedImg, { width: 200 }) || validatedImg
                );
                const safeName = cartEscapeHTML(item.name);
                const safeColor = cartEscapeHTML(item.color);
                const safeSize = cartEscapeHTML(item.size);
                const quantity = Math.max(0, Number.parseInt(item.quantity, 10) || 0);

                return `
                <div class="cart-item ${isInitialLoad ? 'wishlist-item-fade' : ''}" style="animation-delay: ${index * 0.1}s">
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
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M18 6L6 18M6 6l12 12"></path>
                        </svg>
                    </button>
                </div>
            `;
            })
            .join('');

        const subtotal = this.cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
        if (cartSubtotal) cartSubtotal.textContent = CurrencyConfig.formatPrice(subtotal);
    },

    async renderWishlist(isInitialLoad = true) {
        const wishlistItems = document.getElementById('wishlistItems');
        if (!wishlistItems) return;

        if (this.wishlist.length === 0) {
            wishlistItems.innerHTML = `
                <div class="wishlist-empty">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                    </svg>
                    <p>Your wishlist is empty</p>
                    <a href="shop.html" class="btn btn-secondary">Continue Shopping</a>
                </div>
            `;
            return;
        }

        // Only show skeletons on first open
        if (isInitialLoad || wishlistItems.innerHTML.includes('wishlist-empty')) {
            wishlistItems.innerHTML = Array(this.wishlist.length)
                .fill(0)
                .map(
                    () => `
                <div class="wishlist-skeleton wishlist-item-fade">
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

        const waitTime = isInitialLoad ? 220 : 0;
        const minWait = new Promise(resolve => setTimeout(resolve, waitTime));
        let apiProducts = [];

        try {
            const response = await fetch('/api/products');
            if (!response.ok) throw new Error(`Products unavailable: ${response.status}`);
            const data = await response.json();
            apiProducts = Array.isArray(data.products) ? data.products : [];
        } catch (error) {
            console.warn('[WISHLIST] Live products unavailable:', error);
            wishlistItems.innerHTML =
                '<div class="wishlist-empty"><p>Wishlist is temporarily unavailable.</p><a href="/shop" class="btn btn-secondary">Back to shop</a></div>';
            return;
        }

        const [resolvedProducts] = await Promise.all([
            Promise.all(
                this.wishlist.map(async productId => {
                    const product = apiProducts.find(candidate => candidate.id === productId);
                    if (!product) return null;

                    let colors = product.colors;
                    let sizes = product.sizes;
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

                    const color = colors?.[0]?.name || colors?.[0] || 'Default';
                    const size = sizes?.[0] || 'OS';
                    const stock = await this.getAvailableStock(productId, color, size);
                    return { ...product, colors, sizes, color, size, stock };
                })
            ),
            minWait
        ]);

        const filteredProducts = resolvedProducts.filter(p => p);
        if (filteredProducts.length === 0) {
            this.wishlist = [];
            this.saveWishlist();
            return;
        }

        wishlistItems.innerHTML = filteredProducts
            .map((product, index) => {
                const isSoldOut = product.stock <= 0;
                const wishlistIndex = this.wishlist.indexOf(product.id);
                const rawImage = product.images?.[0]?.src || product.images?.[0] || '';
                const validatedWishImg = cartSafeURL(rawImage, { allowDataImage: true });
                const safeImage = cartEscapeHTML(
                    window.BrowserMedia?.optimizeImageURL(validatedWishImg, { width: 200 }) || validatedWishImg
                );
                const safeName = cartEscapeHTML(product.name);
                const safeCategory = cartEscapeHTML(product.category);
                const safeColor = cartEscapeHTML(product.color);
                const safeSize = cartEscapeHTML(product.size);
                const safeId = cartEscapeHTML(product.id);
                const safeSlug = encodeURIComponent(String(product.slug || product.id || ''));

                return `
                <div class="cart-item ${isInitialLoad ? 'wishlist-item-fade' : ''}" style="animation-delay: ${index * 0.1}s">
                    <a href="/product.html?slug=${safeSlug}" class="cart-item-image">
                        <img src="${safeImage}" alt="${safeName}" loading="lazy" decoding="async">
                    </a>
                    <div class="cart-item-details">
                        <h4 class="cart-item-name"><a href="/product.html?slug=${safeSlug}">${safeName}</a></h4>
                        <p class="cart-item-variant">${safeCategory}</p>
                        <span class="cart-item-price">${CurrencyConfig.formatPrice(Number(product.price) || 0)}</span>
                    </div>
                    <div class="cart-item-actions">
                        <button
                            type="button"
                            class="btn btn-primary btn-sm ${isSoldOut ? 'disabled' : ''}"
                            data-wishlist-action="add"
                            data-wishlist-index="${wishlistIndex}"
                            data-product-id="${safeId}"
                            data-product-name="${safeName}"
                            data-product-price="${Number(product.price) || 0}"
                            data-product-image="${safeImage}"
                            data-product-color="${safeColor}"
                            data-product-size="${safeSize}"
                            ${isSoldOut ? 'disabled' : ''}
                        >${isSoldOut ? 'Sold Out' : 'Add to Cart'}</button>
                        <button type="button" class="cart-item-remove" data-wishlist-action="remove" data-wishlist-index="${wishlistIndex}" aria-label="Remove from wishlist">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M18 6L6 18M6 6l12 12"></path>
                            </svg>
                        </button>
                    </div>
                </div>
            `;
            })
            .join('');
    },

    /**
     * Professional Abandoned Cart Feature
     * Notifies user if they return with items in cart
     */
    checkAbandonedCart() {
        if (this.cart.length === 0) return;

        const lastVisit = localStorage.getItem('lastVisit');
        const now = Date.now();
        localStorage.setItem('lastVisit', now);

        if (lastVisit && now - Number.parseInt(lastVisit, 10) > 60 * 60 * 1000) {
            setTimeout(() => {
                const toast = document.createElement('div');
                toast.className = 'recovery-toast';

                const content = document.createElement('div');
                content.className = 'recovery-content';
                const title = document.createElement('h5');
                title.textContent = 'WELCOME BACK';
                const copy = document.createElement('p');
                copy.textContent = `You have ${this.cart.length} items waiting in your cart.`;
                content.append(title, copy);

                const actions = document.createElement('div');
                actions.className = 'recovery-actions';
                const viewButton = document.createElement('button');
                viewButton.type = 'button';
                viewButton.className = 'btn btn-primary btn-sm';
                viewButton.textContent = 'VIEW CART';
                viewButton.addEventListener('click', () => {
                    window.openCart();
                    toast.remove();
                });
                const dismissButton = document.createElement('button');
                dismissButton.type = 'button';
                dismissButton.className = 'btn btn-secondary btn-sm';
                dismissButton.textContent = 'DISMISS';
                dismissButton.addEventListener('click', () => toast.remove());
                actions.append(viewButton, dismissButton);

                toast.append(content, actions);
                document.body.appendChild(toast);
                setTimeout(() => toast.remove(), 10000);
            }, 2000);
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
                document.title = 'LA VAGUE | Items in your bag';
            }
        });

        window.addEventListener('focus', () => {
            document.title = originalTitle;
        });
    }
};

window.CartState = CartState;

// ==========================================
// UI FUNCTIONS & MOBILE SHEET INTERACTION
// ==========================================
let lastCartOpener = null;

function isMobileCartSheet() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches;
}

function resetCartDragStyles(cartSidebar, cartOverlay) {
    if (cartSidebar) {
        cartSidebar.classList.remove('is-dragging');
        cartSidebar.style.transform = '';
    }
    if (cartOverlay) {
        cartOverlay.classList.remove('is-dragging');
        cartOverlay.style.opacity = '';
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

function bindCartSheetDrag(cartSidebar, cartOverlay) {
    if (!cartSidebar || cartSidebar.dataset.cartSheetDragBound === 'true') return;
    cartSidebar.dataset.cartSheetDragBound = 'true';

    let tracking = false;
    let dragging = false;
    let startY = 0;
    let startX = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let currentDy = 0;

    const canStartDrag = target => {
        if (!isMobileCartSheet() || !cartSidebar.classList.contains('active')) return false;
        if (!target || !(target instanceof Element)) return false;
        if (target.closest('button, a, input, select, textarea')) return false;
        if (target.closest('.cart-sheet-handle, .cart-header')) return true;
        const itemsEl = document.getElementById('cartItems');
        if (itemsEl && target.closest('#cartItems') && itemsEl.scrollTop <= 0) {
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
            cartSidebar.classList.add('is-dragging');
            cartOverlay?.classList.add('is-dragging');
        }

        if (event.cancelable) event.preventDefault();

        const now = performance.now();
        const dt = Math.max(1, now - lastTime);
        velocityY = (clientY - lastY) / dt;
        lastY = clientY;
        lastTime = now;

        currentDy = Math.max(0, dy);
        cartSidebar.style.transform = `translate3d(0, ${currentDy}px, 0)`;

        if (cartOverlay) {
            const sheetHeight = Math.max(cartSidebar.offsetHeight || 0, 320);
            const progress = Math.min(1, currentDy / sheetHeight);
            cartOverlay.style.opacity = String(Math.max(0.15, 1 - progress * 0.85));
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

        const sheetHeight = Math.max(cartSidebar.offsetHeight || 0, 320);
        const dismissThreshold = Math.min(110, sheetHeight * 0.28);
        const shouldDismiss = releasedDy >= dismissThreshold || (releasedDy >= 56 && releasedVy > 0.55);

        resetCartDragStyles(cartSidebar, cartOverlay);
        if (shouldDismiss) {
            window.closeCart();
        }
    };

    cartSidebar.addEventListener(
        'touchstart',
        event => {
            if (event.touches.length !== 1) return;
            const touch = event.touches[0];
            onStart(touch.clientX, touch.clientY, event.target);
        },
        { passive: true }
    );

    cartSidebar.addEventListener(
        'touchmove',
        event => {
            if (!tracking || event.touches.length !== 1) return;
            const touch = event.touches[0];
            onMove(touch.clientX, touch.clientY, event);
        },
        { passive: false }
    );

    cartSidebar.addEventListener('touchend', onEnd, { passive: true });
    cartSidebar.addEventListener(
        'touchcancel',
        () => {
            if (!tracking) return;
            tracking = false;
            dragging = false;
            resetCartDragStyles(cartSidebar, cartOverlay);
        },
        { passive: true }
    );
}

window.openCart = function (opener) {
    const cartSidebar = document.getElementById('cartSidebar');
    const cartOverlay = document.getElementById('cartOverlay');
    if (cartSidebar && cartOverlay) {
        if (!cartSidebar.classList.contains('active')) {
            if (opener instanceof HTMLElement) {
                lastCartOpener = opener;
            } else if (document.activeElement instanceof HTMLElement) {
                lastCartOpener = document.activeElement;
            }
        }
        resetCartDragStyles(cartSidebar, cartOverlay);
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

        // Render AFTER showing sidebar to ensure skeletons are seen during transition
        setTimeout(() => CartState.renderCart(), 50);
    }
};

window.closeCart = function () {
    const cartSidebar = document.getElementById('cartSidebar');
    const cartOverlay = document.getElementById('cartOverlay');
    if (cartSidebar && cartOverlay) {
        const wasOpen = cartSidebar.classList.contains('active');
        resetCartDragStyles(cartSidebar, cartOverlay);
        cartSidebar.classList.remove('active');
        cartOverlay.classList.remove('active');
        cartSidebar.setAttribute('aria-hidden', 'true');
        if (wasOpen) {
            document.body.style.overflow = '';
            if (lastCartOpener && lastCartOpener.isConnected && typeof lastCartOpener.focus === 'function') {
                lastCartOpener.focus({ preventScroll: true });
            }
            lastCartOpener = null;
        }
    }
};

window.openWishlist = function () {
    const wishlistSidebar = document.getElementById('wishlistSidebar');
    const wishlistOverlay = document.getElementById('wishlistOverlay');
    if (wishlistSidebar && wishlistOverlay) {
        wishlistSidebar.classList.add('active');
        wishlistOverlay.classList.add('active');
        document.body.style.overflow = 'hidden';
        // Render AFTER showing sidebar to ensure skeletons are seen during transition
        setTimeout(() => CartState.renderWishlist(), 50);
    }
};

window.closeWishlist = function () {
    const wishlistSidebar = document.getElementById('wishlistSidebar');
    const wishlistOverlay = document.getElementById('wishlistOverlay');
    if (wishlistSidebar && wishlistOverlay) {
        wishlistSidebar.classList.remove('active');
        wishlistOverlay.classList.remove('active');
        document.body.style.overflow = '';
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
            window.openWishlist();
        });
    });

    bindOnce(document.getElementById('cartClose'), 'cartCloseBound', 'click', window.closeCart);
    bindOnce(document.getElementById('cartOverlay'), 'cartOverlayBound', 'click', window.closeCart);
    bindCartSheetDrag(document.getElementById('cartSidebar'), document.getElementById('cartOverlay'));
    bindOnce(document.getElementById('wishlistClose'), 'wishlistCloseBound', 'click', window.closeWishlist);
    bindOnce(document.getElementById('wishlistOverlay'), 'wishlistOverlayBound', 'click', window.closeWishlist);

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
            const added = await CartState.addToCart({
                id: control.dataset.productId || '',
                name: control.dataset.productName || '',
                price: Number(control.dataset.productPrice) || 0,
                image: control.dataset.productImage || '',
                color: control.dataset.productColor || '',
                size: control.dataset.productSize || '',
                quantity: 1
            });
            if (added) CartState.removeFromWishlist(index);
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
            window.closeCart();
            window.closeWishlist();
            return;
        }
        if (e.key === 'Tab') {
            const cartSidebar = document.getElementById('cartSidebar');
            if (!cartSidebar?.classList.contains('active')) return;
            const focusables = getFocusableElements(cartSidebar);
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && (document.activeElement === first || !cartSidebar.contains(document.activeElement))) {
                e.preventDefault();
                last.focus();
            } else if (
                !e.shiftKey &&
                (document.activeElement === last || !cartSidebar.contains(document.activeElement))
            ) {
                e.preventDefault();
                first.focus();
            }
        }
    });

    // Clear stale open/scroll-lock state if restored from browser back-forward cache
    window.addEventListener('pageshow', event => {
        if (event.persisted) {
            window.closeCart();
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
