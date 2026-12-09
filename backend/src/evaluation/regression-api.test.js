import { authenticated, mockActiveSession, origin, userId } from '../testing/auth-fixture.js';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app.js';
import { config } from '../config.js';
import { Agent, Execution, PromptVersion, RegressionRun, TestCase, ToolDefinition } from '../models/index.js';
import { readGeminiTurn } from '../services/gemini-functions.js';
import * as gemini from '../services/gemini.js';
import { createRegression } from '../services/regression.service.js';
import * as http from '../tools/http-executor.js';
import { ToolExecutionError } from '../tools/execution-error.js';
import { createRegressionBody } from '../validators/regression.validator.js';

const id = () => new Types.ObjectId().toHexString();
const agentId = id();
const otherAgent = id();
const baselineVersionId = id();
const candidateVersionId = id();
const otherVersion = id();
const testA = id();
const testB = id();
const otherTest = id();
const auth = authenticated(request.agent(app));
const url = `/api/agents/${agentId}/regressions`;
const body = { baselineVersionId, candidateVersionId, testCaseIds: [testA, testB] };
const initialConfig = { ...config };
const toolName = 'search_doctors';
const assertFee = [{ type: 'tool_argument_equals', toolName, argumentPath: 'maxFee', expectedValue: 500 }];
const lean = (value) => ({ lean: async () => value });

let agent;
let fixtures;
let regressions;
let executions;
let saves;
let provider;

function turn(parts) {
  return readGeminiTurn({
    candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 3, totalTokenCount: 12 },
  }, 15);
}

const finalTurn = () => turn([{ text: 'Finished.' }]);

beforeEach(() => {
  mockActiveSession();
  Object.assign(config, {
    REGRESSION_MAX_CASES: 3, REGRESSION_TIMEOUT_MS: 90_000,
    EXECUTION_MODEL_REQUESTS_PER_HOUR: 60, EXECUTION_CONCURRENCY: 2,
  });
  agent = { _id: agentId, allowedTools: [toolName] };
  const versions = [
    { _id: baselineVersionId, agentId, userId, systemPrompt: 'baseline' },
    { _id: candidateVersionId, agentId, userId, systemPrompt: 'candidate' },
    { _id: otherVersion, agentId: otherAgent, userId, systemPrompt: 'other' },
  ];
  fixtures = [
    { _id: testA, agentId, name: 'First case', input: 'Case A', assertions: structuredClone(assertFee) },
    { _id: testB, agentId, name: 'Second case', input: 'Case B', assertions: structuredClone(assertFee) },
    { _id: otherTest, agentId: otherAgent, name: 'Other case', input: 'Other', assertions: structuredClone(assertFee) },
  ];
  regressions = new Map();
  executions = new Map();
  saves = [];
  vi.spyOn(Agent, 'findOne').mockImplementation(({ _id: value }) => lean(
    value === agentId ? agent : value === otherAgent ? { _id: otherAgent, allowedTools: [] } : null,
  ));
  vi.spyOn(PromptVersion, 'find').mockImplementation(({ agentId: owner, _id }) => lean(
    versions.filter((entry) => entry.agentId === owner && _id.$in.includes(entry._id)),
  ));
  vi.spyOn(PromptVersion, 'findOne').mockImplementation(() => { throw new Error('Prompt must be pre-resolved'); });
  vi.spyOn(TestCase, 'find').mockImplementation(({ agentId: owner, _id }) => lean(
    fixtures.filter((entry) => entry.agentId === owner && _id.$in.includes(entry._id)),
  ));
  vi.spyOn(TestCase, 'findOne').mockImplementation(() => { throw new Error('Test must be captured once'); });
  vi.spyOn(ToolDefinition, 'findOne').mockReturnValue(lean(null));
  vi.spyOn(Execution.prototype, 'save').mockImplementation(async function () {
    await this.validate();
    executions.set(this.id, this.toObject());
    return this;
  });
  vi.spyOn(RegressionRun.prototype, 'save').mockImplementation(async function () {
    await this.validate();
    regressions.set(this.id, this.toObject());
    saves.push({ status: this.status, links: this.cases.reduce((n, entry) =>
      n + Number(Boolean(entry.baselineExecutionId)) + Number(Boolean(entry.candidateExecutionId)), 0) });
    return this;
  });
  vi.spyOn(RegressionRun, 'findOne').mockImplementation(({ _id, agentId: owner }) => {
    const value = regressions.get(_id);
    return lean(value && String(value.agentId) === owner ? value : null);
  });
  vi.spyOn(RegressionRun, 'find').mockImplementation(({ agentId: owner }) => ({
    select: () => ({
      sort: () => ({
        skip: (offset) => ({
          limit: (count) => lean([...regressions.values()].filter((entry) => String(entry.agentId) === owner)
            .reverse().slice(offset, offset + count).map(({ configSnapshot: _snapshot, ...rest }) => rest)),
        }),
      }),
    }),
  }));
  vi.spyOn(RegressionRun, 'countDocuments').mockImplementation(async ({ agentId: owner }) =>
    [...regressions.values()].filter((entry) => String(entry.agentId) === owner).length);
  provider = vi.spyOn(gemini, 'generateGeminiTurn').mockImplementation(async () => finalTurn());
});

