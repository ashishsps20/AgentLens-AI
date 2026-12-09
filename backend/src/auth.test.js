import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { app } from './app.js';
import { config } from './config.js';
import { User, AuthSession } from './models/index.js';

const origin = new URL(config.FRONTEND_ORIGIN).origin;
const post = (path, cookie) => request(app).post('/api/auth/' + path)
  .set('Origin', origin).set('Cookie', cookie ?? '');
const cookie = (response, name) => response.headers['set-cookie'].find(value => value.startsWith(name + '=')).split(';')[0];
const access = response => cookie(response, 'agentlens_access');
const refresh = response => cookie(response, 'agentlens_refresh');
const me = cookieValue => request(app).get('/api/auth/me').set('Cookie', cookieValue);
afterEach(() => vi.restoreAllMocks());

it('hashes passwords, rotates refresh JWTs, rejects expired access and revokes sessions on logout', async () => {
  let user;
  const sessions = new Map();
  vi.spyOn(User, 'create').mockImplementation(async fields => {
    user = { _id: new Types.ObjectId(), ...fields };
    return user;
  });
  vi.spyOn(User, 'findOne').mockImplementation(({ email }) => ({
    select: async () => user.email === email ? user : null,
  }));
  vi.spyOn(User, 'findById').mockImplementation(async id => user._id.equals(id) ? user : null);
  vi.spyOn(AuthSession, 'create').mockImplementation(async entry => {
    sessions.set(String(entry._id), { ...entry });
  });
  vi.spyOn(AuthSession, 'exists').mockImplementation(async ({ _id, userId }) =>
    sessions.get(String(_id))?.userId.equals(userId) ? { _id } : null);
  vi.spyOn(AuthSession, 'updateOne').mockImplementation(async (filter, update) => {
    const stored = sessions.get(String(filter._id));
    if (!stored || stored.refreshHash !== filter.refreshHash || !stored.userId.equals(filter.userId)) return { modifiedCount: 0 };
    Object.assign(stored, update.$set);
    return { modifiedCount: 1 };
  });
  vi.spyOn(AuthSession, 'deleteOne').mockImplementation(async ({ _id }) => sessions.delete(String(_id)));

  const password = 'a fictional passphrase';
  const email = 'someone@example.test';
  const signup = await post('signup').send({ name: 'A user', email: email.toUpperCase(), password }).expect(201);
  expect(signup.body).toEqual({ data: { id: String(user._id), name: 'A user', email } });
  expect(user.passwordHash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
  expect(signup.headers['set-cookie'].every(value => /HttpOnly/.test(value))).toBe(true);
  expect(signup.headers['access-control-allow-credentials']).toBe('true');
  expect(sessions.values().next().value.refreshHash).toMatch(/^[a-f0-9]{64}$/);
  await me(access(signup)).expect(200);
  await me(refresh(signup).replace('agentlens_refresh=', 'agentlens_access=')).expect(401);

  const initial = jwt.decode(access(signup).split('=')[1]);
  const expired = jwt.sign({ ...initial, exp: 1 }, config.JWT_ACCESS_SECRET);
  await me('agentlens_access=' + expired).expect(401);
  const rotated = await post('refresh', refresh(signup)).expect(204);
  expect(refresh(rotated)).not.toEqual(refresh(signup));
  await post('refresh', refresh(signup)).expect(401);
  await me(access(rotated)).expect(200);

  await request(app).post('/api/auth/logout').set('Origin', 'https://elsewhere.example')
    .set('Cookie', access(rotated)).expect(403);
  await post('logout', access(rotated)).expect(204);
  await me(access(rotated)).expect(401);
  await post('refresh', refresh(rotated)).expect(401);

  await post('login').send({ email, password: 'incorrect' }).expect(401);
  const login = await post('login').send({ email, password }).expect(200);
  await me(access(login)).expect(200);
});
