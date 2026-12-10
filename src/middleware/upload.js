import multer from 'multer';
import { APIError } from './errorHandler.js';

const storage = multer.memoryStorage();

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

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
