import { authenticated, mockActiveSession, token, userId } from './testing/auth-fixture.js';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from './app.js';
import { Agent, PromptVersion, ToolDefinition } from './models/index.js';

const api = authenticated(request.agent(app));
const agentsUrl = '/api/agents';
const unknownId = '000000000000000000000000';
const agentData = { name: 'Appointment agent', description: 'Finds fictional doctors', allowedTools: ['search_doctors'] };
const promptData = { systemPrompt: '  Follow the fee limit.\n', changeNote: 'Initial prompt' };
const duplicateVersion = () => Object.assign(new Error('Duplicate key'), {
  code: 11000, keyPattern: { agentId: 1, version: 1 },
});

let agents;
let versions;

function query(value) {
  return { lean: vi.fn().mockResolvedValue(value) };
}

beforeEach(() => {
  mockActiveSession();
  agents = new Map();
  versions = [];
  vi.spyOn(ToolDefinition, 'distinct').mockResolvedValue([]);
  vi.spyOn(ToolDefinition, 'find').mockReturnValue({ sort: () => query([]) });
  vi.spyOn(Agent, 'create').mockImplementation(async (fields) => {
    const entry = { description: '', allowedTools: [], ...fields, _id: new Types.ObjectId().toHexString() };
    agents.set(entry._id, entry);
    return entry;
  });
  vi.spyOn(Agent, 'findOne').mockImplementation(({ _id: id }) => query(agents.get(id) ?? null));
  vi.spyOn(Agent, 'exists').mockImplementation(async ({ _id }) => agents.has(_id) ? { _id } : null);
  vi.spyOn(Agent, 'countDocuments').mockImplementation(async () => agents.size);
  vi.spyOn(Agent, 'find').mockImplementation(() => ({
    sort: ({ _id: direction }) => ({
      skip: (offset) => ({
        limit: (limit) => query([...agents.values()].sort((a, b) => direction * a._id.localeCompare(b._id))
          .slice(offset, offset + limit)),
      }),
    }),
  }));
  vi.spyOn(Agent, 'findOneAndUpdate').mockImplementation(({ _id: id }, { $set }) => {
    const previous = agents.get(id);
    if (!previous) return query(null);
    const updated = { ...previous, ...$set };
    agents.set(id, updated);
    return query(updated);
  });
  const versionsForAgent = (agentId) => versions.filter((entry) => entry.agentId === agentId).reverse();
  vi.spyOn(PromptVersion, 'findOne').mockImplementation(({ agentId, _id }) => {
    if (_id) return query(versionsForAgent(agentId).find((entry) => entry._id === _id) ?? null);
    return { sort: () => ({ select: () => query(versionsForAgent(agentId)[0] ?? null) }) };
  });
  vi.spyOn(PromptVersion, 'find').mockImplementation(({ agentId }) => ({
    sort: ({ version: direction }) => query(versionsForAgent(agentId).sort((a, b) => direction * (a.version - b.version))),
  }));
  vi.spyOn(PromptVersion, 'create').mockImplementation(async (fields) => {
    if (versions.some((entry) => entry.agentId === fields.agentId && entry.version === fields.version)) {
      throw duplicateVersion();
    }
    const entry = { ...fields, _id: new Types.ObjectId().toHexString() };
    versions.push(entry);
    return entry;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function newAgent(fields = agentData) {
  const response = await api.post(agentsUrl).send(fields).expect(201);
  return response.body.data;
}

describe('agent management API with mocked model operations', () => {
  it('keeps configured credentials out of saved management records and error messages', async () => {
    const response = await api.post(agentsUrl).send({ name: 'Workspace agent', description: token }).expect(400);
    expect(response.body.error.code).toBe('SENSITIVE_INPUT');
    expect(response.text).not.toContain(token);
    expect(Agent.create).not.toHaveBeenCalled();
  });
  it('creates an agent and retrieves and updates its editable fields', async () => {
    const created = await newAgent();
    expect(created).toMatchObject(agentData);
    await api.get(`${agentsUrl}/${created._id}`).expect(200, { data: created });
    const updated = await api.patch(`${agentsUrl}/${created._id}`)
      .send({ name: 'Updated name', allowedTools: [] }).expect(200);
    expect(updated.body.data).toEqual({ ...created, name: 'Updated name', allowedTools: [] });
    expect(Agent.findOneAndUpdate).toHaveBeenCalledWith({ _id: created._id, userId },
      { $set: { name: 'Updated name', allowedTools: [] } },
      { returnDocument: 'after', runValidators: true });
    expect(PromptVersion.create).not.toHaveBeenCalled();
  });

  it('uses bounded, ordered pagination and rejects non-scalar query inputs', async () => {
    const first = await newAgent();
    await newAgent({ name: 'Second agent' });
    await api.get(`${agentsUrl}?page=2&limit=1`).expect(200, {
      data: [first], pagination: { page: 2, limit: 1, total: 2, totalPages: 2 },
    });
    const defaults = await api.get(agentsUrl).expect(200);
    expect(defaults.body.pagination).toMatchObject({ page: 1, limit: 20 });
    for (const queryString of ['limit=101', 'page=0', 'limit=1&limit=2', 'page=1e2']) {
      await api.get(`${agentsUrl}?${queryString}`).expect(400);
    }
  });

  it.each([
    { name: '  ' },
    { name: 'Agent', description: 'x'.repeat(2001) },
    { name: 'Agent', allowedTools: ['search_doctors', ' search_doctors '] },
    { name: 'Agent', allowedTools: ['unknown'] },
    { name: 'Agent', allowedTools: [''] },
    { ...agentData, _id: unknownId },
  ])('rejects invalid creation data before writing', async (body) => {
    const response = await api.post(agentsUrl).send(body).expect(400);
    expect(response.body.error.code).toBe('INVALID_REQUEST');
    expect(Agent.create).not.toHaveBeenCalled();
  });

  it('rejects internal fields, update operators, empty patches, and invalid or missing agent IDs', async () => {
    for (const patch of [{}, { createdAt: 'today' }, { updatedAt: 'today' }, { $set: { name: 'Changed' } }]) {
      await api.patch(`${agentsUrl}/${unknownId}`).send(patch).expect(400);
    }
    await api.get(`${agentsUrl}/invalid`).expect(400);
    await api.get(`${agentsUrl}/${unknownId}`).expect(404);
    await api.patch(`${agentsUrl}/${unknownId}`).send({ name: 'Missing' }).expect(404);
    await api.delete(`${agentsUrl}/${unknownId}`).expect(404);
  });

  it('returns consistent JSON errors for malformed JSON and unexpected database failures', async () => {
    await api.post(agentsUrl).type('json').send('{"name":').expect(400, {
      error: { code: 'INVALID_JSON', message: 'Request body contains invalid JSON.' },
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    Agent.create.mockRejectedValueOnce(new Error('Private database details'));
    await api.post(agentsUrl).send(agentData).expect(500, {
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });
});

describe('prompt management API with mocked model operations', () => {
  it('creates sequential versions, returns them newest first, and preserves the original prompt', async () => {
    const agent = await newAgent();
    const url = `${agentsUrl}/${agent._id}/versions`;
    await api.get(url).expect(200, { data: [] });
    const initial = (await api.post(url).send(promptData).expect(201)).body.data;
    expect(initial).toMatchObject({ ...promptData, agentId: agent._id, version: 1 });
    const next = (await api.post(url).send({ systemPrompt: 'Updated prompt' }).expect(201)).body.data;
    expect(next.version).toBe(2);
    await api.get(url).expect(200, { data: [next, initial] });
    await api.get(`${url}/${initial._id}`).expect(200, { data: initial });
    await api.patch(`${url}/${initial._id}`).send({ systemPrompt: 'Attempted edit' }).expect(404);
  });

  it('rejects blank prompts and client-supplied version numbers or agent references', async () => {
    const url = `${agentsUrl}/${unknownId}/versions`;
    for (const body of [{ systemPrompt: ' \n' }, { ...promptData, version: 5 }, { ...promptData, agentId: unknownId }]) {
      await api.post(url).send(body).expect(400);
    }
    expect(Agent.exists).not.toHaveBeenCalled();
  });

  it('distinguishes invalid IDs, missing agents and versions, and cross-agent reads', async () => {
    const first = await newAgent();
    const second = await newAgent();
    const firstUrl = `${agentsUrl}/${first._id}/versions`;
    const version = (await api.post(firstUrl).send(promptData).expect(201)).body.data;
    await api.get(`${agentsUrl}/invalid/versions`).expect(400);
    await api.get(`${firstUrl}/invalid`).expect(400);
    await api.get(`${firstUrl}/${unknownId}`).expect(404);
    await api.get(`${agentsUrl}/${unknownId}/versions`).expect(404);
    await api.post(`${agentsUrl}/${unknownId}/versions`).send(promptData).expect(404);
    await api.get(`${agentsUrl}/${second._id}/versions/${version._id}`).expect(404);
  });

  it('retries a duplicate caused by racing requests and returns 409 after bounded retries', async () => {
    const agent = await newAgent();
    const url = `${agentsUrl}/${agent._id}/versions`;
    let firstReads = 0;
    let finishReads;
    const sameLatest = new Promise((resolve) => { finishReads = resolve; });
    const tiedQuery = {
      sort: () => ({
        select: () => ({
          lean: () => {
            firstReads += 1;
            if (firstReads === 2) finishReads(null);
            return sameLatest;
          },
        }),
      }),
    };
    PromptVersion.findOne.mockReturnValueOnce(tiedQuery).mockReturnValueOnce(tiedQuery);
    const created = await Promise.all([
      api.post(url).send(promptData).expect(201),
      api.post(url).send({ systemPrompt: 'Concurrent prompt' }).expect(201),
    ]);
    expect(created.map(({ body }) => body.data.version).sort()).toEqual([1, 2]);
    expect(PromptVersion.create.mock.calls.map(([fields]) => fields.version)).toEqual([1, 1, 2]);

    PromptVersion.create.mockClear().mockRejectedValue(duplicateVersion());
    const result = await api.post(url).send(promptData).expect(409);
    expect(result.body.error.code).toBe('VERSION_CONFLICT');
    expect(PromptVersion.create).toHaveBeenCalledTimes(5);
  });
});

it('exposes tool metadata using the same catalog that validates agent configuration', async () => {
  const { body } = await api.get('/api/tools').expect(200);
  expect(body.data.map(({ name }) => name)).toEqual(['search_doctors', 'check_availability']);
  for (const tool of body.data) {
    expect(tool.description).toBeTruthy();
    expect(tool.parameters).toMatchObject({ type: 'object', additionalProperties: false });
    expect(tool.parameters.required.every((name) => Object.hasOwn(tool.parameters.properties, name))).toBe(true);
    expect(tool).not.toHaveProperty('handler');
  }
  await newAgent({ allowedTools: body.data.map(({ name }) => name), name: 'All tools' });
});
