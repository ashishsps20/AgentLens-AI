import { performance } from 'node:perf_hooks';

const tokenFields = ['inputTokens', 'outputTokens', 'totalTokens'];

export function createMetricsCollector() {
  const start = performance.now();
  let modelRequests = 0;
  let completeModelUsages = 0;
  let attemptedToolCalls = 0;
  let executedTools = 0;
  let successfulTools = 0;
  let rejectedTools = 0;
  const tokens = {};

  function recordModelUsage(usage) {
    let complete = true;
    for (const key of tokenFields) {
      const amount = usage?.[key];
      if (Number.isSafeInteger(amount) && amount >= 0) tokens[key] = (tokens[key] ?? 0) + amount;
      else complete = false;
    }
    if (complete) completeModelUsages += 1;
  }

  function recordToolOutcome(status) {
    if (status === 'rejected') rejectedTools += 1;
    else {
      executedTools += 1;
      if (status === 'succeeded') successfulTools += 1;
    }
  }

  function summary() {
    const tokenUsage = !Object.keys(tokens).length ? 'unavailable'
      : completeModelUsages === modelRequests ? 'complete' : 'partial';
    return {
      latencyMs: performance.now() - start, modelRequests, attemptedToolCalls,
      executedTools, successfulTools, rejectedTools, tokenUsage, ...tokens,
    };
  }

  return {
    modelRequested: () => ++modelRequests,
    toolAttempted: () => ++attemptedToolCalls,
    recordModelUsage,
    recordToolOutcome,
    summary,
  };
}
