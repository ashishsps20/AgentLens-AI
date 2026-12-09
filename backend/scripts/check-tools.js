import assert from 'node:assert/strict';
import { executeTool } from '../src/services/tool-execution.service.js';
import { getBuiltinTool } from '../src/tools/registry.js';

const mock = {
  name: 'sample_inventory',
  description: 'Returns a fictional inventory response.',
  type: 'mock',
  version: 1,
  parameterSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  mockResponse: { inStock: true },
};
const definitions = [getBuiltinTool('search_doctors'), getBuiltinTool('check_availability'), mock];
const searchArgs = { specialty: 'dermatology', city: 'Bengaluru', maxFee: 500 };
const toolNames = definitions.map(({ name }) => name);

async function check(label, name, args, expected, { allowedTools = toolNames, toolDefinitions = definitions } = {}) {
  const outcome = await executeTool({ toolCallId: label, name, args }, { allowedTools, toolDefinitions });
  assert.equal(outcome.error?.code ?? outcome.status, expected);
  console.log(label, JSON.stringify({ result: outcome.result, error: outcome.error, events: outcome.events.map(({ type }) => type) }));
}

await check('doctor-search', 'search_doctors', searchArgs, 'succeeded');
await check('availability', 'check_availability', { doctorId: 'doc-001', date: '2030-01-15' }, 'succeeded');
await check('static-mock', mock.name, {}, 'succeeded');
await check('invalid-argument', 'search_doctors', { ...searchArgs, maxFee: '500' }, 'INVALID_ARGUMENTS');
await check('unauthorized', 'search_doctors', searchArgs, 'UNAUTHORIZED_TOOL', { allowedTools: [] });

if (process.argv.length > 2) {
  const [, , flag, endpoint] = process.argv;
  assert(flag === '--http' && endpoint && !/[{}]/.test(endpoint) && process.argv.length === 4,
    'Provide --http with one exact, approved HTTPS URL without placeholders.');
  const http = {
    name: 'approved_http_check',
    description: 'Checks an operator-approved JSON endpoint.',
    type: 'http',
    version: 1,
    parameterSchema: mock.parameterSchema,
    httpConfig: { method: 'GET', endpoint, path: {}, query: {} },
  };
  await check('approved-http', http.name, {}, 'succeeded', { allowedTools: [http.name], toolDefinitions: [http] });
}
