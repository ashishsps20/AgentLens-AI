import rateLimit from 'express-rate-limit';
import { ApiError } from './error-handler.js';

export const executionRateLimit = rateLimit({
  windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (_req, _res, next) => next(new ApiError(429, 'EXECUTION_RATE_LIMITED', 'Too many execution requests.')),
});

export function cancelOnDisconnect(res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once('close', onClose);
  return { signal: controller.signal, dispose: () => res.off('close', onClose) };
}
