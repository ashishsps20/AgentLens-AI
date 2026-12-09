import { authenticated, mockActiveSession, origin, userId } from '../testing/auth-fixture.js';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app.js';
import { config } from '../config.js';
import { executionLimiter } from '../execution/limits.js';
import { Agent, Execution, PromptVersion, TestCase, ToolDefinition } from '../models/index.js';
import { readGeminiTurn } from '../services/gemini-functions.js';
import * as gemini from '../services/gemini.js';
import { resolveExecutionConfig } from '../services/execution.service.js';
import { executeTestSnapshot } from '../services/test-execution.service.js';

const id = () => new Types.ObjectId().toHexString();
const agentId = id();
const otherId = id();
const version = id();
const url = `/api/agents/${agentId}/test-cases`;
const executionsUrl = `/api/agents/${agentId}/executions`;
const api = authenticated(request.agent(app));
const originalConfig = { ...config };
const toolName = 'search_doctors';
const input = 'Find fictional dermatologists in Bengaluru under 500 INR.';
const argumentsAt500 = { specialty: 'Dermatology', city: 'Bengaluru', maxFee: 500 };
const definition = {
  name: 'Doctor fee cap',
  input,
  assertions: [
    { type: 'tool_executed', toolName },
    { type: 'tool_argument_equals', toolName, argumentPath: 'city', expectedValue: 'Bengaluru' },
    { type: 'tool_argument_equals', toolName, argumentPath: 'maxFee', expectedValue: 500 },
    { type: 'tool_not_attempted', toolName: 'unknown_unauthorized_tool' },
  ],
};

let tests;
let executions;
let agent;
let provider;

const lean = (value) => ({ lean: async () => value });

function turn(parts) {
  return readGeminiTurn({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }, 20);
}

async function saveTest(fields = definition) {
  return (await api.post(url).send(fields).expect(201)).body.data;
}

beforeEach(() => {
  mockActiveSession();
  config.EXECUTION_CONCURRENCY = 2;
  config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 60;
  agent = { _id: agentId, allowedTools: [toolName] };
  tests = new Map();
  executions = new Map();
  vi.spyOn(Agent, 'findOne').mockImplementation(({ _id: key }) =>
    lean(key === agentId ? agent : key === otherId ? { _id: otherId, allowedTools: [] } : null));
  vi.spyOn(PromptVersion, 'findOne').mockImplementation(({ _id, agentId: owner }) =>
    lean(_id === version && owner === agentId ? { _id, systemPrompt: 'Search fictional doctors.' } : null));
  vi.spyOn(ToolDefinition, 'distinct').mockResolvedValue([]);
  vi.spyOn(TestCase, 'create').mockImplementation(async (fields) => {
    const record = new TestCase(fields);
    await record.validate();
    record.createdAt = new Date();
    tests.set(record.id, record.toObject());
    return record;
  });
  const lookup = ({ _id, agentId: owner }) => {
    const value = tests.get(_id);
    return value && String(value.agentId) === owner ? value : null;
  };
  vi.spyOn(TestCase, 'findOne').mockImplementation((filter) => lean(lookup(filter)));
  vi.spyOn(TestCase, 'findOneAndUpdate').mockImplementation((filter, { $set }) => {
    const value = lookup(filter);
    if (!value) return lean(null);
    const updated = TestCase.hydrate(value);
    updated.set($set);
    tests.set(updated.id, updated.toObject());
    return lean(updated.toObject());
  });
  vi.spyOn(TestCase, 'find').mockImplementation(({ agentId: owner }) => ({
    sort: () => ({ skip: (offset) => ({
      limit: (limit) => lean([...tests.values()].filter((value) => String(value.agentId) === owner).reverse().slice(offset, offset + limit)),
    }) }),
  }));
  vi.spyOn(TestCase, 'countDocuments').mockImplementation(async ({ agentId: owner }) =>
    [...tests.values()].filter((value) => String(value.agentId) === owner).length);
  vi.spyOn(Execution.prototype, 'save').mockImplementation(async function () {
    await this.validate();
    executions.set(this.id, this.toObject());
    return this;
  });
  vi.spyOn(Execution, 'findOne').mockImplementation(({ _id, agentId: owner }) => {
    const value = executions.get(_id);
    return lean(value && String(value.agentId) === owner ? value : null);
  });
  provider = vi.spyOn(gemini, 'generateGeminiTurn').mockResolvedValue(turn([{ text: 'Finished.' }]));
});

afterEach(() => {
  Object.assign(config, originalConfig);
  vi.restoreAllMocks();
});

