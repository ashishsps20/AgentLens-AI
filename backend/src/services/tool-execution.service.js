import { performance } from 'node:perf_hooks';
import { config } from '../config.js';
import { validateToolArguments } from '../tools/arguments.js';
import { builtinHandlers } from '../tools/builtins.js';
import { ToolExecutionError } from '../tools/execution-error.js';
import { buildHttpRequest, executeHttpRequest } from '../tools/http-executor.js';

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
    if (!config.HTTP_TOOL_ENABLED) {
      throw new ToolExecutionError('HTTP_TOOL_DISABLED', 'HTTP tool execution is disabled on this server.');
    }
    const url = buildHttpRequest(definition.httpConfig, args, config.HTTP_TOOL_ALLOWED_ENDPOINTS);
    const budget = Math.min(config.HTTP_TOOL_TIMEOUT_MS, deadlineAt - Date.now());
    checkActive(deadlineAt, signal);
    const timer = AbortSignal.timeout(Math.max(1, Math.floor(budget)));
    const requestSignal = signal ? AbortSignal.any([signal, timer]) : timer;
    return () => executeHttpRequest(url, { signal: requestSignal, maxBytes: config.TOOL_MAX_RESULT_BYTES });
  }
  throw new ToolExecutionError('UNKNOWN_TOOL', 'Tool has no execution strategy.');
}

function copyResult(result) {
  const json = JSON.stringify(result);
  if (json === undefined) throw new ToolExecutionError('TOOL_HANDLER_FAILURE', 'Tool did not return JSON data.');
  if (Buffer.byteLength(json) > config.TOOL_MAX_RESULT_BYTES) {
    throw new ToolExecutionError('TOOL_RESULT_TOO_LARGE', 'Tool result exceeds the byte limit.');
  }
  return JSON.parse(json);
}

// The caller supplies a trusted, resolved snapshot and owns the tool_call event.
export async function executeTool({ toolCallId, name, args }, {
  allowedTools, toolDefinitions, deadlineAt = Infinity, signal,
}) {
  if (typeof toolCallId !== 'string' || !toolCallId.trim() || toolCallId.length > 200
      || typeof name !== 'string' || !name.trim() || name.length > 100) {
    throw new TypeError('A trace-compatible tool name and call ID are required.');
  }

  const start = performance.now();
  const events = [];
  const definition = toolDefinitions.find((entry) => entry.name === name);
  const tool = { name, toolCallId, type: definition?.type, version: definition?.version };
  const metadata = { simulated: definition?.type === 'mock' };
  const addEvent = (type, data) => events.push({ type, at: new Date(), toolName: name, toolCallId, data });
  const finish = (status, payload) => ({
    status, tool, metadata, elapsedMs: performance.now() - start, events, ...payload,
  });

  let invoked = false;
  try {
    if (!definition) throw new ToolExecutionError('UNKNOWN_TOOL', 'Tool is absent from the execution snapshot.');
    if (!allowedTools.includes(name)) throw new ToolExecutionError('UNAUTHORIZED_TOOL', 'Agent is not allowed to use this tool.');
    checkActive(deadlineAt, signal);
    validateToolArguments(args, definition.parameterSchema, config.TOOL_MAX_ARGUMENT_BYTES);
    const handler = selectHandler(definition, args, { deadlineAt, signal });
    checkActive(deadlineAt, signal);

    addEvent('tool_started', metadata);
    invoked = true;
    const value = await handler();
    checkActive(deadlineAt, signal);
    const result = copyResult(value);
    addEvent('tool_result', { result, ...metadata });
    return finish('succeeded', { result });
  } catch (error) {
    const failure = error instanceof ToolExecutionError
      ? { code: error.code, message: error.message }
      : { code: 'TOOL_HANDLER_FAILURE', message: 'Tool execution failed.' };
    addEvent(invoked ? 'tool_error' : 'tool_rejected', { error: failure, ...metadata });
    return finish(invoked ? 'failed' : 'rejected', { error: failure });
  }
}
