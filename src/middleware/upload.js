import multer from 'multer';
import { APIError } from './errorHandler.js';

const storage = multer.memoryStorage();

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

export function hasValidImageSignature(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
    ) {
        return true;
    }
    // GIF: GIF87a or GIF89a
    if (buffer.length >= 6) {
        const gifHeader = buffer.subarray(0, 6).toString('ascii');
        if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') return true;
    }
    // WebP: RIFF....WEBP
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
        return true;
    }
    // AVIF: ISO BMFF ftyp box containing avif / avis / mif1
    if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
        const brand = buffer.subarray(8, 12).toString('ascii');
        if (brand === 'avif' || brand === 'avis' || brand === 'mif1') return true;
    }
    return false;
}

export function validateUploadedImages(req, res, next) {
    const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
    for (const file of files) {
        if (!hasValidImageSignature(file?.buffer)) {
            return next(
                new APIError(
                    'Invalid or corrupted image file. Only genuine JPEG, PNG, WebP, GIF, and AVIF images are allowed.',
                    400,
                    'VALIDATION_ERROR'
                )
            );
        }
    }
    return next();
}

export const upload = multer({
    storage: storage,
    limits: {
        fileSize: 10 * 1024 * 1024, // 10MB limit per image
        files: 5 // Max 5 files
    },
    fileFilter: (req, file, cb) => {
        if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(
                new APIError(
                    'Only JPEG, PNG, WebP, GIF, and AVIF image files are allowed',
                    400,
                    'VALIDATION_ERROR'
                ),
                false
            );
        }
    }
});
