/**
 * LA VAGUE Email Service
 * Handles sending order emails with queue support and retry logic
 */

import nodemailer from 'nodemailer';
import { generateOrderConfirmationEmail, generateOrderStatusEmail, generateTestEmail } from './order-email-template.js';

export const DEFAULT_SUPPORT_EMAIL = 'lavaguewears@gmail.com';
const LEGACY_SUPPORT_EMAIL = 'support@la-vague.store';

export function resolveAdminRecipient(preferredEmail = '') {
    const candidate = String(preferredEmail || '').trim();
    if (candidate && candidate.includes('@') && candidate.toLowerCase() !== LEGACY_SUPPORT_EMAIL) {
        return candidate;
    }
    const envAdmin = String(process.env.ADMIN_EMAIL || '').trim();
    if (envAdmin && envAdmin.includes('@') && envAdmin.toLowerCase() !== LEGACY_SUPPORT_EMAIL) {
        return envAdmin;
    }
    return DEFAULT_SUPPORT_EMAIL;
}

// Transporter instance (Singleton for reuse)
let globalTransporter = null;

/**
 * Get or create the nodemailer transporter
 */
function getTransporter() {
    if (globalTransporter) return globalTransporter;

    const provider = process.env.EMAIL_PROVIDER || 'smtp';
    let config = {};

    // Gmail configuration
    if (provider === 'gmail') {
        config = {
            service: 'gmail',
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            }
        };
    }
    // Brevo (Sendinblue) configuration - Hardened for Render compatibility
    else if (provider === 'brevo' || provider === 'sendinblue') {
        config = {
            host: 'smtp-relay.brevo.com',
            port: 587,
            secure: false, // STARTTLS
            auth: {
                user: process.env.BREVO_USER || process.env.SMTP_USER,
                pass: process.env.BREVO_PASS || process.env.SMTP_PASS
            },
            tls: {
                rejectUnauthorized: true,
                minVersion: 'TLSv1.2'
            },
            connectionTimeout: 20000, // 20 seconds
            greetingTimeout: 20000,
            socketTimeout: 30000
        };
    }
    // SendGrid configuration
    else if (provider === 'sendgrid') {
        config = {
            host: 'smtp.sendgrid.net',
            port: 587,
            auth: {
                user: 'apikey',
                pass: process.env.SENDGRID_API_KEY
            }
        };
    }
    // Generic SMTP (default)
    else {
        config = {
            host: process.env.SMTP_HOST,
            port: parseInt(process.env.SMTP_PORT || '587'),
            secure: process.env.SMTP_SECURE === 'true',
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            },
            tls: {
                rejectUnauthorized: process.env.NODE_ENV === 'production'
            }
        };
    }

    globalTransporter = nodemailer.createTransport(config);
    return globalTransporter;
}

// Email queue for reliability
class EmailQueue {
    constructor() {
        this.queue = [];
        this.processing = false;
        this.maxRetries = 3;
        this.retryDelay = 5000; // 5 seconds
    }

    add(job) {
        this.queue.push({
            ...job,
            attempts: 0,
            createdAt: Date.now()
        });
        this.process();
    }

    async process() {
        if (this.processing || this.queue.length === 0) return;

        this.processing = true;

        while (this.queue.length > 0) {
            const job = this.queue[0];

            try {
                await this.executeJob(job);
                this.queue.shift(); // Remove successful job
            } catch (error) {
                job.attempts++;
                console.error(`[EMAIL QUEUE] Job failed (attempt ${job.attempts}/${this.maxRetries}):`, error.message);

                if (job.attempts >= this.maxRetries) {
                    console.error(`[EMAIL QUEUE] Max retries reached, removing job:`, job.to);
                    this.queue.shift();
                    // Log failed email for manual review
                    this.logFailedEmail(job, error);
                } else {
                    // Wait before retry
                    await this.delay(this.retryDelay * job.attempts);
                }
            }
        }

        this.processing = false;
    }

