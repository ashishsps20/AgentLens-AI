import { GoogleGenAI } from '@google/genai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { getBuiltinTool } from '../tools/registry.js';
import { continueGeminiConversation, geminiFunctionDeclarations } from './gemini-functions.js';
import { generateGeminiTurn } from './gemini.js';
import { executeTool } from './tool-execution.service.js';

const search = getBuiltinTool('search_doctors');
const mock = {
  name: 'get_stock', description: 'Returns sample stock.', type: 'mock', version: 1,
  parameterSchema: { type: 'object', properties: { item: { type: 'string' } }, required: ['item'], additionalProperties: false },
  mockResponse: { privateFixture: true },
};
const http = {
  name: 'read_external', description: 'Reads approved records.', type: 'http', version: 1,
  parameterSchema: mock.parameterSchema,
  httpConfig: { method: 'GET', endpoint: 'https://approved.example.com/items/{id}', path: { id: 'item' }, query: {} },
};
const contents = [{ role: 'user', parts: [{ text: 'Check inventory.' }] }];
const input = { systemPrompt: 'Use the available tool.', contents, modelConfig: { model: 'gemini-test' } };
const previousConfig = { ...config };

function response(parts, finishReason = 'STOP', usageMetadata) {
  return { candidates: [{ finishReason, content: { role: 'model', parts } }], usageMetadata };
}

function provider(value) {
  return { models: { generateContent: vi.fn().mockResolvedValue(value) } };
}

function run(value, overrides = {}) {
  return generateGeminiTurn({ ...input, ...overrides }, { sdk: provider(value) });
}

afterEach(() => Object.assign(config, previousConfig));

