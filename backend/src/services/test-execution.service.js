import { assessmentError } from '../evaluation/evaluator.js';
import { ApiError } from '../middleware/error-handler.js';
import { createExecution } from './execution.service.js';
import { captureTestSnapshot, getTestCase } from './test-case.service.js';

export async function runTestCase({ agentId, testCaseId, promptVersionId, signal, resolvedConfig }) {
  const testCase = await getTestCase(agentId, testCaseId);
  const testSnapshot = captureTestSnapshot(testCase);
  return executeTestSnapshot({ agentId, testCaseId: testCase._id, testSnapshot, promptVersionId, signal, resolvedConfig });
}

export async function executeTestSnapshot({
  agentId, testCaseId, testSnapshot, promptVersionId, source = 'test', signal, resolvedConfig,
}) {
  try {
    const execution = await createExecution({
      agentId, promptVersionId, input: testSnapshot.input, source, signal, resolvedConfig,
      testContext: { testCaseId, testSnapshot },
    });
    return { executionId: execution.id, executionStatus: execution.status, assessment: execution.assessment };
  } catch (error) {
    if (error.code !== 'EXECUTION_PERSISTENCE_FAILED') throw error;
    throw new ApiError(error.status, error.code, error.message, {
      ...error.details,
      assessment: assessmentError('The execution and assessment could not be saved together.', testSnapshot.assertions),
    });
  }
}