    async executeJob(job) {
        // Priority 1: Brevo API (Most reliable on Render/Cloud)
        const provider = process.env.EMAIL_PROVIDER || '';
        if (process.env.BREVO_API_KEY && (!provider || provider === 'brevo' || provider === 'sendinblue')) {
            await this.sendViaBrevoAPI(job);
            return;
        }

        // Priority 2: SMTP (Standard fallback)
        const transporter = getTransporter();
        await transporter.sendMail(job.mailOptions);
        console.log(`[EMAIL] Sent via SMTP to ${job.to} - ${job.subject}`);
    }

    async sendViaBrevoAPI(job) {
        const payload = {
            sender: {
                name: process.env.SMTP_FROM_NAME || 'LA VAGUE',
                email: process.env.EMAIL_FROM || process.env.BREVO_USER || process.env.SMTP_USER
            },
            to: [{ email: job.to }],
            subject: job.subject,
            htmlContent: job.mailOptions.html,
            textContent: job.mailOptions.text
        };
        if (job.mailOptions.replyTo) {
            payload.replyTo = { email: job.mailOptions.replyTo };
        }

        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                accept: 'application/json',
                'content-type': 'application/json',
                'api-key': process.env.BREVO_API_KEY
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(`Brevo API Error: ${error.message || response.statusText}`);
        }

        console.log(`[EMAIL] Sent via Brevo API to ${job.to} - ${job.subject}`);
    }

    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    logFailedEmail(job, error) {
        console.error('[EMAIL FAILED]', {
            to: job.to,
            subject: job.subject,
            error: error.message,
            timestamp: new Date().toISOString()
        });
    }

    getStats() {
        return {
            pending: this.queue.length,
            processing: this.processing
        };
    }
}

// Global email queue instance
const emailQueue = new EmailQueue();

/**
 * Send email with queue support
 */
async function sendEmail({ to, subject, html, text, from, replyTo }) {
    // Professional sender logic:
    // Brevo REQUIRES the 'from' email to be a verified sender in your dashboard.
    // If you verified official@lavague.store, you MUST use that here.
    const senderEmail = process.env.EMAIL_FROM || process.env.BREVO_USER || process.env.SMTP_USER;
    const senderName = process.env.SMTP_FROM_NAME || 'LA VAGUE';

    const mailOptions = {
        from: from || `"${senderName}" <${senderEmail}>`,
        to,
        subject,
        html,
        text: text || '',
        replyTo: replyTo || senderEmail
    };

    // Add to queue for reliability
    emailQueue.add({
        to,
        subject,
        mailOptions
    });

    return { queued: true, message: 'Email queued for sending' };
}

/**
 * Send order confirmation email
 */
export async function sendOrderConfirmation(order) {
    try {
        const { subject, html } = generateOrderConfirmationEmail(order);

        return await sendEmail({
            to: order.customer_email || order.customerEmail,
            subject,
            html,
            text: `Thank you for your order! Order ID: ${order.id}. Total: ₦${Number(order.total || 0).toLocaleString('en-NG')}`
        });
    } catch (error) {
        console.error('[EMAIL SERVICE] Failed to send order confirmation:', error);
        throw error;
    }
}

/**
 * Send order status update email
 */
export async function sendOrderStatusUpdate(order, newStatus) {
    try {
        const { subject, html } = generateOrderStatusEmail(order, newStatus);

        const statusMessages = {
            pending: 'Your order is pending.',
            processing: 'Your order is now being processed.',
            shipped: 'Your order has been shipped!',
            delivered: 'Your order has been delivered!',
            cancelled: 'Your order has been cancelled.'
        };

        return await sendEmail({
            to: order.customer_email || order.customerEmail,
            subject,
            html,
            text: `${statusMessages[newStatus] || 'Your order status has been updated.'} Order ID: ${order.id}`
        });
    } catch (error) {
        console.error('[EMAIL SERVICE] Failed to send status update:', error);
        throw error;
    }
}

