import { config, serverCredentials } from '../config.js';
import { summarizeRegression } from '../evaluation/regression-comparison.js';
import { executionLimiter } from '../execution/limits.js';
import { containsCredential, snapshotContainsSensitiveData } from '../execution/trace.js';
import { ApiError } from '../middleware/error-handler.js';
import { finalAssessmentStatuses } from '../models/embedded.js';
import { PromptVersion } from '../models/prompt-version.js';
import { RegressionRun } from '../models/regression-run.js';
import { TestCase } from '../models/test-case.js';
import { getAgent } from './agent.service.js';
import { resolveExecutionConfig } from './execution.service.js';
import { captureTestSnapshot } from './test-case.service.js';
import { executeTestSnapshot } from './test-execution.service.js';
import { isApprovedHttpEndpoint } from '../tools/http-executor.js';

let batchActive = false;

function makeReport(record, detailed = true) {
  const { cases, ...fields } = record;
  const { outcomes, summary } = summarizeRegression(cases);
  return detailed
    ? { ...fields, summary, cases: cases.map((entry, index) => ({ ...entry, outcome: outcomes[index] })) }
    : { ...fields, summary };
}

async function loadSelection(userId, agentId, { baselineVersionId, candidateVersionId, testCaseIds }) {
  const agent = await getAgent(userId, agentId);
  const [versions, tests] = await Promise.all([
    PromptVersion.find({ userId, agentId, _id: { $in: [baselineVersionId, candidateVersionId] } }).lean(),
    TestCase.find({ userId, agentId, _id: { $in: testCaseIds } }).lean(),
  ]);
  const versionsById = new Map(versions.map((version) => [String(version._id), version]));
  const baseline = versionsById.get(baselineVersionId);
  const candidate = versionsById.get(candidateVersionId);
  if (!baseline || !candidate) throw new ApiError(404, 'VERSION_NOT_FOUND', 'One or more prompt versions were not found for this agent.');
  const testsById = new Map(tests.map((test) => [String(test._id), test]));
  if (testCaseIds.some((id) => !testsById.has(id))) {
    throw new ApiError(404, 'TEST_CASE_NOT_FOUND', 'One or more test cases were not found for this agent.');
  }
  const snapshot = await resolveExecutionConfig(userId, agent);
  if (snapshot.toolDefinitions.some(({ type, httpConfig }) => type === 'http'
      && !isApprovedHttpEndpoint(httpConfig, config.HTTP_TOOL_ALLOWED_ENDPOINTS))) {
    throw new ApiError(409, 'REGRESSION_HTTP_ENDPOINT_NOT_APPROVED', 'An assigned HTTP tool requires endpoint approval before comparison.');
  }

  const cases = testCaseIds.map((testCaseId) => ({ testCaseId, testSnapshot: captureTestSnapshot(testsById.get(testCaseId)) }));
  const credentials = serverCredentials();
  if (snapshotContainsSensitiveData(snapshot, credentials)
      || [baseline, candidate].some(({ systemPrompt }) => containsCredential(systemPrompt, credentials))
      || cases.some(({ testSnapshot }) => typeof testSnapshot.input !== 'string' || !testSnapshot.input.trim()
        || testSnapshot.input.length > config.EXECUTION_MAX_INPUT_CHARS
        || containsCredential(JSON.stringify(testSnapshot), credentials))) {
    throw new ApiError(409, 'REGRESSION_CONFIGURATION_INVALID', 'The regression contains invalid or sensitive settings.');
  }
  return { versions: { baseline, candidate }, cases, snapshot };
}

async function saveRun(record) {
  try {
    await record.save();
  } catch {
    throw new ApiError(503, 'REGRESSION_PERSISTENCE_FAILED', 'The regression could not be saved.', { regressionId: record.id });
  }
}

