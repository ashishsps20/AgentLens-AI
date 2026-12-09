import { describe, expect, it, vi } from 'vitest';
import { readGeminiTurn } from '../services/gemini-functions.js';
import { executeTool } from '../services/tool-execution.service.js';
import { getBuiltinTool } from '../tools/registry.js';
import { runAgent } from './runner.js';

const search = getBuiltinTool('search_doctors');
const stock = {
  name: 'stock_lookup', type: 'mock', version: 1, description: 'Returns fictional stock.',
  parameterSchema: { type: 'object', properties: {} }, mockResponse: { stock: 12 },
};
const searchArgs = { specialty: 'Dermatology', city: 'Bengaluru', maxFee: 500 };
const settings = {
  model: 'gemini-test', maxRounds: 5, maxToolCalls: 10, timeoutMs: 5000, maxOutputTokens: 1024,
  maxTraceEvents: 100, maxTraceBytes: 524_288, allowedTools: [search.name, stock.name],
  toolDefinitions: [search, stock],
};
const input = '  Find fictional records.  ';

function turn(parts, usageMetadata) {
  return readGeminiTurn({
    candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata,
  }, 21);
}

function call(name, args, metadata = {}) {
  return { functionCall: { name, args }, ...metadata };
}

function run(provider, { overrides, extras, toolExecutor = executeTool } = {}) {
  return runAgent({
    input, systemPrompt: 'Use fictional records.', configSnapshot: { ...settings, ...overrides },
    reserveModelRequest: () => true, ...extras,
  }, { provider, toolExecutor });
}

