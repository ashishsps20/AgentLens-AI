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

it('requires an authenticated session on every workspace route even for the allowed CORS origin', async () => {
  const root = '/api/agents';
  const agent = root + '/' + 'a'.repeat(24);
  const child = 'b'.repeat(24);
  const routes = [
    ['get', '/api/workspace'], ['get', '/api/tools'], ['post', '/api/tools'], ['get', '/api/tools/inventory'],
    ['get', root], ['post', root], ['get', agent], ['patch', agent],
  ];
  for (const resource of ['versions', 'executions', 'test-cases', 'regressions']) {
    const url = agent + '/' + resource;
    routes.push(['get', url], ['post', url], ['get', url + '/' + child]);
  }
  routes.push(['patch', agent + '/test-cases/' + child], ['post', agent + '/test-cases/' + child + '/run']);
  for (const [method, url] of routes) {
    const res = await request(app)[method](url).set('Origin', new URL(config.FRONTEND_ORIGIN).origin);
    expect([res.status, res.body.error?.code], method + ' ' + url).toEqual([401, 'AUTH_REQUIRED']);
  }
});
