import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Agent, Execution, PromptVersion, RegressionRun, TestCase, ToolDefinition } from './index.js';

const userId = new Types.ObjectId();
const agentId = new Types.ObjectId();
const baselineVersionId = new Types.ObjectId();
const candidateVersionId = new Types.ObjectId();
const configSnapshot = {
  model: 'gemini-test', allowedTools: ['search_doctors'], maxRounds: 4, maxToolCalls: 3,
  timeoutMs: 10_000, maxOutputTokens: 256, toolRegistryVersion: '1',
};
const testSnapshot = {
  name: 'Checks the fee limit',
  input: 'Find a dermatologist under 500',
  assertions: [{
    type: 'tool_argument_equals', toolName: 'search_doctors', argumentPath: 'maxFee', expectedValue: 500,
  }],
};

function execution(fields = {}) {
  return new Execution({
    userId, agentId, promptVersionId: baselineVersionId, source: 'playground', input: testSnapshot.input,
    configSnapshot, ...fields,
  });
}

function regressionRun(fields = {}) {
  return new RegressionRun({
    userId, agentId, baselineVersionId, candidateVersionId, configSnapshot,
    cases: [{ testCaseId: new Types.ObjectId(), testSnapshot }],
    ...fields,
  });
}

describe('Agent and prompt versions', () => {
  it('defaults tools to an empty list and rejects duplicate tool names', async () => {
    const agent = new Agent({ userId, name: '  Appointment agent  ' });
    await expect(agent.validate()).resolves.toBeUndefined();
    expect(agent.name).toBe('Appointment agent');
    expect(agent.allowedTools).toEqual([]);
    agent.allowedTools = ['search_doctors', 'search_doctors'];
    await expect(agent.validate()).rejects.toHaveProperty('errors.allowedTools');
  });

  it('requires an agent and a positive integer version and preserves prompt whitespace', async () => {
    const version = new PromptVersion({ userId, agentId, version: 1, systemPrompt: '  Keep these spaces.\n' });
    await expect(version.validate()).resolves.toBeUndefined();
    expect(version.systemPrompt).toBe('  Keep these spaces.\n');
    const invalid = new PromptVersion({ userId, version: 1.5, systemPrompt: '   ' });
    await expect(invalid.validate()).rejects.toMatchObject({
      errors: { agentId: expect.anything(), version: expect.anything(), systemPrompt: expect.anything() },
    });
    expect(PromptVersion.schema.indexes()).toContainEqual([
      { agentId: 1, version: 1 }, expect.objectContaining({ unique: true }),
    ]);
  });

  it('rejects edits through hydrated saves, query updates, replacements, and bulk writes', async () => {
    const stored = PromptVersion.hydrate({ userId, _id: baselineVersionId, agentId, version: 1, systemPrompt: 'Before' });
    stored.systemPrompt = 'After';
    const filter = { _id: baselineVersionId };
    const update = { $set: { systemPrompt: 'After' } };
    await expect(stored.save()).rejects.toThrow('Prompt versions are immutable.');
    await expect(PromptVersion.updateOne(filter, update)).rejects.toThrow('Prompt versions are immutable.');
    await expect(PromptVersion.findOneAndUpdate(filter, [update], { updatePipeline: true }))
      .rejects.toThrow('Prompt versions are immutable.');
    await expect(PromptVersion.replaceOne(filter, { agentId, version: 1, systemPrompt: 'After' }))
      .rejects.toThrow('Prompt versions are immutable.');
    await expect(PromptVersion.bulkWrite([{ updateOne: { filter, update } }]))
      .rejects.toThrow('Prompt versions are immutable.');
  });
});

it('protects saved custom definitions and historical prompt references through model write methods', async () => {
  const definition = { name: 'inventory', type: 'mock', description: 'Fictional inventory.',
    parameterSchema: { type: 'object', properties: {} }, mockResponse: { stock: 1 } };
  const saved = ToolDefinition.hydrate({ userId, _id: new Types.ObjectId(), version: 1, ...definition });
  const filter = { _id: saved._id };
  await expect(saved.save()).rejects.toThrow('Tool definitions are immutable');
  await expect(ToolDefinition.replaceOne(filter, definition)).rejects.toThrow('immutable');
  await expect(ToolDefinition.bulkWrite([{ updateOne: { filter, update: { $set: { description: 'Revised' } } } }]))
    .rejects.toThrow('immutable');
  await expect(PromptVersion.deleteOne(filter)).rejects.toThrow('immutable');
});

