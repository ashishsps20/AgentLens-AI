import { authenticated, mockActiveSession, userId } from '../testing/auth-fixture.js';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app.js';
import { config } from '../config.js';
import { Agent, Execution, PromptVersion, ToolDefinition } from '../models/index.js';
import { readGeminiTurn } from '../services/gemini-functions.js';
import * as gemini from '../services/gemini.js';
import { createExecution } from '../services/execution.service.js';
import { createExecutionLimiter } from './limits.js';

const id = () => new Types.ObjectId().toHexString();
const agentId = id();
const otherAgentId = id();
const promptVersionId = id();
const url = `/api/agents/${agentId}/executions`;
const body = { promptVersionId, input: '  A fictional lookup.  ' };
const api = authenticated(request.agent(app));
const initialConfig = { ...config };
const input = { userId, ...body, agentId, source: 'regression' };

let agents;
let saved;
let transitions;
let model;

function query(value) {
  return { lean: async () => value };
}

function finalTurn() {
  return readGeminiTurn({
    candidates: [{ content: { role: 'model', parts: [{ text: 'Finished.' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 7 },
  }, 17);
}

beforeEach(() => {
  mockActiveSession();
  config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 60;
  config.EXECUTION_CONCURRENCY = 2;
  agents = new Map([
    [agentId, { _id: agentId, name: 'Primary', allowedTools: ['search_doctors'] }],
    [otherAgentId, { _id: otherAgentId, name: 'Other', allowedTools: [] }],
  ]);
  saved = new Map();
  transitions = [];
  model = vi.spyOn(gemini, 'generateGeminiTurn').mockResolvedValue(finalTurn());
  vi.spyOn(Agent, 'findOne').mockImplementation(({ _id: identifier }) => query(agents.get(identifier) ?? null));
  vi.spyOn(PromptVersion, 'findOne').mockImplementation(({ _id, agentId: owner }) => query(
    _id === promptVersionId && owner === agentId ? { _id, agentId, systemPrompt: 'Use fictional tools.' } : null,
  ));
  vi.spyOn(ToolDefinition, 'findOne').mockReturnValue(query(null));
  vi.spyOn(Execution.prototype, 'save').mockImplementation(async function () {
    await this.validate();
    this.createdAt ??= new Date();
    transitions.push(this.status);
    saved.set(this.id, this.toObject());
    return this;
  });
  vi.spyOn(Execution, 'findOne').mockImplementation(({ _id, agentId: owner }) => {
    const entry = saved.get(_id);
    return query(String(entry?.agentId) === owner ? entry : null);
  });
});

afterEach(() => {
  Object.assign(config, initialConfig);
  vi.restoreAllMocks();
});

describe('agent execution APIs with mocked model and persistence', () => {
  it('protects execution and existing management routes before any database or model operation', async () => {
    const anonymous = request(app);
    await anonymous.post(url).set('Origin', new URL(config.FRONTEND_ORIGIN).origin).send(body).expect(401);
    await anonymous.get('/api/agents').expect(401);
    await anonymous.get('/api/tools').expect(401);
    await anonymous.get(url).set('Cookie', 'agentlens_access=invalid').expect(401);
    await anonymous.get('/api/health').expect(200);
    expect(Agent.findOne).not.toHaveBeenCalled();
    expect(Execution.prototype.save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it('rejects invalid IDs, unsupported input fields, nonexistent agents and cross-agent versions', async () => {
    await api.get(`${url}/not-an-id`).expect(400);
    await api.get(`${url}/${id()}`).expect(404);
    await api.post(url).send({ ...body, allowedTools: [], source: 'regression' }).expect(400);
    await api.post(`/api/agents/${id()}/executions`).send(body).expect(404);
    await api.post(`/api/agents/${otherAgentId}/executions`).send(body).expect(404);
    expect(Execution.prototype.save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it('reports unresolved allowlists before creating a run', async () => {
    agents.get(agentId).allowedTools = ['missing_tool'];
    const response = await api.post(url).send(body).expect(409);
    expect(response.body.error.code).toBe('EXECUTION_TOOL_NOT_FOUND');
    expect(Execution.prototype.save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it('persists pending and running before the provider call, then returns a retrievable result', async () => {
    model.mockImplementationOnce(async () => {
      expect(transitions).toEqual(['pending', 'running']);
      return finalTurn();
    });
    const { body: { data }, headers } = await api.post(url).send(body).expect(201);
    expect(data).toMatchObject({
      source: 'playground', status: 'succeeded', input: body.input, finalResponse: 'Finished.',
      promptVersionId, traceSummary: { complete: true },
      configSnapshot: { allowedTools: ['search_doctors'], toolDefinitions: [{ name: 'search_doctors' }] },
      metrics: { modelRequests: 1, inputTokens: 4, outputTokens: 2, totalTokens: 7, tokenUsage: 'complete' },
    });
    expect(transitions).toEqual(['pending', 'running', 'succeeded']);
    expect(headers.location).toBe(`${url}/${data._id}`);
    const detail = await api.get(headers.location).expect(200);
    expect(detail.body.data.trace).toEqual(data.trace);
    await api.get(`/api/agents/${otherAgentId}/executions/${data._id}`).expect(404);
  });

  it('returns 201 with a retrievable failed execution and no invented response or usage', async () => {
    const error = { code: 'GEMINI_AUTHENTICATION', message: 'Gemini rejected access.' };
    model.mockResolvedValueOnce({ status: 'error', error });
    const failure = await api.post(url).send(body).expect(201);
    expect(failure.body.data).toMatchObject({
      status: 'failed', error, completedAt: expect.any(String), metrics: { modelRequests: 1, tokenUsage: 'unavailable' },
    });
    expect(failure.body.data).not.toHaveProperty('finalResponse');
    expect(failure.body.data.metrics).not.toHaveProperty('inputTokens');
    expect(transitions).toEqual(['pending', 'running', 'failed']);
    const detail = await api.get(failure.headers.location).expect(200);
    expect(detail.body.data.trace.at(-1)).toMatchObject({ type: 'error', data: { error } });
  });

  it('preserves a rejected call name and exact arguments without normalizing the recorded attempt', async () => {
    const name = ' search_doctors ';
    const args = { specialty: 'Dermatology', city: 'Bengaluru', maxFee: '500' };
    model.mockResolvedValueOnce(readGeminiTurn({
      candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] } }],
    }, 12));
    const created = await api.post(url).send(body).expect(201);
    const detail = await api.get(created.headers.location).expect(200);
    const toolEvents = detail.body.data.trace.filter(({ toolCallId }) => toolCallId);
    expect(toolEvents).toMatchObject([
      { type: 'tool_call', toolName: name, data: { arguments: args } },
      { type: 'tool_rejected', toolName: name, data: { error: { code: 'UNAUTHORIZED_TOOL' } } },
    ]);
  });

  it('returns the allocated ID when terminal persistence fails and does not falsely report success', async () => {
    const save = Execution.prototype.save.getMockImplementation();
    Execution.prototype.save.mockImplementation(async function () {
      if (this.status === 'succeeded') throw new Error('secret database diagnostic');
      return save.call(this);
    });
    const response = await api.post(url).send(body).expect(503);
    expect(response.body.error).toMatchObject({
      code: 'EXECUTION_PERSISTENCE_FAILED', details: { executionId: expect.any(String) },
    });
    expect(response.text).not.toContain('secret database diagnostic');
    const detail = await api.get(`${url}/${response.body.error.details.executionId}`).expect(200);
    expect(detail.body.data.status).toBe('running');
  });

  it('paginates scoped execution summaries with bounded inputs', async () => {
    const first = { _id: id(), status: 'succeeded' };
    const second = { _id: id(), status: 'failed' };
    const projection = vi.fn(() => ({ sort }));
    const sort = vi.fn(() => ({ skip }));
    const skip = vi.fn((offset) => ({ limit: (count) => query([first, second].slice(offset, offset + count)) }));
    vi.spyOn(Execution, 'find').mockReturnValue({ select: projection });
    vi.spyOn(Execution, 'countDocuments').mockResolvedValue(2);
    await api.get(`${url}?page=2&limit=1`).expect(200, {
      data: [second], pagination: { page: 2, limit: 1, total: 2, totalPages: 2 },
    });
    expect(Execution.find).toHaveBeenCalledExactlyOnceWith({ userId, agentId });
    expect(projection).toHaveBeenCalledWith('-trace -configSnapshot -input -finalResponse -testSnapshot -assessment.details');
    expect(sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    await api.get(`${url}?limit=101`).expect(400);
  });

  it('applies the stricter execution POST rate limit before database or model calls', async () => {
    let limited;
    for (let index = 0; index <= 10; index += 1) {
      const response = await api.post(url).send({ input: '' });
      if (response.status === 429) {
        limited = response;
        break;
      }
      expect(response.status).toBe(400);
    }
    expect(limited?.body.error.code).toBe('EXECUTION_RATE_LIMITED');
    expect(Agent.findOne).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });
});

describe('resource protection at the execution service boundary', () => {
  it.each([false, true])('retains the execution slot until the provider settles (client cancelled: %s)', async (cancelled) => {
    config.EXECUTION_CONCURRENCY = 1;
    const limiter = createExecutionLimiter();
    let unblock;
    let entered;
    const started = new Promise((resolve) => { entered = resolve; });
    model.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => { unblock = resolve; });
    });
    const controller = new AbortController();
    const active = createExecution({ ...input, signal: controller.signal }, { limiter });
    await started;
    try {
      // An SDK promise may still be settling after the client disconnects.
      if (cancelled) controller.abort();
      await expect(createExecution({ ...input, agentId: otherAgentId }, { limiter })).rejects
        .toMatchObject({ status: 429, code: 'EXECUTION_CONCURRENCY_LIMIT' });
      expect(model).toHaveBeenCalledOnce();
    } finally {
      unblock(finalTurn());
      const result = await active;
      if (cancelled) expect(result.error.code).toBe('EXECUTION_CANCELLED');
      else expect(result.status).toBe('succeeded');
    }
    expect((await createExecution(input, { limiter })).status).toBe('succeeded');
  });

  it('reserves the hourly request budget before provider calls and keeps timeouts charged', async () => {
    config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 1;
    const limiter = createExecutionLimiter();
    model.mockImplementationOnce(async () => {
      expect(limiter.reserveModelRequest()).toBe(false);
      return { status: 'error', error: { code: 'GEMINI_TIMEOUT', message: 'Gemini timed out.' } };
    });
    expect((await createExecution(input, { limiter })).status).toBe('failed');
    await expect(createExecution(input, { limiter })).rejects
      .toMatchObject({ status: 429, code: 'MODEL_REQUEST_BUDGET_EXHAUSTED' });
    expect(model).toHaveBeenCalledOnce();
  });

  it('persists a failed run when the process-wide budget expires mid-conversation', async () => {
    config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 1;
    const limiter = createExecutionLimiter();
    model.mockResolvedValueOnce(readGeminiTurn({
      candidates: [{ content: { role: 'model', parts: [{
        functionCall: { name: 'search_doctors', args: { specialty: 'Dermatology', city: 'Bengaluru', maxFee: 500 } },
      }] } }],
    }, 12));
    const record = await createExecution(input, { limiter });
    expect(record).toMatchObject({
      status: 'failed', error: { code: 'MODEL_REQUEST_BUDGET_EXHAUSTED' },
      metrics: { modelRequests: 1, attemptedToolCalls: 1, executedTools: 1 },
    });
    expect(model).toHaveBeenCalledOnce();
  });

  it('accepts a trusted, resolved configuration for regression and rejects settings above server limits', async () => {
    const limiter = createExecutionLimiter();
    agents.get(agentId).allowedTools = ['missing_tool'];
    const resolvedConfig = { allowedTools: [], toolDefinitions: [], maxRounds: 2 };
    const execution = await createExecution({ ...input, resolvedConfig }, { limiter });
    expect(execution).toMatchObject({ source: 'regression', configSnapshot: { maxRounds: 2, allowedTools: [] } });
    expect(ToolDefinition.findOne).not.toHaveBeenCalled();
    await expect(createExecution({ ...input, resolvedConfig: { ...resolvedConfig, maxRounds: 999 } }, { limiter }))
      .rejects.toMatchObject({ status: 409, code: 'EXECUTION_CONFIGURATION_INVALID' });
  });
});
