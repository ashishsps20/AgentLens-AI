import * as agents from '../services/agent.service.js';

export async function createAgent(_req, res) {
  const data = await agents.createAgent(res.locals.userId, res.locals.input.body);
  res.status(201).json({ data });
}

export async function listAgents(_req, res) {
  res.json(await agents.listAgents(res.locals.userId, res.locals.input.query));
}

export async function getAgent(_req, res) {
  const data = await agents.getAgent(res.locals.userId, res.locals.input.params.agentId);
  res.json({ data });
}

export async function updateAgent(_req, res) {
  const { params, body } = res.locals.input;
  const data = await agents.updateAgent(res.locals.userId, params.agentId, body);
  res.json({ data });
}