describe('Execution', () => {
  it('requires both references and validates nested events and metrics', async () => {
    const record = execution({
      agentId: undefined, promptVersionId: undefined,
      trace: [{ type: 'tool_call' }], metrics: { totalTokens: -1, inputTokens: 1.5 },
    });
    await expect(record.validate()).rejects.toMatchObject({
      errors: {
        agentId: expect.anything(), promptVersionId: expect.anything(),
        'trace.0.toolName': expect.anything(), 'metrics.totalTokens': expect.anything(),
        'metrics.inputTokens': expect.anything(), 'trace.0.toolCallId': expect.anything(),
      },
    });
    expect(Execution.schema.path('agentId').options.ref).toBe('Agent');
    expect(Execution.schema.path('promptVersionId').options.ref).toBe('PromptVersion');
  });

  it('requires a known source and preserves it when a stored execution is edited', async () => {
    for (const source of ['playground', 'test', 'regression']) {
      await expect(execution({ source }).validate()).resolves.toBeUndefined();
    }
    for (const source of [undefined, 'unknown']) {
      await expect(execution({ source }).validate()).rejects.toHaveProperty('errors.source');
    }
    const stored = Execution.hydrate(execution({ source: 'test' }).toObject());
    stored.source = 'regression';
    expect(stored.source).toBe('test');
    expect(stored.isModified('source')).toBe(false);
  });

  it('blocks replacement and pipeline writes that would bypass immutable fields', async () => {
    const record = execution();
    const filter = { _id: record._id };
    const update = [{ $set: { source: 'test' } }];
    await expect(Execution.updateOne(filter, update, { updatePipeline: true })).rejects.toThrow('immutable');
    await expect(Execution.replaceOne(filter, record.toObject())).rejects.toThrow('immutable');
    await expect(Execution.bulkWrite([{ updateOne: { filter, update } }])).rejects.toThrow('immutable');
  });

  it('validates snapshot limits and records temperature only when supplied', async () => {
    const record = execution({ configSnapshot: { ...configSnapshot, maxToolCalls: 0 } });
    await expect(record.validate()).resolves.toBeUndefined();
    expect(record.configSnapshot.temperature).toBeUndefined();
    record.configSnapshot.temperature = 0;
    await expect(record.validate()).resolves.toBeUndefined();
    const invalid = regressionRun({
      configSnapshot: {
        ...configSnapshot, temperature: Infinity, maxRounds: 0, maxToolCalls: -1,
        timeoutMs: 10.5, maxOutputTokens: undefined, toolRegistryVersion: ' ',
      },
    });
    await expect(invalid.validate()).rejects.toMatchObject({
      errors: Object.fromEntries(
        ['temperature', 'maxRounds', 'maxToolCalls', 'timeoutMs', 'maxOutputTokens', 'toolRegistryVersion']
          .map((key) => [`configSnapshot.${key}`, expect.anything()]),
      ),
    });
  });

  it.each(['tool_call', 'tool_rejected', 'tool_started', 'tool_result', 'tool_error'])(
    'requires a correlation ID for %s', async (type) => {
      const record = execution({ trace: [{ type, toolName: 'search_doctors' }] });
      await expect(record.validate()).rejects.toMatchObject({
        errors: { 'trace.0.toolCallId': expect.anything() },
      });
      record.trace[0].toolCallId = 'call-1';
      record.trace.push({ type: 'model_response' });
      await expect(record.validate()).resolves.toBeUndefined();
    },
  );

  it('validates lifecycle status independently of an assessment', async () => {
    const record = execution();
    await expect(record.validate()).resolves.toBeUndefined();
    expect(record.status).toBe('pending');
    record.status = 'passed';
    await expect(record.validate()).rejects.toHaveProperty('errors.status');
    record.status = 'failed';
    await expect(record.validate()).rejects.toMatchObject({
      errors: { error: expect.anything(), completedAt: expect.anything() },
    });
    record.error = { code: 'TIMEOUT', message: 'Execution timed out' };
    record.completedAt = new Date();
    await expect(record.validate()).resolves.toBeUndefined();
    record.status = 'succeeded';
    await expect(record.validate()).rejects.toHaveProperty('errors.error');
  });
});

