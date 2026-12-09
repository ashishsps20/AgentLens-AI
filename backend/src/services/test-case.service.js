import { config } from '../config.js';
import { containsCredential } from '../execution/trace.js';
import { ApiError } from '../middleware/error-handler.js';
import { TestCase } from '../models/test-case.js';
import { findUnknownTools } from '../tools/registry.js';
import { getAgent } from './agent.service.js';

async function validateTestCase(fields, agent) {
  if (containsCredential(JSON.stringify(fields), [config.REVIEWER_ACCESS_TOKEN, config.GEMINI_API_KEY, config.MONGODB_URI])) {
    throw new ApiError(400, 'INVALID_TEST_CASE', 'Test cases cannot contain server credentials.');
  }
  const positive = [...new Set(fields.assertions.filter(({ type }) => !type.startsWith('tool_not_')).map(({ toolName }) => toolName))];
  const assigned = new Set(agent.allowedTools);
  if (positive.some((name) => !assigned.has(name)) || (await findUnknownTools(positive)).length) {
    throw new ApiError(400, 'TEST_CASE_TOOL_UNAVAILABLE', 'Positive assertions must reference tools assigned to the agent and registered.');
  }
}

function requireTestCase(testCase) {
  if (!testCase) throw new ApiError(404, 'TEST_CASE_NOT_FOUND', 'Test case not found.');
  return testCase;
}

export async function createTestCase(agentId, fields) {
  const agent = await getAgent(agentId);
  await validateTestCase(fields, agent);
  return TestCase.create({ agentId, ...fields });
}

export async function listTestCases(agentId, { page, limit }) {
  await getAgent(agentId);
  const filter = { agentId };
  const [data, total] = await Promise.all([
    TestCase.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    TestCase.countDocuments(filter),
  ]);
  return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function getTestCase(agentId, testCaseId) {
  await getAgent(agentId);
  return requireTestCase(await TestCase.findOne({ agentId, _id: testCaseId }).lean());
}

export async function updateTestCase(agentId, testCaseId, changes) {
  const agent = await getAgent(agentId);
  const filter = { agentId, _id: testCaseId };
  const existing = requireTestCase(await TestCase.findOne(filter).lean());
  await validateTestCase({ ...existing, ...changes }, agent);
  const updated = await TestCase.findOneAndUpdate(filter, { $set: changes }, {
    returnDocument: 'after', runValidators: true,
  }).lean();
  return requireTestCase(updated);
}

export function captureTestSnapshot({ name, input, assertions }) {
  return structuredClone({ name, input, assertions });
}
