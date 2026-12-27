/**
 * LA VAGUE - Shared UI Components Loader
 * Centralizes Nav, Footer, and Sidebars to keep code DRY
 */

window.Components = {
    // Current templates based on index.html
    templates: {
        nav: `
        <div class="nav-container">
            <a href="/" class="nav-logo" aria-label="LA VAGUE home">
                <picture>
                    <source srcset="/assets/logo-wordmark.webp" type="image/webp">
                    <img src="/assets/logo-wordmark.png" alt="LA VAGUE" class="nav-logo-img" width="70" height="60" decoding="async">
                </picture>
            </a>
            <ul class="nav-links" id="navLinks">
                <li><a href="/shop" class="nav-link">Shop</a></li>
                <li><a href="/#collections" class="nav-link">Collections</a></li>
                <li><a href="/#lookbook" class="nav-link">Lookbook</a></li>
                <li><a href="/#about" class="nav-link">About</a></li>
                <li><a href="/contact" class="nav-link">Contact</a></li>
            </ul>
            <div class="nav-actions">
                <button class="nav-btn" id="searchBtn" aria-label="Search">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="11" cy="11" r="8"></circle>
                        <path d="m21 21-4.35-4.35"></path>
                    </svg>
                </button>
                <button class="nav-btn wishlist-btn" id="wishlistBtn" aria-label="Wishlist">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                    </svg>
                    <span class="wishlist-count" id="wishlistCount">0</span>
                </button>
                <button class="nav-btn cart-btn" id="cartBtn" aria-label="Cart">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M6 6h15l-1.5 9h-12z"></path>
                        <circle cx="9" cy="20" r="1"></circle>
                        <circle cx="18" cy="20" r="1"></circle>
                        <path d="M6 6L5 3H2"></path>
                    </svg>
                    <span class="cart-count" id="cartCount">0</span>
                </button>
                <button type="button" class="nav-btn nav-menu-btn" id="mobileMenuBtn" aria-label="Open navigation menu" aria-expanded="false" aria-controls="mobileNavDrawer">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                        <line x1="3" y1="7" x2="21" y2="7"></line>
                        <line x1="3" y1="12" x2="21" y2="12"></line>
                        <line x1="3" y1="17" x2="21" y2="17"></line>
                    </svg>
                </button>
            </div>
        </div>
        `,
        mobileNavDrawer: `
        <div class="mobile-nav-overlay" id="mobileNavOverlay"></div>
        <aside class="mobile-nav-drawer" id="mobileNavDrawer" role="dialog" aria-modal="true" aria-label="Site navigation" aria-hidden="true">
            <div class="mobile-nav-header">
                <h3 class="mobile-nav-title">Menu</h3>
                <button type="button" class="mobile-nav-close" id="mobileNavClose" aria-label="Close navigation menu">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            </div>
            <div class="mobile-nav-body">
                <button type="button" class="mobile-nav-search-trigger" id="mobileNavSearchBtn" aria-label="Search products">
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <circle cx="11" cy="11" r="8"></circle>
                        <path d="m21 21-4.35-4.35"></path>
                    </svg>
                    <span>Search products...</span>
                </button>
                <div class="mobile-nav-group">
                    <span class="mobile-nav-heading">Shop</span>
                    <ul class="mobile-nav-list">
                        <li><a href="/shop">Shop All</a></li>
                        <li><a href="/tracksuits">Tracksuits</a></li>
                        <li><a href="/tops">Tops</a></li>
                        <li><a href="/hoodies">Hoodies</a></li>
                        <li><a href="/bottoms">Bottoms</a></li>
                        <li><a href="/accessories">Accessories</a></li>
                    </ul>
                </div>
                <div class="mobile-nav-group">
                    <span class="mobile-nav-heading">Explore</span>
                    <ul class="mobile-nav-list">
                        <li><a href="/#lookbook">Lookbook</a></li>
                        <li><a href="/#about">About</a></li>
                        <li><a href="/size-guide">Size Guide</a></li>
                        <li><a href="/track-order">Track Order</a></li>
                        <li><a href="/faq">FAQ</a></li>
                        <li><a href="/contact">Contact</a></li>
                    </ul>
                </div>
            </div>
        </aside>
        `,
        footer: `
        <div class="container">
            <div class="footer-grid">
                <div class="footer-brand">
                    <picture>
                        <source srcset="/assets/logo-wordmark.webp" type="image/webp">
                        <img src="/assets/logo-wordmark.png" alt="LA VAGUE" class="footer-logo-img" width="60" height="51" loading="lazy" decoding="async">
                    </picture>
                    <p class="footer-tagline">Ride the wave. Timeless streetwear for the modern individual.</p>
                    <div class="social-links">
                        <a href="https://www.instagram.com/lavague_ng/" target="_blank" rel="noopener noreferrer" class="social-link" aria-label="Instagram">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect>
                                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path>
                                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line>
                            </svg>
                        </a>
                        <a href="https://www.tiktok.com/@Lavague.ng" target="_blank" rel="noopener noreferrer" class="social-link" aria-label="TikTok">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5"></path>
                            </svg>
                        </a>
                    </div>
                </div>
                <div class="footer-links">
                    <h4>Shop</h4>
                    <ul>
                        <li><a href="/shop">All Products</a></li>
                        <li><a href="/tracksuits">Tracksuits</a></li>
                        <li><a href="/hoodies">Hoodies</a></li>
                        <li><a href="/tops">Tops</a></li>
                        <li><a href="/bottoms">Bottoms</a></li>
                        <li><a href="/accessories">Accessories</a></li>
                    </ul>
                </div>
                <div class="footer-links">
                    <h4>Help</h4>
                    <ul>
                        <li><a href="/size-guide">Size Guide</a></li>
                        <li><a href="/track-order">Track Order</a></li>
                        <li><a href="/shipping">Shipping</a></li>
                        <li><a href="/returns">Returns</a></li>
                        <li><a href="/faq">FAQ</a></li>
                        <li><a href="/contact">Contact</a></li>
                    </ul>
                </div>
                <div class="footer-links">
                    <h4>Legal</h4>
                    <ul>
                        <li><a href="/privacy-policy">Privacy Policy</a></li>
                        <li><a href="/terms-of-service">Terms of Service</a></li>
                        <li><a href="/refund-policy">Refund Policy</a></li>
                    </ul>
                </div>
            </div>
            <div class="footer-bottom">
                <p>&copy; ${new Date().getFullYear()} LA VAGUE. All rights reserved.</p>
                <div class="payment-methods" aria-label="Accepted payment methods">
                    <span class="payment-icon payment-paystack" aria-label="Paystack">
                        <img src="/assets/payments/paystack.svg" alt="Paystack" loading="lazy" width="88" height="16">
                    </span>
                    <span class="payment-icon payment-verve" aria-label="Verve cards">VERVE</span>
                    <span class="payment-icon payment-visa" aria-label="Visa">
                        <img src="/assets/payments/visa.svg" alt="Visa" loading="lazy" width="55" height="18">
                    </span>
                    <span class="payment-icon payment-mastercard" aria-label="Mastercard">
                        <img src="/assets/payments/mastercard.svg" alt="Mastercard" loading="lazy" width="29" height="18">
                    </span>
                    <span class="payment-icon payment-opay" aria-label="OPay">
                        <img src="/assets/payments/opay.svg" alt="OPay" loading="lazy" width="43" height="20">
                    </span>
                    <span class="payment-icon payment-palmpay" aria-label="PalmPay">PalmPay</span>
                    <span class="payment-icon payment-channel" aria-label="Bank transfer">BANK TRANSFER</span>
                    <span class="payment-icon payment-channel" aria-label="USSD">USSD</span>
                </div>
            </div>
        </div>
        `,
        cartSidebar: `
        <div class="cart-sheet-handle" id="cartSheetHandle" aria-hidden="true">
            <span class="cart-sheet-grabber"></span>
        </div>
        <div class="cart-header">
            <div class="cart-header-title">
                <h3>Your Cart</h3>
                <span class="cart-header-count" id="cartSheetCount" aria-live="polite"></span>
            </div>
            <button type="button" class="cart-close" id="cartClose" aria-label="Close cart">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            </button>
        </div>
        <div class="cart-items" id="cartItems">
            <!-- Items loaded dynamically by cart.js -->
        </div>
        <div class="cart-footer" id="cartFooter">
            <div class="cart-subtotal">
                <span>Subtotal</span>
                <span id="cartSubtotal">₦0</span>
            </div>
            <a href="/checkout" class="btn btn-primary btn-full">Checkout</a>
            <p class="cart-note">Delivery fee calculated by location at checkout</p>
        </div>
        `,
        wishlistSidebar: `
        <div class="wishlist-sheet-handle" id="wishlistSheetHandle" aria-hidden="true">
            <span class="wishlist-sheet-grabber"></span>
        </div>
        <div class="wishlist-header">
            <div class="wishlist-header-title">
                <h3>Your Wishlist</h3>
                <span class="wishlist-header-count" id="wishlistSheetCount" aria-live="polite"></span>
            </div>
            <button type="button" class="wishlist-close" id="wishlistClose" aria-label="Close wishlist">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            </button>
        </div>
        <div class="wishlist-items" id="wishlistItems">
            <!-- Items loaded dynamically by cart.js -->
        </div>
        `,
        searchOverlay: `
        <div class="search-container">
            <button class="search-close" id="searchClose">×</button>
            <div class="search-input-wrapper">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="11" cy="11" r="8"></circle>
                    <path d="m21 21-4.35-4.35"></path>
                </svg>
                <input type="text" id="searchInput" placeholder="Search products..." autocomplete="off">
            </div>
            <div class="search-results" id="searchResults"></div>
        </div>
        `
    },

    /**
     * Injects the components into the DOM
     * Called automatically by utils.js
     */
    async init() {
        return new Promise(resolve => {
            const inject = () => {
                const nav = document.getElementById('nav');
                const footer = document.getElementById('contact') || document.querySelector('footer.footer');
                const cartSidebar = document.getElementById('cartSidebar');
                const wishlistSidebar = document.getElementById('wishlistSidebar');
                const searchOverlay = document.getElementById('searchOverlay');

                if (nav) {
                    nav.innerHTML = this.templates.nav;
                    if (!document.getElementById('mobileNavDrawer')) {
                        const drawerWrapper = document.createElement('div');
                        drawerWrapper.innerHTML = this.templates.mobileNavDrawer;
                        while (drawerWrapper.firstElementChild) {
                            document.body.appendChild(drawerWrapper.firstElementChild);
                        }
                    }

                    const menuBtn = document.getElementById('mobileMenuBtn');
                    const menuClose = document.getElementById('mobileNavClose');
                    const menuOverlay = document.getElementById('mobileNavOverlay');
                    const menuDrawer = document.getElementById('mobileNavDrawer');
                    const menuSearchBtn = document.getElementById('mobileNavSearchBtn');

                    const setMobileNavOpen = (isOpen, { restoreFocus = false } = {}) => {
                        if (!menuDrawer || !menuOverlay) return;
                        if (isOpen && typeof window.dismissRecoveryToast === 'function') {
                            window.dismissRecoveryToast();
                        }
                        menuDrawer.classList.toggle('active', isOpen);
                        menuOverlay.classList.toggle('active', isOpen);
                        menuDrawer.setAttribute('aria-hidden', String(!isOpen));
                        menuBtn?.setAttribute('aria-expanded', String(isOpen));
                        document.body.style.overflow = isOpen ? 'hidden' : '';
                        if (!isOpen && restoreFocus && menuBtn && typeof menuBtn.focus === 'function') {
                            menuBtn.focus({ preventScroll: true });
                        }
                    };

                    menuBtn?.addEventListener('click', () => {
                        const isOpen = menuDrawer?.classList.contains('active');
                        setMobileNavOpen(!isOpen);
                    });
                    menuClose?.addEventListener('click', () => setMobileNavOpen(false, { restoreFocus: true }));
                    menuOverlay?.addEventListener('click', () => setMobileNavOpen(false));
                    menuSearchBtn?.addEventListener('click', () => {
                        setMobileNavOpen(false);
                        document.getElementById('searchBtn')?.click();
                    });
                    menuDrawer?.querySelectorAll('a').forEach(link => {
                        link.addEventListener('click', () => setMobileNavOpen(false));
                    });
                    document.addEventListener('keydown', event => {
                        if (event.key === 'Escape' && menuDrawer?.classList.contains('active')) {
                            setMobileNavOpen(false, { restoreFocus: true });
                        }
                    });
                }
                if (footer) {
                    footer.innerHTML = this.templates.footer;
                    footer.querySelectorAll('.footer-links h4').forEach(heading => {
                        heading.setAttribute('role', 'button');
                        heading.setAttribute('tabindex', '0');
                        heading.setAttribute('aria-expanded', 'false');
                        const toggle = () => {
                            if (!window.matchMedia('(max-width: 640px)').matches) return;
                            const section = heading.closest('.footer-links');
                            if (!section) return;
                            const willOpen = !section.classList.contains('is-open');
                            footer.querySelectorAll('.footer-links.is-open').forEach(openSection => {
                                if (openSection !== section) {
                                    openSection.classList.remove('is-open');
                                    openSection.querySelector('h4')?.setAttribute('aria-expanded', 'false');
                                }
                            });
                            section.classList.toggle('is-open', willOpen);
                            heading.setAttribute('aria-expanded', String(willOpen));
                        };
                        heading.addEventListener('click', toggle);
                        heading.addEventListener('keydown', event => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                toggle();
                            }
                        });
                    });
                }
                if (cartSidebar) {
                    cartSidebar.setAttribute('role', 'dialog');
                    cartSidebar.setAttribute('aria-modal', 'true');
                    cartSidebar.setAttribute('aria-label', 'Shopping cart');
                    if (!cartSidebar.classList.contains('active')) {
                        cartSidebar.setAttribute('aria-hidden', 'true');
                    }
                    cartSidebar.innerHTML = this.templates.cartSidebar;
                }
                if (wishlistSidebar) {
                    wishlistSidebar.setAttribute('role', 'dialog');
                    wishlistSidebar.setAttribute('aria-modal', 'true');
                    wishlistSidebar.setAttribute('aria-label', 'Wishlist');
                    if (!wishlistSidebar.classList.contains('active')) {
                        wishlistSidebar.setAttribute('aria-hidden', 'true');
                    }
                    wishlistSidebar.innerHTML = this.templates.wishlistSidebar;
                }
                if (searchOverlay) searchOverlay.innerHTML = this.templates.searchOverlay;

                initPrelaunchGate();

                // Dispatch event to signal that DOM is now ready for JS listeners
                window.dispatchEvent(new CustomEvent('componentsLoaded'));
                resolve();
            };

            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', inject);
            } else {
                inject();
            }
        });
    }
};

