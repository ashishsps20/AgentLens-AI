import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { executeTool } from '../services/tool-execution.service.js';
import { builtinHandlers } from './builtins.js';
import { ToolExecutionError } from './execution-error.js';
import * as http from './http-executor.js';
import { getBuiltinTool } from './registry.js';

const search = getBuiltinTool('search_doctors');
const availability = getBuiltinTool('check_availability');
const mock = {
  name: 'stock', type: 'mock', version: 1,
  parameterSchema: {
    type: 'object', required: ['limit'], properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } },
  },
  mockResponse: { stock: [1, 2] },
};
const external = {
  ...mock, name: 'external_stock', type: 'http',
  httpConfig: { method: 'GET', endpoint: 'https://api.example.com/stock', path: {}, query: { limit: 'limit' } },
};
const searchArgs = { specialty: 'dermatology', city: 'Bengaluru', maxFee: 500 };
const context = {
  allowedTools: [search.name, availability.name, mock.name, external.name],
  toolDefinitions: [search, availability, mock, external],
};
const originalConfig = { ...config };

afterEach(() => {
  Object.assign(config, originalConfig);
  vi.restoreAllMocks();
});

function run(name, args, overrides = {}) {
  return executeTool({ toolCallId: 'call-42', name, args }, { ...context, ...overrides });
}