afterEach(() => {
  Object.assign(config, initialConfig);
  vi.restoreAllMocks();
});

function run(overrides = {}) {
  return createRegression({ userId, agentId, ...body, ...overrides });
}

describe('regression API with simulated Gemini and persistence', () => {
  it('compares two tests sequentially, retains historical copies, and exposes summaries and details', async () => {
    let firstRequest = true;
    provider.mockImplementation(async ({ systemPrompt, contents }) => {
      if (contents.length > 1) return finalTurn();
      if (firstRequest) {
        firstRequest = false;
        agent.allowedTools = [];
        fixtures[1].input = 'Changed mid-batch';
        fixtures[1].assertions[0].expectedValue = 1000;
      }
      const caseA = contents[0].parts[0].text === 'Case A';
      const maxFee = (caseA === (systemPrompt === 'candidate')) ? 500 : 1000;
      return turn([{ functionCall: { name: toolName, args: { specialty: 'Dermatology', city: 'Bengaluru', maxFee } } }]);
    });
    const result = await auth.post(url).send(body).expect(201);
    const { data } = result.body;
    expect(data).toMatchObject({
      status: 'completed',
      cases: [{ outcome: 'improved' }, { outcome: 'regressed' }],
      summary: {
        selected: 2, completedComparisons: 2, improved: 1, regressed: 1,
        baseline: { evaluable: 2, passRate: 50 }, candidate: { evaluable: 2, passRate: 50 },
        metrics: { baseline: { totalTokens: { total: 48, samples: 2 }, tokenUsage: 'complete' } },
      },
    });
    expect(saves).toEqual([
      { status: 'pending', links: 0 }, { status: 'running', links: 0 }, { status: 'running', links: 1 },
      { status: 'running', links: 2 }, { status: 'running', links: 3 }, { status: 'running', links: 4 },
      { status: 'completed', links: 4 },
    ]);
    expect(provider.mock.calls.filter(([options]) => options.contents.length === 1)
      .map(([options]) => [options.systemPrompt, options.contents[0].parts[0].text]))
      .toEqual([['baseline', 'Case A'], ['candidate', 'Case A'], ['baseline', 'Case B'], ['candidate', 'Case B']]);
    expect(Agent.findOne).toHaveBeenCalledOnce();
    expect(PromptVersion.find).toHaveBeenCalledOnce();
    expect(TestCase.find).toHaveBeenCalledOnce();
    expect(PromptVersion.findOne).not.toHaveBeenCalled();
    expect(TestCase.findOne).not.toHaveBeenCalled();

    for (const test of data.cases) {
      for (const [side, versionId] of [['baseline', baselineVersionId], ['candidate', candidateVersionId]]) {
        const stored = executions.get(test[`${side}ExecutionId`]);
        expect(String(stored.agentId)).toBe(agentId);
        expect(String(stored.promptVersionId)).toBe(versionId);
        expect(String(stored.testCaseId)).toBe(test.testCaseId);
        expect(stored.source).toBe('regression');
        expect(stored.testSnapshot).toEqual(test.testSnapshot);
        expect(stored.configSnapshot).toEqual(data.configSnapshot);
        expect(stored.assessment).toEqual(test[`${side}Assessment`]);
      }
    }
    expect(data.cases[1].testSnapshot).toMatchObject({ input: 'Case B', assertions: [{ expectedValue: 500 }] });
    await auth.get(result.headers.location).expect(200, result.body);
    await auth.get(`/api/agents/${otherAgent}/regressions/${data._id}`).expect(404);
    await auth.get(`${url}/invalid`).expect(400);
    await auth.get(`${url}?limit=101`).expect(400);
    const page = await auth.get(`${url}?page=1&limit=1`).expect(200);
    expect(page.body).toMatchObject({
      data: [{ _id: data._id, summary: data.summary }], pagination: { page: 1, limit: 1, total: 1, totalPages: 1 },
    });
    expect(page.body.data[0]).not.toHaveProperty('cases');
    expect(page.body.data[0]).not.toHaveProperty('configSnapshot');
  });

  it('rejects anonymous and invalid requests and requires all selected resources to belong to the agent', async () => {
    await request(app).post(url).set('Origin', origin).send(body).expect(401);
    expect(Agent.findOne).not.toHaveBeenCalled();
    await auth.post(url).send({ ...body, summary: {} }).expect(400);
    await auth.post(url).send({ ...body, candidateVersionId: otherVersion }).expect(404);
    await auth.post(url).send({ ...body, testCaseIds: [testA, otherTest] }).expect(404);
    await auth.post(`/api/agents/${id()}/regressions`).send(body).expect(404);
    expect(regressions.size).toBe(0);
    expect(provider).not.toHaveBeenCalled();
  });

  it('validates identical versions and duplicate IDs case-insensitively and enforces supported batch sizes', () => {
    for (const changes of [
      { candidateVersionId: baselineVersionId.toUpperCase() },
      { testCaseIds: [testA, testA.toUpperCase()] }, { testCaseIds: [] },
      { testCaseIds: [id(), id(), id(), id()] }, { testCaseIds: ['invalid'] },
    ]) expect(createRegressionBody.safeParse({ ...body, ...changes }).success).toBe(false);
    config.REGRESSION_MAX_CASES = 1;
    expect(createRegressionBody.safeParse(body).success).toBe(false);
    expect(createRegressionBody.safeParse({ ...body, testCaseIds: [testA] }).success).toBe(true);
  });

  it('shares the execution POST rate limit with the playground', async () => {
    const playground = `/api/agents/${agentId}/executions`;
    for (let count = 0; count <= 10; count += 1) {
      const response = await auth.post(playground).send({});
      if (response.status === 429) break;
      expect(response.status).toBe(400);
    }
    const blocked = await auth.post(url).send(body).expect(429);
    expect(blocked.body.error.code).toBe('EXECUTION_RATE_LIMITED');
    expect(provider).not.toHaveBeenCalled();
    expect(regressions.size).toBe(0);
  });
});

