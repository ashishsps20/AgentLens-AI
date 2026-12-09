import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { config } from '../config.js';
import { AuthSession } from '../models/auth-session.js';

export const userId = new Types.ObjectId('000000000000000000000111');
const sid = '000000000000000000000222';
export const origin = new URL(config.FRONTEND_ORIGIN).origin;
export const token = jwt.sign({ sid }, config.JWT_ACCESS_SECRET, {
  algorithm: 'HS256', issuer: 'agentlens', audience: 'agentlens-api', subject: String(userId), expiresIn: '1h',
});
export function mockActiveSession() {
  return vi.spyOn(AuthSession, 'exists').mockImplementation(async (filter) =>
    String(filter._id) === sid && String(filter.userId) === String(userId) ? { _id: filter._id } : null);
}
export function authenticated(request) {
  return request.set('Origin', origin).set('Cookie', 'agentlens_access=' + token);
}