describe('Gemini declarations and request configuration', () => {
  it('uses the original built-in and mock schemas and only sends public declaration fields', () => {
    config.HTTP_TOOL_ENABLED = false;
    const declarations = geminiFunctionDeclarations([search, mock, http], [search.name, mock.name, http.name]);
    expect(declarations).toEqual([search, mock].map(({ name, description, parameterSchema }) => ({
      name, description, parametersJsonSchema: parameterSchema,
    })));
    expect(declarations[0].parametersJsonSchema).toBe(search.parameterSchema);
    expect(declarations[1].parametersJsonSchema).toBe(mock.parameterSchema);
  });

  it('excludes unauthorized, disabled, revoked and local HTTP tools', () => {
    const local = { ...http, name: 'local', httpConfig: { ...http.httpConfig, endpoint: 'https://api.localhost/items/{id}' } };
    config.HTTP_TOOL_ENABLED = true;
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [http.httpConfig.endpoint, local.httpConfig.endpoint];
    expect(geminiFunctionDeclarations([search, mock, http, local], [http.name, local.name]))
      .toEqual([{ name: http.name, description: http.description, parametersJsonSchema: http.parameterSchema }]);
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [];
    expect(geminiFunctionDeclarations([http], [http.name])).toEqual([]);
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [http.httpConfig.endpoint];
    config.HTTP_TOOL_ENABLED = false;
    expect(geminiFunctionDeclarations([http], [http.name])).toEqual([]);
  });

  it('omits Gemini tool configuration for an agent with no eligible tools', async () => {
    const sdk = provider(response([{ text: 'Hello.' }]));
    const turn = await generateGeminiTurn({ ...input, toolDefinitions: [mock], allowedTools: [] }, { sdk });
    expect(turn.status).toBe('text');
    const [request] = sdk.models.generateContent.mock.calls[0];
    expect(request.config).not.toHaveProperty('tools');
    expect(request.config).not.toHaveProperty('toolConfig');
    expect(request.config.automaticFunctionCalling).toEqual({ disable: true });
  });

  it('passes the effective configuration and enables manual native calls', async () => {
    const sdk = provider(response([{ functionCall: { name: mock.name, args: { item: '1' } } }]));
    const deadlineAt = Date.now() + 1000;
    const turn = await generateGeminiTurn({
      ...input, deadlineAt, modelConfig: { model: 'gemini-test', temperature: 0, maxOutputTokens: 128, timeoutMs: 2000 },
      toolDefinitions: [mock], allowedTools: [mock.name],
    }, { sdk });
    expect(turn.status).toBe('tool_calls');
    const [request] = sdk.models.generateContent.mock.calls[0];
    expect(request).toMatchObject({
      model: 'gemini-test', contents,
      config: {
        systemInstruction: input.systemPrompt, candidateCount: 1, temperature: 0, maxOutputTokens: 128,
        tools: [{ functionDeclarations: [{ name: mock.name, parametersJsonSchema: mock.parameterSchema }] }],
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        automaticFunctionCalling: { disable: true },
        httpOptions: { retryOptions: { attempts: 1 } },
      },
    });
    expect(request.config.httpOptions.timeout).toBeLessThanOrEqual(1000);
    expect(request.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(sdk.models.generateContent).toHaveBeenCalledOnce();
  });
});

describe('native function turns and continuation', () => {
  it('extracts final observable text and only provider-reported token fields', async () => {
    const turn = await run(response(
      [{ text: 'private thought', thought: true }, { text: 'Final answer.' }], 'STOP',
      { promptTokenCount: 16, candidatesTokenCount: 0, totalTokenCount: 20, thoughtsTokenCount: 4 },
    ));
    expect(turn).toMatchObject({
      status: 'text', text: 'Final answer.', calls: [], provider: { finishReason: 'STOP' },
      metrics: { inputTokens: 16, outputTokens: 0, totalTokens: 20, latencyMs: expect.any(Number) },
    });
    expect(JSON.stringify(turn)).not.toContain('private thought');
    const missing = await run(response([{ text: 'No usage attached' }]));
    expect(Object.keys(missing.metrics)).toEqual(['latencyMs']);
    const partial = await run(response([{ text: 'Partial metrics' }], 'STOP', { promptTokenCount: 7 }));
    expect(partial.metrics).toEqual({ latencyMs: expect.any(Number), inputTokens: 7 });
  });

  it('returns a single function call with untouched arguments and a Gemini call ID when available', async () => {
    const args = { item: '0500', extra: 0 };
    const turn = await run(response([{ functionCall: { id: 'provider-1', name: mock.name, args } }]));
    expect(turn).toMatchObject({
      status: 'tool_calls', calls: [{ providerCallId: 'provider-1', name: mock.name, toolCallId: expect.any(String) }],
    });
    expect(turn.calls[0].args).toBe(args);
  });

  it('replays multi-call content unchanged and associates reversed outcomes by internal call ID', async () => {
    const raw = response([
      { text: 'Private notes', thought: true, thoughtSignature: 'private-text-signature' },
      { text: 'Checking stock.' },
      { functionCall: { name: mock.name, args: { item: 'a' }, id: 'provider-a' }, thoughtSignature: 'private-call-signature' },
      { functionCall: { name: mock.name, args: { item: 12 } } },
      { functionCall: { name: 'no_arguments' } },
    ]);
    const turn = await run(raw);
    expect(turn.text).toBe('Checking stock.');
    const [first, second, third] = turn.calls;
    expect(new Set(turn.calls.map(({ toolCallId }) => toolCallId)).size).toBe(3);
    expect(second).not.toHaveProperty('providerCallId');
    expect(third.args).toEqual({});
    expect(turn.content).toBe(raw.candidates[0].content);
    const serialized = JSON.stringify(turn);
    for (const secret of ['thoughtSignature', 'private-call-signature', 'Private notes']) {
      expect(serialized).not.toContain(secret);
    }

    const success = await executeTool(first, { allowedTools: [mock.name], toolDefinitions: [mock] });
    const failure = await executeTool(second, { allowedTools: [mock.name], toolDefinitions: [mock] });
    const unknown = await executeTool(third, { allowedTools: [mock.name, third.name], toolDefinitions: [mock] });
    const history = continueGeminiConversation(contents, turn, [unknown, failure, success]);
    expect(history[0]).toBe(contents[0]);
    expect(history[1]).toBe(raw.candidates[0].content);
    expect(history.at(-1)).toEqual({
      role: 'user',
      parts: [
        { functionResponse: { name: mock.name, id: 'provider-a', response: { output: mock.mockResponse } } },
        { functionResponse: { name: mock.name, response: { error: { code: 'INVALID_ARGUMENTS', message: expect.any(String) } } } },
        { functionResponse: { name: 'no_arguments', response: { error: { code: 'UNKNOWN_TOOL', message: expect.any(String) } } } },
      ],
    });
    const sdk = provider(response([{ text: 'Finished.' }]));
    await generateGeminiTurn({ ...input, contents: history }, { sdk });
    expect(sdk.models.generateContent.mock.calls[0][0].contents[1]).toBe(raw.candidates[0].content);
    expect(() => continueGeminiConversation(contents, turn, [success])).toThrow(TypeError);
    expect(() => continueGeminiConversation(contents, turn, [success, failure, failure])).toThrow(TypeError);
  });

  it('preserves declarations, opaque call metadata, and response IDs through SDK serialization', async () => {
    const first = response([{
      functionCall: { id: 'gemini-id', name: mock.name, args: { item: 'a' } },
      thoughtSignature: 'opaque-signature',
    }]);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(first))
      .mockResolvedValueOnce(Response.json(response([{ text: 'The item is in stock.' }])));
    const sdk = new GoogleGenAI({ apiKey: 'offline-test-key', vertexai: false, httpOptions: { fetch } });
    const context = { toolDefinitions: [mock], allowedTools: [mock.name] };
    const turn = await generateGeminiTurn({ ...input, ...context }, { sdk });
    expect(turn.status).toBe('tool_calls');
    const outcome = await executeTool(turn.calls[0], context);
    const followUp = continueGeminiConversation(contents, turn, [outcome]);
    const final = await generateGeminiTurn({ ...input, ...context, contents: followUp, functionCallingMode: 'NONE' }, { sdk });
    expect(final.text).toBe('The item is in stock.');
    expect(fetch).toHaveBeenCalledTimes(2);
    const [firstBody, secondBody] = fetch.mock.calls.map(([_url, options]) => JSON.parse(options.body));
    expect(firstBody.tools[0].functionDeclarations[0].parametersJsonSchema).toEqual(mock.parameterSchema);
    expect(secondBody.contents[1]).toEqual(first.candidates[0].content);
    expect(secondBody.contents[2].parts[0].functionResponse).toEqual({
      id: 'gemini-id', name: mock.name, response: { output: mock.mockResponse },
    });
  });

  it.each([
    [{ candidates: [] }, 'GEMINI_EMPTY_RESPONSE'],
    [response([{ text: 'only private text', thought: true }]), 'GEMINI_EMPTY_RESPONSE'],
    [{ promptFeedback: { blockReason: 'SAFETY', blockReasonMessage: 'private details' } }, 'GEMINI_BLOCKED'],
    [response([{ text: 'private' }], 'SAFETY'), 'GEMINI_BLOCKED'],
    [response([{ functionCall: { name: mock.name } }], 'MAX_TOKENS'), 'GEMINI_OUTPUT_LIMIT'],
    [response([{ functionCall: { args: {} } }]), 'GEMINI_INVALID_RESPONSE'],
    [response([{ functionCall: { name: mock.name, id: 'same' } }, { functionCall: { name: mock.name, id: 'same' } }]),
      'GEMINI_INVALID_RESPONSE'],
    [{ candidates: {} }, 'GEMINI_INVALID_RESPONSE'],
    [{ candidates: [{ content: { parts: 'invalid' } }] }, 'GEMINI_INVALID_RESPONSE'],
  ])('classifies empty, blocked, truncated and malformed results', async (fixture, code) => {
    const result = await run(fixture);
    expect(result).toMatchObject({ status: 'error', error: { code }, metrics: { latencyMs: expect.any(Number) } });
    expect(JSON.stringify(result)).not.toContain('private');
  });
});