/**
 * Test email configuration
 */
export async function testEmailConfig() {
    try {
        const transporter = getTransporter();
        await transporter.verify();
        return { success: true, message: 'Email configuration is valid' };
    } catch (error) {
        return { success: false, message: error.message };
    }
}

/**
 * Preview email (for testing without sending)
 */
export function previewEmail(status = 'pending', sampleOrder = null) {
    const { subject, html } = generateTestEmail(sampleOrder, status);
    return { subject, html };
}

/**
 * Send test email
 */
export async function sendTestEmail(to, status = 'pending') {
    try {
        const { subject, html } = generateTestEmail(null, status);

        return await sendEmail({
            to,
            subject: `[TEST] ${subject}`,
            html,
            text: `This is a test email for order status: ${status}`
        });
    } catch (error) {
        console.error('[EMAIL SERVICE] Failed to send test email:', error);
        throw error;
    }
}

/**
 * Get email queue stats
 */
export function getEmailQueueStats() {
    return emailQueue.getStats();
}

/**
 * Check if email service is configured
 */
export function isEmailConfigured() {
    const provider = process.env.EMAIL_PROVIDER || 'smtp';

    if (process.env.BREVO_API_KEY) return true;

    if (provider === 'gmail') {
        return !!(process.env.SMTP_USER && process.env.SMTP_PASS);
    }

    if (provider === 'sendgrid') {
        return !!process.env.SENDGRID_API_KEY;
    }

    if (provider === 'brevo' || provider === 'sendinblue') {
        return !!(
            (process.env.BREVO_USER || process.env.SMTP_USER) &&
            (process.env.BREVO_PASS || process.env.SMTP_PASS)
        );
    }

    return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

/**
 * Get email configuration status
 */
export function getEmailConfig() {
    return {
        provider: process.env.EMAIL_PROVIDER || 'smtp',
        method: process.env.BREVO_API_KEY ? 'API' : 'SMTP',
        host: process.env.SMTP_HOST || 'smtp-relay.brevo.com',
        user: process.env.SMTP_USER || process.env.BREVO_USER ? 'Configured' : null,
        from: process.env.EMAIL_FROM || process.env.SMTP_USER || process.env.BREVO_USER,
        configured: isEmailConfigured()
    };
}

/**
 * Send review confirmation email to customer
 */
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export async function sendReviewConfirmationEmail({ customerEmail, customerName, productName, rating, title }) {
    if (!isEmailConfigured()) {
        return { success: false, reason: 'email_not_configured' };
    }

    const safeRating = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));
    const stars = '★'.repeat(safeRating) + '☆'.repeat(5 - safeRating);

    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <h2 style="color: #dc2626;">Thank You for Your Review!</h2>
            <p>Hi ${escapeHtml(customerName) || 'there'},</p>
            <p>We've received your review for <strong>${escapeHtml(productName)}</strong>. Our team will review it shortly and it will be published once approved.</p>
            
            <div style="background: #f9fafb; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <div style="color: #f59e0b; font-size: 18px; margin-bottom: 10px;">${stars}</div>
                <p style="font-weight: bold; margin: 0 0 10px 0;">${escapeHtml(title) || 'No title'}</p>
            </div>
            
            <p>We appreciate you taking the time to share your feedback with us!</p>
            <p>Best regards,<br><strong>LA VAGUE Team</strong></p>
        </div>
    `;

    const mailOptions = {
        from: process.env.EMAIL_FROM || process.env.SMTP_USER,
        to: customerEmail,
        subject: 'Thank You for Your Review - LA VAGUE',
        html,
        text: `Thank you for your review of ${productName}! We've received your ${rating}-star review and it will be published after approval.`
    };

    emailQueue.add({
        to: customerEmail,
        subject: mailOptions.subject,
        mailOptions
    });

    return { success: true };
}

/**
 * Send new review notification to admin
 */
