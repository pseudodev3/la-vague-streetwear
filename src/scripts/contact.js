/**
 * LA VAGUE - Contact Page Logic
 * Submits customer inquiries to POST /api/contact with CSRF protection.
 */
document.addEventListener('DOMContentLoaded', function () {
    const contactForm = document.getElementById('contactForm');
    if (!contactForm) return;

    const firstNameInput = document.getElementById('firstName');
    const lastNameInput = document.getElementById('lastName');
    const emailInput = document.getElementById('email');
    const subjectInput = document.getElementById('subject');
    const phoneInput = document.getElementById('phone');
    const orderNumberInput = document.getElementById('orderNumber');
    const messageInput = document.getElementById('message');
    const statusBanner = document.getElementById('contactFormStatus');

    const fields = [
        firstNameInput,
        lastNameInput,
        emailInput,
        subjectInput,
        phoneInput,
        orderNumberInput,
        messageInput
    ];
    fields.forEach(field => {
        field?.addEventListener('input', () => {
            field.classList.remove('error');
        });
        field?.addEventListener('change', () => {
            field.classList.remove('error');
        });
    });

    function setStatus(type, text) {
        if (!statusBanner) return;
        statusBanner.textContent = text;
        statusBanner.className = `contact-form-status is-${type}`;
        statusBanner.hidden = false;
    }

    function clearStatus() {
        if (!statusBanner) return;
        statusBanner.textContent = '';
        statusBanner.className = 'contact-form-status';
        statusBanner.hidden = true;
    }

    async function fetchCsrfToken() {
        const res = await fetch('/api/csrf-token', { credentials: 'include' });
        if (!res.ok) return '';
        const data = await res.json();
        return data?.csrfToken || '';
    }

    contactForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        clearStatus();
        fields.forEach(f => f?.classList.remove('error'));

        const firstName = (firstNameInput?.value || '').trim();
        const lastName = (lastNameInput?.value || '').trim();
        const name = [firstName, lastName].filter(Boolean).join(' ').trim();
        const email = (emailInput?.value || '').trim();
        const subjectValue = (subjectInput?.value || '').trim();
        const subjectLabel = subjectInput?.selectedOptions?.[0]?.textContent?.trim() || subjectValue;
        const phone = (phoneInput?.value || '').trim();
        const orderNumber = (orderNumberInput?.value || '').trim();
        const message = (messageInput?.value || '').trim();

        if (name.length < 2) {
            firstNameInput?.classList.add('error');
            setStatus('error', 'Please enter your name.');
            firstNameInput?.focus();
            return;
        }

        const emailValid =
            typeof FormValidation !== 'undefined'
                ? FormValidation.email(email)
                : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
        if (!emailValid) {
            emailInput?.classList.add('error');
            setStatus('error', 'Please enter a valid email address.');
            emailInput?.focus();
            return;
        }

        if (!subjectValue) {
            subjectInput?.classList.add('error');
            setStatus('error', 'Please select a topic for your message.');
            subjectInput?.focus();
            return;
        }

        if (message.length < 10) {
            messageInput?.classList.add('error');
            setStatus('error', 'Please write at least 10 characters so our team can help you.');
            messageInput?.focus();
            return;
        }

        const submitBtn = this.querySelector('button[type="submit"]');
        const originalText = submitBtn?.textContent || 'Send Message';
        if (submitBtn) {
            if (typeof ButtonState !== 'undefined') {
                ButtonState.setLoading(submitBtn, 'Sending...');
            } else {
                submitBtn.disabled = true;
                submitBtn.textContent = 'Sending...';
            }
        }

        try {
            const csrfToken = await fetchCsrfToken();
            const response = await fetch('/api/contact', {
                method: 'POST',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
                },
                body: JSON.stringify({
                    name,
                    email,
                    subject: subjectLabel,
                    ...(phone ? { phone } : {}),
                    ...(orderNumber ? { orderNumber } : {}),
                    message
                })
            });

            const data = await response.json().catch(() => ({}));

            if (!response.ok || !data.success) {
                const detailMsg = Array.isArray(data.details) && data.details[0]?.message;
                const errorMsg =
                    detailMsg ||
                    data.error ||
                    'Unable to send your message right now. Please email lavaguewears@gmail.com directly.';
                setStatus('error', errorMsg);
                if (submitBtn) {
                    if (typeof ButtonState !== 'undefined') ButtonState.reset(submitBtn);
                    else {
                        submitBtn.disabled = false;
                        submitBtn.textContent = originalText;
                    }
                }
                return;
            }

            setStatus(
                'success',
                'Message sent! Our team at lavaguewears@gmail.com will reply to your email within 24 hours.'
            );
            this.reset();
            if (submitBtn) {
                if (typeof ButtonState !== 'undefined') ButtonState.setSuccess(submitBtn, 'Message Sent!');
                else {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        } catch (error) {
            console.error('[CONTACT] Failed to submit form:', error);
            setStatus(
                'error',
                'Network error while sending your message. Please try again or email lavaguewears@gmail.com directly.'
            );
            if (submitBtn) {
                if (typeof ButtonState !== 'undefined') ButtonState.reset(submitBtn);
                else {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        }
    });
});