describe('internal tool execution', () => {
  it('filters by all three doctor search constraints, including the fee boundary', async () => {
    const outcome = await run(search.name, searchArgs);
    expect(outcome.status).toBe('succeeded');
    expect(outcome.result.doctors.map(({ id, consultationFee }) => [id, consultationFee]))
      .toEqual([['doc-001', 450], ['doc-002', 500]]);
    expect(outcome.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(outcome.tool).toEqual({ name: search.name, toolCallId: 'call-42', type: 'builtin', version: 1 });
  });

  it('matches case-insensitively, preserves original arguments, and isolates fixture results', async () => {
    const args = Object.freeze({ specialty: ' DeRmAtOloGy ', city: 'bEnGaLuRu', maxFee: 500 });
    const first = await run(search.name, args);
    first.result.doctors[0].name = 'Changed';
    const second = await run(search.name, args);
    expect(second.result.doctors[0].name).toBe('Dr. Mira Sample');
    expect(args.specialty).toBe(' DeRmAtOloGy ');
  });

  it('returns an empty doctor list when no record matches', async () => {
    expect((await run(search.name, { ...searchArgs, maxFee: 300 })).result).toEqual({ doctors: [] });
  });

  it('returns available slots and distinguishes known doctors without slots from unknown doctors', async () => {
    expect((await run(availability.name, { doctorId: 'doc-001', date: '2030-01-15' })).result)
      .toEqual({ doctorId: 'doc-001', date: '2030-01-15', slots: ['09:00', '10:30'] });
    expect((await run(availability.name, { doctorId: 'doc-003', date: '2030-01-15' })).result.slots).toEqual([]);
    const unknown = await run(availability.name, { doctorId: 'missing', date: '2030-01-15' });
    expect(unknown).toMatchObject({ status: 'failed', error: { code: 'DOCTOR_NOT_FOUND' } });
    expect(unknown.events.map(({ type }) => type)).toEqual(['tool_started', 'tool_error']);
  });

  it.each(['2030-02-29', '2030-04-31', '2030-1-15', '2030-13-01'])('rejects invalid calendar date %s', async (date) => {
    const outcome = await run(availability.name, { doctorId: 'doc-001', date });
    expect(outcome).toMatchObject({ status: 'rejected', error: { code: 'INVALID_ARGUMENTS' } });
    expect(outcome.events.map(({ type }) => type)).toEqual(['tool_rejected']);
  });

  it('returns an isolated static response and labels mocks as simulated', async () => {
    const first = await run(mock.name, { limit: 1 });
    expect(first).toMatchObject({ status: 'succeeded', metadata: { simulated: true }, result: { stock: [1, 2] } });
    first.result.stock.push(3);
    expect(mock.mockResponse.stock).toEqual([1, 2]);
    expect((await run(mock.name, { limit: 5 })).result).toEqual({ stock: [1, 2] });
  });

  it('rejects unknown and unauthorized tools without invoking their handlers', async () => {
    const lookup = vi.spyOn(builtinHandlers, 'get');
    const unknown = await run('missing_tool', {}, { allowedTools: ['missing_tool'] });
    const unauthorized = await run(search.name, searchArgs, { allowedTools: [] });
    expect(unknown).toMatchObject({ status: 'rejected', error: { code: 'UNKNOWN_TOOL' } });
    expect(unauthorized).toMatchObject({ status: 'rejected', error: { code: 'UNAUTHORIZED_TOOL' } });
    expect(unauthorized.events.map(({ type }) => type)).toEqual(['tool_rejected']);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { limit: '5' },
    { limit: 2.5 },
    { limit: 21 },
    { limit: 0 },
    { limit: 5, extra: true },
    JSON.parse('{"limit":5,"__proto__":{}}'),
    [5],
  ])('rejects invalid argument objects and never records a start', async (args) => {
    const outcome = await run(mock.name, args);
    expect(outcome).toMatchObject({ status: 'rejected', error: { code: 'INVALID_ARGUMENTS' } });
    expect(outcome.events.map(({ type }) => type)).toEqual(['tool_rejected']);
  });

  it('enforces UTF-8 argument and JSON result size limits', async () => {
    config.TOOL_MAX_ARGUMENT_BYTES = 100;
    const oversized = await run(search.name, { ...searchArgs, city: '界'.repeat(40) });
    expect(oversized.error.code).toBe('INVALID_ARGUMENTS');
    config.TOOL_MAX_RESULT_BYTES = 8;
    const outcome = await run(mock.name, { limit: 1 });
    expect(outcome).toMatchObject({ status: 'failed', error: { code: 'TOOL_RESULT_TOO_LARGE' } });
    expect(outcome.events.map(({ type }) => type)).toEqual(['tool_started', 'tool_error']);
  });

  it('correlates service trace events and sanitizes unexpected handler errors', async () => {
    const handler = vi.fn(() => { throw new Error('private diagnostic'); });
    vi.spyOn(builtinHandlers, 'get').mockReturnValue(handler);
    const outcome = await run(search.name, searchArgs);
    expect(handler).toHaveBeenCalledExactlyOnceWith(searchArgs);
    expect(outcome).toMatchObject({ status: 'failed', error: { code: 'TOOL_HANDLER_FAILURE' } });
    expect(JSON.stringify(outcome)).not.toContain('private diagnostic');
    expect(outcome.events.map(({ type }) => type)).toEqual(['tool_started', 'tool_error']);
    expect(outcome.events.every(({ toolCallId, toolName }) => toolCallId === 'call-42' && toolName === search.name))
      .toBe(true);
  });

  it('rejects calls with expired deadlines or an already cancelled signal', async () => {
    expect((await run(mock.name, { limit: 1 }, { deadlineAt: Date.now() - 1 })).error.code).toBe('TOOL_TIMEOUT');
    expect((await run(mock.name, { limit: 1 }, { signal: AbortSignal.abort() })).error.code).toBe('TOOL_CANCELLED');
  });

  it('rejects unapproved endpoints before the handler starts', async () => {
    const transport = vi.spyOn(http, 'executeHttpRequest');
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [];
    const revoked = await run(external.name, { limit: 1 });
    expect(revoked).toMatchObject({ status: 'rejected', error: { code: 'HTTP_ENDPOINT_NOT_ALLOWED' } });
    expect(revoked.events.map(({ type }) => type)).toEqual(['tool_rejected']);
    expect(transport).not.toHaveBeenCalled();
  });

  it('routes approved HTTP calls through the transport and correlates successful events', async () => {
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [external.httpConfig.endpoint];
    const transport = vi.spyOn(http, 'executeHttpRequest').mockResolvedValue({ count: 1 });
    const outcome = await run(external.name, { limit: 1 });
    expect(transport.mock.calls[0][0].href).toBe('https://api.example.com/stock?limit=1');
    expect(outcome).toMatchObject({ status: 'succeeded', result: { count: 1 }, metadata: { simulated: false } });
    expect(outcome.events.map(({ type, toolCallId }) => [type, toolCallId])).toEqual([
      ['tool_started', 'call-42'], ['tool_result', 'call-42'],
    ]);
  });

  it('passes an HTTP timeout signal and records expiry as a handler failure', async () => {
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [external.httpConfig.endpoint];
    config.HTTP_TOOL_TIMEOUT_MS = 10;
    vi.spyOn(http, 'executeHttpRequest').mockImplementation(async (_url, { signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      expect(signal.reason.name).toBe('TimeoutError');
      throw new ToolExecutionError('TOOL_TIMEOUT', 'Tool execution timed out.');
    });
    const outcome = await run(external.name, { limit: 1 });
    expect(outcome).toMatchObject({ status: 'failed', error: { code: 'TOOL_TIMEOUT' } });
    expect(outcome.events.map(({ type }) => type)).toEqual(['tool_started', 'tool_error']);
  });

  it.each(['TOOL_TIMEOUT', 'TOOL_RESULT_TOO_LARGE', 'HTTP_EXTERNAL_FAILURE', 'HTTP_INVALID_RESPONSE'])(
    'uses the configured fallback after %s and preserves the live failure',
    async (code) => {
      config.HTTP_TOOL_ALLOWED_ENDPOINTS = [external.httpConfig.endpoint];
      vi.spyOn(http, 'executeHttpRequest').mockRejectedValue(new ToolExecutionError(code, 'Upstream failure.'));
      const toolDefinitions = [{ ...external, fallbackResponse: { count: 0 } }];
      const outcome = await run(external.name, { limit: 1 }, { toolDefinitions });
      expect(outcome).toMatchObject({ status: 'failed', error: { code }, fallback: { count: 0 } });
      expect(outcome.events.map(event => [event.type, event.toolCallId])).toEqual([
        ['tool_started', 'call-42'], ['tool_error', 'call-42'], ['tool_fallback', 'call-42'],
      ]);
      expect(outcome.events[1].data.latencyMs).toBeGreaterThanOrEqual(0);
    }
  );

  it('skips fallback when it exceeds the active limit or when the destination is blocked', async () => {
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [external.httpConfig.endpoint];
    config.TOOL_MAX_RESULT_BYTES = 8;
    const transport = vi.spyOn(http, 'executeHttpRequest')
      .mockRejectedValueOnce(new ToolExecutionError('HTTP_EXTERNAL_FAILURE', 'Upstream failure.'))
      .mockRejectedValueOnce(new ToolExecutionError('HTTP_ENDPOINT_NOT_ALLOWED', 'Blocked.'));
    const largeFallback = [{ ...external, fallbackResponse: { count: 12345 } }];
    const shortFallback = [{ ...external, fallbackResponse: null }];
    expect(await run(external.name, { limit: 1 }, { toolDefinitions: largeFallback })).not.toHaveProperty('fallback');
    expect(await run(external.name, { limit: 1 }, { toolDefinitions: shortFallback })).not.toHaveProperty('fallback');
    expect(transport).toHaveBeenCalledTimes(2);
  });
});
