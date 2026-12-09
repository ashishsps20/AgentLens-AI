import { authenticated, mockActiveSession, userId } from '../testing/auth-fixture.js';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app.js';
import { config } from '../config.js';
import { Agent, Execution, RegressionRun, ToolDefinition } from '../models/index.js';
import { getBuiltinTool, resolveTool, toolExists } from './registry.js';

const api = authenticated(request.agent(app));
const approvedEndpoint = 'https://api.example.com/v1/stores/{storeId}';
const originalAllowlist = config.HTTP_TOOL_ALLOWED_ENDPOINTS;
const mockTool = {
  name: 'lookup_inventory',
  type: 'mock',
  description: 'Look up inventory for a store.',
  parameterSchema: {
    type: 'object',
    properties: {
      store: { type: 'string', description: 'Store ID' },
      limit: { type: 'integer', minimum: 1, maximum: 20 },
    },
    required: ['store'],
    additionalProperties: false,
  },
  mockResponse: { stock: 12 },
};
const { mockResponse: _mockResponse, ...sharedTool } = mockTool;
const httpTool = {
  ...sharedTool,
  name: 'live_inventory',
  type: 'http',
  httpConfig: {
    method: 'GET', endpoint: approvedEndpoint, path: { storeId: 'store' }, query: { limit: 'limit' },
  },
};

let custom;

beforeEach(() => {
  mockActiveSession();
  config.HTTP_TOOL_ALLOWED_ENDPOINTS = [approvedEndpoint];
  custom = new Map();
  vi.spyOn(ToolDefinition, 'create').mockImplementation(async (definition) => {
    if (custom.has(definition.name)) {
      throw Object.assign(new Error('Duplicate key'), { code: 11000, keyPattern: { name: 1 } });
    }
    const model = new ToolDefinition(definition);
    await model.validate();
    const saved = model.toObject();
    custom.set(saved.name, saved);
    return saved;
  });
  vi.spyOn(ToolDefinition, 'find').mockImplementation(() => ({
    sort: () => ({ lean: async () => [...custom.values()].sort((a, b) => a.name.localeCompare(b.name)) }),
  }));
  vi.spyOn(ToolDefinition, 'findOne').mockImplementation(({ name }) => ({ lean: async () => custom.get(name) ?? null }));
  vi.spyOn(ToolDefinition, 'exists').mockImplementation(async ({ name }) => custom.has(name) ? { name } : null);
  vi.spyOn(ToolDefinition, 'distinct').mockImplementation(async (_field, { name }) =>
    name.$in.filter((entry) => custom.has(entry)));
});

afterEach(() => {
  config.HTTP_TOOL_ALLOWED_ENDPOINTS = originalAllowlist;
  vi.restoreAllMocks();
});

