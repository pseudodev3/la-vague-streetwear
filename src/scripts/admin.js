/**
 * LA VAGUE - Professional Admin Dashboard
 * Security-hardened with XSS protection and audit logging
 */

// CSP-safe activation for non-blocking Google Fonts stylesheet
if (typeof document !== 'undefined') {
    document.querySelectorAll('link[data-async-stylesheet]').forEach(link => {
        if (link.media === 'all') return;
        const enable = () => {
            link.media = 'all';
        };
        if (link.sheet) {
            enable();
        } else {
            link.addEventListener('load', enable, { once: true });
            window.addEventListener('load', enable, { once: true });
        }
    });
}

// ==========================================
// CONFIG
// ==========================================
const API_URL = '/api';
let adminCSRFToken = null;

// Stored category ids never change (existing products keep working); only labels are friendly.
const ADMIN_CATEGORY_LABELS = {
    tracksuits: 'Tracksuits',
    hoodies: 'Hoodies',
    tees: 'Tops',
    bottoms: 'Bottoms',
    accessories: 'Accessories'
};

function categoryLabel(categoryId) {
    return ADMIN_CATEGORY_LABELS[categoryId] || categoryId || '';
}

function readCSRFCookie() {
    const match = document.cookie.match(/(?:^|;\s*)csrf_token=([a-f0-9]{64})/i);
    return match ? match[1] : null;
}

async function refreshAdminCSRFToken() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
        response = await fetch(`${API_URL}/csrf-token`, {
            credentials: 'include',
            signal: controller.signal
        });
    } catch (error) {
        if (error?.name === 'AbortError') {
            throw new Error('Security token request timed out. Please try again.');
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }

    if (!response.ok) {
        throw new Error('Unable to initialize admin security token');
    }

    const data = await response.json();
    adminCSRFToken = data.csrfToken;
    return adminCSRFToken;
}

async function adminFetch(url, options = {}, retryCSRF = true) {
    const method = (options.method || 'GET').toUpperCase();
    const timeoutMs = Number(options.timeoutMs) || 45000;
    const headers = { ...(options.headers || {}) };
    const fetchOptions = { ...options };
    delete fetchOptions.timeoutMs;

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const cookieToken = readCSRFCookie();
        if (cookieToken) {
            adminCSRFToken = cookieToken;
        } else if (!adminCSRFToken) {
            await refreshAdminCSRFToken();
        }
        headers['X-CSRF-Token'] = adminCSRFToken;
    }

    const executeFetch = async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetch(url, {
                ...fetchOptions,
                method,
                headers,
                credentials: 'include',
                signal: controller.signal
            });
        } catch (error) {
            if (error?.name === 'AbortError') {
                throw new Error('Request timed out. Please check your connection and try again.');
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    };

    let response = await executeFetch();

    // Sync rotated CSRF cookie after successful mutations
    const rotatedCookie = readCSRFCookie();
    if (rotatedCookie) adminCSRFToken = rotatedCookie;

    if (response.status === 403 && retryCSRF && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        try {
            const errorData = await response.clone().json();
            if (errorData.code === 'CSRF_INVALID' || errorData.code === 'CSRF_MISSING') {
                await refreshAdminCSRFToken();
                headers['X-CSRF-Token'] = adminCSRFToken;
                response = await executeFetch();
                const updatedCookie = readCSRFCookie();
                if (updatedCookie) adminCSRFToken = updatedCookie;
            }
        } catch {
            // Return the original response when it is not a CSRF failure.
        }
    }

    return response;
}

// ==========================================
// SECURITY UTILITIES
// ==========================================

/**
 * Escape HTML attributes
 * @param {string} str - String to escape
 * @returns {string} Escaped string safe for attributes
 */
function escapeAttr(str) {
    if (typeof str !== 'string') return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Create DOM element safely
 * @param {string} tag - HTML tag name
 * @param {Object} attrs - Attributes object
 * @param {string|Node} content - Text content or child node
 * @returns {HTMLElement} Created element
 */
function createElement(tag, attrs = {}, content = '') {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
        if (key === 'className') {
            el.className = value;
        } else if (key.startsWith('on') && typeof value === 'function') {
            el.addEventListener(key.slice(2).toLowerCase(), value);
        } else {
            el.setAttribute(key, escapeAttr(String(value)));
        }
    }
    if (content) {
        if (typeof content === 'string') {
            el.textContent = content;
        } else {
            el.appendChild(content);
        }
    }
    return el;
}

// ==========================================
// STATE
// ==========================================
const state = {
    currentSection: 'overview',
    ordersTab: 'paid',
    orders: [],
    products: [],
    inventory: [],
    stats: {},
    productForm: {
        images: [],
        colors: [],
        sizes: [],
        inventory: {}
    }
};

function isPaidOrderRecord(order) {
    const ps = String(order?.payment_status || order?.paymentStatus || 'pending').toLowerCase();
    return ps === 'paid' || ps === 'refunded';
}

function getPaymentBadgeMeta(paymentStatus) {
    const ps = String(paymentStatus || 'pending').toLowerCase();
    if (ps === 'paid') return { label: 'Paid', cls: 'paid' };
    if (ps === 'refunded') return { label: 'Refunded', cls: 'refunded' };
    if (ps === 'abandoned') return { label: 'Abandoned', cls: 'abandoned' };
    if (ps === 'failed') return { label: 'Failed', cls: 'failed' };
    return { label: 'Pending', cls: 'pending' };
}

// ==========================================
// DOM ELEMENTS
// ==========================================
const elements = {
    loginScreen: document.getElementById('loginScreen'),
    dashboard: document.getElementById('dashboard'),
    loginForm: document.getElementById('loginForm'),
    logoutBtn: document.getElementById('logoutBtn'),
    loadingOverlay: document.getElementById('loadingOverlay'),
    toastContainer: document.getElementById('toastContainer'),

    // Navigation
    navItems: document.querySelectorAll('.nav-item'),
    pageTitle: document.getElementById('pageTitle'),
    currentDate: document.getElementById('currentDate'),

    // Sections
    sections: document.querySelectorAll('.section'),

    // Stats
    statRevenue: document.getElementById('statRevenue'),
    statOrders: document.getElementById('statOrders'),
    statProducts: document.getElementById('statProducts'),
    statPending: document.getElementById('statPending'),
    ordersCount: document.getElementById('ordersCount'),
    lowStockCount: document.getElementById('lowStockCount'),

    // Tables
    recentOrdersTable: document.getElementById('recentOrdersTable'),
    lowStockTable: document.getElementById('lowStockTable'),
    ordersTable: document.getElementById('ordersTable'),
    productsTable: document.getElementById('productsTable'),
    inventoryTable: document.getElementById('inventoryTable'),

    // Filters
    orderSearch: document.getElementById('orderSearch'),
    orderFilter: document.getElementById('orderFilter'),
    unpaidOrderFilter: document.getElementById('unpaidOrderFilter'),
    paidOrdersTabCount: document.getElementById('paidOrdersTabCount'),
    unpaidOrdersTabCount: document.getElementById('unpaidOrdersTabCount'),
    unpaidOrdersHint: document.getElementById('unpaidOrdersHint'),
    productSearch: document.getElementById('productSearch'),
    inventoryFilter: document.getElementById('inventoryFilter'),

    // Modals
    orderModal: document.getElementById('orderModal'),
    orderModalTitle: document.getElementById('orderModalTitle'),
    orderModalBody: document.getElementById('orderModalBody'),
    productModal: document.getElementById('productModal'),
    productModalTitle: document.getElementById('productModalTitle'),
    productForm: document.getElementById('productForm'),
    inventoryModal: document.getElementById('inventoryModal'),

    // Product Form
    productId: document.getElementById('productId'),
    productName: document.getElementById('productName'),
    productCategory: document.getElementById('productCategory'),
    productPrice: document.getElementById('productPrice'),
    productComparePrice: document.getElementById('productComparePrice'),
    productBadge: document.getElementById('productBadge'),
    productDescription: document.getElementById('productDescription'),
    productFeatures: document.getElementById('productFeatures'),
    productTags: document.getElementById('productTags'),
    productImages: document.getElementById('productImages'),
    imageUploadZone: document.getElementById('imageUploadZone'),
    imagePreviewGrid: document.getElementById('imagePreviewGrid'),
    colorsContainer: document.getElementById('colorsContainer'),
    sizesContainer: document.getElementById('sizesContainer'),
    inventoryContainer: document.getElementById('inventoryContainer'),
    saveProductBtn: document.getElementById('saveProductBtn'),
    addProductBtn: document.getElementById('addProductBtn'),

    // Inventory Modal
    inventoryProductName: document.getElementById('inventoryProductName'),
    inventoryVariant: document.getElementById('inventoryVariant'),
    inventoryCurrentStock: document.getElementById('inventoryCurrentStock'),
    inventoryNewStock: document.getElementById('inventoryNewStock'),
    updateInventoryBtn: document.getElementById('updateInventoryBtn'),

    // Customers
    customersTable: document.getElementById('customersTable'),

    // Reviews
    reviewsTable: document.getElementById('reviewsTable')
};

// ==========================================
// AUTHENTICATION
// ==========================================
async function checkAuth() {
    try {
        const response = await fetch(`${API_URL}/admin/session`, {
            credentials: 'include'
        });

        if (response.ok) {
            const data = await response.json();
            if (data.success && data.authenticated) {
                updatePasswordStatusNotice(Boolean(data.customPasswordConfigured));
                showDashboard();
                loadAllData();
                return;
            }
        }
    } catch {
        // Treat an unavailable or invalid session as signed out.
    }

    showLogin();
}

