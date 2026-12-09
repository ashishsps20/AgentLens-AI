import { config } from '../config.js';
import { authenticate, accessSeconds } from '../services/auth.service.js';
import { ApiError } from './error-handler.js';

const accessCookie = 'agentlens_access';
const refreshCookie = 'agentlens_refresh';

export function readAuthCookies(req) {
  const cookies = (req.get('Cookie') ?? '').split(';').map(cookie => cookie.trim());
  const read = name => cookies.find(cookie => cookie.startsWith(name + '='))?.slice(name.length + 1);
  return { access: read(accessCookie), refresh: read(refreshCookie) };
}

const options = path => ({
  httpOnly: true,
  secure: config.NODE_ENV === 'production',
  sameSite: config.AUTH_COOKIE_SAME_SITE,
  partitioned: config.AUTH_COOKIE_SAME_SITE === 'none',
  path,
});

export function setAuthCookies(res, tokens) {
  res.cookie(accessCookie, tokens.access, { ...options('/api'), maxAge: accessSeconds * 1000 });
  res.cookie(refreshCookie, tokens.refresh, { ...options('/api/auth'), expires: tokens.expiresAt });
}
export function clearAuthCookies(res) {
  res.clearCookie(accessCookie, options('/api'));
  res.clearCookie(refreshCookie, options('/api/auth'));
}

export function requireWriteOrigin(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('Origin') !== new URL(config.FRONTEND_ORIGIN).origin) {
    return next(new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin does not match the configured frontend.'));
  }
  return next();
}

export async function requireUser(req, res, next) {
  res.locals.userId = await authenticate(readAuthCookies(req).access);
  next();
}
