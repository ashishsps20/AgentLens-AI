import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { config } from '../config.js';
import { ApiError } from '../middleware/error-handler.js';
import { AuthSession } from '../models/auth-session.js';
import { User } from '../models/user.js';

const deriveKey = promisify(scrypt);
export const accessSeconds = 15 * 60;
const refreshSeconds = 7 * 24 * 60 * 60;
const issuer = 'agentlens';
const digest = token => createHash('sha256').update(token).digest('hex');
const dummyHash = '0'.repeat(32) + ':' + '0'.repeat(128);
const invalidCredentials = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
export const authRequired = () => new ApiError(401, 'AUTH_REQUIRED', 'Sign in to access your workspace.');

export function account(user) {
  return { id: String(user._id), name: user.name, email: user.email };
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await deriveKey(password, salt, 64)).toString('hex');
}

export async function signUp({ name, email, password }) {
  const passwordHash = await hashPassword(password);
  try {
    return await User.create({ name, email, passwordHash });
  } catch (error) {
    if (error.code === 11000) throw new ApiError(409, 'EMAIL_IN_USE', 'An account already exists for this email.');
    throw error;
  }
}

export async function signIn({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const [salt, key] = (user?.passwordHash ?? dummyHash).split(':');
  const expected = Buffer.from(key, 'hex');
  const actual = await deriveKey(password, salt, 64);
  if (!timingSafeEqual(expected, actual) || !user) throw invalidCredentials();
  return user;
}

const audiences = { access: 'agentlens-api', refresh: 'agentlens-refresh' };
const secret = kind => kind === 'access' ? config.JWT_ACCESS_SECRET : config.JWT_REFRESH_SECRET;

function sign(kind, userId, sessionId, exp) {
  return jwt.sign({ sid: String(sessionId), exp }, secret(kind), {
    algorithm: 'HS256', issuer, audience: audiences[kind], subject: String(userId),
    jwtid: randomBytes(16).toString('hex'),
  });
}

export function verifyToken(kind, token) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  try {
    const claims = jwt.verify(token, secret(kind), { algorithms: ['HS256'], issuer, audience: audiences[kind] });
    if (!/^[a-f0-9]{24}$/.test(claims.sub) || !/^[a-f0-9]{24}$/.test(claims.sid) || !Number.isInteger(claims.exp)) return null;
    return { userId: new Types.ObjectId(claims.sub), _id: new Types.ObjectId(claims.sid), exp: claims.exp };
  } catch {
    return null;
  }
}

export async function startSession(user) {
  const _id = new Types.ObjectId();
  const exp = Math.floor(Date.now() / 1000) + refreshSeconds;
  const refresh = sign('refresh', user._id, _id, exp);
  await AuthSession.create({ _id, userId: user._id, refreshHash: digest(refresh), expiresAt: new Date(exp * 1000) });
  return tokens(user._id, _id, exp, refresh);
}

function tokens(userId, _id, exp, refresh) {
  return { refresh, expiresAt: new Date(exp * 1000),
    access: sign('access', userId, _id, Math.floor(Date.now() / 1000) + accessSeconds) };
}

export async function authenticate(token) {
  const claims = verifyToken('access', token);
  if (!claims) throw authRequired();
  const { userId, _id } = claims;
  if (!await AuthSession.exists({ _id, userId, expiresAt: { $gt: new Date() } })) throw authRequired();
  return userId;
}

export async function rotateSession(token) {
  const claims = verifyToken('refresh', token);
  if (!claims) throw authRequired();
  const { userId, _id, exp } = claims;
  const refresh = sign('refresh', userId, _id, exp);
  const result = await AuthSession.updateOne(
    { _id, userId, refreshHash: digest(token), expiresAt: { $gt: new Date() } },
    { $set: { refreshHash: digest(refresh) } }
  );
  if (!result.modifiedCount) throw authRequired();
  return tokens(userId, _id, exp, refresh);
}

export async function revokeSession(access, refresh) {
  const current = verifyToken('access', access);
  const fallback = current ? null : verifyToken('refresh', refresh);
  if (current) await AuthSession.deleteOne({ _id: current._id, userId: current.userId });
  else if (fallback) await AuthSession.deleteOne({
    _id: fallback._id, userId: fallback.userId, refreshHash: digest(refresh),
  });
}
