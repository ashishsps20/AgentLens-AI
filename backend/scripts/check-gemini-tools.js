import { continueGeminiConversation } from '../src/services/gemini-functions.js';
import { generateGeminiTurn } from '../src/services/gemini.js';
import { executeTool } from '../src/services/tool-execution.service.js';
import { getBuiltinTool } from '../src/tools/registry.js';

const definition = getBuiltinTool('search_doctors');
const allowedTools = [definition.name];
const toolDefinitions = [definition];
const deadlineAt = Date.now() + 55_000;
const systemPrompt = 'Use search_doctors to answer the request using fictional fixture data. '
  + 'Pass the requested specialty as its name, Dermatology. '
  + 'After receiving the tool result, briefly report the matching doctors and fees. Do not invent records.';
const contents = [{
  role: 'user',
  parts: [{ text: 'Search for doctors in the Dermatology specialty in Bengaluru with a maximum consultation fee of 500 INR.' }],
}];
const input = {
  systemPrompt, toolDefinitions, allowedTools, deadlineAt,
  modelConfig: { maxOutputTokens: 512, timeoutMs: 25_000 },
};

function log(type, data) {
  console.log(JSON.stringify({ type, ...data }));
}

async function modelTurn(round, options) {
  log('model_request', { round, mode: options.functionCallingMode, tools: allowedTools });
  const turn = await generateGeminiTurn({ ...input, ...options });
  log(turn.status === 'error' ? 'error' : 'model_response', {
    round, status: turn.status, callCount: turn.calls?.length,
    metrics: turn.metrics, provider: turn.provider, error: turn.error,
  });
  return turn;
}

async function verify() {
  const first = await modelTurn(1, { contents, functionCallingMode: 'ANY' });
  if (first.status !== 'tool_calls' || first.calls.length !== 1 || first.calls[0].name !== definition.name) {
    return first.error?.code ?? 'EXPECTED_ONE_NATIVE_SEARCH_CALL';
  }

  const [call] = first.calls;
  log('tool_call', { toolName: call.name, toolCallId: call.toolCallId });
  const outcome = await executeTool(call, { toolDefinitions, allowedTools, deadlineAt });
  for (const { type, toolName, toolCallId } of outcome.events) {
    log(type, { toolName, toolCallId, doctorIds: type === 'tool_result' ? outcome.result.doctors?.map(({ id }) => id) : undefined });
  }
  if (outcome.status !== 'succeeded') return outcome.error.code;
  const expectedIds = ['doc-001', 'doc-002'];
  if (outcome.result.doctors?.map(({ id }) => id).join(',') !== expectedIds.join(',')) {
    return 'UNEXPECTED_TOOL_RESULT';
  }

  const followUp = continueGeminiConversation(contents, first, [outcome]);
  const final = await modelTurn(2, { contents: followUp, functionCallingMode: 'NONE' });
  if (final.status !== 'text') return final.error?.code ?? 'EXPECTED_FINAL_TEXT';
  console.log(final.text);
  return null;
}

try {
  const failure = await verify();
  if (failure) {
    console.error(`Gemini function calling check failed: ${failure}`);
    process.exitCode = 1;
  }
} catch {
  console.error('Gemini function calling check failed: UNEXPECTED_SMOKE_ERROR');
  process.exitCode = 1;
}