export async function createRegression({ userId, agentId, baselineVersionId, candidateVersionId, testCaseIds, signal }) {
  if (baselineVersionId === candidateVersionId || !Array.isArray(testCaseIds)
      || testCaseIds.length < 1 || testCaseIds.length > config.REGRESSION_MAX_CASES
      || new Set(testCaseIds).size !== testCaseIds.length) {
    throw new ApiError(400, 'INVALID_REGRESSION_SELECTION', 'Choose two different versions and a bounded set of distinct test cases.');
  }
  if (batchActive) throw new ApiError(429, 'REGRESSION_CONCURRENCY_LIMIT', 'A regression is already running.');
  batchActive = true;
  const deadlineAt = Date.now() + config.REGRESSION_TIMEOUT_MS;
  const deadlineSignal = AbortSignal.timeout(config.REGRESSION_TIMEOUT_MS);
  const runSignal = signal ? AbortSignal.any([signal, deadlineSignal]) : deadlineSignal;
  function checkDeadline() {
    if (Date.now() >= deadlineAt || deadlineSignal.aborted) {
      throw new ApiError(408, 'REGRESSION_TIMEOUT', 'The regression deadline expired.');
    }
    if (runSignal.aborted) throw new ApiError(408, 'REGRESSION_CANCELLED', 'The regression was cancelled.');
  }

  try {
    const { versions, cases, snapshot } = await loadSelection(userId, agentId, { baselineVersionId, candidateVersionId, testCaseIds });
    checkDeadline();
    executionLimiter.assertCanStart(2 * cases.length);

    const record = new RegressionRun({
      userId, agentId, baselineVersionId, candidateVersionId, configSnapshot: snapshot, cases,
    });
    try {
      await record.validate();
    } catch (error) {
      if (error.name === 'ValidationError') {
        throw new ApiError(409, 'REGRESSION_CONFIGURATION_INVALID', 'The regression snapshot could not be validated.');
      }
      throw error;
    }
    checkDeadline();
    await saveRun(record);

    try {
      record.status = 'running';
      await saveRun(record);
      // Reuse BSON-normalized snapshots as captured in the regression record.
      const resolvedConfig = record.configSnapshot.toObject();
      for (const entry of record.cases) {
        const testSnapshot = entry.testSnapshot.toObject();
        for (const side of ['baseline', 'candidate']) {
          checkDeadline();
          executionLimiter.assertCanStart(side === 'baseline' ? 2 : 1);
          const version = versions[side];
          const result = await executeTestSnapshot({
            userId, agentId, testCaseId: entry.testCaseId, testSnapshot, source: 'regression',
            promptVersionId: String(version._id), resolvedPromptVersion: version,
            resolvedConfig, signal: runSignal, deadlineAt,
          });
          if (!result.executionId || !finalAssessmentStatuses.includes(result.assessment?.status)) {
            throw new ApiError(500, 'REGRESSION_EXECUTION_INVALID', 'An execution did not return a final assessment.');
          }
          entry.set({
            [`${side}ExecutionId`]: result.executionId, [`${side}Assessment`]: result.assessment,
            [`${side}Metrics`]: result.metrics,
          });
          await saveRun(record);
        }
      }
      checkDeadline();
      record.set({ status: 'completed', completedAt: new Date() });
      await saveRun(record);
    } catch (error) {
      let failure = error;
      if (error.code === 'EXECUTION_DEADLINE_EXCEEDED') {
        try { checkDeadline(); } catch (interruption) { failure = interruption; }
      }
      const details = failure instanceof ApiError
        ? { code: failure.code, message: failure.message }
        : { code: 'REGRESSION_EXECUTION_FAILED', message: 'The regression could not complete all comparisons.' };
      record.set({ status: 'failed', error: details, completedAt: new Date() });
      await saveRun(record);
    }
    return makeReport(record.toObject());
  } finally {
    batchActive = false;
  }
}

export async function listRegressions(userId, agentId, { page, limit }) {
  await getAgent(userId, agentId);
  const filter = { userId, agentId };
  const [records, total] = await Promise.all([
    RegressionRun.find(filter).select('-configSnapshot -cases.testSnapshot -cases.baselineAssessment.details -cases.candidateAssessment.details')
      .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    RegressionRun.countDocuments(filter),
  ]);
  return { data: records.map((record) => makeReport(record, false)), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

export async function getRegression(userId, agentId, regressionId) {
  await getAgent(userId, agentId);
  const record = await RegressionRun.findOne({ _id: regressionId, userId, agentId }).lean();
  if (!record) throw new ApiError(404, 'REGRESSION_NOT_FOUND', 'Regression not found.');
  return makeReport(record);
}
