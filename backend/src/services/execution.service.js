import { config, serverCredentials } from '../config.js';
import { assessmentError, evaluateExecution } from '../evaluation/evaluator.js';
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

export async function resolveExecutionConfig(userId, agent, resolvedConfig) {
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
  const toolDefinitions = await Promise.all(allowedTools.map(name => resolveTool(userId, name)));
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
  userId, agentId, promptVersionId, input, source, signal, deadlineAt, resolvedConfig, resolvedPromptVersion, testContext,
}, { limiter = executionLimiter, runner = runAgent } = {}) {
  const credentials = serverCredentials();
  if (typeof input !== 'string' || !input.trim() || input.length > config.EXECUTION_MAX_INPUT_CHARS
      || containsCredential(input, credentials)) {
    throw new ApiError(400, 'INVALID_EXECUTION_INPUT', 'Execution input is invalid or contains server credentials.');
  }
  if ((source === 'test' && !testContext) || (testContext && (
    !testContext.testCaseId || testContext.testSnapshot?.input !== input
    || containsCredential(JSON.stringify(testContext.testSnapshot), credentials)
  ))) {
    throw new ApiError(409, 'EXECUTION_CONFIGURATION_INVALID', 'The execution test snapshot is invalid.');
  }

  const release = limiter.acquire();
  const startedAt = Date.now();
  try {
    const agent = resolvedPromptVersion && resolvedConfig ? undefined : await getAgent(userId, agentId);
    const version = resolvedPromptVersion ?? await PromptVersion.findOne({ _id: promptVersionId, userId, agentId }).lean();
    if (!version) throw new ApiError(404, 'VERSION_NOT_FOUND', 'Prompt version not found.');
    if (resolvedPromptVersion && (String(version._id) !== promptVersionId || String(version.agentId) !== agentId || String(version.userId) !== String(userId))) {
      throw new ApiError(404, 'VERSION_NOT_FOUND', 'Prompt version not found.');
    }
    const snapshot = await resolveExecutionConfig(userId, agent, resolvedConfig);
    if (snapshotContainsSensitiveData(snapshot, credentials) || containsCredential(version.systemPrompt, credentials)) {
      throw invalidToolConfiguration();
    }
    const record = new Execution({
      userId, agentId, promptVersionId, source, input, configSnapshot: snapshot,
      ...(testContext ? {
        testCaseId: testContext.testCaseId, testSnapshot: testContext.testSnapshot,
        assessment: { status: 'not_evaluated' },
      } : {}),
    });
    try {
      await record.validate();
    } catch (error) {
      if (error.name === 'ValidationError') throw invalidToolConfiguration();
      throw error;
    }

    if (deadlineAt !== undefined && (Date.now() >= deadlineAt || signal?.aborted)) {
      throw new ApiError(408, 'EXECUTION_DEADLINE_EXCEEDED', 'The remaining execution deadline expired.');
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
        deadlineAt: Math.min(deadlineAt ?? Infinity, startedAt + effective.timeoutMs), signal, credentials,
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
    if (testContext) {
      const storedEvidence = record.toObject();
      try {
        record.assessment = evaluateExecution(storedEvidence.testSnapshot, storedEvidence, { credentials });
      } catch {
        record.assessment = assessmentError('The evaluation could not be completed.', storedEvidence.testSnapshot.assertions, credentials);
      }
    }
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

export async function listExecutions(userId, agentId, { page, limit }) {
  await getAgent(userId, agentId);
  const filter = { userId, agentId };
  const [data, total] = await Promise.all([
    Execution.find(filter).select('-trace -configSnapshot -input -finalResponse -testSnapshot -assessment.details')
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Execution.countDocuments(filter),
  ]);
  return { data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function getExecution(userId, agentId, executionId) {
  await getAgent(userId, agentId);
  const execution = await Execution.findOne({ _id: executionId, userId, agentId }).lean();
  if (!execution) throw new ApiError(404, 'EXECUTION_NOT_FOUND', 'Execution not found.');
  return execution;
}
