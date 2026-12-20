/**
 * LA VAGUE - Input Validation Middleware
 */

import { body, param, validationResult } from 'express-validator';

export const handleValidationErrors = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({
            success: false,
            error: 'Validation failed',
            details: errors.array().map(err => ({
                field: err.path,
                message: err.msg
            }))
        });
    }
    next();
};

export const validateCreateOrder = [
    body('customerEmail')
        .trim()
        .isEmail()
        // Keep dots and `+tag` sub-addresses: they are real, distinct inboxes for
        // most providers. express-validator strips Gmail dots by default, which
        // broke order tracking (an order stored as `prvdaxo@gmail.com` could not
        // be found by a customer typing `prvda.xo@gmail.com`). Lowercase only.
        .normalizeEmail({ gmail_remove_dots: false, gmail_remove_plus_address: false })
        .withMessage('Valid email is required'),
    body('customerName')
        .trim()
        .isLength({ min: 2, max: 100 })
        .escape()
        .withMessage('Name must be between 2 and 100 characters'),
    body('customerPhone')
        .optional()
        .trim()
        .matches(/^[\d\s\-+()]{7,20}$/)
        .withMessage('Invalid phone number format'),
    body('shippingAddress').isObject().withMessage('Shipping address is required'),
    body('shippingAddress.address')
        .trim()
        .isLength({ min: 5, max: 200 })
        .escape()
        .withMessage('Address must be between 5 and 200 characters'),
    body('shippingAddress.apartment')
        .optional()
        .trim()
        .isLength({ max: 100 })
        .escape()
        .withMessage('Apartment must be less than 100 characters'),
    body('shippingAddress.city')
        .trim()
        .isLength({ min: 2, max: 50 })
        .escape()
        .withMessage('City must be between 2 and 50 characters'),
    body('shippingAddress.state')
        .trim()
        .isLength({ min: 2, max: 50 })
        .escape()
        .withMessage('State must be between 2 and 50 characters'),
    body('shippingAddress.deliveryZone')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 60 })
        .matches(/^[a-z0-9_]+$/i)
        .withMessage('Invalid delivery area'),
    body('shippingAddress.zip')
        .trim()
        .matches(/^[\w\-\s]{3,10}$/)
        .withMessage('Invalid zip/postal code'),
    body('shippingMethod')
        .optional()
        .trim()
        .isIn(['standard', 'express', 'location'])
        .withMessage('Invalid shipping method'),
    body('items').isArray({ min: 1, max: 50 }).withMessage('Order must contain 1-50 items'),
    body('items.*.id')
        .trim()
        .matches(/^[\w-]{1,50}$/)
        .withMessage('Invalid item ID'),
    body('items.*.quantity').isInt({ min: 1, max: 100 }).withMessage('Quantity must be between 1 and 100'),
    body('items.*.color')
        .trim()
        .isLength({ min: 1, max: 80 })
        .custom(value => !/[<>]/.test(value))
        .withMessage('Invalid item color'),
    body('items.*.size')
        .trim()
        .isLength({ min: 1, max: 40 })
        .custom(value => !/[<>]/.test(value))
        .withMessage('Invalid item size'),
    body('discountCode')
        .optional({ nullable: true })
        .trim()
        .isLength({ min: 1, max: 50 })
        .matches(/^[A-Za-z0-9_-]+$/)
        .withMessage('Invalid discount code'),
    body('total').isInt({ min: 0, max: 10000000 }).withMessage('Invalid total'),
    body('paymentMethod').trim().isIn(['paystack']).withMessage('Invalid payment method'),
    body('notes')
        .optional()
        .trim()
        .isLength({ max: 1000 })
        .escape()
        .withMessage('Notes must be less than 1000 characters'),
    handleValidationErrors
];

export const validateAdminLogin = [
    body('password').isString().isLength({ min: 1, max: 200 }).withMessage('Password is required'),
    handleValidationErrors
];