describe('agent runner with mocked Gemini turns', () => {
  it('gives Gemini a labeled fallback including an explicit null and retains the failed HTTP outcome', async () => {
    const provider = vi.fn().mockResolvedValueOnce(turn([call(stock.name, {})]))
      .mockResolvedValueOnce(turn([{ text: 'The upstream timed out. The configured fallback is empty.' }]));
    const error = { code: 'TOOL_TIMEOUT', message: 'Tool execution timed out.' };
    const executor = vi.fn(async ({ name, toolCallId }) => ({
      tool: { name, toolCallId }, status: 'failed', error, fallback: null,
      events: [
        { type: 'tool_error', toolName: name, toolCallId, data: { error, toolType: 'http', latencyMs: 5000 } },
        { type: 'tool_fallback', toolName: name, toolCallId, data: { source: 'configured_fallback', result: null } },
      ],
    }));
    const record = await run(provider, { toolExecutor: executor });
    const response = provider.mock.calls[1][0].contents.at(-1).parts[0].functionResponse.response;
    expect(response).toMatchObject({ error, fallback: { source: 'configured_fallback', simulated: true, output: null } });
    expect(record.metrics).toMatchObject({ executedTools: 1, successfulTools: 0 });
    expect(record.finalResponse).toContain('configured fallback');
    expect(record.trace.find(event => event.type === 'tool_error')?.data.latencyMs).toBe(5000);
  });
  it('blocks credential-bearing model arguments before tool dispatch or a subsequent request', async () => {
    const privateValue = 'fictional-private-value';
    const provider = vi.fn().mockResolvedValue(turn([call(stock.name, { value: privateValue })]));
    const toolExecutor = vi.fn();
    const record = await run(provider, { toolExecutor, extras: { credentials: [privateValue] } });
    expect(record.error.code).toBe('EXECUTION_UNSAFE_RESPONSE');
    expect(toolExecutor).not.toHaveBeenCalled();
    expect(provider).toHaveBeenCalledOnce();
    expect(JSON.stringify(record)).not.toContain(privateValue);
  });

  it('continues with a sanitized handler error when a tool returns private data', async () => {
    const privateValue = 'fictional-private-value';
    const provider = vi.fn().mockResolvedValueOnce(turn([call(stock.name, {})]))
      .mockResolvedValueOnce(turn([{ text: 'Lookup unavailable.' }]));
    const record = await run(provider, { overrides: { toolDefinitions: [{ ...stock, mockResponse: { stock: privateValue } }] },
      extras: { credentials: [privateValue] } });
    const continuation = provider.mock.calls[1][0].contents;
    expect(continuation.at(-1).parts[0].functionResponse.response.error.code).toBe('TOOL_UNSAFE_RESULT');
    expect(record.trace.some(e => e.type === 'tool_error')).toBe(true);
    expect(JSON.stringify([record, continuation])).not.toContain(privateValue);
  });
  it('returns final text without running tools and does not fabricate token counts', async () => {
    const provider = vi.fn().mockResolvedValue(turn([{ text: 'No tools needed.' }]));
    const result = await run(provider, { overrides: { allowedTools: [], toolDefinitions: [] } });
    expect(result).toMatchObject({
      status: 'succeeded', finalResponse: 'No tools needed.',
      metrics: { modelRequests: 1, attemptedToolCalls: 0, executedTools: 0, tokenUsage: 'unavailable' },
    });
    expect(result.metrics).not.toHaveProperty('totalTokens');
    expect(provider.mock.calls[0][0].contents[0].parts[0].text).toBe(input);
    expect(result.trace.map(({ type }) => type)).toEqual(['model_request', 'model_response']);
  });

  it('finishes a single built-in call and aggregates the reported total independently of input and output', async () => {
    const provider = vi.fn()
      .mockResolvedValueOnce(turn([call(search.name, searchArgs)], { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 15 }))
      .mockResolvedValueOnce(turn([{ text: 'Two doctors match.' }], { promptTokenCount: 20, candidatesTokenCount: 5, totalTokenCount: 28 }));
    const result = await run(provider);
    expect(result).toMatchObject({
      status: 'succeeded', finalResponse: 'Two doctors match.',
      metrics: {
        modelRequests: 2, attemptedToolCalls: 1, executedTools: 1, successfulTools: 1,
        inputTokens: 30, outputTokens: 7, totalTokens: 43, tokenUsage: 'complete',
      },
    });
    expect(result.trace[2].data.arguments).toEqual(searchArgs);
    expect(result.trace[4].data.result.doctors.map(({ id }) => id)).toEqual(['doc-001', 'doc-002']);
  });

  it('processes calls in order across rounds and preserves opaque history without exposing it in the trace', async () => {
    const first = turn([
      { text: 'Working on it.' },
      call(search.name, searchArgs, { thoughtSignature: 'opaque-1' }),
      call(stock.name, {}),
    ], { promptTokenCount: 12, candidatesTokenCount: 3, totalTokenCount: 16 });
    const second = turn([call(stock.name, {}, { thoughtSignature: 'opaque-2' })], { promptTokenCount: 21 });
    const provider = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
      .mockResolvedValueOnce(turn([{ text: 'Final answer.' }]));
    const executor = vi.fn(executeTool);
    const result = await run(provider, { toolExecutor: executor });
    expect(result.status).toBe('succeeded');
    expect(executor.mock.calls.map(([request]) => request.name)).toEqual([search.name, stock.name, stock.name]);
    const lastContents = provider.mock.calls[2][0].contents;
    expect(lastContents[1]).toBe(first.content);
    expect(lastContents[3]).toBe(second.content);
    expect(lastContents[2].parts.map(({ functionResponse }) => functionResponse.name)).toEqual([search.name, stock.name]);
    expect(lastContents[4].parts[0].functionResponse.response.output).toEqual({ stock: 12 });
    expect(JSON.stringify(result.trace)).not.toContain('opaque-');
    expect(result.trace.map(({ type }) => type)).toEqual([
      'model_request', 'model_response', 'tool_call', 'tool_started', 'tool_result', 'tool_call', 'tool_started', 'tool_result',
      'model_request', 'model_response', 'tool_call', 'tool_started', 'tool_result', 'model_request', 'model_response',
    ]);
    for (const attempt of result.trace.filter(({ type }) => type === 'tool_call')) {
      expect(result.trace.filter(({ toolCallId }) => toolCallId === attempt.toolCallId).map(({ type }) => type))
        .toEqual(['tool_call', 'tool_started', 'tool_result']);
    }
    expect(result.metrics).toMatchObject({
      inputTokens: 33, outputTokens: 3, totalTokens: 16, tokenUsage: 'partial',
      attemptedToolCalls: 3, executedTools: 3,
    });
  });

  it('returns authorization, validation, and handler failures to Gemini and can still finish successfully', async () => {
    const availability = getBuiltinTool('check_availability');
    const first = turn([
      call(stock.name, {}),
      call(search.name, { ...searchArgs, maxFee: '500' }),
      call(availability.name, { doctorId: 'unknown', date: '2030-01-15' }),
    ]);
    const provider = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(turn([{ text: 'Could not complete the lookup.' }]));
    const result = await run(provider, {
      overrides: { allowedTools: [search.name, availability.name], toolDefinitions: [search, availability] },
    });
    const responses = provider.mock.calls[1][0].contents.at(-1).parts;
    expect(responses.map(({ functionResponse }) => functionResponse.response.error.code))
      .toEqual(['UNAUTHORIZED_TOOL', 'INVALID_ARGUMENTS', 'DOCTOR_NOT_FOUND']);
    expect(result.status).toBe('succeeded');
    expect(result.metrics).toMatchObject({ attemptedToolCalls: 3, executedTools: 1, rejectedTools: 2, successfulTools: 0 });
  });

  it('persists terminal provider error information in a partial trace', async () => {
    const failure = { status: 'error', error: { code: 'GEMINI_RATE_LIMIT', message: 'Quota exceeded.' } };
    const provider = vi.fn().mockResolvedValueOnce(turn([call(stock.name, {})])).mockResolvedValueOnce(failure);
    const result = await run(provider);
    expect(result).toMatchObject({ status: 'failed', error: failure.error });
    expect(result).not.toHaveProperty('finalResponse');
    expect(result.trace.at(-1)).toMatchObject({ type: 'error', data: { error: failure.error } });
    expect(result.metrics).toMatchObject({ modelRequests: 2, executedTools: 1 });
  });

  it('counts attempts beyond the cap and rejects them before handler invocation', async () => {
    const provider = vi.fn().mockResolvedValue(turn([call(stock.name, {}), call(stock.name, {})]));
    const executor = vi.fn(executeTool);
    const result = await run(provider, { toolExecutor: executor, overrides: { maxToolCalls: 1 } });
    expect(result).toMatchObject({ status: 'failed', error: { code: 'MAX_TOOL_CALLS' } });
    expect(executor).toHaveBeenCalledOnce();
    expect(result.metrics).toMatchObject({ attemptedToolCalls: 2, executedTools: 1, rejectedTools: 1 });
    expect(provider).toHaveBeenCalledOnce();
  });

  it('does not invoke tools when no model request remains to consume the results', async () => {
    const provider = vi.fn().mockResolvedValue(turn([call(stock.name, {})]));
    const executor = vi.fn(executeTool);
    const result = await run(provider, { overrides: { maxRounds: 1 }, toolExecutor: executor });
    expect(result.error.code).toBe('MAX_MODEL_REQUESTS');
    expect(executor).not.toHaveBeenCalled();
    expect(provider).toHaveBeenCalledOnce();
  });

  it('propagates the overall timeout and stops new work once the signal aborts', async () => {
    const provider = vi.fn(({ signal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve(turn([call(stock.name, {})])), { once: true });
    }));
    const executor = vi.fn(executeTool);
    const result = await run(provider, { overrides: { timeoutMs: 15 }, toolExecutor: executor });
    expect(result.error.code).toBe('EXECUTION_TIMEOUT');
    expect(executor).not.toHaveBeenCalled();
    expect(provider).toHaveBeenCalledOnce();
  });

  it('omits oversized and sensitive payloads explicitly and records trace incompleteness', async () => {
    const provider = vi.fn()
      .mockResolvedValueOnce(turn([call(stock.name, { password: 'credential' }), call(stock.name, { extra: 'x'.repeat(10_000) })]))
      .mockResolvedValueOnce(turn([{ text: 'Finished.' }]));
    const result = await run(provider, { overrides: { maxTraceEvents: 8, maxTraceBytes: 1024 } });
    expect(result.traceSummary).toMatchObject({ complete: false, omittedEvents: expect.any(Number), omittedPayloads: 2 });
    expect(result.traceSummary.omittedEvents).toBeGreaterThan(0);
    expect(result.trace.filter(({ type }) => type === 'tool_call').map(({ data }) => data.omitted))
      .toEqual(['sensitive_data', 'trace_byte_limit']);
    expect(JSON.stringify(result.trace)).not.toContain('credential');
    expect(Buffer.byteLength(JSON.stringify(result.trace))).toBeLessThanOrEqual(1024);
  });
});
