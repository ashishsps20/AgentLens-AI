import { performance } from 'node:perf_hooks';
import { config, serverCredentials } from '../config.js';
import { inspectTracePayload } from '../execution/trace.js';
import { validateToolArguments } from '../tools/arguments.js';
import { builtinHandlers } from '../tools/builtins.js';
import { ToolExecutionError } from '../tools/execution-error.js';
import { buildHttpRequest, executeHttpRequest } from '../tools/http-executor.js';

const recoverableHttpErrors = new Set([
  'TOOL_TIMEOUT', 'TOOL_RESULT_TOO_LARGE', 'HTTP_EXTERNAL_FAILURE', 'HTTP_INVALID_RESPONSE',
]);

function checkActive(deadlineAt, signal) {
  if (deadlineAt <= Date.now() || (signal?.aborted && signal.reason?.name === 'TimeoutError')) {
    throw new ToolExecutionError('TOOL_TIMEOUT', 'Tool execution timed out.');
  }
  if (signal?.aborted) throw new ToolExecutionError('TOOL_CANCELLED', 'Tool execution was cancelled.');
}

function selectHandler(definition, args, { deadlineAt, signal }) {
  if (definition.type === 'builtin') {
    const handler = builtinHandlers.get(definition.name);
    if (handler) return () => handler(args);
  }
  if (definition.type === 'mock') return () => definition.mockResponse;
  if (definition.type === 'http') {
    const url = buildHttpRequest(definition.httpConfig, args, config.HTTP_TOOL_ALLOWED_ENDPOINTS);
    const budget = Math.min(config.HTTP_TOOL_TIMEOUT_MS, deadlineAt - Date.now());
    checkActive(deadlineAt, signal);
    const timer = AbortSignal.timeout(Math.max(1, Math.floor(budget)));
    const requestSignal = signal ? AbortSignal.any([signal, timer]) : timer;
    return () => executeHttpRequest(url, { signal: requestSignal, maxBytes: config.TOOL_MAX_RESULT_BYTES });
  }
  throw new ToolExecutionError('UNKNOWN_TOOL', 'Tool has no execution strategy.');
}

function copyResult(result, credentials) {
  const json = JSON.stringify(result);
  if (json === undefined) throw new ToolExecutionError('TOOL_HANDLER_FAILURE', 'Tool did not return JSON data.');
  const resultBytes = Buffer.byteLength(json);
  if (resultBytes > config.TOOL_MAX_RESULT_BYTES) {
    throw new ToolExecutionError('TOOL_RESULT_TOO_LARGE', 'Tool result exceeds the byte limit.');
  }
  const copy = JSON.parse(json);
  if (inspectTracePayload(copy, credentials).omitted) {
    throw new ToolExecutionError('TOOL_UNSAFE_RESULT', 'Tool returned data that cannot be shared with the model.');
  }
  return { result: copy, resultBytes };
}

// The caller supplies a trusted, resolved snapshot and owns the tool_call event.
export async function executeTool({ toolCallId, name, args }, {
  allowedTools, toolDefinitions, deadlineAt = Infinity, signal,
  credentials = serverCredentials(),
}) {
  if (typeof toolCallId !== 'string' || !toolCallId.trim() || toolCallId.length > 200
      || typeof name !== 'string' || !name.trim() || name.length > 100) {
    throw new TypeError('A trace-compatible tool name and call ID are required.');
  }

  const start = performance.now();
  const events = [];
  const definition = toolDefinitions.find((entry) => entry.name === name);
  const tool = { name, toolCallId, type: definition?.type, version: definition?.version };
  const isHttp = definition?.type === 'http';
  const metadata = { simulated: definition?.type === 'mock', ...(isHttp ? { toolType: 'http' } : {}) };
  const addEvent = (type, data) => events.push({ type, at: new Date(), toolName: name, toolCallId, data });
  const finish = (status, payload) => ({
    status, tool, metadata, elapsedMs: performance.now() - start, events, ...payload,
  });

  let invoked = false;
  try {
    if (!allowedTools.includes(name)) throw new ToolExecutionError('UNAUTHORIZED_TOOL', 'Agent is not allowed to use this tool.');
    if (!definition) throw new ToolExecutionError('UNKNOWN_TOOL', 'Tool is absent from the execution snapshot.');
    checkActive(deadlineAt, signal);
    validateToolArguments(args, definition.parameterSchema, config.TOOL_MAX_ARGUMENT_BYTES);
    const handler = selectHandler(definition, args, { deadlineAt, signal });
    checkActive(deadlineAt, signal);

    addEvent('tool_started', metadata);
    invoked = true;
    const value = await handler();
    checkActive(deadlineAt, signal);
    const { result, resultBytes } = copyResult(value, credentials);
    addEvent('tool_result', { result, ...(isHttp ? { resultBytes } : {}), ...metadata });
    return finish('succeeded', { result });
  } catch (error) {
    const failure = error instanceof ToolExecutionError
      ? { code: error.code, message: error.message }
      : { code: 'TOOL_HANDLER_FAILURE', message: 'Tool execution failed.' };
    addEvent(invoked ? 'tool_error' : 'tool_rejected', {
      error: failure, ...metadata, ...(isHttp ? { latencyMs: performance.now() - start } : {}),
    });
    if (invoked && isHttp && definition.fallbackResponse !== undefined
        && recoverableHttpErrors.has(failure.code) && !signal?.aborted && Date.now() < deadlineAt) {
      try {
        const { result: fallback, resultBytes } = copyResult(definition.fallbackResponse, credentials);
        checkActive(deadlineAt, signal);
        addEvent('tool_fallback', {
          result: fallback, resultBytes, source: 'configured_fallback', ...metadata, simulated: true,
        });
        return finish('failed', { error: failure, fallback });
      } catch {
        // The original tool error remains the outcome if the saved fallback is unavailable.
      }
    }
    return finish(invoked ? 'failed' : 'rejected', { error: failure });
  }
}