export const validateAdminPasswordChange = [
    body('currentPassword').isString().isLength({ min: 1, max: 200 }).withMessage('Current password is required'),
    body('newPassword')
        .isString()
        .isLength({ min: 12, max: 200 })
        .withMessage('New password must be between 12 and 200 characters')
        .custom((value, { req }) => {
            if (value === req.body.currentPassword) {
                throw new Error('New password must be different from current password');
            }
            return true;
        }),
    handleValidationErrors
];

export const validateUpdateOrderStatus = [
    param('id')
        .trim()
        .matches(/^[\w-]{3,50}$/)
        .withMessage('Invalid order ID format'),
    body('status')
        .trim()
        .isIn(['pending', 'processing', 'shipped', 'delivered', 'cancelled'])
        .withMessage('Invalid status value'),
    handleValidationErrors
];

export const validateContactForm = [
    body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name must be between 2 and 100 characters'),
    body('email')
        .trim()
        .isEmail()
        // See validateCreateOrder: preserve dots and `+tag` sub-addresses.
        .normalizeEmail({ gmail_remove_dots: false, gmail_remove_plus_address: false })
        .withMessage('Valid email is required'),
    body('subject')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 200 })
        .withMessage('Subject must be less than 200 characters'),
    body('phone')
        .optional({ values: 'falsy' })
        .trim()
        .matches(/^[\d\s\-+()]{7,25}$/)
        .withMessage('Please enter a valid phone number'),
    body('orderNumber')
        .optional({ values: 'falsy' })
        .trim()
        .matches(/^[A-Za-z0-9_-]{3,40}$/)
        .withMessage('Order number format is invalid'),
    body('message')
        .trim()
        .isLength({ min: 10, max: 5000 })
        .withMessage('Message must be between 10 and 5000 characters'),
    handleValidationErrors
];

export const validateId = (field = 'id') => [
    param(field)
        .trim()
        .matches(/^[\w-]{3,50}$/)
        .withMessage(`Invalid ${field} format`),
    handleValidationErrors
];

export const validateReview = [
    param('id')
        .trim()
        .matches(/^[\w-]{1,100}$/)
        .withMessage('Invalid product ID format'),
    body('customerEmail')
        .trim()
        .isEmail()
        .normalizeEmail({ gmail_remove_dots: false, gmail_remove_plus_address: false })
        .withMessage('Valid email is required'),
    body('customerName').trim().isLength({ min: 1, max: 100 }).withMessage('Name must be between 1 and 100 characters'),
    body('rating').isInt({ min: 1, max: 5 }).toInt().withMessage('Rating must be an integer between 1 and 5'),
    body('title')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 150 })
        .withMessage('Title must be less than 150 characters'),
    body('reviewText')
        .trim()
        .isLength({ min: 1, max: 2000 })
        .withMessage('Review text must be between 1 and 2000 characters'),
    body('orderId')
        .optional({ values: 'falsy' })
        .trim()
        .matches(/^[\w-]{3,50}$/)
        .withMessage('Invalid order ID format'),
    body('photos').optional().isArray({ max: 5 }).withMessage('Photos must be an array of at most 5 items'),
    body('photos.*')
        .optional()
        .isString()
        .trim()
        .isURL({ protocols: ['http', 'https'], require_protocol: true })
        .withMessage('Invalid photo URL'),
    handleValidationErrors
];

export const validateWaitlist = [
    param('id')
        .trim()
        .matches(/^[\w-]{1,100}$/)
        .withMessage('Invalid product ID format'),
    body('email')
        .trim()
        .isEmail()
        .normalizeEmail({ gmail_remove_dots: false, gmail_remove_plus_address: false })
        .withMessage('Valid email is required'),
    body('name')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 100 })
        .escape()
        .withMessage('Name must be less than 100 characters'),
    body('variantKey')
        .optional({ values: 'falsy' })
        .trim()
        .isLength({ max: 120 })
        .custom(value => !/[<>]/.test(value))
        .withMessage('Variant must be less than 120 characters'),
    handleValidationErrors
];
