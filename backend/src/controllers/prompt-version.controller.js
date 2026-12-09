import * as versions from '../services/prompt-version.service.js';

export async function createPromptVersion(_req, res) {
  const { params, body } = res.locals.input;
  const data = await versions.createPromptVersion(res.locals.userId, params.agentId, body);
  res.status(201).json({ data });
}

export async function listPromptVersions(_req, res) {
  const data = await versions.listPromptVersions(res.locals.userId, res.locals.input.params.agentId);
  res.json({ data });
}

export async function getPromptVersion(_req, res) {
  const { agentId, versionId } = res.locals.input.params;
  const data = await versions.getPromptVersion(res.locals.userId, agentId, versionId);
  res.json({ data });
}