describe('regression service limits and partial persistence', () => {
  it('rejects missing definitions and unapproved HTTP endpoints before creating executions', async () => {
    agent.allowedTools = ['external'];
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [];
    await expect(run()).rejects.toMatchObject({ status: 409, code: 'EXECUTION_TOOL_NOT_FOUND' });
    ToolDefinition.findOne.mockReturnValue(lean({
      name: 'external', type: 'http', version: 1, description: 'Approved service.',
      parameterSchema: { type: 'object', properties: {} },
      httpConfig: { method: 'GET', endpoint: 'https://api.example.com/items', path: {}, query: {} },
    }));
    await expect(run()).rejects.toMatchObject({ status: 409, code: 'REGRESSION_HTTP_ENDPOINT_NOT_APPROVED' });
    expect(provider).not.toHaveBeenCalled();
    expect(regressions.size).toBe(0);
  });

  it('compares both versions with the same approved HTTP definition and preserves separate call outcomes', async () => {
    const endpoint = 'https://api.example.com/items';
    const fallbackResponse = { stock: null };
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [endpoint];
    agent.allowedTools = ['external'];
    fixtures[0].assertions = [{ type: 'tool_executed', toolName: 'external' }];
    ToolDefinition.findOne.mockReturnValue(lean({
      name: 'external', type: 'http', version: 1, description: 'Approved inventory.',
      parameterSchema: { type: 'object', properties: {} },
      httpConfig: { method: 'GET', endpoint, path: {}, query: {} }, fallbackResponse,
    }));
    const transport = vi.spyOn(http, 'executeHttpRequest').mockResolvedValueOnce({ stock: 3 })
      .mockRejectedValueOnce(new ToolExecutionError('TOOL_TIMEOUT', 'Tool execution timed out.'));
    provider.mockImplementation(async ({ contents }) => contents.length === 1
      ? turn([{ functionCall: { name: 'external', args: {} } }]) : finalTurn());

    const data = await run({ testCaseIds: [testA] });
    expect(data.status).toBe('completed');
    const { baselineExecutionId, candidateExecutionId, outcome } = data.cases[0];
    const baseline = executions.get(String(baselineExecutionId));
    const candidate = executions.get(String(candidateExecutionId));
    expect(outcome).toBe('unchanged_passed');
    expect(transport).toHaveBeenCalledTimes(2);
    expect(baseline.configSnapshot).toEqual(candidate.configSnapshot);
    expect(baseline.trace.find(event => event.type === 'tool_result')?.data.result).toEqual({ stock: 3 });
    expect(candidate.trace.find(event => event.type === 'tool_fallback')?.data.result).toEqual(fallbackResponse);
    expect(candidate.metrics.successfulTools).toBe(0);
  });

  it('completes a pair with terminal provider errors as inconclusive and continues to the next case', async () => {
    provider.mockResolvedValueOnce({ status: 'error', error: { code: 'GEMINI_TIMEOUT', message: 'Timed out.' } });
    const data = await run();
    expect(data).toMatchObject({
      status: 'completed', cases: [{ outcome: 'inconclusive', baselineAssessment: { status: 'error' } }, { outcome: 'unchanged_failed' }],
      summary: { completedComparisons: 2 },
    });
    expect(provider).toHaveBeenCalledTimes(4);
  });

  it('persists the baseline when the candidate execution cannot be saved', async () => {
    const save = Execution.prototype.save.getMockImplementation();
    Execution.prototype.save.mockImplementation(async function () {
      if (String(this.promptVersionId) === candidateVersionId) throw new Error('private storage diagnostic');
      return save.call(this);
    });
    const data = await run();
    expect(data).toMatchObject({
      status: 'failed', error: { code: 'EXECUTION_PERSISTENCE_FAILED' },
      cases: [{ baselineExecutionId: expect.anything(), outcome: 'inconclusive' }, { outcome: 'inconclusive' }],
      summary: { completedComparisons: 0, inconclusive: 2 },
    });
    expect(data.cases[0]).not.toHaveProperty('candidateExecutionId');
    expect(JSON.stringify(data)).not.toContain('private storage diagnostic');
    expect(regressions.get(String(data._id)).status).toBe('failed');
    expect(provider).toHaveBeenCalledOnce();
  });

  it('returns the regression ID if the batch cannot save its state', async () => {
    const save = RegressionRun.prototype.save.getMockImplementation();
    RegressionRun.prototype.save.mockImplementation(async function () {
      if (this.status !== 'pending') throw new Error('database unavailable');
      return save.call(this);
    });
    await expect(run()).rejects.toMatchObject({
      status: 503, code: 'REGRESSION_PERSISTENCE_FAILED', details: { regressionId: expect.any(String) },
    });
    expect([...regressions.values()][0].status).toBe('pending');
    expect(provider).not.toHaveBeenCalled();
  });

  it('passes the batch deadline to the current execution and prevents new work after it expires', async () => {
    config.REGRESSION_TIMEOUT_MS = 200;
    provider.mockImplementationOnce(async ({ signal, deadlineAt }) => {
      expect(deadlineAt - Date.now()).toBeLessThanOrEqual(200);
      if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      return { status: 'error', error: { code: 'GEMINI_TIMEOUT', message: 'Timed out.' } };
    });
    const data = await run();
    expect(data).toMatchObject({
      status: 'failed', error: { code: 'REGRESSION_TIMEOUT' },
      cases: [{ baselineAssessment: { status: 'error' }, outcome: 'inconclusive' }, { outcome: 'inconclusive' }],
    });
    expect(provider).toHaveBeenCalledOnce();
  });

  it('retains both execution links when cancellation arrives during the final candidate', async () => {
    const controller = new AbortController();
    provider.mockResolvedValueOnce(finalTurn()).mockImplementationOnce(async () => {
      controller.abort();
      return finalTurn();
    });
    const result = await run({ testCaseIds: [testA], signal: controller.signal });
    expect(result).toMatchObject({ status: 'failed', error: { code: 'REGRESSION_CANCELLED' },
      cases: [{ baselineExecutionId: expect.anything(), candidateExecutionId: expect.anything(), outcome: 'inconclusive' }] });
  });

  it('checks the minimum batch budget at admission and stops on exhaustion between comparisons', async () => {
    config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 3;
    await expect(run()).rejects.toMatchObject({ status: 429, code: 'MODEL_REQUEST_BUDGET_EXHAUSTED' });
    expect(regressions.size).toBe(0);
    config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 60;
    provider.mockImplementationOnce(async () => {
      config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 1;
      return finalTurn();
    });
    const data = await run();
    expect(data).toMatchObject({
      status: 'failed', error: { code: 'MODEL_REQUEST_BUDGET_EXHAUSTED' },
      cases: [{ baselineAssessment: { status: 'failed' }, outcome: 'inconclusive' }, { outcome: 'inconclusive' }],
    });
    expect(provider).toHaveBeenCalledOnce();
  });

  it('allows one concurrent regression per process and releases the slot when it finishes', async () => {
    let resume;
    let entered;
    const started = new Promise((resolve) => { entered = resolve; });
    provider.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => { resume = resolve; });
    });
    const active = run({ testCaseIds: [testA] });
    await started;
    try {
      await expect(run()).rejects.toMatchObject({ status: 429, code: 'REGRESSION_CONCURRENCY_LIMIT' });
    } finally {
      resume(finalTurn());
      await active;
    }
    expect((await run({ testCaseIds: [testA] })).status).toBe('completed');
  });
});