export async function sendNewReviewNotification({
    reviewId,
    productName,
    customerName,
    rating,
    title,
    reviewText,
    to
}) {
    if (process.env.EMAIL_TEST_MODE === 'true') {
        console.log('[EMAIL TEST MODE] Would send new review notification:', { reviewId, productName });
        return { success: true, testMode: true };
    }
    if (!isEmailConfigured()) {
        return { success: false, reason: 'email_not_configured' };
    }

    const adminEmail = resolveAdminRecipient(to);
    const safeRating = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));
    const stars = '★'.repeat(safeRating) + '☆'.repeat(5 - safeRating);

    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <h2 style="color: #dc2626;">New Review Submitted</h2>
            <p>A new review has been submitted and is pending approval.</p>
            
            <div style="background: #f9fafb; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <p><strong>Product:</strong> ${escapeHtml(productName)}</p>
                <p><strong>Customer:</strong> ${escapeHtml(customerName) || 'Anonymous'}</p>
                <p><strong>Rating:</strong> <span style="color: #f59e0b;">${stars}</span> (${safeRating}/5)</p>
                <p><strong>Title:</strong> ${escapeHtml(title) || 'No title'}</p>
                <p><strong>Review:</strong> ${escapeHtml(reviewText) || 'No text'}</p>
            </div>
            
            <p>
                <a href="https://la-vague.store/admin.html" style="background: #dc2626; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
                    Review in Admin
                </a>
            </p>
        </div>
    `;

    await sendEmail({
        to: adminEmail,
        subject: `New Review Pending Approval - ${productName}`,
        html,
        text: `New review submitted for ${productName} by ${customerName || 'Anonymous'}. Rating: ${safeRating}/5. Review in admin panel.`
    });

    return { success: true, to: adminEmail };
}

/**
 * Send contact form notification to store support email
 */
export async function sendContactNotification({
    name,
    email,
    subject,
    message,
    phone = '',
    orderNumber = '',
    to = ''
}) {
    const adminEmail = resolveAdminRecipient(to);

    if (process.env.EMAIL_TEST_MODE === 'true') {
        console.log('[EMAIL TEST MODE] Would send contact notification:', { to: adminEmail, from: email, subject });
        return { success: true, testMode: true, to: adminEmail };
    }
    if (!isEmailConfigured()) {
        return { success: false, reason: 'email_not_configured' };
    }

    const safeSubject = String(subject || 'New Message').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanOrderNumber = String(orderNumber || '').trim();

    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111111;">
            <div style="background: #0a0a0a; color: #ffffff; padding: 18px 22px; border-radius: 8px 8px 0 0;">
                <h2 style="margin: 0; font-size: 18px; letter-spacing: 0.08em; text-transform: uppercase;">LA VAGUE &middot; New Contact Message</h2>
            </div>
            <div style="background: #f9fafb; padding: 20px 22px; border: 1px solid #e5e7eb; border-top: 0; border-radius: 0 0 8px 8px;">
                <p style="margin: 0 0 8px;"><strong>Name:</strong> ${escapeHtml(name)}</p>
                <p style="margin: 0 0 8px;"><strong>Email:</strong> <a href="mailto:${escapeHtml(email)}" style="color: #dc2626;">${escapeHtml(email)}</a></p>
                ${cleanPhone ? `<p style="margin: 0 0 8px;"><strong>Phone:</strong> ${escapeHtml(cleanPhone)}</p>` : ''}
                ${cleanOrderNumber ? `<p style="margin: 0 0 8px;"><strong>Order Number:</strong> ${escapeHtml(cleanOrderNumber)}</p>` : ''}
                <p style="margin: 0 0 14px;"><strong>Topic:</strong> ${escapeHtml(safeSubject)}</p>
                <hr style="border: 0; border-top: 1px solid #e5e7eb; margin: 14px 0;">
                <p style="margin: 0 0 6px;"><strong>Message:</strong></p>
                <p style="margin: 0; white-space: pre-wrap; line-height: 1.6;">${escapeHtml(message)}</p>
                <p style="margin: 18px 0 0; font-size: 12px; color: #6b7280;">Reply directly to this email to respond to ${escapeHtml(name)}.</p>
            </div>
        </div>
    `;

    const textLines = [
        `New contact form message for LA VAGUE`,
        `Name: ${name}`,
        `Email: ${email}`,
        ...(cleanPhone ? [`Phone: ${cleanPhone}`] : []),
        ...(cleanOrderNumber ? [`Order Number: ${cleanOrderNumber}`] : []),
        `Topic: ${safeSubject}`,
        '',
        message
    ];

    await sendEmail({
        to: adminEmail,
        replyTo: email,
        subject: `Contact Form: ${safeSubject}${cleanOrderNumber ? ` (${cleanOrderNumber})` : ''}`,
        html,
        text: textLines.join('\n')
    });

    return { success: true, to: adminEmail };
}