async function handleLogin(e) {
    e.preventDefault();
    const password = document.getElementById('adminPassword').value;
    const btn = elements.loginForm.querySelector('button[type="submit"]');

    setLoading(btn, true);

    try {
        const response = await adminFetch(`${API_URL}/admin/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });

        const data = await response.json();

        if (data.success) {
            showDashboard();
            loadAllData();
            showToast('Welcome back!', 'success');
        } else {
            showToast(data.error || 'Invalid password', 'error');
        }
    } catch (error) {
        showToast('Login failed. Please try again.', 'error');
    } finally {
        setLoading(btn, false);
    }
}

async function handleLogout() {
    try {
        await adminFetch(`${API_URL}/admin/logout`, {
            method: 'POST'
        });
    } catch {
        // The local UI still signs out if the request cannot complete.
    } finally {
        adminCSRFToken = null;
        showLogin();
        showToast('Logged out successfully', 'success');
    }
}
function showLogin() {
    elements.loginScreen.style.display = 'flex';
    elements.dashboard.style.display = 'none';
    document.getElementById('adminPassword').value = '';
}

function showDashboard() {
    elements.loginScreen.style.display = 'none';
    elements.dashboard.style.display = 'block';
    elements.currentDate.textContent = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
}

// ==========================================
// NAVIGATION
// ==========================================
function formatNaira(amount) {
    const num = Number(amount) || 0;
    return `₦${num.toLocaleString()}`;
}

function syncMobileBottomNav(section) {
    const mobileTabs = document.querySelectorAll('#mobileBottomNav [data-mobile-section]');
    const moreBtn = document.getElementById('mobileMoreBtn');
    let matched = false;
    mobileTabs.forEach(tab => {
        const isActive = tab.dataset.mobileSection === section;
        tab.classList.toggle('active', isActive);
        if (isActive) matched = true;
    });
    if (moreBtn) {
        moreBtn.classList.toggle('active', !matched);
    }
}

function navigateTo(section) {
    state.currentSection = section;

    // Update nav
    elements.navItems.forEach(item => {
        item.classList.toggle('active', item.dataset.section === section);
    });
    syncMobileBottomNav(section);

    // Update sections
    elements.sections.forEach(sec => {
        sec.classList.toggle('active', sec.id === `${section}Section`);
    });

    // Update title
    const titles = {
        overview: 'Overview',
        orders: 'Orders',
        products: 'Products',
        inventory: 'Inventory',
        customers: 'Customers',
        reviews: 'Reviews',
        analytics: 'Analytics',
        settings: 'Settings'
    };
    elements.pageTitle.textContent = titles[section] || 'Dashboard';
    window.scrollTo({ top: 0, behavior: 'instant' });

    // Load section data
    if (section === 'orders') loadOrders();
    if (section === 'products') loadProducts();
    if (section === 'inventory') loadInventory();
    if (section === 'customers') loadCustomers();
    if (section === 'reviews') loadReviews();
    if (section === 'analytics') loadAnalytics();
    if (section === 'settings') loadSettings();
}

// ==========================================
// DATA LOADING
// ==========================================
async function loadAllData() {
    showLoading(true);

    try {
        await Promise.all([loadStats(), loadRecentOrders(), loadLowStock()]);
    } catch (error) {
        showToast('Error loading dashboard data', 'error');
    } finally {
        showLoading(false);
    }
}

function localDateTimeInput(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function updateAnnouncementRequirements() {
    const enabled = document.getElementById('settingAnnouncementEnabled')?.checked;
    document.getElementById('settingAnnouncementMessage').required = enabled;
    document.getElementById('settingAnnouncementEndsAt').required = enabled;
}

function updateFreeShippingRequirements() {
    const enabled = Boolean(document.getElementById('settingFreeShippingEnabled')?.checked);
    const thresholdEl = document.getElementById('settingFreeShipping');
    if (thresholdEl) thresholdEl.required = enabled;
}

function updatePasswordStatusNotice(customConfigured) {
    const statusEl = document.getElementById('adminPasswordStatus');
    if (!statusEl) return;
    if (customConfigured) {
        statusEl.textContent = 'Custom owner password is active. The initial setup password is disabled.';
        statusEl.style.color = 'var(--color-success, #16a34a)';
    } else {
        statusEl.textContent =
            'Action recommended: you are still using the initial setup password. Set your own password below to complete handover.';
        statusEl.style.color = 'var(--color-warning, #d97706)';
    }
}

async function loadSettings() {
    try {
        const data = await fetchAPI('/admin/settings');
        const settings = data.settings || {};

        const storeName = document.getElementById('settingStoreName');
        const supportEmail = document.getElementById('settingSupportEmail');
        const freeShipping = document.getElementById('settingFreeShipping');
        const shippingRates =
            settings.shippingRates && typeof settings.shippingRates === 'object' ? settings.shippingRates : {};
        const rateDefaults = {
            interstate: 5000,
            lagos_core_island: 3500,
            lagos_outer_island: 5000,
            lagos_central_mainland: 4500,
            lagos_outer_mainland: 6000,
            lagos_far_outskirts: 8000
        };
        const rateInputs = {
            interstate: document.getElementById('settingRateInterstate'),
            lagos_core_island: document.getElementById('settingRateLagosCoreIsland'),
            lagos_outer_island: document.getElementById('settingRateLagosOuterIsland'),
            lagos_central_mainland: document.getElementById('settingRateLagosCentralMainland'),
            lagos_outer_mainland: document.getElementById('settingRateLagosOuterMainland'),
            lagos_far_outskirts: document.getElementById('settingRateLagosFarOutskirts')
        };

        if (storeName) storeName.value = settings.storeName || 'LA VAGUE';
        if (supportEmail) supportEmail.value = settings.supportEmail || 'lavaguewears@gmail.com';
        const notifyNewOrderEl = document.getElementById('settingNewOrderEmail');
        const notifyLowStockEl = document.getElementById('settingLowStockEmail');
        if (notifyNewOrderEl) notifyNewOrderEl.checked = settings.notifyNewOrderEmail !== 'false';
        if (notifyLowStockEl) notifyLowStockEl.checked = settings.notifyLowStockEmail !== 'false';
        const freeShippingEnabledEl = document.getElementById('settingFreeShippingEnabled');
        const freeShippingStartsAtEl = document.getElementById('settingFreeShippingStartsAt');
        const freeShippingEndsAtEl = document.getElementById('settingFreeShippingEndsAt');
        if (freeShippingEnabledEl) {
            if (settings.freeShippingEnabled === 'false') {
                freeShippingEnabledEl.checked = false;
            } else if (settings.freeShippingEnabled === 'true') {
                freeShippingEnabledEl.checked = true;
            } else {
                freeShippingEnabledEl.checked =
                    settings.freeShippingThreshold !== '' && settings.freeShippingThreshold !== null;
            }
        }
        if (freeShipping) {
            freeShipping.value =
                settings.freeShippingThreshold !== undefined && settings.freeShippingThreshold !== null
                    ? String(settings.freeShippingThreshold)
                    : '150000';
        }
        if (freeShippingStartsAtEl) {
            freeShippingStartsAtEl.value = localDateTimeInput(settings.freeShippingStartsAt);
        }
        if (freeShippingEndsAtEl) {
            freeShippingEndsAtEl.value = localDateTimeInput(settings.freeShippingEndsAt);
        }
        Object.entries(rateInputs).forEach(([zoneKey, inputEl]) => {
            if (!inputEl) return;
            const val = shippingRates[zoneKey];
            inputEl.value =
                val !== undefined && val !== null && val !== '' ? String(val) : String(rateDefaults[zoneKey]);
        });
        document.getElementById('settingAnnouncementEnabled').checked = settings.announcementEnabled === 'true';
        document.getElementById('settingAnnouncementMessage').value = settings.announcementMessage || '';
        document.getElementById('settingAnnouncementStartsAt').value = localDateTimeInput(
            settings.announcementStartsAt
        );
        document.getElementById('settingAnnouncementEndsAt').value = localDateTimeInput(settings.announcementEndsAt);

        const countdownEnabled = document.getElementById('settingLaunchCountdownEnabled');
        const prelaunchLockEnabled = document.getElementById('settingPrelaunchLockEnabled');
        const prelaunchTitle = document.getElementById('settingPrelaunchTitle');
        const prelaunchTarget = document.getElementById('settingPrelaunchTarget');
        const countdownTitle = document.getElementById('settingLaunchCountdownTitle');
        const countdownTarget = document.getElementById('settingLaunchCountdownTarget');
        const prelaunchPasswordInput = document.getElementById('settingPrelaunchAccessPassword');
        const prelaunchPasswordHint = document.getElementById('prelaunchPasswordHint');
        if (countdownEnabled) countdownEnabled.checked = settings.launchCountdownEnabled !== 'false';
        if (prelaunchLockEnabled) prelaunchLockEnabled.checked = settings.prelaunchLockEnabled === 'true';
        if (prelaunchTitle) prelaunchTitle.value = settings.prelaunchTitle || 'WEBSITE LAUNCHES IN';
        if (prelaunchTarget)
            prelaunchTarget.value = localDateTimeInput(settings.prelaunchTarget || '2026-12-01T12:00:00+01:00');
        if (countdownTitle) countdownTitle.value = settings.launchCountdownTitle || 'DROP 001 LAUNCHES IN';
        if (countdownTarget)
            countdownTarget.value = localDateTimeInput(settings.launchCountdownTarget || '2026-12-01T12:00:00+01:00');
        if (prelaunchPasswordInput) prelaunchPasswordInput.value = '';
        if (prelaunchPasswordHint) {
            prelaunchPasswordHint.textContent =
                settings.prelaunchPasswordConfigured === 'true'
                    ? 'An early-access password is set. Leave blank to keep it, or enter a new one to replace it.'
                    : 'No early-access password set yet. Enter one before enabling the pre-launch lock.';
        }

        updateAnnouncementRequirements();
        updateFreeShippingRequirements();
    } catch (error) {
        console.error('Failed to load settings:', error);
        showToast('Failed to load settings', 'error');
    }
}

async function loadStats() {
    try {
        const [orderStats, productStats] = await Promise.all([
            fetchAPI('/admin/stats'),
            fetchAPI('/admin/products/stats')
        ]);

        // Handle both response structures
        const orderData = orderStats.stats || orderStats;
        const productData = productStats.stats || productStats;

        state.stats = {
            totalOrders: orderData.totalOrders || orderData.total_orders || 0,
            pendingOrders: orderData.pendingOrders || orderData.pending_orders || 0,
            totalRevenue: orderData.totalRevenue || orderData.total_revenue || 0,
            totalProducts: productData.totalProducts || productData.total_products || 0
        };

        elements.statRevenue.textContent = `₦${(state.stats.totalRevenue || 0).toLocaleString()}`;
        elements.statOrders.textContent = (state.stats.totalOrders || 0).toLocaleString();
        elements.statProducts.textContent = (state.stats.totalProducts || 0).toLocaleString();
        elements.statPending.textContent = (state.stats.pendingOrders || 0).toLocaleString();
        const pendingCount = Number(state.stats.pendingOrders) || 0;
        elements.ordersCount.textContent = String(pendingCount);
        elements.ordersCount.style.display = pendingCount > 0 ? 'inline-flex' : 'none';
        const mobileOrdersBadge = document.getElementById('mobileOrdersCount');
        if (mobileOrdersBadge) {
            mobileOrdersBadge.textContent = pendingCount > 99 ? '99+' : String(pendingCount);
            mobileOrdersBadge.hidden = pendingCount <= 0;
        }
    } catch (error) {}
}

async function loadRecentOrders() {
    try {
        const data = await fetchAPI('/admin/orders');
        state.orders = data.orders || [];

        const recent = state.orders.filter(isPaidOrderRecord).slice(0, 5);

        // Clear table
        elements.recentOrdersTable.innerHTML = '';

        if (recent.length === 0) {
            const tr = createElement(
                'tr',
                {},
                createElement('td', { colspan: 4, className: 'text-center' }, 'No paid orders yet')
            );
            elements.recentOrdersTable.appendChild(tr);
            return;
        }

        recent.forEach(order => {
            const tr = createElement('tr', {
                style: 'cursor: pointer;',
                onclick: () => viewOrder(order.id)
            });

            const tdId = createElement(
                'td',
                { 'data-label': 'Order', className: 'cell-primary' },
                createElement('strong', {}, order.id)
            );

            const tdCustomer = createElement(
                'td',
                { 'data-label': 'Customer' },
                order.customer_name || order.customerName || ''
            );

            const tdTotal = createElement(
                'td',
                { 'data-label': 'Total', className: 'cell-total' },
                formatNaira(order.total)
            );

            const status = order.order_status || order.status || 'pending';
            const tdStatus = createElement(
                'td',
                { 'data-label': 'Status', className: 'cell-status' },
                createElement('span', { className: `status-badge ${status}` }, status)
            );

            tr.appendChild(tdId);
            tr.appendChild(tdCustomer);
            tr.appendChild(tdTotal);
            tr.appendChild(tdStatus);
            elements.recentOrdersTable.appendChild(tr);
        });
    } catch (error) {
        elements.recentOrdersTable.innerHTML = '';
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 4, className: 'text-center' }, 'Error loading orders')
        );
        elements.recentOrdersTable.appendChild(tr);
    }
}

async function loadLowStock() {
    try {
        const data = await fetchAPI('/admin/inventory/low-stock?threshold=10');
        const lowStock = data.lowStock || [];

        elements.lowStockCount.textContent = lowStock.length;
        elements.lowStockCount.style.display = lowStock.length > 0 ? 'inline-flex' : 'none';
        const mobileLowStockBadge = document.getElementById('mobileLowStockCount');
        if (mobileLowStockBadge) {
            mobileLowStockBadge.textContent = lowStock.length > 99 ? '99+' : String(lowStock.length);
            mobileLowStockBadge.hidden = lowStock.length <= 0;
        }

        elements.lowStockTable.innerHTML = '';

        if (lowStock.length === 0) {
            const tr = createElement(
                'tr',
                {},
                createElement('td', { colspan: 3, className: 'text-center' }, 'No low stock items')
            );
            elements.lowStockTable.appendChild(tr);
            return;
        }

        lowStock.slice(0, 5).forEach(item => {
            const tr = createElement('tr');
            const tdProduct = createElement(
                'td',
                { 'data-label': 'Product', className: 'cell-primary' },
                item.productName
            );
            const tdVariant = createElement('td', { 'data-label': 'Variant' }, `${item.color} / ${item.size}`);
            const badgeClass = item.quantity <= 5 ? 'critical' : 'warning';
            const tdStock = createElement(
                'td',
                { 'data-label': 'Stock', className: 'cell-status' },
                createElement('span', { className: `stock-badge ${badgeClass}` }, String(item.quantity))
            );

            tr.appendChild(tdProduct);
            tr.appendChild(tdVariant);
            tr.appendChild(tdStock);
            elements.lowStockTable.appendChild(tr);
        });
    } catch (error) {
        // Silent error - don't expose to UI
    }
}

async function loadOrders() {
    showLoading(true);

    try {
        const data = await fetchAPI('/admin/orders');
        // Normalize order data to ensure consistent field access
        state.orders = (data.orders || []).map(order => {
            // Parse items if it's a string
            let items = order.items;
            if (typeof items === 'string') {
                try {
                    items = JSON.parse(items);
                } catch (e) {
                    items = [];
                }
            }

            // Parse shipping address if it's a string
            let shippingAddress = order.shipping_address;
            if (typeof shippingAddress === 'string') {
                try {
                    shippingAddress = JSON.parse(shippingAddress);
                } catch (e) {
                    shippingAddress = {};
                }
            }

            return {
                ...order,
                items: items || [],
                shipping_address: shippingAddress || {}
            };
        });
        renderOrdersTable(state.orders);
    } catch (error) {
        console.error('Error loading orders:', error);
        elements.ordersTable.innerHTML = '<tr><td colspan="9" class="text-center">Error loading orders</td></tr>';
    } finally {
        showLoading(false);
    }
}

function renderOrdersTable(orders) {
    const search = (elements.orderSearch?.value || '').toLowerCase();
    const isUnpaidTab = state.ordersTab === 'unpaid';

    const paidOrders = orders.filter(isPaidOrderRecord);
    const unpaidOrders = orders.filter(o => !isPaidOrderRecord(o));

    if (elements.paidOrdersTabCount) elements.paidOrdersTabCount.textContent = String(paidOrders.length);
    if (elements.unpaidOrdersTabCount) elements.unpaidOrdersTabCount.textContent = String(unpaidOrders.length);
    if (elements.orderFilter) elements.orderFilter.hidden = isUnpaidTab;
    if (elements.unpaidOrderFilter) elements.unpaidOrderFilter.hidden = !isUnpaidTab;
    if (elements.unpaidOrdersHint) elements.unpaidOrdersHint.hidden = !isUnpaidTab;

    document.querySelectorAll('[data-orders-tab]').forEach(btn => {
        const active = btn.dataset.ordersTab === state.ordersTab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    let filtered = isUnpaidTab ? unpaidOrders : paidOrders;

    if (isUnpaidTab) {
        const payFilter = elements.unpaidOrderFilter?.value || 'all';
        if (payFilter !== 'all') {
            filtered = filtered.filter(
                o => String(o.payment_status || o.paymentStatus || 'pending').toLowerCase() === payFilter
            );
        }
    } else {
        const filter = elements.orderFilter?.value || 'all';
        if (filter !== 'all') {
            filtered = filtered.filter(o => (o.order_status || o.status) === filter);
        }
    }

    if (search) {
        filtered = filtered.filter(
            o =>
                (o.id || '').toLowerCase().includes(search) ||
                (o.customer_name || o.customerName || '').toLowerCase().includes(search) ||
                (o.customer_email || o.email || '').toLowerCase().includes(search)
        );
    }

    elements.ordersTable.innerHTML = '';

    if (filtered.length === 0) {
        const emptyText = isUnpaidTab ? 'No unpaid checkout attempts' : 'No paid orders found';
        const tr = createElement('tr', {}, createElement('td', { colspan: 9, className: 'text-center' }, emptyText));
        elements.ordersTable.appendChild(tr);
        return;
    }

    filtered.forEach(order => {
        const items = order.items || [];
        const status = order.order_status || order.status || 'pending';
        const paymentStatus = order.payment_status || order.paymentStatus || 'pending';
        const paymentMethod = String(order.payment_method || order.paymentMethod || '').toLowerCase();
        const paymentBadge = getPaymentBadgeMeta(paymentStatus);

        const tr = createElement('tr');

        // Order ID
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Order ID', className: 'cell-primary' },
                createElement('strong', {}, order.id)
            )
        );

        // Customer name
        const customerName =
            order.customer_name || (order.firstName && order.lastName ? `${order.firstName} ${order.lastName}` : '');
        tr.appendChild(createElement('td', { 'data-label': 'Customer' }, customerName));

        // Email
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Email', className: 'cell-email' },
                order.customer_email || order.email || ''
            )
        );

        // Date
        tr.appendChild(createElement('td', { 'data-label': 'Date' }, formatDate(order.created_at || order.date)));

        // Items count
        tr.appendChild(
            createElement('td', { 'data-label': 'Items' }, `${items.length} ${items.length === 1 ? 'item' : 'items'}`)
        );

        // Total
        tr.appendChild(
            createElement('td', { 'data-label': 'Total', className: 'cell-total' }, formatNaira(order.total))
        );

        // Payment status badge
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Payment', className: 'cell-payment' },
                createElement('span', { className: `payment-badge ${paymentBadge.cls}` }, paymentBadge.label)
            )
        );

        // Status control (editable inline on Paid tab; read-only badge on Unpaid tab to prevent accidental fulfillment)
        if (isUnpaidTab) {
            tr.appendChild(
                createElement(
                    'td',
                    { 'data-label': 'Status', className: 'cell-status' },
                    createElement('span', { className: `status-badge ${status}` }, status)
                )
            );
        } else {
            const tdStatus = createElement('td', { 'data-label': 'Status', className: 'cell-status-control' });
            const select = createElement('select', {
                className: 'input input-sm status-select',
                id: `status-${order.id}`,
                style: 'min-width: 120px;'
            });
            const statuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
            statuses.forEach(s => {
                const option = createElement('option', { value: s }, s.charAt(0).toUpperCase() + s.slice(1));
                if (s === status) option.selected = true;
                select.appendChild(option);
            });
            tdStatus.appendChild(select);
            tr.appendChild(tdStatus);
        }

        // Actions
        const tdActions = createElement('td', { className: 'cell-actions' });
        const viewBtn = createElement(
            'button',
            {
                type: 'button',
                className: 'btn btn-sm btn-secondary',
                onclick: () => viewOrder(order.id)
            },
            'View'
        );
        tdActions.appendChild(viewBtn);

        if (isUnpaidTab) {
            if (paymentMethod === 'paystack') {
                const checkBtn = createElement(
                    'button',
                    {
                        type: 'button',
                        className: 'btn btn-sm btn-primary',
                        onclick: () => verifyOrderWithPaystack(order.id, checkBtn)
                    },
                    'Check Paystack'
                );
                tdActions.appendChild(checkBtn);
            }
        } else {
            const saveBtn = createElement(
                'button',
                {
                    type: 'button',
                    className: 'btn btn-sm btn-primary',
                    onclick: () => saveOrderStatus(order.id)
                },
                'Save Status'
            );
            tdActions.appendChild(saveBtn);
        }
        tr.appendChild(tdActions);

        elements.ordersTable.appendChild(tr);
    });
}

async function verifyOrderWithPaystack(orderId, triggerBtn = null, { reopenModal = false } = {}) {
    const prevText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = 'Checking...';
    }

    try {
        const result = await fetchAPI(`/admin/orders/${encodeURIComponent(orderId)}/verify-paystack`, {
            method: 'POST'
        });
        showToast(result.message || 'Paystack check complete', result.reconciled ? 'success' : 'info');
        await Promise.all([loadOrders(), loadStats(), loadRecentOrders()]);
        if (reopenModal) {
            await viewOrder(orderId);
        }
    } catch (error) {
        showToast(error.message || 'Could not verify with Paystack', 'error');
    } finally {
        if (triggerBtn && triggerBtn.isConnected) {
            triggerBtn.disabled = false;
            triggerBtn.textContent = prevText || 'Check Paystack';
        }
    }
}
window.verifyOrderWithPaystack = verifyOrderWithPaystack;

async function loadProducts() {
    showLoading(true);

    try {
        const data = await fetchAPI('/admin/products');
        state.products = data.products || [];
        renderProductsTable(state.products);
    } catch (error) {
        elements.productsTable.innerHTML = '<tr><td colspan="7" class="text-center">Error loading products</td></tr>';
    } finally {
        showLoading(false);
    }
}

function renderProductsTable(products) {
    const search = elements.productSearch.value.toLowerCase();

    let filtered = products;

    if (search) {
        filtered = filtered.filter(
            p =>
                (p.name || '').toLowerCase().includes(search) ||
                (p.category || '').toLowerCase().includes(search) ||
                categoryLabel(p.category).toLowerCase().includes(search)
        );
    }

    elements.productsTable.innerHTML = '';

    if (filtered.length === 0) {
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 7, className: 'text-center' }, 'No products found')
        );
        elements.productsTable.appendChild(tr);
        return;
    }

    filtered.forEach(product => {
        const variantCount = (product.colors?.length || 1) * (product.sizes?.length || 1);
        const imageUrl =
            product.images?.[0]?.src ||
            "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='50' height='50' viewBox='0 0 50 50'%3E%3Crect width='50' height='50' fill='%23f3f4f6'/%3E%3Ctext x='50%25' y='50%25' font-size='10' fill='%239ca3af' text-anchor='middle' dy='.3em'%3EImg%3C/text%3E%3C/svg%3E";

        const tr = createElement('tr');

        // Image
        const tdImage = createElement('td', { className: 'cell-thumb' });
        const img = createElement('img', {
            src: imageUrl,
            alt: '',
            className: 'product-thumb',
            loading: 'lazy',
            decoding: 'async'
        });
        tdImage.appendChild(img);
        tr.appendChild(tdImage);

        // Name
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Product', className: 'cell-primary' },
                createElement('strong', {}, product.name)
            )
        );

        // Category
        tr.appendChild(createElement('td', { 'data-label': 'Category' }, categoryLabel(product.category)));

        // Price
        tr.appendChild(
            createElement('td', { 'data-label': 'Price', className: 'cell-total' }, formatNaira(product.price))
        );

        // Variants
        tr.appendChild(createElement('td', { 'data-label': 'Variants' }, `${variantCount} variants`));

        // Status
        const badgeClass = product.badge ? 'active' : 'draft';
        const badgeText = product.badge || 'Active';
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Status', className: 'cell-status' },
                createElement('span', { className: `status-badge ${badgeClass}` }, badgeText)
            )
        );

        // Actions
        const tdActions = createElement('td', { className: 'cell-actions' });
        const editBtn = createElement(
            'button',
            {
                className: 'btn btn-sm btn-secondary',
                onclick: () => editProduct(product.id)
            },
            'Edit'
        );
        const deleteBtn = createElement(
            'button',
            {
                className: 'btn btn-sm btn-danger',
                onclick: () => deleteProduct(product.id)
            },
            'Delete'
        );
        tdActions.appendChild(editBtn);
        tdActions.appendChild(deleteBtn);
        tr.appendChild(tdActions);

        elements.productsTable.appendChild(tr);
    });
}

async function loadInventory() {
    showLoading(true);

    try {
        // Ask the inventory service for every variant so reserved/available values
        // match the same reservation rules used by checkout.
        const data = await fetchAPI('/admin/inventory/low-stock?threshold=2147483647');
        const inventoryList = (data.lowStock || []).map(item => ({
            productId: item.productId,
            productName: item.productName,
            color: item.color,
            size: item.size,
            variantKey: item.variantKey,
            total: Number(item.total ?? item.quantity ?? 0),
            reserved: Number(item.reserved || 0),
            available: Number(item.available ?? item.quantity ?? 0)
        }));

        state.inventory = inventoryList;
        renderInventoryTable(inventoryList);
    } catch (error) {
        elements.inventoryTable.innerHTML = '<tr><td colspan="6" class="text-center">Error loading inventory</td></tr>';
    } finally {
        showLoading(false);
    }
}

function renderInventoryTable(inventory) {
    const filter = elements.inventoryFilter.value;

    let filtered = inventory;

    if (filter === 'low') {
        filtered = filtered.filter(i => i.available <= 10);
    }

    elements.inventoryTable.innerHTML = '';

    if (filtered.length === 0) {
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 6, className: 'text-center' }, 'No inventory items')
        );
        elements.inventoryTable.appendChild(tr);
        return;
    }

    filtered.forEach(item => {
        const tr = createElement('tr');
        tr.appendChild(createElement('td', { 'data-label': 'Product', className: 'cell-primary' }, item.productName));
        tr.appendChild(createElement('td', { 'data-label': 'Variant' }, `${item.color} / ${item.size}`));
        tr.appendChild(createElement('td', { 'data-label': 'Total Stock' }, String(item.total)));
        tr.appendChild(createElement('td', { 'data-label': 'Reserved' }, String(item.reserved)));

        const badgeClass = item.available <= 5 ? 'critical' : item.available <= 10 ? 'warning' : 'good';
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Available', className: 'cell-status' },
                createElement('span', { className: `stock-badge ${badgeClass}` }, String(item.available))
            )
        );

        const tdActions = createElement('td', { className: 'cell-actions' });
        const editBtn = createElement(
            'button',
            {
                className: 'btn btn-sm btn-secondary',
                onclick: () => editInventory(item.productId, item.color, item.size, item.total)
            },
            'Edit Stock'
        );
        tdActions.appendChild(editBtn);
        tr.appendChild(tdActions);

        elements.inventoryTable.appendChild(tr);
    });
}

// ==========================================
// ORDER MANAGEMENT
// ==========================================
window.viewOrder = async function (orderId) {
    const order = state.orders.find(o => o.id === orderId);
    if (!order) {
        console.error('Order not found:', orderId);
        showToast('Order not found', 'error');
        return;
    }

    // Load order notes
    let notes = [];
    try {
        const notesData = await fetchAPI(`/admin/orders/${orderId}/notes`);
        notes = notesData.notes || [];
    } catch (e) {
        // Silent fail for notes
    }

    // Ensure items is an array
    let items = order.items || [];
    if (typeof items === 'string') {
        try {
            items = JSON.parse(items);
        } catch (e) {
            items = [];
        }
    }

    // Ensure shipping address is an object
    let shippingAddress = order.shipping_address || {};
    if (typeof shippingAddress === 'string') {
        try {
            shippingAddress = JSON.parse(shippingAddress);
        } catch (e) {
            shippingAddress = {};
        }
    }

    // Normalize field names - handle both snake_case and camelCase
    const normalizedOrder = {
        customer_name: order.customer_name || order.customerName || '',
        customer_email: order.customer_email || order.customerEmail || order.email || '',
        customer_phone: order.customer_phone || order.customerPhone || order.phone || '',
        subtotal: parseInt(order.subtotal) || 0,
        shipping_cost: parseInt(order.shipping_cost || order.shippingCost) || 0,
        discount: parseInt(order.discount) || 0,
        total: parseInt(order.total) || 0,
        payment_status: order.payment_status || order.paymentStatus || 'pending',
        payment_method: order.payment_method || order.paymentMethod || 'N/A',
        order_status: order.order_status || order.status || 'pending',
        shipping_address: shippingAddress,
        items: items
    };

    elements.orderModalTitle.textContent = `Order ${orderId}`;
    elements.orderModalBody.innerHTML = '';

    const container = createElement('div', { className: 'order-details' });

    // Quick Order Status Bar inside Modal (one-tap fulfillment on mobile)
    const statusSection = createElement('div', { className: 'order-section order-status-bar' });
    statusSection.appendChild(createElement('h4', {}, 'Order Status'));
    const statusRow = createElement('div', { className: 'order-status-controls' });
    const modalStatusSelect = createElement('select', {
        id: `modal-status-${orderId}`,
        className: 'input'
    });
    ['pending', 'processing', 'shipped', 'delivered', 'cancelled'].forEach(s => {
        const opt = createElement('option', { value: s }, s.charAt(0).toUpperCase() + s.slice(1));
        if (s === normalizedOrder.order_status) opt.selected = true;
        modalStatusSelect.appendChild(opt);
    });
    const modalSaveStatusBtn = createElement(
        'button',
        {
            type: 'button',
            className: 'btn btn-primary',
            onclick: async () => {
                const nextStatus = modalStatusSelect.value;
                try {
                    const res = await fetchAPI(`/admin/orders/${orderId}/status`, {
                        method: 'POST',
                        body: { status: nextStatus }
                    });
                    const suffix = res?.emailSkippedUnpaid ? ' (no email sent for unpaid order)' : '';
                    showToast(`Order ${orderId} updated to ${nextStatus}${suffix}`, 'success');
                    const rowSelect = document.getElementById(`status-${orderId}`);
                    if (rowSelect) rowSelect.value = nextStatus;
                    order.order_status = nextStatus;
                    renderOrdersTable(state.orders);
                    loadRecentOrders();
                    loadStats();
                } catch (error) {
                    showToast(`Failed to update order: ${error.message}`, 'error');
                }
            }
        },
        'Update Status'
    );
    statusRow.appendChild(modalStatusSelect);
    statusRow.appendChild(modalSaveStatusBtn);
    statusSection.appendChild(statusRow);
    if (!isPaidOrderRecord(normalizedOrder)) {
        statusSection.appendChild(
            createElement(
                'p',
                { className: 'order-unpaid-note' },
                'Payment has not been confirmed yet. Status updates here will not email the customer.'
            )
        );
    }
    container.appendChild(statusSection);

    // Customer Information
    const customerSection = createElement('div', { className: 'order-section' });
    customerSection.appendChild(createElement('h4', {}, 'Customer Information'));

    const customerName = normalizedOrder.customer_name || 'N/A';
    const customerEmail = normalizedOrder.customer_email || 'N/A';
    const customerPhone = normalizedOrder.customer_phone || 'N/A';

    // Name
    const nameP = createElement('p', {});
    nameP.appendChild(createElement('strong', {}, 'Name: '));
    nameP.appendChild(document.createTextNode(customerName));
    customerSection.appendChild(nameP);

    // Email
    const emailP = createElement('p', {});
    emailP.appendChild(createElement('strong', {}, 'Email: '));
    if (customerEmail && customerEmail !== 'N/A') {
        emailP.appendChild(createElement('a', { href: `mailto:${customerEmail}`, className: 'link' }, customerEmail));
    } else {
        emailP.appendChild(document.createTextNode('N/A'));
    }
    customerSection.appendChild(emailP);

    // Phone
    const phoneP = createElement('p', {});
    phoneP.appendChild(createElement('strong', {}, 'Phone: '));
    if (customerPhone && customerPhone !== 'N/A') {
        phoneP.appendChild(
            createElement('a', { href: `tel:${customerPhone.replace(/\s+/g, '')}`, className: 'link' }, customerPhone)
        );
    } else {
        phoneP.appendChild(document.createTextNode('N/A'));
    }
    customerSection.appendChild(phoneP);

    container.appendChild(customerSection);

    // Shipping Address
    const addressSection = createElement('div', { className: 'order-section' });
    addressSection.appendChild(createElement('h4', {}, 'Shipping Address'));

    const address = shippingAddress.address || order.address || 'N/A';
    const apartment = shippingAddress.apartment || order.apartment || '';
    const deliveryZoneLabel = shippingAddress.deliveryZoneLabel || '';
    const city = shippingAddress.city || order.city || '';
    const stateName = shippingAddress.state || order.state || '';
    const zip = shippingAddress.zip || order.zip || '';

    addressSection.appendChild(createElement('p', {}, address));
    if (apartment) {
        addressSection.appendChild(createElement('p', {}, apartment));
    }
    const cityStateZip = `${city}${city && stateName ? ', ' : ''}${stateName} ${zip}`.trim();
    if (cityStateZip) {
        addressSection.appendChild(createElement('p', {}, cityStateZip));
    }
    if (deliveryZoneLabel) {
        addressSection.appendChild(
            createElement('p', { className: 'order-zone-badge' }, `Delivery Zone: ${deliveryZoneLabel}`)
        );
    }
    container.appendChild(addressSection);

    // Items
    const itemsSection = createElement('div', { className: 'order-section' });
    itemsSection.appendChild(createElement('h4', {}, `Items (${items.length})`));

    if (items.length === 0) {
        itemsSection.appendChild(createElement('p', { className: 'text-muted' }, 'No items in this order'));
    } else {
        const itemsTable = createElement('table', { className: 'table table-sm table-compact' });
        const thead = createElement('thead');
        const headerRow = createElement('tr');
        ['Item', 'Variant', 'Qty', 'Price'].forEach(text => {
            headerRow.appendChild(createElement('th', {}, text));
        });
        thead.appendChild(headerRow);
        itemsTable.appendChild(thead);

        const tbody = createElement('tbody');
        items.forEach(item => {
            const tr = createElement('tr');
            tr.appendChild(createElement('td', {}, item.name || 'Unknown'));
            tr.appendChild(createElement('td', {}, `${item.color || 'N/A'} / ${item.size || 'N/A'}`));
            tr.appendChild(createElement('td', {}, String(item.quantity || 0)));
            tr.appendChild(createElement('td', {}, formatNaira(item.price)));
            tbody.appendChild(tr);
        });
        itemsTable.appendChild(tbody);
        itemsSection.appendChild(itemsTable);
    }
    container.appendChild(itemsSection);

    // Payment Summary
    const paymentSection = createElement('div', { className: 'order-section' });
    paymentSection.appendChild(createElement('h4', {}, 'Payment Summary'));

    const subtotal = normalizedOrder.subtotal;
    const shipping = normalizedOrder.shipping_cost;
    const discount = normalizedOrder.discount;
    const total = normalizedOrder.total;

    // Subtotal
    const subtotalP = createElement('p', {});
    subtotalP.appendChild(createElement('strong', {}, 'Subtotal: '));
    subtotalP.appendChild(document.createTextNode(`₦${subtotal.toLocaleString()}`));
    paymentSection.appendChild(subtotalP);

    // Shipping
    const shippingP = createElement('p', {});
    shippingP.appendChild(createElement('strong', {}, 'Shipping: '));
    shippingP.appendChild(document.createTextNode(`₦${shipping.toLocaleString()}`));
    paymentSection.appendChild(shippingP);

    // Discount
    if (discount > 0) {
        const discountP = createElement('p', {});
        discountP.appendChild(createElement('strong', {}, 'Discount: '));
        discountP.appendChild(document.createTextNode(`-₦${discount.toLocaleString()}`));
        paymentSection.appendChild(discountP);
    }

    // Total
    const totalP = createElement('p', { className: 'text-bold', style: 'font-size: 1.1rem; margin-top: 0.5rem;' });
    totalP.appendChild(createElement('strong', {}, 'Total: '));
    totalP.appendChild(document.createTextNode(`₦${total.toLocaleString()}`));
    paymentSection.appendChild(totalP);

    // Payment Status
    const paymentStatus = normalizedOrder.payment_status;
    const paymentMethod = normalizedOrder.payment_method;
    const paymentBadge = getPaymentBadgeMeta(paymentStatus);

    const statusP = createElement('p', { style: 'margin-top: 1rem; display: flex; align-items: center; gap: 0.5rem;' });
    statusP.appendChild(createElement('strong', {}, 'Payment Status:'));
    statusP.appendChild(createElement('span', { className: `payment-badge ${paymentBadge.cls}` }, paymentBadge.label));
    paymentSection.appendChild(statusP);

    const methodP = createElement('p', {});
    methodP.appendChild(createElement('strong', {}, 'Payment Method: '));
    methodP.appendChild(document.createTextNode(paymentMethod));
    paymentSection.appendChild(methodP);

    if (order.payment_reference) {
        const refP = createElement('p', {});
        refP.appendChild(createElement('strong', {}, 'Paystack Ref: '));
        refP.appendChild(document.createTextNode(order.payment_reference));
        paymentSection.appendChild(refP);
    }

    if (!isPaidOrderRecord(normalizedOrder) && String(paymentMethod).toLowerCase() === 'paystack') {
        const verifyBox = createElement('div', { className: 'order-paystack-verify-box' });
        const verifyHint = createElement(
            'p',
            { className: 'order-paystack-verify-hint' },
            'Check Paystack directly. If a bank transfer settled, this confirms payment and moves the order into Paid Orders.'
        );
        const verifyBtn = createElement(
            'button',
            {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                onclick: () => verifyOrderWithPaystack(orderId, verifyBtn, { reopenModal: true })
            },
            'Check Paystack Status'
        );
        verifyBox.appendChild(verifyHint);
        verifyBox.appendChild(verifyBtn);
        paymentSection.appendChild(verifyBox);
    }

    container.appendChild(paymentSection);

    // Order Notes
    const notesSection = createElement('div', { className: 'order-section' });
    notesSection.appendChild(createElement('h4', {}, 'Order Notes'));

    if (notes.length === 0) {
        notesSection.appendChild(createElement('p', { className: 'text-muted' }, 'No notes yet'));
    } else {
        notes.forEach(note => {
            const noteDiv = createElement('div', { className: 'order-note' });
            noteDiv.appendChild(createElement('p', { style: 'margin: 0;' }, note.note));
            const dateSmall = createElement('small', { className: 'text-muted' }, formatDate(note.created_at));
            noteDiv.appendChild(dateSmall);
            notesSection.appendChild(noteDiv);
        });
    }

    // Add note form
    const noteForm = createElement('div', { className: 'note-form', style: 'margin-top: 1rem;' });
    const noteTextarea = createElement('textarea', {
        id: 'newOrderNote',
        className: 'input',
        rows: 2,
        placeholder: 'Add a note...'
    });
    noteForm.appendChild(noteTextarea);

    const addNoteBtn = createElement(
        'button',
        {
            className: 'btn btn-secondary btn-sm',
            style: 'margin-top: 0.5rem;',
            onclick: async () => {
                const noteText = document.getElementById('newOrderNote').value.trim();
                if (!noteText) return;

                try {
                    await fetchAPI(`/admin/orders/${orderId}/notes`, {
                        method: 'POST',
                        body: { note: noteText, isInternal: true }
                    });
                    showToast('Note added', 'success');
                    viewOrder(orderId); // Refresh modal
                } catch (e) {
                    showToast('Failed to add note', 'error');
                }
            }
        },
        'Add Note'
    );
    noteForm.appendChild(addNoteBtn);
    notesSection.appendChild(noteForm);
    container.appendChild(notesSection);

    elements.orderModalBody.appendChild(container);
    elements.orderModal.style.display = 'flex';
};

window.closeOrderModal = function () {
    elements.orderModal.style.display = 'none';
};

window.saveOrderStatus = async function (orderId) {
    const statusSelect = document.getElementById(`status-${orderId}`);
    if (!statusSelect) return;

    const newStatus = statusSelect.value;

    try {
        const res = await fetchAPI(`/admin/orders/${orderId}/status`, {
            method: 'POST',
            body: { status: newStatus }
        });

        const suffix = res?.emailSkippedUnpaid ? ' (no email sent for unpaid order)' : '';
        showToast(`Order ${orderId} updated to ${newStatus}${suffix}`, 'success');
        await Promise.all([loadOrders(), loadStats(), loadRecentOrders()]);
    } catch (error) {
        showToast(`Failed to update order: ${error.message}`, 'error');
    }
};

// ==========================================
// PRODUCT MANAGEMENT
// ==========================================
window.editProduct = async function (productId) {
    const product = state.products.find(p => p.id === productId);
    if (!product) return;

    elements.productModalTitle.textContent = 'Edit Product';
    elements.productId.value = product.id;
    elements.productName.value = product.name || '';
    elements.productCategory.value = product.category || '';
    elements.productPrice.value = product.price || '';
    elements.productComparePrice.value = product.compareAtPrice || '';
    elements.productBadge.value = product.badge || '';
    elements.productDescription.value = product.description || '';
    elements.productFeatures.value = (product.features || []).join('\n');
    elements.productTags.value = (product.tags || []).join(', ');

    // Set up images
    state.productForm.images = product.images || [];
    renderImagePreviews();

    // Set up variants
    state.productForm.colors = product.colors || [];
    state.productForm.sizes = product.sizes || [];
    state.productForm.inventory = product.inventory || {};
    renderVariantInputs();

    elements.productModal.style.display = 'flex';
};

function openNewProductModal() {
    elements.productModalTitle.textContent = 'Add Product';
    elements.productForm.reset();
    elements.productId.value = '';
    setProductFormError('');

    state.productForm = {
        images: [],
        colors: [],
        sizes: [],
        inventory: {}
    };

    renderImagePreviews();
    renderVariantInputs();

    elements.productModal.style.display = 'flex';
}

elements.addProductBtn.addEventListener('click', openNewProductModal);
document.getElementById('mobileQuickAddBtn')?.addEventListener('click', openNewProductModal);

window.closeProductModal = function () {
    state.productForm.images.forEach(img => {
        if (img?.isObjectUrl && img.src) URL.revokeObjectURL(img.src);
    });
    setProductFormError('');
    elements.productModal.style.display = 'none';
};

async function optimizeImageForUpload(file) {
    if (!file || !(file instanceof File)) return file;
    // Skip GIFs (may be animated) or already-small allowed web images (< 450KB)
    const allowedDirect = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (file.type === 'image/gif' || (allowedDirect.includes(file.type) && file.size <= 450 * 1024)) {
        return file;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Could not decode image'));
            el.src = objectUrl;
        });

        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;
        ctx.drawImage(img, 0, 0, width, height);

        const requestedType = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
        const blob = await new Promise(resolve => canvas.toBlob(resolve, requestedType, 0.85));
        if (!blob) return file;

        const actualType = blob.type || requestedType;
        const extMap = { 'image/webp': '.webp', 'image/png': '.png', 'image/jpeg': '.jpg' };
        const targetExt = extMap[actualType] || '.jpg';
        const baseName = (file.name || 'product-image').replace(/\.[^.]+$/, '');
        return new File([blob], `${baseName}${targetExt}`, {
            type: actualType,
            lastModified: Date.now()
        });
    } catch {
        return file;
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

function setProductFormError(message) {
    const banner = document.getElementById('productFormError');
    if (!banner) return;
    if (!message) {
        banner.hidden = true;
        banner.textContent = '';
    } else {
        banner.hidden = false;
        banner.textContent = message;
    }
}

elements.saveProductBtn.addEventListener('click', async () => {
    setProductFormError('');
    const productId = elements.productId.value;
    const isEdit = !!productId;

    // Validate required fields
    if (!elements.productName.value.trim()) {
        setProductFormError('Product name is required.');
        showToast('Product name is required', 'error');
        return;
    }
    if (!elements.productCategory.value) {
        setProductFormError('Please select a product category.');
        showToast('Category is required', 'error');
        return;
    }

    // Parse and validate price
    const priceValue = elements.productPrice.value.replace(/[₦$,]/g, '').trim();
    const price = parseInt(priceValue, 10);
    if (!priceValue || isNaN(price) || price <= 0) {
        setProductFormError('Enter a valid price (numbers only).');
        showToast('Valid price is required (numbers only)', 'error');
        return;
    }

    // Parse compare at price if provided
    let compareAtPrice = null;
    if (elements.productComparePrice.value) {
        const compareValue = elements.productComparePrice.value.replace(/[₦$,]/g, '').trim();
        const compareParsed = parseInt(compareValue, 10);
        if (!isNaN(compareParsed) && compareParsed > 0) {
            compareAtPrice = compareParsed;
        }
    }

    // Filter keepImages to only include actual remote/static URLs (never data/blob URLs)
    const keepImages = state.productForm.images
        .map(img => (typeof img === 'string' ? img : img?.src))
        .filter(src => typeof src === 'string' && src && !src.startsWith('data:') && !src.startsWith('blob:'));

    const productData = {
        name: elements.productName.value.trim(),
        category: elements.productCategory.value,
        price: price,
        compareAtPrice: compareAtPrice,
        badge: elements.productBadge.value || null,
        description: elements.productDescription.value.trim(),
        features: elements.productFeatures.value.split('\n').filter(f => f.trim()),
        colors: state.productForm.colors,
        sizes: state.productForm.sizes,
        inventory: state.productForm.inventory,
        tags: elements.productTags.value
            .split(',')
            .map(t => t.trim())
            .filter(t => t),
        keepImages: keepImages
    };

    // Get new image files from state (handles dropped files + multiple selections)
    const newImageFiles = state.productForm.images.filter(img => img?.isNew && img?.file).map(img => img.file);

    setLoading(elements.saveProductBtn, true);

    try {
        const url = isEdit ? `/admin/products/${productId}` : '/admin/products';
        const method = isEdit ? 'PUT' : 'POST';

        // Compress oversized phone/product photos client-side before sending through proxy
        const optimizedFiles = await Promise.all(newImageFiles.map(file => optimizeImageForUpload(file)));

        // Ensure fresh CSRF token BEFORE sending multipart FormData so we never retry consumed streams
        await refreshAdminCSRFToken();

        // Create FormData for multipart upload
        const formData = new FormData();
        Object.keys(productData).forEach(key => {
            const val = productData[key];
            if (val === null || val === undefined) {
                formData.append(key, '');
            } else if (typeof val === 'object') {
                formData.append(key, JSON.stringify(val));
            } else {
                formData.append(key, String(val));
            }
        });

        optimizedFiles.forEach(file => {
            formData.append('images', file);
        });

        const response = await adminFetch(`${API_URL}${url}`, {
            method,
            body: formData,
            timeoutMs: 45000
        });

        let data;
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            data = await response.json();
        } else {
            const text = await response.text();
            throw new Error(`Server error (${response.status}): ${text.substring(0, 160)}`);
        }

        if (!response.ok) {
            throw new Error(data.error || data.message || `Server error (${response.status})`);
        }

        if (data.success) {
            try {
                sessionStorage.removeItem('lv_catalog_swr_v1');
            } catch {
                /* ignore */
            }
            setProductFormError('');
            showToast(isEdit ? 'Product updated!' : 'Product created!', 'success');
            closeProductModal();
            loadProducts();
            loadStats();
        } else {
            throw new Error(data.error || 'Failed to save product');
        }
    } catch (error) {
        console.error('Save product error:', error);
        const message = error.message || 'Failed to save product. Please try again.';
        setProductFormError(message);
        showToast(message, 'error');
    } finally {
        setLoading(elements.saveProductBtn, false);
    }
});

window.deleteProduct = async function (productId) {
    if (!confirm('Are you sure you want to delete this product? This cannot be undone.')) return;

    try {
        await fetchAPI(`/admin/products/${productId}`, { method: 'DELETE' });
        try {
            sessionStorage.removeItem('lv_catalog_swr_v1');
        } catch {
            /* ignore */
        }
        showToast('Product deleted', 'success');
        loadProducts();
        loadStats();
    } catch (error) {
        showToast('Failed to delete product', 'error');
    }
};

// ==========================================
// IMAGE UPLOAD
// ==========================================
elements.imageUploadZone.addEventListener('click', () => {
    elements.productImages.click();
});

elements.imageUploadZone.addEventListener('dragover', e => {
    e.preventDefault();
    elements.imageUploadZone.classList.add('dragover');
});

elements.imageUploadZone.addEventListener('dragleave', () => {
    elements.imageUploadZone.classList.remove('dragover');
});

elements.imageUploadZone.addEventListener('drop', e => {
    e.preventDefault();
    elements.imageUploadZone.classList.remove('dragover');

    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'));
    handleImageFiles(files);
});

elements.productImages.addEventListener('change', e => {
    handleImageFiles(Array.from(e.target.files || []));
    e.target.value = '';
});

function handleImageFiles(files) {
    if (!files.length) return;
    if (state.productForm.images.length + files.length > 5) {
        showToast('Maximum 5 images allowed', 'error');
        return;
    }

    files.forEach(file => {
        const previewUrl = URL.createObjectURL(file);
        state.productForm.images.push({
            src: previewUrl,
            file: file,
            isNew: true,
            isObjectUrl: true
        });
    });
    renderImagePreviews();
}

function renderImagePreviews() {
    elements.imagePreviewGrid.innerHTML = '';

    if (state.productForm.images.length === 0) {
        return;
    }

    state.productForm.images.forEach((img, index) => {
        const previewDiv = createElement('div', { className: 'image-preview' });
        const image = createElement('img', { src: img.src, alt: '' });
        const removeBtn = createElement(
            'button',
            {
                type: 'button',
                className: 'image-remove',
                onclick: () => removeImage(index)
            },
            '×'
        );

        previewDiv.appendChild(image);
        previewDiv.appendChild(removeBtn);
        elements.imagePreviewGrid.appendChild(previewDiv);
    });
}

window.removeImage = function (index) {
    const [removed] = state.productForm.images.splice(index, 1);
    if (removed?.isObjectUrl && removed.src) {
        URL.revokeObjectURL(removed.src);
    }
    renderImagePreviews();
};

// ==========================================
// VARIANT MANAGEMENT
// ==========================================
const ADMIN_NAMED_COLORS = {
    black: '#111111',
    'jet black': '#0a0a0a',
    'washed black': '#1f1f23',
    obsidian: '#111111',
    onyx: '#141416',
    white: '#f5f5f5',
    chalk: '#f0eee9',
    ivory: '#f4efe6',
    cream: '#ede6d6',
    ecru: '#e6dec8',
    bone: '#e7e2d5',
    'off white': '#f0ece2',
    'off-white': '#f0ece2',
    red: '#e3262e',
    crimson: '#c81e24',
    scarlet: '#dc2626',
    burgundy: '#6e1d2a',
    maroon: '#6b1d28',
    wine: '#6e1d2a',
    oxblood: '#5c1624',
    green: '#2d6a4f',
    'dark green': '#1b4332',
    forest: '#1f4d36',
    'forest green': '#1f4d36',
    'hunter green': '#1b4332',
    'kelly green': '#16a34a',
    'neon green': '#22c55e',
    olive: '#4b5320',
    'olive green': '#4b5320',
    army: '#4b5320',
    'army green': '#4b5320',
    sage: '#87987a',
    mint: '#74c69d',
    emerald: '#10b981',
    lime: '#84cc16',
    khaki: '#b8a98a',
    blue: '#2563eb',
    'dark blue': '#1e3a8a',
    navy: '#1e3a5f',
    'navy blue': '#1e3a5f',
    royal: '#1d4ed8',
    'royal blue': '#1d4ed8',
    cobalt: '#1d4ed8',
    sky: '#60a5fa',
    'sky blue': '#60a5fa',
    'light blue': '#60a5fa',
    'baby blue': '#93c5fd',
    denim: '#3b5998',
    slate: '#475569',
    indigo: '#4338ca',
    grey: '#6b7280',
    gray: '#6b7280',
    'light grey': '#d1d5db',
    'light gray': '#d1d5db',
    'dark grey': '#374151',
    'dark gray': '#374151',
    charcoal: '#374151',
    ash: '#9ca3af',
    silver: '#cbd5e1',
    heather: '#9ca3af',
    beige: '#d4c5a9',
    sand: '#c8b698',
    stone: '#a8a29e',
    taupe: '#8b7d6b',
    tan: '#c29b6c',
    camel: '#c19a6b',
    brown: '#5c4033',
    'dark brown': '#3e2723',
    chocolate: '#4a2c20',
    mocha: '#6f4e37',
    espresso: '#3b2314',
    coffee: '#6f4e37',
    orange: '#ea580c',
    'burnt orange': '#c2410c',
    rust: '#a44a2a',
    terracotta: '#c2593f',
    peach: '#fdba74',
    yellow: '#eab308',
    lemon: '#fde047',
    gold: '#ca8a04',
    mustard: '#ca8a04',
    purple: '#7c3aed',
    'dark purple': '#581c87',
    plum: '#581c87',
    violet: '#7c3aed',
    lilac: '#c4b5fd',
    lavender: '#c4b5fd',
    pink: '#ec4899',
    'hot pink': '#ec4899',
    'baby pink': '#f9a8d4',
    'light pink': '#f9a8d4',
    'pastel pink': '#fbcfe8',
    'dusty pink': '#d891a5',
    blush: '#f4acb7',
    magenta: '#db2777',
    fuchsia: '#d946ef',
    rose: '#f43f5e',
    coral: '#fb7185',
    teal: '#0d9488',
    cyan: '#06b6d4',
    turquoise: '#14b8a6'
};

function resolveAdminColorName(rawName) {
    const clean = String(rawName || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
    if (!clean) return null;
    const lookup = token => {
        if (!token) return null;
        if (ADMIN_NAMED_COLORS[token]) return ADMIN_NAMED_COLORS[token];
        const words = token.split(' ');
        if (words.length >= 2 && ADMIN_NAMED_COLORS[words[words.length - 1]]) {
            return ADMIN_NAMED_COLORS[words[words.length - 1]];
        }
        return null;
    };
    const parts = clean
        .split(/\s*(?:&|\/|\+|\band\b|\s-\s)\s*/i)
        .map(p => p.trim())
        .filter(Boolean);
    if (parts.length >= 2) {
        const n1 = lookup(parts[0]);
        const n2 = lookup(parts[1]);
        if (n1 && n2) return { primary: n1, secondary: n1.toLowerCase() !== n2.toLowerCase() ? n2 : '' };
    }
    const single = lookup(clean);
    return single ? { primary: single, secondary: '' } : null;
}

function getAdminSwatchBackground(color) {
    const isSafeHex = val => /^#[0-9a-f]{3,8}$/i.test(String(val || '').trim());
    const safeHex = (val, fallback = '#111111') => (isSafeHex(val) ? String(val).trim() : fallback);
    if (!color) return '#111111';

    // Prioritize color name so a named color like "Pink" matches even if the picker stayed black
    const resolved = resolveAdminColorName(color.name);
    if (resolved) {
        return resolved.secondary
            ? `linear-gradient(135deg, ${resolved.primary} 50%, ${resolved.secondary} 50%)`
            : resolved.primary;
    }

    const primary = String(color.value || '').trim();
    const secondary = String(color.secondaryValue || color.secondaryColor || '').trim();
    if (secondary) {
        const c1 = safeHex(primary);
        const c2 = safeHex(secondary);
        return c1.toLowerCase() !== c2.toLowerCase() ? `linear-gradient(135deg, ${c1} 50%, ${c2} 50%)` : c1;
    }

    return safeHex(primary);
}

function togglePresetColor(colorName, colorValue, secondaryValue = '') {
    const existingIdx = state.productForm.colors.findIndex(
        c => (c.name || '').toLowerCase() === colorName.toLowerCase()
    );
    if (existingIdx >= 0) {
        state.productForm.colors.splice(existingIdx, 1);
    } else {
        const entry = { name: colorName, value: colorValue || '#111111' };
        if (secondaryValue) entry.secondaryValue = secondaryValue;
        state.productForm.colors.push(entry);
    }
    renderVariantInputs();
}

function togglePresetSize(sizeValue) {
    const existingIdx = state.productForm.sizes.findIndex(
        s => String(s).toLowerCase() === String(sizeValue).toLowerCase()
    );
    if (existingIdx >= 0) {
        state.productForm.sizes.splice(existingIdx, 1);
    } else {
        state.productForm.sizes.push(sizeValue);
    }
    renderVariantInputs();
}

window.addColorInput = function () {
    const nameInput = document.getElementById('customColorName');
    const colorInput = document.getElementById('customColorValue');
    const colorInput2 = document.getElementById('customColorValue2');
    const twoToneToggle = document.getElementById('customColorTwoToneToggle');
    const colorName = (nameInput?.value || '').trim();
    if (!colorName) {
        nameInput?.focus();
        showToast('Enter a color name first', 'error');
        return;
    }
    const resolvedFromName = resolveAdminColorName(colorName);
    const colorValue = resolvedFromName?.primary || colorInput?.value || '#111111';
    const isTwoTone = twoToneToggle?.getAttribute('aria-pressed') === 'true';
    const resolvedSecondary = resolvedFromName?.secondary || (isTwoTone && colorInput2?.value ? colorInput2.value : '');
    const exists = state.productForm.colors.some(c => (c.name || '').toLowerCase() === colorName.toLowerCase());
    if (!exists) {
        const entry = { name: colorName, value: colorValue };
        if (resolvedSecondary) {
            entry.secondaryValue = resolvedSecondary;
        }
        state.productForm.colors.push(entry);
    }
    if (nameInput) nameInput.value = '';
    renderVariantInputs();
};

window.addSizeInput = function () {
    const sizeInput = document.getElementById('customSizeName');
    const size = (sizeInput?.value || '').trim().toUpperCase();
    if (!size) {
        sizeInput?.focus();
        showToast('Enter a size first', 'error');
        return;
    }
    const exists = state.productForm.sizes.some(s => String(s).toLowerCase() === size.toLowerCase());
    if (!exists) {
        state.productForm.sizes.push(size);
    }
    if (sizeInput) sizeInput.value = '';
    renderVariantInputs();
};

window.removeColor = function (index) {
    state.productForm.colors.splice(index, 1);
    renderVariantInputs();
};

window.removeSize = function (index) {
    state.productForm.sizes.splice(index, 1);
    renderVariantInputs();
};

function renderVariantInputs() {
    // Sync quick color preset toggle states
    document.querySelectorAll('#colorPresets [data-preset-color]').forEach(btn => {
        const active = state.productForm.colors.some(
            c => (c.name || '').toLowerCase() === btn.dataset.presetColor.toLowerCase()
        );
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', String(active));
    });

    // Sync quick size preset toggle states
    document.querySelectorAll('#sizePresets [data-preset-size]').forEach(btn => {
        const active = state.productForm.sizes.some(
            s => String(s).toLowerCase() === btn.dataset.presetSize.toLowerCase()
        );
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', String(active));
    });

    // Render colors
    elements.colorsContainer.innerHTML = '';
    state.productForm.colors.forEach((color, index) => {
        const chip = createElement('div', { className: 'variant-chip' });
        const dot = createElement('span', {
            className: 'color-dot',
            style: `background: ${escapeAttr(getAdminSwatchBackground(color))}`
        });
        const name = createElement('span', {}, color.name);
        const removeBtn = createElement(
            'button',
            {
                type: 'button',
                'aria-label': `Remove ${color.name}`,
                onclick: () => removeColor(index)
            },
            '×'
        );

        chip.appendChild(dot);
        chip.appendChild(name);
        chip.appendChild(removeBtn);
        elements.colorsContainer.appendChild(chip);
    });

    // Render sizes
    elements.sizesContainer.innerHTML = '';
    state.productForm.sizes.forEach((size, index) => {
        const chip = createElement('div', { className: 'variant-chip' });
        const sizeText = createElement('span', {}, size);
        const removeBtn = createElement(
            'button',
            {
                type: 'button',
                'aria-label': `Remove size ${size}`,
                onclick: () => removeSize(index)
            },
            '×'
        );

        chip.appendChild(sizeText);
        chip.appendChild(removeBtn);
        elements.sizesContainer.appendChild(chip);
    });

    // Render inventory grid
    renderInventoryGrid();
}

function renderInventoryGrid() {
    const colors =
        state.productForm.colors.length > 0 ? state.productForm.colors : [{ name: 'Default', value: '#ccc' }];
    const sizes = state.productForm.sizes.length > 0 ? state.productForm.sizes : ['OS'];

    elements.inventoryContainer.innerHTML = '';

    if (colors.length === 0 || sizes.length === 0) {
        elements.inventoryContainer.appendChild(
            createElement('p', { className: 'text-muted' }, 'Add colors and sizes to manage inventory')
        );
        return;
    }

    const table = createElement('table', { className: 'table table-sm table-compact' });
    const thead = createElement('thead');
    const headerRow = createElement('tr');
    headerRow.appendChild(createElement('th', {}, 'Variant'));
    headerRow.appendChild(createElement('th', {}, 'Stock'));
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = createElement('tbody');
    colors.forEach(color => {
        sizes.forEach(size => {
            const variantKey = `${color.name}-${size}`;
            const stock = state.productForm.inventory[variantKey] || 0;

            const tr = createElement('tr');

            const tdVariant = createElement('td');
            const colorDot = createElement('span', {
                className: 'color-dot',
                style: `background: ${escapeAttr(getAdminSwatchBackground(color))}`
            });
            tdVariant.appendChild(colorDot);
            tdVariant.appendChild(document.createTextNode(` ${color.name} / ${size}`));
            tr.appendChild(tdVariant);

            const tdStock = createElement('td');
            const input = createElement('input', {
                type: 'number',
                inputmode: 'numeric',
                min: 0,
                value: stock,
                className: 'input input-sm variant-stock-input'
            });
            input.addEventListener('change', e => updateInventoryValue(variantKey, e.target.value));
            tdStock.appendChild(input);
            tr.appendChild(tdStock);

            tbody.appendChild(tr);
        });
    });

    table.appendChild(tbody);
    elements.inventoryContainer.appendChild(table);
}

window.updateInventoryValue = function (variantKey, value) {
    state.productForm.inventory[variantKey] = parseInt(value) || 0;
};

// ==========================================
// INVENTORY MANAGEMENT
// ==========================================
let currentInventoryEdit = null;

window.editInventory = async function (productId, color, size, currentStock) {
    const product = state.products.find(p => p.id === productId);

    currentInventoryEdit = { productId, color, size };

    elements.inventoryProductName.textContent = product?.name || 'Unknown Product';
    elements.inventoryVariant.textContent = `${color} / ${size}`;
    elements.inventoryCurrentStock.textContent = currentStock;
    elements.inventoryNewStock.value = currentStock;

    elements.inventoryModal.style.display = 'flex';
};

window.closeInventoryModal = function () {
    elements.inventoryModal.style.display = 'none';
    currentInventoryEdit = null;
};

elements.updateInventoryBtn.addEventListener('click', async () => {
    if (!currentInventoryEdit) return;

    const newStock = parseInt(elements.inventoryNewStock.value);

    try {
        await fetchAPI(`/admin/inventory/${currentInventoryEdit.productId}`, {
            method: 'POST',
            body: {
                color: currentInventoryEdit.color,
                size: currentInventoryEdit.size,
                quantity: newStock
            }
        });

        showToast('Inventory updated!', 'success');
        closeInventoryModal();
        loadInventory();
    } catch (error) {
        showToast('Failed to update inventory: ' + error.message, 'error');
        console.error('Inventory update error:', error);
    }
});

// ==========================================
// UTILITIES
// ==========================================
async function fetchAPI(endpoint, options = {}) {
    const url = `${API_URL}${endpoint}`;
    const config = {
        ...options,
        headers: {
            ...options.headers
        }
    };

    if (config.body && typeof config.body === 'object' && !(config.body instanceof FormData)) {
        config.headers['Content-Type'] = 'application/json';
        config.body = JSON.stringify(config.body);
    }

    const response = await adminFetch(url, config);
    let data = {};
    try {
        data = await response.json();
    } catch {
        data = {};
    }

    if (!response.ok) {
        if (response.status === 401) {
            showLogin();
            throw new Error('Session expired. Please login again.');
        }
        const errorMsg = data.details
            ? `${data.error}: ${data.details.map(d => `${d.field} - ${d.message}`).join(', ')}`
            : data.error || 'Request failed';
        throw new Error(errorMsg);
    }

    return data;
}
function formatDate(dateString) {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;

    elements.toastContainer.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('show');
    }, 10);

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

function showLoading(show) {
    elements.loadingOverlay.style.display = show ? 'flex' : 'none';
}

function setLoading(btn, loading) {
    const text = btn.querySelector('.btn-text');
    const spinner = btn.querySelector('.btn-loading');

    if (text) text.style.display = loading ? 'none' : 'inline';
    if (spinner) spinner.style.display = loading ? 'inline' : 'none';
    btn.disabled = loading;
}

// ==========================================
// CUSTOMER MANAGEMENT
// ==========================================

let customersState = [];

async function loadCustomers() {
    showLoading(true);
    try {
        const data = await fetchAPI('/admin/customers');
        customersState = data.customers || [];
        renderCustomersTable(customersState);
    } catch (error) {
        elements.customersTable.innerHTML = '';
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 6, className: 'text-center' }, 'Error loading customers')
        );
        elements.customersTable.appendChild(tr);
    } finally {
        showLoading(false);
    }
}

function renderCustomersTable(customers) {
    const search = document.getElementById('customerSearch')?.value?.toLowerCase() || '';

    let filtered = customers;
    if (search) {
        filtered = customers.filter(
            c =>
                (c.customer_name || '').toLowerCase().includes(search) ||
                (c.customer_email || '').toLowerCase().includes(search)
        );
    }

    elements.customersTable.innerHTML = '';

    if (filtered.length === 0) {
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 6, className: 'text-center' }, 'No customers found')
        );
        elements.customersTable.appendChild(tr);
        return;
    }

    filtered.forEach(customer => {
        const tr = createElement('tr');

        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Customer', className: 'cell-primary' },
                customer.customer_name || 'N/A'
            )
        );
        tr.appendChild(
            createElement('td', { 'data-label': 'Email', className: 'cell-email' }, customer.customer_email)
        );
        tr.appendChild(createElement('td', { 'data-label': 'Orders' }, String(customer.order_count || 0)));
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Lifetime Value', className: 'cell-total' },
                `₦${Number(customer.lifetime_value || 0).toLocaleString()}`
            )
        );
        tr.appendChild(createElement('td', { 'data-label': 'Last Order' }, formatDate(customer.last_order_date)));

        const tdActions = createElement('td', { className: 'cell-actions' });
        const viewBtn = createElement(
            'button',
            {
                className: 'btn btn-sm btn-secondary',
                onclick: () => viewCustomer(customer.customer_email)
            },
            'View'
        );
        tdActions.appendChild(viewBtn);
        tr.appendChild(tdActions);

        elements.customersTable.appendChild(tr);
    });
}

window.viewCustomer = async function (email) {
    try {
        const data = await fetchAPI(`/admin/customers/${encodeURIComponent(email)}`);
        const customer = data.customer;

        // Create customer modal content
        elements.orderModalTitle.textContent = 'Customer Details';
        elements.orderModalBody.innerHTML = '';

        const container = createElement('div', { className: 'order-details' });

        // Customer info. Values must be appended as text nodes on the <p>
        // (createElement takes a single content arg and silently drops extras).
        const infoSection = createElement('div', { className: 'order-section' });
        infoSection.appendChild(createElement('h4', {}, customer.customer_name || 'Customer'));

        const emailP = createElement('p', {});
        emailP.appendChild(createElement('strong', {}, 'Email: '));
        emailP.appendChild(document.createTextNode(customer.customer_email || 'N/A'));
        infoSection.appendChild(emailP);

        const phoneP = createElement('p', {});
        phoneP.appendChild(createElement('strong', {}, 'Phone: '));
        phoneP.appendChild(document.createTextNode(customer.customer_phone || 'N/A'));
        infoSection.appendChild(phoneP);

        const ordersP = createElement('p', {});
        ordersP.appendChild(createElement('strong', {}, 'Total Orders: '));
        ordersP.appendChild(document.createTextNode(String(Number(customer.order_count) || 0)));
        infoSection.appendChild(ordersP);

        const ltvP = createElement('p', {});
        ltvP.appendChild(createElement('strong', {}, 'Lifetime Value: '));
        ltvP.appendChild(document.createTextNode(`₦${Number(customer.lifetime_value || 0).toLocaleString()}`));
        infoSection.appendChild(ltvP);

        const firstOrderP = createElement('p', {});
        firstOrderP.appendChild(createElement('strong', {}, 'First Order: '));
        firstOrderP.appendChild(document.createTextNode(formatDate(customer.first_order_date)));
        infoSection.appendChild(firstOrderP);

        const lastOrderP = createElement('p', {});
        lastOrderP.appendChild(createElement('strong', {}, 'Last Order: '));
        lastOrderP.appendChild(document.createTextNode(formatDate(customer.last_order_date)));
        infoSection.appendChild(lastOrderP);
        container.appendChild(infoSection);

        // Recent orders
        const ordersSection = createElement('div', { className: 'order-section' });
        ordersSection.appendChild(createElement('h4', {}, 'Recent Orders'));

        if (data.orders && data.orders.length > 0) {
            const table = createElement('table', { className: 'table table-sm' });
            const thead = createElement('thead');
            const headerRow = createElement('tr');
            ['Order ID', 'Date', 'Total', 'Payment', 'Status'].forEach(text => {
                headerRow.appendChild(createElement('th', {}, text));
            });
            thead.appendChild(headerRow);
            table.appendChild(thead);

            const tbody = createElement('tbody');
            data.orders.slice(0, 5).forEach(order => {
                const tr = createElement('tr');
                const badge = getPaymentBadgeMeta(order.payment_status || order.paymentStatus || 'pending');
                tr.appendChild(createElement('td', {}, order.id));
                tr.appendChild(createElement('td', {}, formatDate(order.created_at)));
                tr.appendChild(createElement('td', {}, `₦${Number(order.total || 0).toLocaleString()}`));
                tr.appendChild(
                    createElement(
                        'td',
                        {},
                        createElement('span', { className: `payment-badge ${badge.cls}` }, badge.label)
                    )
                );
                tr.appendChild(createElement('td', {}, order.order_status || 'pending'));
                tbody.appendChild(tr);
            });
            table.appendChild(tbody);
            ordersSection.appendChild(table);
        } else {
            ordersSection.appendChild(createElement('p', { className: 'text-muted' }, 'No orders'));
        }
        container.appendChild(ordersSection);

        elements.orderModalBody.appendChild(container);
        elements.orderModal.style.display = 'flex';
    } catch (error) {
        showToast('Failed to load customer details', 'error');
    }
};

// ==========================================
// REVIEW MANAGEMENT
// ==========================================

let reviewsState = [];

async function loadReviews() {
    showLoading(true);
    try {
        const data = await fetchAPI('/admin/reviews');
        reviewsState = data.reviews || [];
        renderReviewsTable(reviewsState);
        updatePendingReviewsCount();
    } catch (error) {
        elements.reviewsTable.innerHTML = '';
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 7, className: 'text-center' }, 'Error loading reviews')
        );
        elements.reviewsTable.appendChild(tr);
    } finally {
        showLoading(false);
    }
}

function renderReviewsTable(reviews) {
    const filter = document.getElementById('reviewFilter')?.value || 'pending';

    let filtered = reviews;
    if (filter !== 'all') {
        filtered = reviews.filter(r => r.status === filter);
    }

    elements.reviewsTable.innerHTML = '';

    if (filtered.length === 0) {
        const tr = createElement(
            'tr',
            {},
            createElement(
                'td',
                { colspan: 8, className: 'text-center' },
                filter === 'pending' ? 'No pending reviews' : 'No reviews found'
            )
        );
        elements.reviewsTable.appendChild(tr);
        return;
    }

    filtered.forEach(review => {
        const tr = createElement('tr');

        // Product
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Product', className: 'cell-primary' },
                review.product_name || review.productId
            )
        );

        // Customer
        tr.appendChild(
            createElement(
                'td',
                { 'data-label': 'Customer' },
                review.customer_name || review.customerName || 'Anonymous'
            )
        );

        // Rating
        const stars = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
        tr.appendChild(
            createElement('td', { 'data-label': 'Rating' }, createElement('span', { style: 'color: #f59e0b;' }, stars))
        );

        // Title
        tr.appendChild(createElement('td', { 'data-label': 'Title' }, review.title || '-'));

        // Date
        tr.appendChild(createElement('td', { 'data-label': 'Date' }, formatDate(review.created_at)));

        // Verified
        const verifiedToggle = createElement('input', {
            type: 'checkbox',
            checked: review.verified_purchase || review.verifiedPurchase,
            onchange: e => toggleReviewVerified(review.id, e.target.checked)
        });
        tr.appendChild(createElement('td', { 'data-label': 'Verified', className: 'text-center' }, verifiedToggle));

        // Status
        const statusBadge = createElement(
            'span',
            {
                className: `status-badge ${review.status}`
            },
            review.status
        );
        tr.appendChild(createElement('td', { 'data-label': 'Status', className: 'cell-status' }, statusBadge));

        // Actions
        const tdActions = createElement('td', { className: 'cell-actions' });

        if (review.status === 'pending') {
            const approveBtn = createElement(
                'button',
                {
                    className: 'btn btn-sm btn-success',
                    onclick: () => updateReviewStatus(review.id, 'approved')
                },
                'Approve'
            );
            const rejectBtn = createElement(
                'button',
                {
                    className: 'btn btn-sm btn-danger',
                    onclick: () => updateReviewStatus(review.id, 'rejected')
                },
                'Reject'
            );
            tdActions.appendChild(approveBtn);
            tdActions.appendChild(rejectBtn);
        } else {
            const deleteBtn = createElement(
                'button',
                {
                    className: 'btn btn-sm btn-danger',
                    onclick: () => deleteReview(review.id)
                },
                'Delete'
            );
            tdActions.appendChild(deleteBtn);
        }

        tr.appendChild(tdActions);
        elements.reviewsTable.appendChild(tr);
    });
}

async function toggleReviewVerified(reviewId, verified) {
    try {
        const data = await fetchAPI(`/admin/reviews/${reviewId}/verified`, {
            method: 'PUT',
            body: { verified }
        });
        showToast(data.message || 'Verified status updated', 'success');
    } catch (error) {
        console.error('[ADMIN] Toggle verified failed:', error);
        showToast(error.message, 'error');
        loadReviews();
    }
}
async function updateReviewStatus(reviewId, status) {
    try {
        await fetchAPI(`/admin/reviews/${reviewId}/status`, {
            method: 'PUT',
            body: { status }
        });
        showToast(`Review ${status}`, 'success');
        loadReviews();

        // Refresh dashboard stats to update review counts
        loadStats();
    } catch (error) {
        console.error(`Failed to ${status} review:`, error);
        showToast(`Failed to ${status} review: ${error.message || 'Unknown error'}`, 'error');
    }
}

async function deleteReview(reviewId) {
    if (!confirm('Are you sure you want to delete this review?')) return;

    try {
        await fetchAPI(`/admin/reviews/${reviewId}`, { method: 'DELETE' });
        showToast('Review deleted', 'success');
        loadReviews();
    } catch (error) {
        showToast('Failed to delete review', 'error');
    }
}

function updatePendingReviewsCount() {
    const pendingCount = reviewsState.filter(r => r.status === 'pending').length;
    const badge = document.getElementById('pendingReviewsCount');
    if (badge) {
        badge.textContent = pendingCount;
        badge.style.display = pendingCount > 0 ? 'inline-flex' : 'none';
    }
}

async function recalculateRatings() {
    const btn = document.getElementById('recalculateRatingsBtn');
    if (!btn || btn.disabled) return;

    const originalText = btn.textContent;
    btn.textContent = 'Recalculating...';
    btn.disabled = true;

    try {
        const data = await fetchAPI('/admin/reviews/recalculate-all', {
            method: 'POST'
        });
        showToast(data.message || 'Ratings recalculated successfully', 'success');
        loadReviews();
    } catch (error) {
        console.error('[ADMIN] Recalculate failed:', error);
        showToast(error.message || 'Error recalculating ratings', 'error');
    } finally {
        btn.textContent = originalText;
        btn.disabled = false;
    }
}
// ==========================================
// ANALYTICS
// ==========================================

let currentAnalyticsPeriod = 30;

async function loadAnalytics() {
    showLoading(true);
    try {
        const period = document.getElementById('analyticsPeriod')?.value || 30;
        currentAnalyticsPeriod = parseInt(period);

        // Load sales data
        const salesData = await fetchAPI(`/admin/analytics/sales?period=${period}`);
        const customerStats = await fetchAPI('/admin/analytics/customers');
        const topProducts = await fetchAPI('/admin/analytics/top-products?limit=10');

        // Calculate totals - ensure proper number parsing
        const totalRevenue = salesData.data.reduce((sum, day) => sum + (parseInt(day.revenue) || 0), 0);
        const totalOrders = salesData.data.reduce((sum, day) => sum + (parseInt(day.orders) || 0), 0);
        const aov = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

        // Update stats cards with proper formatting
        const revenueEl = document.getElementById('analyticsRevenue');
        const ordersEl = document.getElementById('analyticsOrders');

        if (revenueEl) {
            revenueEl.textContent = '₦' + totalRevenue.toLocaleString('en-US');
        }
        if (ordersEl) {
            ordersEl.textContent = totalOrders.toLocaleString('en-US');
        }

        const labelEl = document.querySelectorAll('#analyticsSection .stat-label');
        if (labelEl[0]) labelEl[0].textContent = `${period}-Day Revenue`;
        if (labelEl[1]) labelEl[1].textContent = `${period}-Day Orders`;

        const customersEl = document.getElementById('analyticsCustomers');
        const aovEl = document.getElementById('analyticsAOV');

        if (customersEl) {
            customersEl.textContent = (customerStats.stats?.total_customers || 0).toLocaleString('en-US');
        }
        if (aovEl) {
            aovEl.textContent = '₦' + aov.toLocaleString('en-US');
        }

        // Render sales chart (interactive and scrollable)
        renderSalesChart(salesData.data);

        // Render top products
        renderTopProducts(topProducts.products);
    } catch (error) {
        console.error('Analytics error:', error);
        showToast('Failed to load analytics', 'error');
    } finally {
        showLoading(false);
    }
}

// Add event listener for period change
document.getElementById('analyticsPeriod')?.addEventListener('change', loadAnalytics);

function renderTopProducts(products) {
    const tableBody = document.getElementById('topProductsTable');
    if (!tableBody) return;

    tableBody.innerHTML = '';

    if (!products || products.length === 0) {
        const tr = createElement(
            'tr',
            {},
            createElement('td', { colspan: 3, className: 'text-center text-muted' }, 'No product data available')
        );
        tableBody.appendChild(tr);
        return;
    }

    products.forEach(product => {
        const tr = createElement('tr');

        // Product name
        tr.appendChild(createElement('td', {}, createElement('strong', {}, product.name || 'Unknown Product')));

        // Quantity sold
        tr.appendChild(
            createElement('td', {}, createElement('span', { className: 'badge' }, String(product.totalQty || 0)))
        );

        // Revenue
        const revenue = product.totalRevenue || 0;
        tr.appendChild(createElement('td', {}, `₦${revenue.toLocaleString()}`));

        tableBody.appendChild(tr);
    });
}

function renderSalesChart(data) {
    const container = document.getElementById('salesChart');
    if (!container) return;

    container.innerHTML = '';
    // Professional styling for the scrollable container
    container.style.cssText =
        'height: 400px; padding: 0; position: relative; overflow-x: auto; background: #0a0a0a; border: 1px solid #2a2a2a; border-radius: 8px;';

    if (!data || data.length === 0) {
        container.innerHTML =
            '<div style="display: flex; align-items: center; justify-content: center; height: 100%;"><p style="color: #666;">No sales data available</p></div>';
        return;
    }

    // Process data
    const parsedData = data.map(d => ({
        date: d.date,
        revenue: parseInt(d.revenue) || 0,
        orders: parseInt(d.orders) || 0
    }));

    // Fill gaps
    const displayData = [];
    const now = new Date();
    const daysToDisplay = currentAnalyticsPeriod || 30;
    for (let i = daysToDisplay - 1; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const dateStr = d.toISOString().split('T')[0];
        const existing = parsedData.find(
            day => (day.date.includes('T') ? day.date.split('T')[0] : day.date) === dateStr
        );
        displayData.push(existing || { date: dateStr, revenue: 0, orders: 0 });
    }

    const maxRevenue = Math.max(...displayData.map(d => d.revenue), 1000);
    const chartHeight = 280; // Explicit height for the plot area

    // Width calculation
    const minBarWidth = 50;
    const innerWidth = Math.max(container.clientWidth - 2, displayData.length * minBarWidth + 100);

    const chartWrapper = createElement('div', {
        style: `width: ${innerWidth}px; min-height: 100%; display: flex; flex-direction: column; padding: 20px;`
    });

    // Header
    const header = createElement('div', {
        style: 'margin-bottom: 25px; border-bottom: 1px solid #2a2a2a; padding-bottom: 10px;'
    });
    header.innerHTML = `<h4 style="margin: 0; color: #fff; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 1px;">Sales Trend - Last ${daysToDisplay} Days</h4>`;
    chartWrapper.appendChild(header);

    // Main Display Area
    const mainArea = createElement('div', {
        style: 'display: flex; height: 300px; position: relative;'
    });

    // Y-Axis (Fixed on left if we weren't scrolling the whole thing, but here it scrolls with it)
    const yAxis = createElement('div', {
        style: 'width: 70px; display: flex; flex-direction: column; justify-content: space-between; border-right: 1px solid #2a2a2a; padding-right: 10px; margin-bottom: 45px;'
    });
    for (let i = 5; i >= 0; i--) {
        const val = (maxRevenue / 5) * i;
        let label = `₦${Math.round(val / 1000)}k`;
        if (val >= 1000000) label = `₦${(val / 1000000).toFixed(1)}M`;
        else if (val < 1000) label = `₦${val}`;
        yAxis.appendChild(createElement('span', { style: 'font-size: 10px; color: #666; text-align: right;' }, label));
    }
    mainArea.appendChild(yAxis);

    // Plot Area
    const plotArea = createElement('div', {
        style: 'flex: 1; position: relative; margin-bottom: 45px;'
    });

    // Grid
    const grid = createElement('div', {
        style: 'position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: space-between; pointer-events: none;'
    });
    for (let i = 0; i <= 5; i++) {
        grid.appendChild(createElement('div', { style: 'width: 100%; border-top: 1px solid #1a1a1a; height: 0;' }));
    }
    plotArea.appendChild(grid);

    // Bars Container
    const barsContainer = createElement('div', {
        style: 'position: absolute; inset: 0; display: flex; align-items: flex-end; justify-content: space-around; padding: 0 5px;'
    });

    displayData.forEach(day => {
        const barHeight = (day.revenue / maxRevenue) * 100;
        const barWrapper = createElement('div', {
            style: 'flex: 1; display: flex; flex-direction: column; align-items: center; position: relative; height: 100%; justify-content: flex-end; max-width: 50px;'
        });

        // The actual bar
        const bar = createElement('div', {
            style: `width: 70%; height: ${Math.max(barHeight, 2)}%; background: #dc2626; border-radius: 2px 2px 0 0; transition: background-color 150ms ease, box-shadow 150ms ease; cursor: pointer; z-index: 2;`,
            onmouseenter: e => {
                bar.style.background = '#ef4444';
                bar.style.boxShadow = '0 0 15px rgba(220, 38, 38, 0.5)';

                // Format date for tooltip
                const d = new Date(day.date);
                const fullDate = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
                showChartTooltip(
                    e,
                    `<strong>${fullDate}</strong><br>Revenue: ₦${day.revenue.toLocaleString()}<br>Orders: ${day.orders}`
                );
            },
            onmouseleave: () => {
                bar.style.background = '#dc2626';
                bar.style.boxShadow = 'none';
                hideChartTooltip();
            }
        });

        // Date label (Professional formatting)
        const d = new Date(day.date);
        const dayNum = d.getDate();
        const monthStr = d.toLocaleDateString('en-GB', { month: 'short' });
        const isFirstOfMonth = dayNum === 1;
        const isToday = day.date === new Date().toISOString().split('T')[0];

        const formattedLabel = isToday ? 'Today' : `${dayNum} ${monthStr}`;

        const label = createElement(
            'span',
            {
                style: `position: absolute; bottom: -35px; left: 50%; font-size: 10px; color: ${isToday || isFirstOfMonth ? '#fff' : '#888'}; white-space: nowrap; transform: rotate(45deg); transform-origin: top left; font-weight: ${isToday || isFirstOfMonth ? '600' : '400'};`
            },
            formattedLabel
        );

        barWrapper.appendChild(bar);
        barWrapper.appendChild(label);
        barsContainer.appendChild(barWrapper);
    });

    plotArea.appendChild(barsContainer);
    mainArea.appendChild(plotArea);
    chartWrapper.appendChild(mainArea);
    container.appendChild(chartWrapper);

    // Scroll to end
    setTimeout(() => {
        container.scrollLeft = container.scrollWidth;
    }, 100);
}

