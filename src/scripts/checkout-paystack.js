/**
 * LA VAGUE - Paystack Payment Integration
 * Handles Paystack popup payment flow with mobile redirect fallback.
 */
(function () {
    const API_URL = '/api';
    const { escapeHTML } = window.BrowserSecurity;

    let PAYSTACK_PUBLIC_KEY = window.PAYSTACK_PUBLIC_KEY || '';
    let configLoaded = false;
    let isPaystackAvailable = false;
    let paystackInstance = null;
    let currentOrderData = null;
    let pollInterval = null;
    let pollAttempts = 0;
    const MAX_POLL_ATTEMPTS = 40;

    const isMobile = () => /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    function prewarmPaystack() {
        if (window.PaystackPop && !paystackInstance && !isMobile()) {
            try {
                paystackInstance = new window.PaystackPop();
            } catch {
                console.warn('[PAYSTACK] Prewarm failed');
            }
        }
    }

    async function loadPaystackConfig() {
        if (configLoaded) return true;

        try {
            const response = await fetch(`${API_URL}/config/paystack`, {
                credentials: 'include'
            });
            const data = await response.json();
            if (response.ok && data.success && data.configured) {
                PAYSTACK_PUBLIC_KEY = data.publicKey;
                window.PAYSTACK_PUBLIC_KEY = data.publicKey;
                configLoaded = true;
                return true;
            }
        } catch (error) {
            console.warn('[PAYSTACK] Could not load configuration:', error.message);
        }

        return false;
    }

    function isPaystackConfigured() {
        return Boolean(PAYSTACK_PUBLIC_KEY && PAYSTACK_PUBLIC_KEY.startsWith('pk_'));
    }

    function loadPaystackScript() {
        return new Promise(resolve => {
            if (window.PaystackPop) {
                isPaystackAvailable = true;
                prewarmPaystack();
                resolve();
                return;
            }

            const script = document.createElement('script');
            script.src = 'https://js.paystack.co/v2/inline.js';
            script.async = true;
            script.onload = () => {
                isPaystackAvailable = true;
                prewarmPaystack();
                resolve();
            };
            script.onerror = () => {
                isPaystackAvailable = false;
                resolve();
            };
            document.head.appendChild(script);
        });
    }

    function clearCheckoutCart() {
        if (window.CartState && typeof window.CartState.clearCart === 'function') {
            window.CartState.clearCart();
        } else {
            localStorage.removeItem('cart');
        }
    }

    async function getCsrfToken() {
        const retryableStatuses = new Set([429, 502, 503, 504]);
        let lastError = null;

        for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
                const response = await fetch(`${API_URL}/csrf-token`, {
                    credentials: 'include',
                    cache: 'no-store'
                });
                const data = await response.json().catch(() => null);

                if (response.ok && data?.csrfToken) {
                    return data.csrfToken;
                }

                if (attempt === 0 && (retryableStatuses.has(response.status) || !data)) {
                    await new Promise(resolve => setTimeout(resolve, response.status === 429 ? 800 : 600));
                    continue;
                }

                if (response.status === 429) {
                    throw new Error('Too many requests right now. Please wait a moment and try again.');
                }
                if (response.status === 502 || response.status === 503 || response.status === 504 || !data) {
                    throw new Error('Connection interrupted. Please check your network and tap Complete Order again.');
                }
                throw new Error(data.error || 'Could not start secure payment verification. Please try again.');
            } catch (error) {
                lastError = error;
                if (attempt === 0 && error instanceof TypeError) {
                    await new Promise(resolve => setTimeout(resolve, 600));
                    continue;
                }
                if (error instanceof TypeError) {
                    throw new Error('Connection interrupted. Please check your network and tap Complete Order again.');
                }
                throw error;
            }
        }

        throw lastError || new Error('Could not start secure payment verification. Please try again.');
    }

    async function verifyPayment(orderId, reference) {
        const csrfToken = await getCsrfToken();
        const response = await fetch(`${API_URL}/orders/verify-payment`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken
            },
            body: JSON.stringify({ orderId, reference })
        });
        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || 'Payment verification failed');
        }

        return result;
    }

    async function checkPaymentStatus(orderId) {
        try {
            const response = await fetch(`${API_URL}/orders/lookup`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    orderId,
                    email: currentOrderData?.customerEmail
                })
            });
            const result = await response.json();
            return result.success && result.order ? result.order.payment_status : 'pending';
        } catch {
            return 'pending';
        }
    }

    const MODAL_ICONS = {
        pending:
            '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="paystack-spinner-icon"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
        success:
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 9.2 17 19 7"/></svg>',
        error: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
    };

    let activeModalKeyHandler = null;
    let isPaymentConfirmed = false;

    function formatOrderTotal(total) {
        const numeric = Number(total);
        if (!Number.isFinite(numeric) || numeric <= 0) return '';
        if (window.CurrencyConfig && typeof window.CurrencyConfig.formatPrice === 'function') {
            return window.CurrencyConfig.formatPrice(numeric);
        }
        return `₦${numeric.toLocaleString('en-US')}`;
    }

    function showPaymentPendingMessage(orderId, { cancelled = false } = {}) {
        pollAttempts = 0;
        isPaymentConfirmed = false;
        const safeOrderId = escapeHTML(String(orderId).toUpperCase());
        const formattedTotal = formatOrderTotal(currentOrderData?.total);
        const kicker = cancelled ? 'Payment check' : 'Verifying payment';
        const heading = cancelled ? 'Checking payment status' : 'Confirming your payment';
        const message = cancelled
            ? 'The Paystack window was closed. If you completed a bank transfer, we will confirm it automatically.'
            : 'We are verifying your transaction with Paystack. Your items are reserved while this completes.';
        const statusLabel = cancelled ? 'Awaiting confirmation' : 'Verifying with Paystack';
        const hint = cancelled
            ? 'Didn’t complete payment? Close this window to return to checkout.'
            : 'Usually takes a few seconds — please keep this page open.';

        const content = `
            <div class="paystack-modal-header">
                <div class="paystack-modal-mark is-pending" id="paystack-status-icon" aria-hidden="true">
                    ${MODAL_ICONS.pending}
                </div>
                <button type="button" class="paystack-modal-close" data-paystack-action="close" aria-label="Close payment status dialog">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
            </div>
            <p class="paystack-modal-kicker is-pending" id="paystack-status-kicker">${escapeHTML(kicker)}</p>
            <h3 class="paystack-modal-title" id="paystack-status-title">${escapeHTML(heading)}</h3>
            <p class="paystack-modal-text" id="paystack-status-text" aria-live="polite">${escapeHTML(message)}</p>

            <dl class="paystack-modal-ledger">
                <div class="paystack-modal-ledger-row">
                    <dt>Order reference</dt>
                    <dd class="paystack-modal-value">#${safeOrderId}</dd>
                </div>
                ${
                    formattedTotal
                        ? `
                    <div class="paystack-modal-ledger-row">
                        <dt>Amount</dt>
                        <dd class="paystack-modal-value">${escapeHTML(formattedTotal)}</dd>
                    </div>
                `
                        : ''
                }
                <div class="paystack-modal-ledger-row">
                    <dt>Status</dt>
                    <dd class="paystack-modal-status is-pending" id="paystack-status-badge">${escapeHTML(statusLabel)}</dd>
                </div>
            </dl>

            <div class="paystack-modal-progress" id="paystack-progress-wrap" aria-hidden="true">
                <div class="paystack-modal-progress-bar" id="paystack-progress-bar" style="width: 16%;"></div>
            </div>
            <p class="paystack-modal-hint" id="paystack-status-hint">${escapeHTML(hint)}</p>
            <div class="paystack-modal-actions" id="paystack-modal-actions">
                <button type="button" data-paystack-action="close" class="btn btn-secondary paystack-modal-btn">
                    ${cancelled ? 'Return to checkout' : 'Close'}
                </button>
            </div>
        `;
        showStyledModal(content);
        startPaymentPolling(orderId);
    }

    function startPaymentPolling(orderId) {
        if (pollInterval) clearInterval(pollInterval);
        checkAndUpdateStatus(orderId);
        pollInterval = setInterval(() => {
            pollAttempts += 1;
            const progressBar = document.getElementById('paystack-progress-bar');
            if (progressBar) {
                const progress = Math.min(16 + (pollAttempts / MAX_POLL_ATTEMPTS) * 84, 96);
                progressBar.style.width = `${progress}%`;
            }
            checkAndUpdateStatus(orderId);
        }, 3000);
    }

    async function checkAndUpdateStatus(orderId) {
        const status = await checkPaymentStatus(orderId);
        if (status === 'paid') {
            clearInterval(pollInterval);
            showPaymentSuccess(orderId);
        } else if (status === 'failed') {
            clearInterval(pollInterval);
            updateModalToFailed();
        } else if (pollAttempts >= MAX_POLL_ATTEMPTS) {
            clearInterval(pollInterval);
            const hint = document.getElementById('paystack-status-hint');
            if (hint) {
                hint.textContent =
                    'Verification is taking longer than usual. Check your email or track your order with the reference above.';
            }
        }
    }

    function persistRecentOrderForTracking(orderId, email) {
        if (!orderId) return;
        try {
            sessionStorage.setItem(
                'lv_last_order',
                JSON.stringify({
                    orderId: String(orderId).trim().toUpperCase(),
                    email: String(email || '').trim()
                })
            );
        } catch {
            // Ignore private-mode storage errors
        }
    }

    function showPaymentSuccess(orderId) {
        isPaymentConfirmed = true;
        clearCheckoutCart();
        const normalizedOrderId = String(orderId || '')
            .trim()
            .toUpperCase();
        persistRecentOrderForTracking(normalizedOrderId, currentOrderData?.customerEmail);
        const icon = document.getElementById('paystack-status-icon');
        if (icon) {
            icon.className = 'paystack-modal-mark is-success';
            icon.innerHTML = MODAL_ICONS.success;
        }
        const kicker = document.getElementById('paystack-status-kicker');
        if (kicker) {
            kicker.className = 'paystack-modal-kicker is-success';
            kicker.textContent = 'Payment confirmed';
        }
        const title = document.getElementById('paystack-status-title');
        if (title) title.textContent = 'You’re all set.';
        const text = document.getElementById('paystack-status-text');
        if (text) text.textContent = 'Your payment was verified and your order is now confirmed.';
        const statusBadge = document.getElementById('paystack-status-badge');
        if (statusBadge) {
            statusBadge.className = 'paystack-modal-status is-success';
            statusBadge.textContent = 'Paid';
        }
        const progress = document.getElementById('paystack-progress-wrap');
        if (progress) progress.hidden = true;
        const hint = document.getElementById('paystack-status-hint');
        if (hint) {
            hint.textContent =
                'Keep your order reference for tracking or support. Delivery updates will be sent to your email.';
        }
        const actions = document.getElementById('paystack-modal-actions');
        if (actions) {
            const trackHref = normalizedOrderId
                ? `/track-order?order=${encodeURIComponent(normalizedOrderId)}`
                : '/track-order';
            actions.classList.add('is-two-col');
            actions.innerHTML = `
                <a href="${escapeHTML(trackHref)}" class="btn btn-secondary paystack-modal-btn">Track order</a>
                <a href="/shop" class="btn btn-primary paystack-modal-btn">Continue shopping</a>
            `;
        }
    }

    function updateModalToFailed() {
        isPaymentConfirmed = false;
        const icon = document.getElementById('paystack-status-icon');
        if (icon) {
            icon.className = 'paystack-modal-mark is-error';
            icon.innerHTML = MODAL_ICONS.error;
        }
        const kicker = document.getElementById('paystack-status-kicker');
        if (kicker) {
            kicker.className = 'paystack-modal-kicker is-error';
            kicker.textContent = 'Payment failed';
        }
        const title = document.getElementById('paystack-status-title');
        if (title) title.textContent = 'Payment not completed';
        const text = document.getElementById('paystack-status-text');
        if (text) {
            text.textContent =
                'Your transaction could not be completed. Please try again with another card or transfer.';
        }
        const statusBadge = document.getElementById('paystack-status-badge');
        if (statusBadge) {
            statusBadge.className = 'paystack-modal-status is-error';
            statusBadge.textContent = 'Not completed';
        }
        const progress = document.getElementById('paystack-progress-wrap');
        if (progress) progress.hidden = true;
        const hint = document.getElementById('paystack-status-hint');
        if (hint) hint.textContent = 'Your cart is still saved so you can retry right away.';
        const actions = document.getElementById('paystack-modal-actions');
        if (actions) {
            actions.classList.remove('is-two-col');
            actions.innerHTML =
                '<button type="button" data-paystack-action="close" class="btn btn-primary paystack-modal-btn">Try again</button>';
            actions
                .querySelector('[data-paystack-action="close"]')
                ?.addEventListener('click', () => window.closePaystackModal());
        }
    }

    function showStyledModal(content) {
        window.closePaystackModal();

        const modal = document.createElement('div');
        modal.id = 'paystack-modal';
        modal.className = 'paystack-modal-root';
        modal.innerHTML = `
            <div class="paystack-modal-overlay" data-paystack-overlay>
                <div class="paystack-modal-container" role="dialog" aria-modal="true" aria-labelledby="paystack-status-title">
                    ${content}
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        document.body.style.overflow = 'hidden';

        modal.querySelectorAll('[data-paystack-action="close"]').forEach(btn => {
            btn.addEventListener('click', () => window.closePaystackModal());
        });

        activeModalKeyHandler = event => {
            if (event.key === 'Escape') {
                window.closePaystackModal();
            }
        };
        document.addEventListener('keydown', activeModalKeyHandler);
    }

    window.closePaystackModal = function () {
        const shouldExitCheckout = isPaymentConfirmed;
        if (pollInterval) {
            clearInterval(pollInterval);
            pollInterval = null;
        }
        if (activeModalKeyHandler) {
            document.removeEventListener('keydown', activeModalKeyHandler);
            activeModalKeyHandler = null;
        }
        isPaymentConfirmed = false;
        const modal = document.getElementById('paystack-modal');
        if (modal) modal.remove();
        document.body.style.overflow = '';
        if (shouldExitCheckout) {
            window.location.href = '/shop';
        }
    };

    async function initializePaystackPayment(orderId, paystackData) {
        if (!paystackData || (!paystackData.access_code && !paystackData.authorization_url)) {
            throw new Error('Payment initialization data missing');
        }

        if (isMobile() && paystackData.authorization_url) {
            window.location.href = paystackData.authorization_url;
            return;
        }

        if (window.PaystackPop && paystackData.access_code) {
            const popup = paystackInstance || new window.PaystackPop();
            popup.resumeTransaction(paystackData.access_code, {
                onSuccess: async transaction => {
                    clearCheckoutCart();
                    showPaymentPendingMessage(orderId);
                    try {
                        const result = await verifyPayment(orderId, transaction?.reference);
                        if (result.verified && result.status === 'paid') {
                            clearInterval(pollInterval);
                            showPaymentSuccess(orderId);
                        }
                    } catch (error) {
                        console.warn('[PAYSTACK] Server verification pending:', error.message);
                    }
                },
                onCancel: () => {
                    setTimeout(() => showPaymentPendingMessage(orderId, { cancelled: true }), 400);
                }
            });
        } else if (paystackData.authorization_url) {
            window.location.href = paystackData.authorization_url;
        }
    }

    async function processOrderWithPaystack(orderData) {
        await loadPaystackScript();
        const csrfToken = await getCsrfToken();

        currentOrderData = { ...orderData, paymentMethod: 'paystack' };
        const response = await fetch(`${API_URL}/orders`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': csrfToken
            },
            body: JSON.stringify(currentOrderData)
        });

        const result = await response.json();
        if (!response.ok || !result.success) {
            const detailMsg = Array.isArray(result.details) && result.details[0]?.message;
            throw new Error(detailMsg || result.error || 'Failed to create order');
        }

        persistRecentOrderForTracking(result.orderId, currentOrderData.customerEmail);
        await initializePaystackPayment(result.orderId, result.paystack);
        return { success: true, orderId: result.orderId };
    }

    window.PaystackCheckout = {
        isConfigured: isPaystackConfigured,
        isAvailable: () => isPaystackAvailable,
        processOrder: processOrderWithPaystack,
        init: async function () {
            const configured = await loadPaystackConfig();
            if (configured || isPaystackConfigured()) {
                await loadPaystackScript();
            }
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => window.PaystackCheckout.init());
    } else {
        window.PaystackCheckout.init();
    }
})();