/**
 * Send new paid order alert to admin
 */
export async function sendAdminNewOrderNotification(order, { to = '' } = {}) {
    const adminEmail = resolveAdminRecipient(to);

    if (process.env.EMAIL_TEST_MODE === 'true') {
        console.log('[EMAIL TEST MODE] Would send new order admin alert:', { to: adminEmail, orderId: order?.id });
        return { success: true, testMode: true, to: adminEmail };
    }
    if (!isEmailConfigured()) {
        return { success: false, reason: 'email_not_configured' };
    }

    const formatNgn = amount => `₦${Number(amount || 0).toLocaleString('en-NG')}`;
    const items = Array.isArray(order.items)
        ? order.items
        : typeof order.items === 'string'
          ? JSON.parse(order.items || '[]')
          : [];
    const shipping =
        typeof order.shipping_address === 'string'
            ? JSON.parse(order.shipping_address || '{}')
            : order.shipping_address || order.shippingAddress || {};

    const customerName = order.customer_name || order.customerName || 'Customer';
    const customerEmail = order.customer_email || order.customerEmail || '';
    const customerPhone = order.customer_phone || order.customerPhone || '';
    const shippingCost = Number(order.shipping_cost ?? order.shippingCost ?? 0);
    const discountAmount = Number(order.discount_amount ?? order.discountAmount ?? 0);
    const subtotal = Number(order.subtotal ?? 0);
    const total = Number(order.total ?? 0);

    const addressParts = [shipping.address, shipping.city, shipping.state, shipping.country].filter(Boolean);
    const zoneSummary = [shipping.deliveryZoneLabel, shipping.deliveryEta].filter(Boolean).join(' · ');

    const itemsRowsHtml = items
        .map(item => {
            const qty = Number(item.quantity || 1);
            const lineTotal = Number(item.price || 0) * qty;
            return `
                <tr>
                    <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb;">
                        <strong>${escapeHtml(item.name || item.id)}</strong><br>
                        <span style="font-size: 12px; color: #6b7280;">${escapeHtml(item.color || 'Default')} / ${escapeHtml(item.size || 'OS')}</span>
                    </td>
                    <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; text-align: center;">${qty}</td>
                    <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; text-align: right; font-weight: 600;">${formatNgn(lineTotal)}</td>
                </tr>
            `;
        })
        .join('');

    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 620px; margin: 0 auto; padding: 20px; color: #111111;">
            <div style="background: #0a0a0a; color: #ffffff; padding: 18px 22px; border-radius: 8px 8px 0 0;">
                <h2 style="margin: 0; font-size: 18px; letter-spacing: 0.08em; text-transform: uppercase;">New Paid Order &middot; ${escapeHtml(order.id)}</h2>
            </div>
            <div style="background: #ffffff; padding: 20px 22px; border: 1px solid #e5e7eb; border-top: 0; border-radius: 0 0 8px 8px;">
                <p style="margin: 0 0 14px; font-size: 15px;">A new order has been paid on <strong>LA VAGUE</strong> for <strong>${formatNgn(total)}</strong>.</p>

                <div style="background: #f9fafb; padding: 14px 16px; border-radius: 6px; margin-bottom: 18px; font-size: 14px;">
                    <p style="margin: 0 0 6px;"><strong>Customer:</strong> ${escapeHtml(customerName)}</p>
                    <p style="margin: 0 0 6px;"><strong>Email:</strong> ${escapeHtml(customerEmail)}</p>
                    ${customerPhone ? `<p style="margin: 0 0 6px;"><strong>Phone:</strong> ${escapeHtml(customerPhone)}</p>` : ''}
                    ${zoneSummary ? `<p style="margin: 0 0 6px;"><strong>Delivery Zone:</strong> ${escapeHtml(zoneSummary)}</p>` : ''}
                    <p style="margin: 0;"><strong>Address:</strong> ${escapeHtml(addressParts.join(', ') || 'N/A')}</p>
                </div>

                <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 16px;">
                    <thead>
                        <tr style="background: #f3f4f6; text-align: left;">
                            <th style="padding: 8px;">Item</th>
                            <th style="padding: 8px; text-align: center;">Qty</th>
                            <th style="padding: 8px; text-align: right;">Total</th>
                        </tr>
                    </thead>
                    <tbody>${itemsRowsHtml}</tbody>
                </table>

                <div style="font-size: 14px; text-align: right; line-height: 1.7; margin-bottom: 20px;">
                    <div>Subtotal: ${formatNgn(subtotal)}</div>
                    ${discountAmount > 0 ? `<div style="color: #16a34a;">Discount${order.discount_code ? ` (${escapeHtml(order.discount_code)})` : ''}: -${formatNgn(discountAmount)}</div>` : ''}
                    <div>Delivery: ${shippingCost === 0 ? 'FREE' : formatNgn(shippingCost)}</div>
                    <div style="font-size: 16px; font-weight: 700; margin-top: 4px;">Total Paid: ${formatNgn(total)}</div>
                </div>

                <p style="margin: 0;">
                    <a href="https://la-vague.store/admin.html" style="background: #dc2626; color: #ffffff; padding: 12px 22px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: 600;">
                        Open Order in Admin
                    </a>
                </p>
            </div>
        </div>
    `;

    const itemLines = items.map(
        i =>
            `- ${i.name || i.id} (${i.color || 'Default'} / ${i.size || 'OS'}) x${i.quantity} = ${formatNgn(Number(i.price || 0) * Number(i.quantity || 1))}`
    );
    const text = [
        `New paid order on LA VAGUE: ${order.id}`,
        `Customer: ${customerName} (${customerEmail}${customerPhone ? `, ${customerPhone}` : ''})`,
        ...(zoneSummary ? [`Delivery Zone: ${zoneSummary}`] : []),
        `Address: ${addressParts.join(', ') || 'N/A'}`,
        '',
        'Items:',
        ...itemLines,
        '',
        `Subtotal: ${formatNgn(subtotal)}`,
        ...(discountAmount > 0 ? [`Discount: -${formatNgn(discountAmount)}`] : []),
        `Delivery: ${shippingCost === 0 ? 'FREE' : formatNgn(shippingCost)}`,
        `Total Paid: ${formatNgn(total)}`,
        '',
        'Manage order: https://la-vague.store/admin.html'
    ].join('\n');

    await sendEmail({
        to: adminEmail,
        replyTo: customerEmail || undefined,
        subject: `New Order ${order.id} (${formatNgn(total)}) - LA VAGUE`,
        html,
        text
    });

    return { success: true, to: adminEmail };
}

/**
 * Send low-stock alert to admin when purchased variants drop to or below threshold
 */
export async function sendLowStockAlertNotification({ items = [], orderId = '', threshold = 5, to = '' } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
        return { success: false, reason: 'no_low_stock_items' };
    }

    const adminEmail = resolveAdminRecipient(to);

    if (process.env.EMAIL_TEST_MODE === 'true') {
        console.log('[EMAIL TEST MODE] Would send low-stock alert:', { to: adminEmail, count: items.length, orderId });
        return { success: true, testMode: true, to: adminEmail };
    }
    if (!isEmailConfigured()) {
        return { success: false, reason: 'email_not_configured' };
    }

    const hasOutOfStock = items.some(item => Number(item.remaining) <= 0);
    const subjectPrefix = hasOutOfStock ? 'Out of Stock Alert' : 'Low Stock Alert';

    const rowsHtml = items
        .map(item => {
            const remaining = Math.max(0, Number(item.remaining || 0));
            const statusBadge =
                remaining === 0
                    ? '<span style="background: #fee2e2; color: #b91c1c; padding: 3px 8px; border-radius: 999px; font-size: 12px; font-weight: 700;">OUT OF STOCK (0)</span>'
                    : `<span style="background: #fef3c7; color: #92400e; padding: 3px 8px; border-radius: 999px; font-size: 12px; font-weight: 700;">${remaining} left</span>`;
            return `
                <tr>
                    <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; font-weight: 600;">${escapeHtml(item.productName || item.productId)}</td>
                    <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; color: #4b5563;">${escapeHtml(item.variantKey || `${item.color || ''}-${item.size || ''}`)}</td>
                    <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; text-align: right;">${statusBadge}</td>
                </tr>
            `;
        })
        .join('');

    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111111;">
            <div style="background: #0a0a0a; color: #ffffff; padding: 18px 22px; border-radius: 8px 8px 0 0;">
                <h2 style="margin: 0; font-size: 18px; letter-spacing: 0.08em; text-transform: uppercase;">LA VAGUE &middot; ${subjectPrefix}</h2>
            </div>
            <div style="background: #ffffff; padding: 20px 22px; border: 1px solid #e5e7eb; border-top: 0; border-radius: 0 0 8px 8px;">
                <p style="margin: 0 0 14px; font-size: 14px;">
                    The following item${items.length === 1 ? '' : 's'} reached ${threshold} or fewer units in stock${orderId ? ` after order <strong>${escapeHtml(orderId)}</strong>` : ''}:
                </p>
                <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 20px;">
                    <thead>
                        <tr style="background: #f3f4f6; text-align: left;">
                            <th style="padding: 8px;">Product</th>
                            <th style="padding: 8px;">Variant</th>
                            <th style="padding: 8px; text-align: right;">Remaining</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
                <p style="margin: 0;">
                    <a href="https://la-vague.store/admin.html" style="background: #dc2626; color: #ffffff; padding: 12px 22px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: 600;">
                        Restock in Admin
                    </a>
                </p>
            </div>
        </div>
    `;

    const textLines = [
        `LA VAGUE ${subjectPrefix}${orderId ? ` (after order ${orderId})` : ''}:`,
        ...items.map(
            i =>
                `- ${i.productName || i.productId} (${i.variantKey || `${i.color || ''}-${i.size || ''}`}): ${Number(i.remaining || 0) === 0 ? 'OUT OF STOCK (0)' : `${i.remaining} left`}`
        ),
        '',
        'Restock in Admin: https://la-vague.store/admin.html'
    ];

    await sendEmail({
        to: adminEmail,
        subject: `${subjectPrefix} (${items.length} item${items.length === 1 ? '' : 's'}) - LA VAGUE`,
        html,
        text: textLines.join('\n')
    });

    return { success: true, to: adminEmail };
}

export default {
    sendOrderConfirmation,
    sendOrderStatusUpdate,
    testEmailConfig,
    previewEmail,
    sendTestEmail,
    getEmailQueueStats,
    isEmailConfigured,
    getEmailConfig,
    sendReviewConfirmationEmail,
    sendNewReviewNotification,
    sendContactNotification,
    sendAdminNewOrderNotification,
    sendLowStockAlertNotification,
    resolveAdminRecipient,
    DEFAULT_SUPPORT_EMAIL
};
