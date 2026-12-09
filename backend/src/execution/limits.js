import { config } from '../config.js';
import { ApiError } from '../middleware/error-handler.js';

const windowMs = 60 * 60 * 1000;

export function createExecutionLimiter() {
  let active = 0;
  const modelRequests = [];

  function hasModelBudget(required = 1) {
    const cutoff = Date.now() - windowMs;
    while (modelRequests.length && modelRequests[0] <= cutoff) modelRequests.shift();
    return modelRequests.length + required <= config.EXECUTION_MODEL_REQUESTS_PER_HOUR;
  }

  function reserveModelRequest() {
    if (!hasModelBudget()) return false;
    modelRequests.push(Date.now());
    return true;
  }

  function assertCanStart(required = 1) {
    if (active >= config.EXECUTION_CONCURRENCY) {
      throw new ApiError(429, 'EXECUTION_CONCURRENCY_LIMIT', 'All execution slots are busy.');
    }
    if (!hasModelBudget(required)) {
      throw new ApiError(429, 'MODEL_REQUEST_BUDGET_EXHAUSTED', 'The server model request budget has been exhausted.');
    }
  }

  function acquire() {
    assertCanStart();
    active += 1;
    return () => { active -= 1; };
  }

  return { acquire, assertCanStart, reserveModelRequest };
}

export const executionLimiter = createExecutionLimiter();
