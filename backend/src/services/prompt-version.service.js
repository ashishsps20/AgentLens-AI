import { ApiError } from '../middleware/error-handler.js';
import { PromptVersion } from '../models/prompt-version.js';
import { ensureAgentExists } from './agent.service.js';

const maxAttempts = 5;

export async function createPromptVersion(agentId, fields) {
  await ensureAgentExists(agentId);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const latest = await PromptVersion.findOne({ agentId }).sort({ version: -1 }).select('version').lean();
    const version = (latest?.version ?? 0) + 1;

    try {
      return await PromptVersion.create({ ...fields, agentId, version });
    } catch (error) {
      if (error.code !== 11000 || error.keyPattern?.agentId !== 1 || error.keyPattern?.version !== 1) throw error;
    }
  }
  throw new ApiError(409, 'VERSION_CONFLICT', 'Concurrent version creation is busy. Retry the request.');
}

export async function listPromptVersions(agentId) {
  await ensureAgentExists(agentId);
  return PromptVersion.find({ agentId }).sort({ version: -1 }).lean();
}

export async function getPromptVersion(agentId, versionId) {
  await ensureAgentExists(agentId);
  const version = await PromptVersion.findOne({ _id: versionId, agentId }).lean();
  if (!version) throw new ApiError(404, 'VERSION_NOT_FOUND', 'Prompt version not found.');
  return version;
}
