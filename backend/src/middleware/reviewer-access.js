import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { ApiError } from './error-handler.js';

const digest = (token) => createHash('sha256').update(token).digest();

export function requireReviewer(req, res, next) {
  const expected = config.REVIEWER_ACCESS_TOKEN;
  if (!expected) {
    return next(new ApiError(503, 'REVIEWER_ACCESS_UNCONFIGURED', 'Reviewer access has not been configured.'));
  }
  const supplied = /^Bearer ([A-Za-z0-9_-]{32,256})$/i.exec(req.get('Authorization') ?? '')?.[1];
  if (!supplied || !timingSafeEqual(digest(supplied), digest(expected))) {
    res.set('WWW-Authenticate', 'Bearer');
    return next(new ApiError(401, 'REVIEWER_ACCESS_REQUIRED', 'A valid reviewer token is required.'));
  }
  return next();
}