function showChartTooltip(e, html) {
    let tooltip = document.getElementById('chartTooltip');
    if (!tooltip) {
        tooltip = createElement('div', {
            id: 'chartTooltip',
            style: 'position: fixed; background: rgba(0,0,0,0.9); color: white; padding: 8px 12px; border-radius: 4px; font-size: 0.75rem; pointer-events: none; z-index: 10000; border: 1px solid var(--color-border);'
        });
        document.body.appendChild(tooltip);
    }
    tooltip.innerHTML = html;
    tooltip.style.display = 'block';
    tooltip.style.left = `${e.clientX + 10}px`;
    tooltip.style.top = `${e.clientY - 40}px`;
}

function hideChartTooltip() {
    const tooltip = document.getElementById('chartTooltip');
    if (tooltip) tooltip.style.display = 'none';
}

// ==========================================
// INITIALIZATION
// ==========================================

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    // Check if already logged in
    checkAuth();

    // Login form handler
    if (elements.loginForm) {
        elements.loginForm.addEventListener('submit', handleLogin);
    }

    // Logout button
    if (elements.logoutBtn) {
        elements.logoutBtn.addEventListener('click', handleLogout);
    }

    // Navigation
    elements.navItems.forEach(item => {
        item.addEventListener('click', e => {
            e.preventDefault();
            const section = item.dataset.section;
            if (section) {
                navigateTo(section);
                // Close mobile menu after navigation
                closeMobileMenu();
            }
        });
    });

    // Mobile menu toggle
    const mobileMenuToggle = document.getElementById('mobileMenuToggle');
    const sidebar = document.querySelector('.sidebar');
    const sidebarOverlay = document.getElementById('sidebarOverlay');

    function openMobileMenu() {
        sidebar?.classList.add('active');
        sidebarOverlay?.classList.add('active');
        document.body.style.overflow = 'hidden';
    }

    function closeMobileMenu() {
        sidebar?.classList.remove('active');
        sidebarOverlay?.classList.remove('active');
        document.body.style.overflow = '';
    }

    if (mobileMenuToggle) {
        mobileMenuToggle.addEventListener('click', () => {
            if (sidebar?.classList.contains('active')) {
                closeMobileMenu();
            } else {
                openMobileMenu();
            }
        });
    }

    if (sidebarOverlay) {
        sidebarOverlay.addEventListener('click', closeMobileMenu);
    }

    // Mobile bottom tab navigation
    document.querySelectorAll('#mobileBottomNav [data-mobile-section]').forEach(btn => {
        btn.addEventListener('click', () => {
            const section = btn.dataset.mobileSection;
            if (section) {
                navigateTo(section);
                closeMobileMenu();
            }
        });
    });
    document.getElementById('mobileMoreBtn')?.addEventListener('click', () => {
        if (sidebar?.classList.contains('active')) {
            closeMobileMenu();
        } else {
            openMobileMenu();
        }
    });

    // Close mobile menu on window resize if moving to desktop
    window.addEventListener('resize', () => {
        if (window.innerWidth > 1024) {
            closeMobileMenu();
        }
    });

    // Set current date
    if (elements.currentDate) {
        elements.currentDate.textContent = new Date().toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
    }

    // Search and filter listeners
    if (elements.orderSearch) {
        elements.orderSearch.addEventListener('input', () => renderOrdersTable(state.orders));
    }
    if (elements.orderFilter) {
        elements.orderFilter.addEventListener('change', () => renderOrdersTable(state.orders));
    }
    if (elements.unpaidOrderFilter) {
        elements.unpaidOrderFilter.addEventListener('change', () => renderOrdersTable(state.orders));
    }
    document.querySelectorAll('[data-orders-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextTab = btn.dataset.ordersTab === 'unpaid' ? 'unpaid' : 'paid';
            if (state.ordersTab === nextTab) return;
            state.ordersTab = nextTab;
            renderOrdersTable(state.orders);
        });
    });
    if (elements.productSearch) {
        elements.productSearch.addEventListener('input', () => renderProductsTable(state.products));
    }
    if (elements.inventoryFilter) {
        elements.inventoryFilter.addEventListener('change', () => renderInventoryTable(state.inventory));
    }

    // Customer search
    const customerSearch = document.getElementById('customerSearch');
    if (customerSearch) {
        customerSearch.addEventListener('input', () => renderCustomersTable(customersState));
    }

    // Modal listeners
    document.getElementById('closeOrderModalBtn')?.addEventListener('click', window.closeOrderModal);
    document.getElementById('closeProductModalBtn')?.addEventListener('click', window.closeProductModal);
    document.getElementById('cancelProductBtn')?.addEventListener('click', window.closeProductModal);
    document.getElementById('closeInventoryModalBtn')?.addEventListener('click', window.closeInventoryModal);
    document.getElementById('cancelInventoryBtn')?.addEventListener('click', window.closeInventoryModal);

    // Variant buttons & one-tap presets
    document.getElementById('addColorBtn')?.addEventListener('click', window.addColorInput);
    document.getElementById('addSizeBtn')?.addEventListener('click', window.addSizeInput);
    const customColorNameEl = document.getElementById('customColorName');
    customColorNameEl?.addEventListener('input', e => {
        const resolved = resolveAdminColorName(e.target.value);
        if (!resolved) return;
        const picker1 = document.getElementById('customColorValue');
        const picker2 = document.getElementById('customColorValue2');
        const twoToneBtn = document.getElementById('customColorTwoToneToggle');
        if (picker1 && resolved.primary) picker1.value = resolved.primary;
        if (resolved.secondary) {
            if (picker2) {
                picker2.value = resolved.secondary;
                picker2.hidden = false;
            }
            if (twoToneBtn) {
                twoToneBtn.setAttribute('aria-pressed', 'true');
                twoToneBtn.classList.add('is-active');
            }
        }
    });
    customColorNameEl?.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            window.addColorInput();
        }
    });
    document.getElementById('customSizeName')?.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            window.addSizeInput();
        }
    });
    document.getElementById('colorPresets')?.addEventListener('click', e => {
        const chip = e.target.closest('[data-preset-color]');
        if (!chip) return;
        togglePresetColor(chip.dataset.presetColor, chip.dataset.presetHex, chip.dataset.presetHex2 || '');
    });
    document.getElementById('customColorTwoToneToggle')?.addEventListener('click', e => {
        const btn = e.currentTarget;
        const nextActive = btn.getAttribute('aria-pressed') !== 'true';
        btn.setAttribute('aria-pressed', String(nextActive));
        btn.classList.toggle('is-active', nextActive);
        const secondPicker = document.getElementById('customColorValue2');
        if (secondPicker) secondPicker.hidden = !nextActive;
    });
    document.getElementById('sizePresets')?.addEventListener('click', e => {
        const chip = e.target.closest('[data-preset-size]');
        if (!chip) return;
        togglePresetSize(chip.dataset.presetSize);
    });

    // Reviews filter
    const reviewFilter = document.getElementById('reviewFilter');
    if (reviewFilter) {
        reviewFilter.addEventListener('change', () => renderReviewsTable(reviewsState));
    }

    document.getElementById('recalculateRatingsBtn')?.addEventListener('click', recalculateRatings);

    // Settings
    const settingsForm = document.getElementById('settingsForm');

    if (settingsForm) {
        document
            .getElementById('settingAnnouncementEnabled')
            .addEventListener('change', updateAnnouncementRequirements);
        document
            .getElementById('settingFreeShippingEnabled')
            ?.addEventListener('change', updateFreeShippingRequirements);
        updateAnnouncementRequirements();
        updateFreeShippingRequirements();
        settingsForm.addEventListener('submit', async e => {
            e.preventDefault();
            const announcementEnabled = document.getElementById('settingAnnouncementEnabled').checked;
            const start = document.getElementById('settingAnnouncementStartsAt').value;
            const end = document.getElementById('settingAnnouncementEndsAt').value;
            if (announcementEnabled && (!end || new Date(end).getTime() <= Date.now())) {
                showToast('Choose a future end date for the announcement', 'error');
                return;
            }
            if (start && end && new Date(start).getTime() >= new Date(end).getTime()) {
                showToast('The announcement must end after it starts', 'error');
                return;
            }

            const freeShippingEnabled = document.getElementById('settingFreeShippingEnabled')?.checked ?? true;
            const rawFreeShipping = document.getElementById('settingFreeShipping')?.value?.trim() ?? '';
            const freeShippingStart = document.getElementById('settingFreeShippingStartsAt')?.value || '';
            const freeShippingEnd = document.getElementById('settingFreeShippingEndsAt')?.value || '';
            const parsedFreeShipping = rawFreeShipping === '' ? null : Number.parseInt(rawFreeShipping, 10);
            if (
                freeShippingEnabled &&
                (parsedFreeShipping === null || !Number.isFinite(parsedFreeShipping) || parsedFreeShipping < 0)
            ) {
                showToast('Enter a valid free delivery amount (0 or higher)', 'error');
                return;
            }
            if (freeShippingEnabled && freeShippingEnd && new Date(freeShippingEnd).getTime() <= Date.now()) {
                showToast('Choose a future end date for free delivery (or leave it blank)', 'error');
                return;
            }
            if (
                freeShippingStart &&
                freeShippingEnd &&
                new Date(freeShippingStart).getTime() >= new Date(freeShippingEnd).getTime()
            ) {
                showToast('Free delivery must end after it starts', 'error');
                return;
            }

            const countdownEnabled = document.getElementById('settingLaunchCountdownEnabled')?.checked ?? true;
            const prelaunchLockEnabled = document.getElementById('settingPrelaunchLockEnabled')?.checked ?? false;
            const prelaunchTitle =
                document.getElementById('settingPrelaunchTitle')?.value.trim() || 'WEBSITE LAUNCHES IN';
            const prelaunchTarget = document.getElementById('settingPrelaunchTarget')?.value;
            const countdownTitle =
                document.getElementById('settingLaunchCountdownTitle')?.value.trim() || 'DROP 001 LAUNCHES IN';
            const countdownTarget = document.getElementById('settingLaunchCountdownTarget')?.value;
            const prelaunchPassword = document.getElementById('settingPrelaunchAccessPassword')?.value || '';

            const parseSettingInt = (id, fallback) => {
                const raw = document.getElementById(id)?.value;
                if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
                const parsed = Number.parseInt(raw, 10);
                return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
            };
            const shippingRates = {
                interstate: parseSettingInt('settingRateInterstate', 5000),
                lagos_core_island: parseSettingInt('settingRateLagosCoreIsland', 3500),
                lagos_outer_island: parseSettingInt('settingRateLagosOuterIsland', 5000),
                lagos_central_mainland: parseSettingInt('settingRateLagosCentralMainland', 4500),
                lagos_outer_mainland: parseSettingInt('settingRateLagosOuterMainland', 6000),
                lagos_far_outskirts: parseSettingInt('settingRateLagosFarOutskirts', 8000)
            };

            const notifyNewOrderEmail = document.getElementById('settingNewOrderEmail')?.checked ?? true;
            const notifyLowStockEmail = document.getElementById('settingLowStockEmail')?.checked ?? true;

            const settings = {
                storeName: document.getElementById('settingStoreName')?.value,
                supportEmail: document.getElementById('settingSupportEmail')?.value?.trim() || 'lavaguewears@gmail.com',
                freeShippingEnabled: String(freeShippingEnabled),
                freeShippingThreshold:
                    parsedFreeShipping !== null && Number.isFinite(parsedFreeShipping) && parsedFreeShipping >= 0
                        ? String(parsedFreeShipping)
                        : '',
                freeShippingStartsAt: freeShippingStart ? new Date(freeShippingStart).toISOString() : '',
                freeShippingEndsAt: freeShippingEnd ? new Date(freeShippingEnd).toISOString() : '',
                shippingRates,
                notifyNewOrderEmail: String(notifyNewOrderEmail),
                notifyLowStockEmail: String(notifyLowStockEmail),
                announcementEnabled: String(announcementEnabled),
                announcementMessage: document.getElementById('settingAnnouncementMessage').value.trim(),
                announcementStartsAt: start ? new Date(start).toISOString() : '',
                announcementEndsAt: end ? new Date(end).toISOString() : '',
                launchCountdownEnabled: String(countdownEnabled),
                prelaunchLockEnabled: String(prelaunchLockEnabled),
                prelaunchTitle: prelaunchTitle,
                prelaunchTarget: prelaunchTarget ? new Date(prelaunchTarget).toISOString() : '',
                launchCountdownTitle: countdownTitle,
                launchCountdownTarget: countdownTarget ? new Date(countdownTarget).toISOString() : '',
                ...(prelaunchPassword.trim() ? { prelaunchPassword: prelaunchPassword.trim() } : {})
            };

            try {
                await fetchAPI('/admin/settings', {
                    method: 'POST',
                    body: { settings }
                });
                showToast('Settings saved successfully', 'success');
            } catch (error) {
                showToast(error?.message || 'Failed to save settings', 'error');
            }
        });
    }

    const changePasswordForm = document.getElementById('changePasswordForm');
    if (changePasswordForm) {
        changePasswordForm.addEventListener('submit', async e => {
            e.preventDefault();
            const currentPassword = document.getElementById('currentAdminPassword')?.value || '';
            const newPassword = document.getElementById('newAdminPassword')?.value || '';
            const confirmPassword = document.getElementById('confirmAdminPassword')?.value || '';

            if (newPassword.length < 12) {
                showToast('New password must be at least 12 characters', 'error');
                return;
            }
            if (newPassword !== confirmPassword) {
                showToast('New passwords do not match', 'error');
                return;
            }

            try {
                const res = await fetchAPI('/admin/change-password', {
                    method: 'POST',
                    body: { currentPassword, newPassword }
                });
                changePasswordForm.reset();
                updatePasswordStatusNotice(true);
                showToast(res.message || 'Admin password updated', 'success');
            } catch (error) {
                showToast(error.message || 'Failed to update admin password', 'error');
            }
        });
    }

    // Coupon Management
    const manageCouponsBtn = document.getElementById('manageCouponsBtn');
    const couponManagementPanel = document.getElementById('couponManagementPanel');
    const createCouponBtn = document.getElementById('createCouponBtn');
    const couponTypeSelect = document.getElementById('couponType');
    const couponCodeInput = document.getElementById('couponCode');
    const couponValueInput = document.getElementById('couponValue');
    const couponValueGroup = document.getElementById('couponValueGroup');
    const couponValueLabel = document.getElementById('couponValueLabel');
    const couponValueHint = document.getElementById('couponValueHint');
    const couponMaxDiscountGroup = document.getElementById('couponMaxDiscountGroup');
    const couponMaxDiscountInput = document.getElementById('couponMaxDiscount');
    const couponMinOrderInput = document.getElementById('couponMinOrder');
    const couponUsageLimitInput = document.getElementById('couponUsageLimit');
    const couponFreeShippingNote = document.getElementById('couponFreeShippingNote');
    const couponLivePreview = document.getElementById('couponLivePreview');

    function updateCouponPreview() {
        if (!couponLivePreview || !couponTypeSelect) return;
        const code = (couponCodeInput?.value || '').trim().toUpperCase() || 'YOURCODE';
        const type = couponTypeSelect.value;
        const value = parseFloat(couponValueInput?.value) || 0;
        const maxDiscount = parseFloat(couponMaxDiscountInput?.value) || 0;
        const minOrder = parseFloat(couponMinOrderInput?.value) || 0;
        const usageLimit = parseInt(couponUsageLimitInput?.value, 10) || 0;

        let benefit;
        if (type === 'free_shipping') {
            benefit = 'waives shipping fees (₦0 shipping)';
        } else if (type === 'fixed') {
            benefit =
                value > 0 ? `takes ${formatNaira(value)} off the subtotal` : 'takes a fixed ₦ amount off the subtotal';
        } else {
            const pctText = value > 0 ? `${Math.min(value, 100)}% off` : 'a percentage off';
            benefit =
                maxDiscount > 0
                    ? `gives ${pctText} (capped at ${formatNaira(maxDiscount)})`
                    : `gives ${pctText} the subtotal`;
        }

        const conditions = [];
        if (minOrder > 0) conditions.push(`on orders ${formatNaira(minOrder)}+`);
        if (usageLimit > 0) conditions.push(`limited to ${usageLimit} total ${usageLimit === 1 ? 'use' : 'uses'}`);
        const suffix = conditions.length ? ` ${conditions.join(', ')}` : ' with no minimum spend';

        couponLivePreview.textContent = `Preview: ${code} ${benefit}${suffix}.`;
    }

    function syncCouponFormFields() {
        if (!couponTypeSelect) return;
        const type = couponTypeSelect.value;
        const isFreeShipping = type === 'free_shipping';
        const isPercentage = type === 'percentage';

        if (couponValueGroup) couponValueGroup.hidden = isFreeShipping;
        if (couponFreeShippingNote) couponFreeShippingNote.hidden = !isFreeShipping;
        if (couponMaxDiscountGroup) couponMaxDiscountGroup.hidden = !isPercentage;

        if (couponValueInput) {
            couponValueInput.disabled = isFreeShipping;
            if (isPercentage) {
                if (couponValueLabel) couponValueLabel.textContent = 'Discount Percentage (%) *';
                if (couponValueHint) couponValueHint.textContent = 'Percentage taken off the order subtotal (1–100%).';
                couponValueInput.placeholder = 'e.g., 15';
                couponValueInput.max = '100';
            } else if (type === 'fixed') {
                if (couponValueLabel) couponValueLabel.textContent = 'Discount Amount (₦) *';
                if (couponValueHint)
                    couponValueHint.textContent = 'Flat Naira amount deducted from the order subtotal.';
                couponValueInput.placeholder = 'e.g., 10000';
                couponValueInput.removeAttribute('max');
            }
        }

        if (!isPercentage && couponMaxDiscountInput) {
            couponMaxDiscountInput.value = '';
        }

        updateCouponPreview();
    }

    if (couponTypeSelect) {
        couponTypeSelect.addEventListener('change', syncCouponFormFields);
        [couponCodeInput, couponValueInput, couponMaxDiscountInput, couponMinOrderInput, couponUsageLimitInput]
            .filter(Boolean)
            .forEach(input => input.addEventListener('input', updateCouponPreview));
        syncCouponFormFields();
    }

    if (manageCouponsBtn && couponManagementPanel) {
        manageCouponsBtn.addEventListener('click', () => {
            const isVisible = couponManagementPanel.style.display === 'block';
            couponManagementPanel.style.display = isVisible ? 'none' : 'block';
            manageCouponsBtn.textContent = isVisible ? 'Manage Coupons' : 'Hide Coupons';
            if (!isVisible) {
                syncCouponFormFields();
                loadCoupons();
            }
        });
    }

    if (createCouponBtn) {
        createCouponBtn.addEventListener('click', async () => {
            const code = document.getElementById('couponCode').value.trim().toUpperCase();
            const type = document.getElementById('couponType').value;
            const value = parseFloat(document.getElementById('couponValue').value) || 0;
            const minOrder = parseFloat(document.getElementById('couponMinOrder').value) || 0;
            const maxDiscount =
                type === 'percentage' ? parseFloat(document.getElementById('couponMaxDiscount').value) || null : null;
            const usageLimit = parseInt(document.getElementById('couponUsageLimit').value, 10) || null;
            const startDate = document.getElementById('couponStartDate').value || null;
            const endDate = document.getElementById('couponEndDate').value || null;

            if (!code) {
                showToast('Coupon code is required', 'error');
                return;
            }
            if (type !== 'free_shipping' && value <= 0) {
                showToast(
                    type === 'percentage'
                        ? 'Enter a discount percentage between 1 and 100'
                        : 'Enter a discount amount in ₦',
                    'error'
                );
                return;
            }
            if (type === 'percentage' && value > 100) {
                showToast('Percentage discount cannot exceed 100%', 'error');
                return;
            }

            try {
                createCouponBtn.disabled = true;
                createCouponBtn.textContent = 'Creating...';

                await fetchAPI('/admin/coupons', {
                    method: 'POST',
                    body: {
                        code,
                        type,
                        value: type === 'free_shipping' ? 0 : value,
                        min_order_amount: minOrder,
                        max_discount_amount: maxDiscount,
                        usage_limit: usageLimit,
                        start_date: startDate,
                        end_date: endDate
                    }
                });

                showToast('Coupon created successfully!', 'success');

                // Clear form
                document.getElementById('couponCode').value = '';
                document.getElementById('couponValue').value = '';
                document.getElementById('couponMinOrder').value = '';
                document.getElementById('couponMaxDiscount').value = '';
                document.getElementById('couponUsageLimit').value = '';
                document.getElementById('couponStartDate').value = '';
                document.getElementById('couponEndDate').value = '';
                syncCouponFormFields();

                // Reload coupons list
                loadCoupons();
            } catch (error) {
                showToast('Failed to create coupon: ' + error.message, 'error');
            } finally {
                createCouponBtn.disabled = false;
                createCouponBtn.textContent = 'Create Coupon';
            }
        });
    }

    // Export buttons
    const exportOrdersBtn = document.getElementById('exportOrdersBtn');
    const exportProductsBtn = document.getElementById('exportProductsBtn');

    if (exportOrdersBtn) {
        exportOrdersBtn.addEventListener('click', exportOrdersCSV);
    }

    if (exportProductsBtn) {
        exportProductsBtn.addEventListener('click', exportProductsCSV);
    }
});

