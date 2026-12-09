import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import * as models from '../src/models/index.js';
import { connectMongoDB } from '../src/services/mongodb.js';

const dbName = `agentlens_smoke_${randomUUID().replaceAll('-', '')}`;
let cookie;
let connection;
let server;
let step = 'connect disposable database';

try {
  // This process only writes to its generated database, never the URI's default database.
  connection = await connectMongoDB({ dbName });
  assert.equal(connection.name, dbName);
  await Promise.all(Object.values(models).map((model) => model.init()));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const api = `http://127.0.0.1:${server.address().port}/api`;

  async function send(path, body) {
    step = `${body ? 'POST' : 'GET'} ${path}`;
    const response = await fetch(api + path, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: new URL(config.FRONTEND_ORIGIN).origin, ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await response.json();
    if (!response.ok) {
      step += ` (HTTP ${response.status}, ${json.error?.code ?? 'unknown'})`;
      throw new Error('Request failed');
    }
    if (path === '/auth/signup') {
      cookie = response.headers.getSetCookie().find(value => value.startsWith('agentlens_access=')).split(';')[0];
    }
    return json.data;
  }

  await send('/auth/signup', { name: 'Smoke account', email: 'smoke@example.test', password: randomBytes(24).toString('hex') });
  await send('/tools', {
    name: 'sample_inventory', description: 'Returns the fictional current inventory count.', type: 'mock',
    parameterSchema: { type: 'object', properties: {} }, mockResponse: { stock: 12 },
  });

  async function verify(toolName, systemPrompt, input, checkResult) {
    const agent = await send('/agents', { name: `Smoke ${toolName}`, allowedTools: [toolName] });
    const agentPath = `/agents/${agent._id}`;
    const version = await send(`${agentPath}/versions`, { systemPrompt });
    const created = await send(`${agentPath}/executions`, { promptVersionId: version._id, input });
    const saved = await send(`${agentPath}/executions/${created._id}`);
    step = `verify ${toolName} (${saved.status}, ${saved.error?.code ?? 'no error'})`;
    assert.equal(saved.status, 'succeeded');
    assert(saved.finalResponse?.trim());
    assert(saved.traceSummary.complete);
    assert.equal(saved.configSnapshot.toolDefinitions[0].name, toolName);
    const call = saved.trace.find((event) => event.type === 'tool_call' && event.toolName === toolName);
    assert(call);
    const matchedEvents = saved.trace.filter((event) => event.toolCallId === call.toolCallId);
    assert.deepEqual(matchedEvents.map(({ type }) => type), ['tool_call', 'tool_started', 'tool_result']);
    checkResult(matchedEvents[2]);
    console.log(JSON.stringify({ tool: toolName, finalResponse: saved.finalResponse, events: saved.trace.length, metrics: saved.metrics }));
  }

  await verify('search_doctors',
    'Before answering, call search_doctors once with specialty Dermatology, city Bengaluru, and maxFee 500. '
      + 'Once you receive the results, summarize the fictional doctors and fees.',
    'Find fictional doctors in Dermatology in Bengaluru with a maximum fee of 500 INR.',
    ({ data }) => assert.deepEqual(data.result.doctors.map(({ id }) => id), ['doc-001', 'doc-002']));
  await verify('sample_inventory',
    'Always call sample_inventory once before answering. After it returns, report the stock count from the tool result.',
    'How many fictional items are currently in stock?',
    ({ data }) => {
      assert.equal(data.simulated, true);
      assert.deepEqual(data.result, { stock: 12 });
    });
} catch (error) {
  console.error(`Execution smoke failed during ${step} (${error.name}${Number.isInteger(error.code) ? ` ${error.code}` : ''}).`);
  process.exitCode = 1;
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (connection?.name === dbName) {
    try {
      await connection.dropDatabase();
      console.log('Disposable smoke database removed.');
    } catch {
      console.error(`Could not remove disposable database ${dbName}.`);
      process.exitCode = 1;
    }
  }
  await mongoose.disconnect();
}