async function initPrelaunchGate() {
    try {
        let data = null;
        if (window.GlobalSettings && typeof window.GlobalSettings.fetchSettingsData === 'function') {
            data = await window.GlobalSettings.fetchSettingsData();
        } else {
            const res = await fetch('/api/config/settings', { cache: 'no-store', credentials: 'include' });
            if (!res.ok) return;
            data = await res.json();
        }
        const gateConfig = data?.settings?.prelaunchGate;
        if (!gateConfig || !gateConfig.lockEnabled || gateConfig.unlocked) return;
        if (document.getElementById('prelaunchGate')) return;

        const targetMs = new Date(gateConfig.targetDate).getTime();
        if (!Number.isFinite(targetMs) || targetMs <= Date.now()) return;

        const gate = document.createElement('div');
        gate.id = 'prelaunchGate';
        gate.className = 'prelaunch-gate';
        gate.setAttribute('role', 'dialog');
        gate.setAttribute('aria-modal', 'true');
        gate.setAttribute('aria-labelledby', 'prelaunchGateTitle');

        const card = document.createElement('div');
        card.className = 'prelaunch-gate-card';

        const brand = document.createElement('div');
        brand.className = 'prelaunch-gate-brand';
        brand.textContent = 'LA VAGUE';

        const title = document.createElement('h1');
        title.id = 'prelaunchGateTitle';
        title.className = 'prelaunch-gate-title';
        title.textContent = gateConfig.title || 'WEBSITE LAUNCHES IN';

        const timer = document.createElement('div');
        timer.className = 'prelaunch-gate-timer';
        const units = ['Days', 'Hrs', 'Min', 'Sec'].map(label => {
            const unit = document.createElement('div');
            unit.className = 'prelaunch-gate-unit';
            const value = document.createElement('span');
            value.className = 'prelaunch-gate-value';
            value.textContent = '00';
            const caption = document.createElement('span');
            caption.className = 'prelaunch-gate-caption';
            caption.textContent = label;
            unit.appendChild(value);
            unit.appendChild(caption);
            timer.appendChild(unit);
            return value;
        });

        const copy = document.createElement('p');
        copy.className = 'prelaunch-gate-copy';
        copy.textContent = 'Enter the early-access password to preview the store before launch.';

        const form = document.createElement('form');
        form.className = 'prelaunch-gate-form';

        const label = document.createElement('label');
        label.className = 'prelaunch-gate-label';
        label.setAttribute('for', 'prelaunchPasswordInput');
        label.textContent = 'Early-access password';

        const input = document.createElement('input');
        input.id = 'prelaunchPasswordInput';
        input.type = 'password';
        input.className = 'prelaunch-gate-input';
        input.placeholder = 'Enter access password';
        input.required = true;
        input.autocomplete = 'current-password';

        const btn = document.createElement('button');
        btn.type = 'submit';
        btn.className = 'prelaunch-gate-btn';
        btn.textContent = 'Enter Store';

        const errEl = document.createElement('p');
        errEl.className = 'prelaunch-gate-error';
        errEl.setAttribute('role', 'alert');

        form.appendChild(label);
        form.appendChild(input);
        form.appendChild(btn);
        form.appendChild(errEl);

        card.appendChild(brand);
        card.appendChild(title);
        card.appendChild(timer);
        card.appendChild(copy);
        card.appendChild(form);
        gate.appendChild(card);

        document.body.classList.add('prelaunch-locked');
        document.body.appendChild(gate);

        let intervalId = null;
        const tick = () => {
            const diff = targetMs - Date.now();
            if (diff <= 0) {
                clearInterval(intervalId);
                document.body.classList.remove('prelaunch-locked');
                gate.remove();
                window.location.reload();
                return;
            }
            const total = Math.floor(diff / 1000);
            units[0].textContent = String(Math.floor(total / 86400)).padStart(2, '0');
            units[1].textContent = String(Math.floor((total % 86400) / 3600)).padStart(2, '0');
            units[2].textContent = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
            units[3].textContent = String(total % 60).padStart(2, '0');
        };
        tick();
        intervalId = setInterval(tick, 1000);

        form.addEventListener('submit', async e => {
            e.preventDefault();
            errEl.textContent = '';
            btn.disabled = true;
            try {
                let csrfToken = '';
                const csrfRes = await fetch('/api/csrf-token', { credentials: 'include' });
                if (csrfRes.ok) {
                    const csrfData = await csrfRes.json();
                    csrfToken = csrfData.csrfToken || '';
                }
                const unlockRes = await fetch('/api/config/prelaunch-unlock', {
                    method: 'POST',
                    credentials: 'include',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(csrfToken ? { 'x-csrf-token': csrfToken } : {})
                    },
                    body: JSON.stringify({ password: input.value })
                });
                const unlockData = await unlockRes.json().catch(() => ({}));
                if (!unlockRes.ok || !unlockData.success) {
                    errEl.textContent = unlockData.error || 'Invalid access password';
                    btn.disabled = false;
                    return;
                }
                clearInterval(intervalId);
                document.body.classList.remove('prelaunch-locked');
                gate.remove();
                window.location.reload();
            } catch {
                errEl.textContent = 'Unable to verify password. Please try again.';
                btn.disabled = false;
            }
        });
    } catch {
        // Keep storefront accessible if settings endpoint is unavailable
    }
}