describe('tool management API with mocked database operations', () => {
  it('registers mock tools including explicit null responses and hides stored response payloads', async () => {
    const response = await api.post('/api/tools').send(mockTool).expect(201);
    expect(response.body).toEqual({
      data: {
        name: mockTool.name, type: 'mock', description: mockTool.description,
        parameters: mockTool.parameterSchema, version: 1,
      },
    });
    expect(await resolveTool(userId, mockTool.name)).toEqual({ ...mockTool, version: 1 });
    await api.post('/api/tools').send({ ...mockTool, name: 'empty_response', mockResponse: null }).expect(201);
    expect((await resolveTool(userId, 'empty_response')).mockResponse).toBeNull();
  });

  it('registers approved HTTP tools without contacting the endpoint and exposes only metadata', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const response = await api.post('/api/tools').send(httpTool).expect(201);
    expect(response.body.data).toMatchObject({ name: httpTool.name, type: 'http', version: 1 });
    expect(response.body.data).not.toHaveProperty('httpConfig');
    expect(await resolveTool(userId, httpTool.name)).toEqual({ ...httpTool, version: 1 });
    await api.get(`/api/tools/${httpTool.name}`).expect(200, response.body);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('captures fallback data without publishing it in registry metadata', async () => {
    const fallbackResponse = { stock: 0 };
    const response = await api.post('/api/tools').send({ ...httpTool, fallbackResponse }).expect(201);
    expect(response.body.data).toMatchObject({ endpointApproved: true, hasFallback: true });
    expect(response.body.data).not.toHaveProperty('fallbackResponse');
    expect(await resolveTool(userId, httpTool.name)).toMatchObject({ fallbackResponse });
  });

  it('lists built-ins and custom tools under the existing data envelope and resolves individual tools', async () => {
    await api.post('/api/tools').send(mockTool).expect(201);
    const { body } = await api.get('/api/tools').expect(200);
    expect(body.data.map(({ name, type }) => [name, type])).toEqual([
      ['search_doctors', 'builtin'], ['check_availability', 'builtin'], [mockTool.name, 'mock'],
    ]);
    const builtin = await api.get('/api/tools/check_availability').expect(200);
    expect(builtin.body.data.parameters.properties.date.format).toBe('date');
    await api.get('/api/tools/missing_tool').expect(404);
    await api.get('/api/tools/123invalid').expect(400);
    expect(await toolExists(userId, 'search_doctors')).toBe(true);
    expect(await toolExists(userId, mockTool.name)).toBe(true);
    expect(await toolExists(userId, 'missing_tool')).toBe(false);
  });

  it('rejects reserved names, duplicate custom names, and mutation routes', async () => {
    await api.post('/api/tools').send({ ...mockTool, name: 'search_doctors' }).expect(409);
    expect(ToolDefinition.create).not.toHaveBeenCalled();
    await api.post('/api/tools').send(mockTool).expect(201);
    const duplicate = await api.post('/api/tools').send(mockTool).expect(409);
    expect(duplicate.body.error.code).toBe('TOOL_NAME_CONFLICT');
    await api.patch(`/api/tools/${mockTool.name}`).send({ description: 'Changed' }).expect(404);
    await api.delete(`/api/tools/${mockTool.name}`).expect(404);
  });

  it.each([
    { type: 'array' },
    { properties: { store: { type: 'object' } } },
    { required: ['missing'] },
    { required: ['store', 'store'] },
    { properties: JSON.parse('{"__proto__":{"type":"string"},"store":{"type":"string"}}') },
    { properties: { store: { type: 'string', pattern: '.*' } } },
    { properties: { store: { type: 'number', minimum: 20, maximum: 1 } } },
    { additionalProperties: true },
    { properties: Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`p${index}`, { type: 'string' }])) },
  ])('rejects unsupported, inconsistent, and oversized parameter schemas', async (fields) => {
    await api.post('/api/tools').send({
      ...mockTool, parameterSchema: { ...mockTool.parameterSchema, ...fields },
    }).expect(400);
    expect(ToolDefinition.create).not.toHaveBeenCalled();
  });

  it.each([
    { method: 'POST' },
    { endpoint: 'http://api.example.com/v1/stores/{storeId}' },
    { endpoint: 'https://user:pass@api.example.com/v1/stores/{storeId}' },
    { endpoint: 'https://{host}/v1/stores/{storeId}' },
    { endpoint: 'https://api.example.com/v1/stores/{storeId}?api_key=value' },
    { endpoint: 'https://api.example.com/v1/../stores/{storeId}' },
    { endpoint: 'https://api.example.com/v1/%2e%2e/stores/{storeId}' },
    { path: {} },
    { path: { storeId: 'limit' } },
    { query: { q: 'unknown' } },
    { headers: { Authorization: 'private' } },
  ])('rejects unsupported HTTP configuration before persistence', async (fields) => {
    await api.post('/api/tools').send({ ...httpTool, httpConfig: { ...httpTool.httpConfig, ...fields } }).expect(400);
    expect(ToolDefinition.create).not.toHaveBeenCalled();
  });

  it('rejects unapproved hosts and paths on otherwise valid registrations', async () => {
    for (const endpoint of [
      'https://other.example.com/v1/stores/{storeId}',
      'https://api.example.com/private/stores/{storeId}',
    ]) {
      const result = await api.post('/api/tools').send({ ...httpTool, httpConfig: { ...httpTool.httpConfig, endpoint } })
        .expect(400);
      expect(result.body.error.code).toBe('ENDPOINT_NOT_ALLOWED');
    }
    config.HTTP_TOOL_ALLOWED_ENDPOINTS = [];
    await api.post('/api/tools').send(httpTool).expect(400);
    expect(ToolDefinition.create).not.toHaveBeenCalled();
  });

  it.each([
    { ...mockTool, mockResponse: undefined },
    { ...mockTool, httpConfig: httpTool.httpConfig },
    { ...httpTool, mockResponse: null },
    { ...mockTool, mockResponse: 'x'.repeat(16 * 1024) },
    { ...mockTool, type: 'builtin' },
    { ...mockTool, version: 5 },
    { ...mockTool, name: '9invalid' },
  ])('rejects missing, oversized, incompatible, or unexpected tool fields', async (definition) => {
    await api.post('/api/tools').send(definition).expect(400);
    expect(ToolDefinition.create).not.toHaveBeenCalled();
  });

  it('accepts registered custom and built-in tools for agents and rejects unknown tools', async () => {
    await api.post('/api/tools').send(mockTool).expect(201);
    const id = new Types.ObjectId().toHexString();
    const create = vi.spyOn(Agent, 'create').mockImplementation(async (fields) => ({ _id: id, ...fields }));
    const update = vi.spyOn(Agent, 'findOneAndUpdate').mockImplementation((_id, { $set }) => ({
      lean: async () => ({ _id: id, ...$set }),
    }));
    const allowedTools = ['search_doctors', mockTool.name];
    const agent = await api.post('/api/agents').send({ name: 'Inventory agent', allowedTools }).expect(201);
    expect(agent.body.data.allowedTools).toEqual(allowedTools);
    const revised = await api.patch(`/api/agents/${id}`).send({ allowedTools: [mockTool.name] }).expect(200);
    expect(revised.body.data.allowedTools).toEqual([mockTool.name]);
    await api.post('/api/agents').send({ name: 'Inventory agent', allowedTools: ['does_not_exist'] }).expect(400);
    await api.patch(`/api/agents/${id}`).send({ allowedTools: [mockTool.name, mockTool.name] }).expect(400);
    expect(create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('tool model and historical snapshots', () => {
  const agentId = new Types.ObjectId();
  const promptVersionId = new Types.ObjectId();
  const configSnapshot = {
    model: 'gemini-test', allowedTools: [mockTool.name, 'check_availability'], maxRounds: 2,
    maxToolCalls: 2, timeoutMs: 1000, maxOutputTokens: 64, toolRegistryVersion: 'test',
  };

  function execution(fields = {}) {
    return new Execution({
      userId, agentId, promptVersionId, source: 'playground', input: 'Look up inventory.',
      configSnapshot: { ...configSnapshot, ...fields },
    });
  }

  it('defines a unique name index and validates the custom definition in the model', async () => {
    expect(ToolDefinition.schema.indexes()).toContainEqual([{ userId: 1, name: 1 }, expect.objectContaining({ unique: true })]);
    const valid = new ToolDefinition({ ...mockTool, userId });
    await expect(valid.validate()).resolves.toBeUndefined();
    expect(valid.version).toBe(1);
    const invalid = new ToolDefinition({ userId, ...mockTool, name: 'search_doctors', httpConfig: httpTool.httpConfig });
    await expect(invalid.validate()).rejects.toHaveProperty('errors.name');
    await expect(new ToolDefinition({ userId, ...mockTool, mockResponse: undefined }).validate())
      .rejects.toHaveProperty('errors.mockResponse');
  });

  it('accepts legacy snapshots without definitions and preserves complete snapshots on both models', async () => {
    await expect(execution().validate()).resolves.toBeUndefined();
    const toolDefinitions = [{
      ...mockTool,
      parameterSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
      mockResponse: {},
      version: 1,
    }, getBuiltinTool('check_availability')];
    const record = execution({ toolDefinitions });
    await expect(record.validate()).resolves.toBeUndefined();
    expect(record.toBSON().configSnapshot.toolDefinitions).toEqual(toolDefinitions);
    const run = new RegressionRun({
      userId, agentId, baselineVersionId: promptVersionId, candidateVersionId: new Types.ObjectId(),
      configSnapshot: { ...configSnapshot, toolDefinitions },
      cases: [{
        testCaseId: new Types.ObjectId(),
        testSnapshot: {
          name: 'Inventory lookup', input: 'Check inventory.',
          assertions: [{ type: 'tool_attempted', toolName: mockTool.name }],
        },
      }],
    });
    await expect(run.validate()).resolves.toBeUndefined();
    expect(run.toBSON().configSnapshot.toolDefinitions).toEqual(toolDefinitions);
  });

  it('rejects incomplete, repeated, oversized, and secret-bearing snapshot definitions', async () => {
    const entry = { ...mockTool, version: 1 };
    const builtin = getBuiltinTool('check_availability');
    for (const toolDefinitions of [
      [entry],
      [entry, entry],
      [{ ...entry, mockResponse: 'x'.repeat(17 * 1024) }, builtin],
      [{ ...httpTool, name: mockTool.name, version: 1, httpConfig: { ...httpTool.httpConfig, headers: {} } }, builtin],
    ]) {
      await expect(execution({ toolDefinitions }).validate()).rejects.toMatchObject({
        errors: { 'configSnapshot.toolDefinitions': expect.anything() },
      });
    }
  });
});