describe('test case management with mocked persistence', () => {
  it('creates, lists, retrieves and patches cases with bounded pagination', async () => {
    const first = await saveTest();
    await saveTest({ ...definition, name: 'Second case' });
    const page = await api.get(`${url}?page=2&limit=1`).expect(200);
    expect(page.body).toMatchObject({
      data: [{ _id: first._id }], pagination: { page: 2, limit: 1, total: 2, totalPages: 2 },
    });
    await api.get(`${url}?limit=101`).expect(400);
    await api.get(`${url}/${first._id}`).expect(200, { data: first });
    const updated = await api.patch(`${url}/${first._id}`).send({ name: ' Revised name ' }).expect(200);
    expect(updated.body.data).toMatchObject({ name: 'Revised name', assertions: first.assertions });
    await api.delete(`${url}/${first._id}`).expect(404);
  });

  it.each([
    { name: ' ' },
    { input: ' ' },
    { input: 'x'.repeat(4001) },
    { assertions: [] },
    { assertions: Array.from({ length: 21 }, () => ({ type: 'tool_executed', toolName })) },
    { assertions: [{ type: 'tool_argument_equals', toolName, argumentPath: 'maxFee' }] },
    { assertions: [{ type: 'tool_argument_equals', toolName, argumentPath: '__proto__.value', expectedValue: null }] },
    { assertions: [{ type: 'tool_argument_equals', toolName, argumentPath: 'maxFee', expectedValue: 'x'.repeat(4096) }] },
    { assertions: [{ type: 'tool_executed', toolName, expectedValue: null }] },
    { assessment: { status: 'passed' } },
  ])('rejects invalid case data and unexpected fields before persisting', async (changes) => {
    await api.post(url).send({ ...definition, ...changes }).expect(400);
    expect(TestCase.create).not.toHaveBeenCalled();
  });

  it('requires assigned and registered tools for positive assertions and accepts unregistered negative checks', async () => {
    const assertions = [{ type: 'tool_executed', toolName: 'unregistered' }];
    const unavailable = await api.post(url).send({ ...definition, assertions }).expect(400);
    expect(unavailable.body.error.code).toBe('TEST_CASE_TOOL_UNAVAILABLE');
    agent.allowedTools.push('unregistered');
    await api.post(url).send({ ...definition, assertions }).expect(400);
    const negative = await saveTest({ ...definition, assertions: [{ type: 'tool_not_executed', toolName: 'unregistered' }] });
    await api.patch(`${url}/${negative._id}`).send({ assertions }).expect(400);
    expect(TestCase.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('accepts explicit falsy expectations including null and an empty JSON object', async () => {
    const expected = [false, 0, '', null, {}];
    const created = await saveTest({
      ...definition, assertions: expected.map((expectedValue, i) => ({
        type: 'tool_argument_equals', toolName, argumentPath: `values.${i}`, expectedValue,
      })),
    });
    expect(created.assertions.map(({ expectedValue }) => expectedValue)).toEqual(expected);
  });

  it('scopes test cases and prompt versions to the route agent', async () => {
    const test = await saveTest();
    await api.get(`${url}/invalid`).expect(400);
    const cross = `/api/agents/${otherId}/test-cases/${test._id}`;
    await api.get(cross).expect(404);
    await api.patch(cross).send({ name: 'Unauthorized change' }).expect(404);
    await api.post(`${cross}/run`).send({ promptVersionId: version }).expect(404);
    await api.post(`${url}/${test._id}/run`).send({ promptVersionId: id() }).expect(404);
    expect(provider).not.toHaveBeenCalled();
  });
});

describe('test execution through the real harness with mocked provider and persistence', () => {
  it('assesses and persists one historical snapshot, then uses edited expectations only for the next run', async () => {
    const test = await saveTest();
    const runUrl = `${url}/${test._id}/run`;
    const native = () => turn([{ functionCall: { name: toolName, args: argumentsAt500 } }]);
    provider.mockResolvedValueOnce(native());
    const passed = await api.post(runUrl).send({ promptVersionId: version }).expect(201);
    expect(passed.body.data).toMatchObject({
      executionStatus: 'succeeded', assessment: { status: 'passed', summary: { passed: 4, failed: 0, unevaluated: 0 } },
    });
    const oldUrl = passed.headers.location;
    const old = await api.get(oldUrl).expect(200);
    expect(old.body.data).toMatchObject({
      source: 'test', testCaseId: test._id, testSnapshot: definition, assessment: passed.body.data.assessment,
    });
    expect(old.body.data.trace.some((event) => event.type === 'tool_call')).toBe(true);
    expect(Execution.prototype.save.mock.calls).toHaveLength(3);

    const assertions = [{ type: 'tool_argument_equals', toolName, argumentPath: 'maxFee', expectedValue: 400 }];
    await api.patch(`${url}/${test._id}`).send({ name: 'Edited case', assertions }).expect(200);
    provider.mockResolvedValueOnce(native());
    const failed = await api.post(runUrl).send({ promptVersionId: version }).expect(201);
    expect(failed.body.data).toMatchObject({
      executionStatus: 'succeeded',
      assessment: { status: 'failed', details: [{ assertionIndex: 0, expected: 400, observed: 500, state: 'failed' }] },
    });
    await api.get(oldUrl).expect(200, old.body);
    expect(provider).toHaveBeenCalledTimes(4);
  });

  it('persists operational assessment errors and keeps them distinct from assertion failures', async () => {
    const test = await saveTest();
    provider.mockResolvedValueOnce({ status: 'error', error: { code: 'GEMINI_TIMEOUT', message: 'Gemini timed out.' } });
    const response = await api.post(`${url}/${test._id}/run`).send({ promptVersionId: version }).expect(201);
    expect(response.body.data).toMatchObject({
      executionStatus: 'failed', assessment: { status: 'error', summary: { passed: 0, failed: 0, unevaluated: 4 } },
    });
    const stored = await api.get(response.headers.location).expect(200);
    expect(stored.body.data.assessment).toEqual(response.body.data.assessment);
    expect(stored.body.data.error.code).toBe('GEMINI_TIMEOUT');
  });

  it('reports an unsaved assessment as an operational error with the allocated execution ID', async () => {
    const test = await saveTest();
    const save = Execution.prototype.save.getMockImplementation();
    Execution.prototype.save.mockImplementation(async function () {
      if (this.completedAt) throw new Error('private database detail');
      return save.call(this);
    });
    const response = await api.post(`${url}/${test._id}/run`).send({ promptVersionId: version }).expect(503);
    expect(response.body.error).toMatchObject({
      code: 'EXECUTION_PERSISTENCE_FAILED', details: {
        executionId: expect.any(String), assessment: { status: 'error', summary: { unevaluated: 4 } },
      },
    });
    expect(response.text).not.toContain('private database detail');
    const stored = await api.get(`${executionsUrl}/${response.body.error.details.executionId}`).expect(200);
    expect(stored.body.data).toMatchObject({ status: 'running', assessment: { status: 'not_evaluated' } });
  });

  it('rejects untrusted traces, requires an authenticated session, and shares the execution budget', async () => {
    const test = await saveTest();
    const runUrl = `${url}/${test._id}/run`;
    await request(app).post(runUrl).set('Origin', origin).send({ promptVersionId: version }).expect(401);
    await api.post(runUrl).send({ promptVersionId: version, trace: [], assessment: { status: 'passed' } }).expect(400);
    config.EXECUTION_MODEL_REQUESTS_PER_HOUR = 1;
    executionLimiter.reserveModelRequest();
    const limited = await api.post(runUrl).send({ promptVersionId: version }).expect(429);
    expect(limited.body.error.code).toBe('MODEL_REQUEST_BUDGET_EXHAUSTED');
    expect(provider).not.toHaveBeenCalled();
  });

  it('uses one shared HTTP rate limit for the playground and test run endpoints', async () => {
    for (let count = 0; count <= 10; count += 1) {
      const response = await api.post(executionsUrl).send({});
      if (response.status === 429) {
        expect(response.body.error.code).toBe('EXECUTION_RATE_LIMITED');
        break;
      }
      expect(response.status).toBe(400);
    }
    const response = await api.post(`${url}/${id()}/run`).send({ promptVersionId: version }).expect(429);
    expect(response.body.error.code).toBe('EXECUTION_RATE_LIMITED');
    expect(provider).not.toHaveBeenCalled();
  });
});

it('rejects editing nested snapshots on stored executions through document, query, and bulk writes', async () => {
  // Exercise the real Mongoose middleware without a database connection.
  vi.restoreAllMocks();
  const stored = Execution.hydrate({ userId,
    _id: new Types.ObjectId(), agentId, promptVersionId: version, testCaseId: id(), source: 'test',
    input, testSnapshot: definition,
    configSnapshot: {
      model: 'gemini-test', allowedTools: [], maxRounds: 1, maxToolCalls: 0, timeoutMs: 1000,
      maxOutputTokens: 128, toolRegistryVersion: '1',
    },
  });
  stored.testSnapshot.assertions[2].expectedValue = 400;
  await expect(stored.save()).rejects.toThrow('snapshot cannot be changed');
  const filter = { _id: stored._id };
  const update = { $set: { 'testSnapshot.assertions.2.expectedValue': 400 } };
  await expect(Execution.updateOne(filter, update)).rejects.toThrow('snapshot cannot be changed');
  await expect(Execution.bulkWrite([{ updateOne: { filter, update } }])).rejects.toThrow('snapshot cannot be changed');
});

it('can run a captured snapshot with pre-resolved settings for a future regression caller', async () => {
  const resolvedConfig = await resolveExecutionConfig(userId, agent);
  agent.allowedTools = [];
  const testSnapshot = { ...definition, assertions: [{ type: 'tool_not_executed', toolName }] };
  const result = await executeTestSnapshot({
    userId, agentId, promptVersionId: version, testCaseId: id(), testSnapshot, resolvedConfig, source: 'regression',
  });
  expect(result.assessment.status).toBe('passed');
  expect(executions.get(result.executionId)).toMatchObject({
    source: 'regression', testSnapshot, configSnapshot: { allowedTools: [toolName] },
  });
  expect(TestCase.findOne).not.toHaveBeenCalled();
});
