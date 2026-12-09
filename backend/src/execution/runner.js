import { continueGeminiConversation } from '../services/gemini-functions.js';
import { generateGeminiTurn } from '../services/gemini.js';
import { executeTool } from '../services/tool-execution.service.js';
import { createMetricsCollector } from './metrics.js';
import { containsCredential, createTraceCollector, jsonContainsCredential } from './trace.js';

const modelLimit = { code: 'MAX_MODEL_REQUESTS', message: 'The execution reached its model request limit.' };
const toolLimit = { code: 'MAX_TOOL_CALLS', message: 'The execution reached its attempted tool call limit.' };
const deadlineError = { code: 'EXECUTION_TIMEOUT', message: 'The execution deadline expired.' };
const cancelledError = { code: 'EXECUTION_CANCELLED', message: 'The execution was cancelled.' };
const budgetError = { code: 'MODEL_REQUEST_BUDGET_EXHAUSTED', message: 'The server model request budget has been exhausted.' };
const maxFinalResponseBytes = 65_536;

export async function runAgent({
  input, systemPrompt, configSnapshot, deadlineAt = Date.now() + configSnapshot.timeoutMs, signal, credentials = [],
  reserveModelRequest,
}, { provider = generateGeminiTurn, toolExecutor = executeTool } = {}) {
  const { allowedTools, toolDefinitions, maxRounds, maxToolCalls, maxTraceEvents, maxTraceBytes } = configSnapshot;
  const trace = createTraceCollector({ maxEvents: maxTraceEvents, maxBytes: maxTraceBytes, credentials });
  const metrics = createMetricsCollector();
  const deadline = AbortSignal.timeout(Math.max(1, Math.ceil(deadlineAt - Date.now())));
  const runSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const interruption = () => Date.now() >= deadlineAt || deadline.aborted ? deadlineError
    : runSignal.aborted ? cancelledError : undefined;
  let contents = [{ role: 'user', parts: [{ text: input }] }];

  function finish(payload) {
    if (payload.error) trace.add({ type: 'error', data: { error: payload.error } });
    return { ...payload, trace: trace.events, traceSummary: trace.summary(), metrics: metrics.summary() };
  }
  const fail = (error) => finish({ status: 'failed', error });

  try {
    for (let round = 1; round <= maxRounds; round += 1) {
      const stopped = interruption();
      if (stopped) return fail(stopped);
      if (!reserveModelRequest()) return fail(budgetError);
      const request = metrics.modelRequested();
      trace.add({ type: 'model_request', data: { request, model: configSnapshot.model } });
      const turn = await provider({
        systemPrompt, contents, allowedTools, toolDefinitions, modelConfig: configSnapshot, deadlineAt, signal: runSignal,
      });
      metrics.recordModelUsage(turn.metrics);
      // Only explicit observable fields leave the provider boundary.
      trace.add({ type: 'model_response', data: {
        request, status: turn.status, callCount: turn.calls?.length ?? 0,
        ...(turn.metrics ? { metrics: turn.metrics } : {}),
        ...(turn.provider ? { provider: turn.provider } : {}),
        ...(turn.error ? { error: turn.error } : {}),
      } });
      if (turn.status === 'error') return fail(interruption() ?? turn.error);
      if (turn.status === 'text' && turn.text?.trim()) {
        const stoppedAfterTurn = interruption();
        if (stoppedAfterTurn) return fail(stoppedAfterTurn);
        if (containsCredential(turn.text, credentials)) {
          return fail({ code: 'EXECUTION_UNSAFE_RESPONSE', message: 'The response contained a server credential.' });
        }
        if (Buffer.byteLength(turn.text) > maxFinalResponseBytes) {
          return fail({ code: 'FINAL_RESPONSE_TOO_LARGE', message: 'The final response exceeds the storage limit.' });
        }
        return finish({ status: 'succeeded', finalResponse: turn.text });
      }
      if (turn.status !== 'tool_calls' || !turn.calls?.length) {
        return fail({ code: 'GEMINI_INVALID_RESPONSE', message: 'The model returned an unsupported turn.' });
      }

      const outcomes = [];
      let terminalError;
      for (const call of turn.calls) {
        const attempted = metrics.toolAttempted();
        const { name: toolName, toolCallId } = call;
        trace.add({ type: 'tool_call', toolName, toolCallId, data: { request, arguments: call.args } });
        terminalError ??= interruption()
          ?? (jsonContainsCredential([toolName, call.args, turn.text], credentials)
            ? { code: 'EXECUTION_UNSAFE_RESPONSE', message: 'The response contained a server credential.' } : undefined)
          ?? (round === maxRounds ? modelLimit : undefined)
          ?? (attempted > maxToolCalls ? toolLimit : undefined);
        if (terminalError) {
          metrics.recordToolOutcome('rejected');
          trace.add({ type: 'tool_rejected', toolName, toolCallId, data: { error: terminalError } });
          continue;
        }

        const outcome = await toolExecutor(call, { allowedTools, toolDefinitions, deadlineAt, signal: runSignal, credentials });
        metrics.recordToolOutcome(outcome.status);
        for (const event of outcome.events) {
          trace.add({
            ...event,
            data: ['tool_result', 'tool_error', 'tool_rejected'].includes(event.type)
              ? { latencyMs: outcome.elapsedMs, ...event.data }
              : event.data,
          });
        }
        outcomes.push(outcome);
      }
      if (terminalError) return fail(terminalError);
      const stoppedAfterTools = interruption();
      if (stoppedAfterTools) return fail(stoppedAfterTools);
      contents = continueGeminiConversation(contents, turn, outcomes);
    }
    return fail(modelLimit);
  } catch {
    return fail(interruption() ?? { code: 'EXECUTION_INTERNAL_ERROR', message: 'The agent execution could not be completed.' });
  }
}