describe('Gemini errors and request budgets', () => {
  it('reports missing credentials and invalid model settings before submitting a request', async () => {
    config.GEMINI_API_KEY = undefined;
    expect((await generateGeminiTurn(input)).error.code).toBe('GEMINI_CONFIGURATION');
    const sdk = provider(response([{ text: 'should not run' }]));
    expect((await generateGeminiTurn({ ...input, modelConfig: { model: 'https://untrusted.invalid' } }, { sdk })).error.code)
      .toBe('GEMINI_CONFIGURATION');
    expect(sdk.models.generateContent).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'private details', 'GEMINI_AUTHENTICATION'],
    [400, '{"error":{"details":[{"reason":"API_KEY_INVALID"}],"message":"private details"}}', 'GEMINI_AUTHENTICATION'],
    [429, 'private details', 'GEMINI_RATE_LIMIT'],
    [503, 'private details', 'GEMINI_PROVIDER_FAILURE'],
    [504, 'private details', 'GEMINI_TIMEOUT'],
    [404, 'private details', 'GEMINI_REQUEST_REJECTED'],
  ])('sanitizes provider HTTP errors', async (status, message, code) => {
    const sdk = provider();
    sdk.models.generateContent.mockRejectedValue(Object.assign(new Error(message), { status }));
    const result = await generateGeminiTurn(input, { sdk });
    expect(result).toMatchObject({ status: 'error', error: { code }, provider: { httpStatus: status } });
    expect(JSON.stringify(result)).not.toContain('private details');
    expect(sdk.models.generateContent).toHaveBeenCalledOnce();
  });

  it('rejects expired or cancelled calls before invoking the provider', async () => {
    const sdk = provider();
    expect((await generateGeminiTurn({ ...input, deadlineAt: Date.now() - 1 }, { sdk })).error.code).toBe('GEMINI_TIMEOUT');
    expect((await generateGeminiTurn({ ...input, signal: AbortSignal.abort() }, { sdk })).error.code).toBe('GEMINI_CANCELLED');
    expect(sdk.models.generateContent).not.toHaveBeenCalled();
  });

  it('passes a budget signal through to the SDK and classifies in-flight timeout and cancellation', async () => {
    const sdk = provider();
    sdk.models.generateContent.mockImplementation(({ config: { abortSignal } }) => new Promise((_resolve, reject) => {
      abortSignal.addEventListener('abort', () => reject(abortSignal.reason), { once: true });
    }));
    const timedOut = await generateGeminiTurn({ ...input, modelConfig: { model: 'gemini-test', timeoutMs: 5 } }, { sdk });
    expect(timedOut.error.code).toBe('GEMINI_TIMEOUT');

    const controller = new AbortController();
    const pending = generateGeminiTurn({ ...input, signal: controller.signal }, { sdk });
    controller.abort();
    expect((await pending).error.code).toBe('GEMINI_CANCELLED');
  });
});
