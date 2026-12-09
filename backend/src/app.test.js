import request from 'supertest';
import { expect, it } from 'vitest';
import { app } from './app.js';
import { config } from './config.js';

it('serves the health response with the configured frontend origin', async () => {
  const origin = new URL(config.FRONTEND_ORIGIN).origin;
  await request(app)
    .get('/api/health')
    .set('Origin', origin)
    .expect('Access-Control-Allow-Origin', origin)
    .expect(200, { status: 'ok' });
});
