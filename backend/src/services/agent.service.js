import { ApiError } from '../middleware/error-handler.js';
import { Agent } from '../models/agent.js';
import { findUnknownTools } from '../tools/registry.js';

async function validateToolSelection(names = []) {
  const unknown = await findUnknownTools(names);
  if (unknown.length) {
    throw new ApiError(400, 'INVALID_REQUEST', 'Unsupported tool names.', unknown.map((name) => ({
      path: ['body', 'allowedTools', names.indexOf(name)], message: 'Tool is not registered.',
    })));
  }
}

export async function createAgent(fields) {
  await validateToolSelection(fields.allowedTools);
  return Agent.create(fields);
}

export async function listAgents({ page, limit }) {
  const [data, total] = await Promise.all([
    Agent.find().sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Agent.countDocuments(),
  ]);
  return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

function requireAgent(agent) {
  if (!agent) throw new ApiError(404, 'AGENT_NOT_FOUND', 'Agent not found.');
  return agent;
}

export async function getAgent(agentId) {
  return requireAgent(await Agent.findById(agentId).lean());
}

export async function ensureAgentExists(agentId) {
  requireAgent(await Agent.exists({ _id: agentId }));
}

export async function updateAgent(agentId, fields) {
  await validateToolSelection(fields.allowedTools);
  const agent = await Agent.findByIdAndUpdate(agentId, { $set: fields }, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();
  return requireAgent(agent);
}