describe('Test cases and regressions', () => {
  it('accepts the explicit attempt and execution assertions and rejects the ambiguous names', async () => {
    const test = new TestCase({ userId, agentId, ...testSnapshot });
    const toolName = 'search_doctors';
    test.assertions = ['tool_attempted', 'tool_executed', 'tool_not_attempted', 'tool_not_executed']
      .map((type) => ({ type, toolName }));
    await expect(test.validate()).resolves.toBeUndefined();
    test.assertions = ['tool_called', 'tool_not_called'].map((type) => ({ type, toolName }));
    await expect(test.validate()).rejects.toMatchObject({
      errors: { 'assertions.0.type': expect.anything(), 'assertions.1.type': expect.anything() },
    });
  });

  it('rejects empty assertions and missing argument expectations, and accepts null as an expected value', async () => {
    const testCase = new TestCase({ userId, agentId, ...testSnapshot, assertions: [] });
    await expect(testCase.validate()).rejects.toHaveProperty('errors.assertions');
    testCase.assertions = [{ ...testSnapshot.assertions[0], expectedValue: undefined }];
    await expect(testCase.validate()).rejects.toMatchObject({
      errors: { 'assertions.0.expectedValue': expect.anything() },
    });
    testCase.assertions[0].expectedValue = null;
    await expect(testCase.validate()).resolves.toBeUndefined();
  });

  it('requires distinct versions and unique test cases, and allows incomplete running comparisons', async () => {
    const run = regressionRun();
    await expect(run.validate()).resolves.toBeUndefined();
    run.status = 'running';
    await expect(run.validate()).resolves.toBeUndefined();
    const invalid = regressionRun({ candidateVersionId: baselineVersionId, cases: [run.cases[0], run.cases[0]] });
    await expect(invalid.validate()).rejects.toMatchObject({
      errors: { candidateVersionId: expect.anything(), cases: expect.anything() },
    });
  });

  it('retains the tested assertions and requires two distinct executions for a completed comparison', async () => {
    const testCase = new TestCase({ userId, agentId, ...testSnapshot });
    const original = new Types.ObjectId();
    const run = regressionRun({
      status: 'completed', completedAt: new Date(),
      cases: [{ testCaseId: testCase.id, testSnapshot: testCase.toObject() }],
    });
    await expect(run.validate()).rejects.toHaveProperty('errors.cases');
    const entry = run.cases[0];
    entry.baselineAssessment = {
      status: 'failed',
      details: [{
        assertionIndex: 0, state: 'failed', expected: 500, observed: 1000,
        message: 'Expected maxFee 500, received 1000.', toolCallId: 'call-1',
      }],
    };
    entry.candidateAssessment = { status: 'passed' };
    await expect(run.validate()).rejects.toMatchObject({
      errors: {
        'cases.0.baselineExecutionId': expect.anything(),
        'cases.0.candidateExecutionId': expect.anything(),
      },
    });
    entry.baselineExecutionId = original;
    entry.candidateExecutionId = original;
    await expect(run.validate()).rejects.toMatchObject({
      errors: { 'cases.0.candidateExecutionId': expect.anything() },
    });
    entry.candidateExecutionId = new Types.ObjectId();
    await expect(run.validate()).resolves.toBeUndefined();
    testCase.assertions[0].expectedValue = 700;
    expect(entry.testSnapshot.assertions[0].expectedValue).toBe(500);
  });

  it('rejects not_evaluated in completed regressions and accepts separately recorded operational errors', async () => {
    const run = regressionRun({ status: 'completed', completedAt: new Date() });
    const [entry] = run.cases;
    entry.baselineExecutionId = new Types.ObjectId();
    entry.candidateExecutionId = new Types.ObjectId();
    entry.baselineAssessment = { status: 'passed' };
    entry.candidateAssessment = { status: 'not_evaluated' };
    await expect(run.validate()).rejects.toHaveProperty('errors.cases');
    entry.candidateAssessment = {
      status: 'error', details: [{ state: 'error', message: 'Execution timed out' }],
    };
    await expect(run.validate()).resolves.toBeUndefined();
    expect(entry.candidateAssessment.details[0].assertionIndex).toBeUndefined();
    entry.candidateAssessment.status = 'failed';
    await expect(run.validate()).rejects.toMatchObject({
      errors: { 'cases.0.candidateAssessment.details': expect.anything() },
    });
  });
});