// Coupon Management Functions
async function loadCoupons() {
    const couponsList = document.getElementById('couponsList');
    if (!couponsList) return;

    try {
        const data = await fetchAPI('/admin/coupons');
        const coupons = data.coupons || [];

        if (coupons.length === 0) {
            couponsList.innerHTML = '<p class="text-muted">No coupons created yet</p>';
            return;
        }

        couponsList.innerHTML = '';
        const tableWrap = createElement('div', { className: 'table-responsive' });
        const table = createElement('table', { className: 'table table-sm mobile-card-table' });
        const thead = createElement('thead');
        const headerRow = createElement('tr');
        ['Code', 'Type', 'Discount', 'Usage', 'Expiry', 'Status', 'Actions'].forEach(text => {
            headerRow.appendChild(createElement('th', {}, text));
        });
        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = createElement('tbody');
        coupons.forEach(coupon => {
            const tr = createElement('tr');

            // Code
            tr.appendChild(
                createElement(
                    'td',
                    { 'data-label': 'Code', className: 'cell-primary' },
                    createElement('strong', {}, coupon.code)
                )
            );

            // Type
            const typeLabels = { percentage: 'Percentage (%)', fixed: 'Fixed (₦)', free_shipping: 'Free Shipping' };
            tr.appendChild(createElement('td', { 'data-label': 'Type' }, typeLabels[coupon.type] || coupon.type));

            // Discount summary
            let valueText = '-';
            if (coupon.type === 'percentage') {
                valueText = coupon.max_discount_amount
                    ? `${coupon.value}% (max ${formatNaira(coupon.max_discount_amount)})`
                    : `${coupon.value}%`;
            } else if (coupon.type === 'fixed') {
                valueText = formatNaira(coupon.value);
            } else if (coupon.type === 'free_shipping') {
                valueText = '₦0 Shipping';
            }
            tr.appendChild(createElement('td', { 'data-label': 'Discount' }, valueText));

            // Usage
            const usageCount = coupon.usage_count || 0;
            const usageLimit = coupon.usage_limit;
            const usageText = usageLimit ? `${usageCount} / ${usageLimit}` : `${usageCount} / ∞`;
            tr.appendChild(createElement('td', { 'data-label': 'Usage' }, usageText));

            // Expiry
            let expiryText = 'No expiry';
            if (coupon.end_date) {
                const endDate = new Date(coupon.end_date);
                const now = new Date();
                expiryText =
                    endDate < now ? `Expired ${formatDate(coupon.end_date)}` : `Until ${formatDate(coupon.end_date)}`;
            }
            tr.appendChild(createElement('td', { 'data-label': 'Expiry' }, expiryText));

            // Status
            const now = new Date();
            const isActive =
                coupon.is_active &&
                (!coupon.start_date || new Date(coupon.start_date) <= now) &&
                (!coupon.end_date || new Date(coupon.end_date) >= now);
            const statusBadge = createElement(
                'span',
                {
                    className: `status-badge ${isActive ? 'active' : 'inactive'}`
                },
                isActive ? 'Active' : 'Inactive'
            );
            tr.appendChild(createElement('td', { 'data-label': 'Status', className: 'cell-status' }, statusBadge));

            // Actions
            const tdActions = createElement('td', { className: 'cell-actions' });
            const deleteBtn = createElement(
                'button',
                {
                    className: 'btn btn-sm btn-danger',
                    onclick: () => deleteCoupon(coupon.id)
                },
                'Delete'
            );
            tdActions.appendChild(deleteBtn);
            tr.appendChild(tdActions);

            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        tableWrap.appendChild(table);
        couponsList.appendChild(tableWrap);
    } catch (error) {
        couponsList.innerHTML = '<p class="text-muted">Failed to load coupons</p>';
    }
}

async function deleteCoupon(couponId) {
    if (!confirm('Are you sure you want to delete this coupon?')) return;

    try {
        await fetchAPI(`/admin/coupons/${couponId}`, { method: 'DELETE' });
        showToast('Coupon deleted', 'success');
        loadCoupons();
    } catch (error) {
        showToast('Failed to delete coupon', 'error');
    }
}

// Export Functions
async function exportOrdersCSV() {
    try {
        showLoading(true);
        const data = await fetchAPI('/admin/orders?payment=paid');
        const orders = data.orders || [];

        if (orders.length === 0) {
            showToast('No paid orders to export', 'error');
            return;
        }

        const headers = ['Order ID', 'Customer', 'Email', 'Date', 'Total', 'Status', 'Payment Status'];
        const rows = orders.map(order => [
            order.id,
            order.customer_name || order.customerName || '',
            order.customer_email || order.email || '',
            order.created_at || order.date || '',
            order.total || 0,
            order.order_status || order.status || 'pending',
            order.payment_status || order.paymentStatus || 'pending'
        ]);

        downloadCSV([headers, ...rows], 'orders.csv');
        showToast('Orders exported successfully', 'success');
    } catch (error) {
        showToast('Failed to export orders', 'error');
    } finally {
        showLoading(false);
    }
}

async function exportProductsCSV() {
    try {
        showLoading(true);
        const data = await fetchAPI('/admin/products');
        const products = data.products || [];

        if (products.length === 0) {
            showToast('No products to export', 'error');
            return;
        }

        const headers = ['ID', 'Name', 'Category', 'Price', 'Compare Price', 'Badge'];
        const rows = products.map(product => [
            product.id,
            product.name,
            categoryLabel(product.category),
            product.price,
            product.compareAtPrice || '',
            product.badge || ''
        ]);

        downloadCSV([headers, ...rows], 'products.csv');
        showToast('Products exported successfully', 'success');
    } catch (error) {
        showToast('Failed to export products', 'error');
    } finally {
        showLoading(false);
    }
}

function downloadCSV(rows, filename) {
    const csv = rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
}
