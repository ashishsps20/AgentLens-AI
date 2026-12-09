import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { clearAuthCookies, readAuthCookies, requireUser, setAuthCookies } from '../middleware/auth.js';
import { ApiError } from '../middleware/error-handler.js';
import { validate } from '../middleware/validate.js';
import { User } from '../models/user.js';
import { account, authRequired, revokeSession, rotateSession, signIn, signUp, startSession } from '../services/auth.service.js';

const email = z.email().max(254).transform(value => value.toLowerCase());
const login = z.strictObject({ email, password: z.string().min(1).max(128) });
const signup = login.extend({ name: z.string().trim().min(1).max(100), password: z.string().min(8).max(128) });
const limit = rateLimit({
  windowMs: 15 * 60_000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (_req, _res, next) => next(new ApiError(429, 'AUTH_RATE_LIMITED', 'Too many sign-in attempts. Try again later.')),
});

export const authRouter = Router();
authRouter.post('/signup', limit, validate({ body: signup }), async (_req, res) => {
  const user = await signUp(res.locals.input.body);
  setAuthCookies(res, await startSession(user));
  res.status(201).json({ data: account(user) });
});
authRouter.post('/login', limit, validate({ body: login }), async (req, res) => {
  const user = await signIn(res.locals.input.body);
  const { access, refresh } = readAuthCookies(req);
  await revokeSession(access, refresh);
  setAuthCookies(res, await startSession(user));
  res.json({ data: account(user) });
});
authRouter.post('/refresh', async (req, res) => {
  setAuthCookies(res, await rotateSession(readAuthCookies(req).refresh));
  res.sendStatus(204);
});
authRouter.post('/logout', async (req, res) => {
  const { access, refresh } = readAuthCookies(req);
  await revokeSession(access, refresh);
  clearAuthCookies(res);
  res.sendStatus(204);
});
authRouter.get('/me', requireUser, async (_req, res) => {
  const user = await User.findById(res.locals.userId);
  if (!user) throw authRequired();
  res.json({ data: account(user) });
});
