import { ApiError } from '../middleware/error-handler.js';
import { Agent } from '../models/agent.js';
import { findUnknownTools } from '../tools/registry.js';

async function validateToolSelection(userId, names = []) {
  const unknown = await findUnknownTools(userId, names);
  if (unknown.length) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Unsupported tool names.', unknown.map((name) => ({
      path: ['body', 'allowedTools', names.indexOf(name)], message: 'Tool is not registered.',
    })));
  }
}

export async function createAgent(userId, fields) {
  await validateToolSelection(userId, fields.allowedTools);
  return Agent.create({ ...fields, userId });
}

export async function listAgents(userId, { page, limit }) {
  const [data, total] = await Promise.all([
    Agent.find({ userId }).sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Agent.countDocuments({ userId }),
  ]);
  return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

function requireAgent(agent) {
  if (!agent) throw new ApiError(404, 'AGENT_NOT_FOUND', 'Agent not found.');
  return agent;
}

export async function getAgent(userId, agentId) {
  return requireAgent(await Agent.findOne({ _id: agentId, userId }).lean());
}

export async function ensureAgentExists(userId, agentId) {
  requireAgent(await Agent.exists({ _id: agentId, userId }));
}

export async function updateAgent(userId, agentId, fields) {
  await validateToolSelection(userId, fields.allowedTools);
  const agent = await Agent.findOneAndUpdate({ _id: agentId, userId }, { $set: fields }, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();
  return requireAgent(agent);
}
