import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const run = promisify(execFile);
const cwd = fileURLToPath(new URL('..', import.meta.url));

it.each([
  ['', 'MONGODB_URI is required in production'],
  ['invalid-mongodb-uri', 'MongoParseError'],
  ['mongodb://127.0.0.1:1/?directConnection=true', 'MongooseServerSelectionError'],
])('fails production startup before listening with MongoDB URI %j', async (uri, message) => {
  await expect(run(process.execPath, ['src/server.js'], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'access'.repeat(8),
      JWT_REFRESH_SECRET: 'refresh'.repeat(8),
      MONGODB_URI: uri,
      FRONTEND_ORIGIN: 'http://localhost:5173',
      PORT: '3000',
    },
    timeout: 15_000,
  })).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining(message),
    stdout: expect.not.stringContaining('AgentLens API listening'),
  });
}, 17_000);
