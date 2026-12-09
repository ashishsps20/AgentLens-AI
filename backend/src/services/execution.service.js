import { config } from '../config.js';
import { executionLimiter } from '../execution/limits.js';
import { runAgent } from '../execution/runner.js';
import { containsCredential, snapshotContainsSensitiveData } from '../execution/trace.js';
import { ApiError } from '../middleware/error-handler.js';
import { Execution } from '../models/execution.js';
import { PromptVersion } from '../models/prompt-version.js';
import { maxAgentTools } from '../tools/definition.js';
import { resolveTool } from '../tools/registry.js';
import { getAgent } from './agent.service.js';

function invalidToolConfiguration() {
  return new ApiError(409, 'EXECUTION_CONFIGURATION_INVALID', 'One or more tool definitions or execution settings are invalid.');
}

async function resolveSnapshot(agent, resolvedConfig) {
  const settings = {
    model: config.GEMINI_MODEL,
    maxRounds: config.EXECUTION_MAX_ROUNDS,
    maxToolCalls: config.EXECUTION_MAX_TOOL_CALLS,
    timeoutMs: config.EXECUTION_TIMEOUT_MS,
    maxOutputTokens: config.EXECUTION_MAX_OUTPUT_TOKENS,
    maxTraceEvents: config.EXECUTION_MAX_TRACE_EVENTS,
    maxTraceBytes: config.EXECUTION_MAX_TRACE_BYTES,
    toolRegistryVersion: '1',
  };
  if (resolvedConfig) {
    if (!Array.isArray(resolvedConfig.toolDefinitions) || !Array.isArray(resolvedConfig.allowedTools)) {
      throw invalidToolConfiguration();
    }
    // A saved configuration can be reused, but may not exceed current server limits.
    for (const key of ['maxRounds', 'maxToolCalls', 'timeoutMs', 'maxOutputTokens', 'maxTraceEvents', 'maxTraceBytes']) {
      if (resolvedConfig[key] !== undefined && (!Number.isSafeInteger(resolvedConfig[key]) || resolvedConfig[key] > settings[key])) {
        throw invalidToolConfiguration();
      }
    }
    return { ...settings, ...resolvedConfig };
  }
  const allowedTools = agent.allowedTools;
  if (!Array.isArray(allowedTools) || allowedTools.length > maxAgentTools) throw invalidToolConfiguration();
  const toolDefinitions = await Promise.all(allowedTools.map(resolveTool));
  if (toolDefinitions.some((definition) => !definition)) {
    throw new ApiError(409, 'EXECUTION_TOOL_NOT_FOUND', 'An agent tool is missing from the registry.');
  }
  return { ...settings, allowedTools, toolDefinitions };
}

function persistenceError(record) {
  return new ApiError(503, 'EXECUTION_PERSISTENCE_FAILED', 'The execution could not be saved.',
    { executionId: record.id });
}

export async function createExecution({
  agentId, promptVersionId, input, source, signal, resolvedConfig,
}, { limiter = executionLimiter, runner = runAgent } = {}) {
  const credentials = [config.REVIEWER_ACCESS_TOKEN, config.GEMINI_API_KEY, config.MONGODB_URI].filter(Boolean);
  if (typeof input !== 'string' || !input.trim() || input.length > config.EXECUTION_MAX_INPUT_CHARS
      || containsCredential(input, credentials)) {
    throw new ApiError(400, 'INVALID_EXECUTION_INPUT', 'Execution input is invalid or contains server credentials.');
  }

  const release = limiter.acquire();
  const startedAt = Date.now();
  try {
    const agent = await getAgent(agentId);
    const version = await PromptVersion.findOne({ _id: promptVersionId, agentId }).lean();
    if (!version) throw new ApiError(404, 'VERSION_NOT_FOUND', 'Prompt version not found.');
    const snapshot = await resolveSnapshot(agent, resolvedConfig);
    if (snapshotContainsSensitiveData(snapshot, credentials) || containsCredential(version.systemPrompt, credentials)) {
      throw invalidToolConfiguration();
    }
    const record = new Execution({ agentId, promptVersionId, source, input, configSnapshot: snapshot });
    try {
      await record.validate();
    } catch (error) {
      if (error.name === 'ValidationError') throw invalidToolConfiguration();
      throw error;
    }

    try {
      await record.save();
      record.status = 'running';
      await record.save();
    } catch {
      throw persistenceError(record);
    }

    const effective = record.configSnapshot.toObject();
    let outcome;
    try {
      outcome = await runner({
        input, systemPrompt: version.systemPrompt, configSnapshot: effective,
        deadlineAt: startedAt + effective.timeoutMs, signal, credentials,
        reserveModelRequest: limiter.reserveModelRequest,
      });
    } catch {
      const error = { code: 'EXECUTION_INTERNAL_ERROR', message: 'The agent execution could not be completed.' };
      outcome = {
        status: 'failed', error, trace: [{ type: 'error', data: { error } }],
        traceSummary: { complete: false, omittedEvents: 0, omittedPayloads: 0 },
      };
    }
    record.set({ ...outcome, completedAt: new Date() });
    try {
      await record.save();
    } catch {
      throw persistenceError(record);
    }
    return record;
  } finally {
    release();
  }
}

export async function listExecutions(agentId, { page, limit }) {
  await getAgent(agentId);
  const filter = { agentId };
  const [data, total] = await Promise.all([
    Execution.find(filter).select('-trace -configSnapshot -input -finalResponse')
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Execution.countDocuments(filter),
  ]);
  return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function getExecution(agentId, executionId) {
  await getAgent(agentId);
  const execution = await Execution.findOne({ _id: executionId, agentId }).lean();
  if (!execution) throw new ApiError(404, 'EXECUTION_NOT_FOUND', 'Execution not found.');
  return execution;
}
