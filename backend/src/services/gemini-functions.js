import { randomUUID } from 'node:crypto';
import { FinishReason } from '@google/genai';
import { config } from '../config.js';
import { builtinHandlers } from '../tools/builtins.js';
import { isApprovedHttpEndpoint } from '../tools/http-executor.js';

const blockedFinishReasons = new Set([
  'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT', 'IMAGE_RECITATION', 'ESCALATION', 'MODEL_ARMOR', 'PUP_LIMITED_DISABLED',
]);
const finishReasons = new Set(Object.values(FinishReason));
const tokenFields = {
  promptTokenCount: 'inputTokens',
  candidatesTokenCount: 'outputTokens',
  totalTokenCount: 'totalTokens',
};

export function geminiFunctionDeclarations(toolDefinitions, allowedTools) {
  const allowed = new Set(allowedTools);
  return toolDefinitions.filter(({ name, type, httpConfig }) => {
    if (!allowed.has(name)) return false;
    if (type === 'builtin') return builtinHandlers.has(name);
    if (type === 'http') return isApprovedHttpEndpoint(httpConfig, config.HTTP_TOOL_ALLOWED_ENDPOINTS);
    return type === 'mock';
  }).map(({ name, description, parameterSchema }) => ({
    name,
    description,
    parametersJsonSchema: parameterSchema,
  }));
}

export function geminiFailure(code, message, fields = {}) {
  return { status: 'error', error: { code, message }, ...fields };
}

export function readGeminiTurn(response, latencyMs) {
  const metrics = { latencyMs };
  for (const [providerKey, key] of Object.entries(tokenFields)) {
    const count = response?.usageMetadata?.[providerKey];
    if (Number.isSafeInteger(count) && count >= 0) metrics[key] = count;
  }
  const candidate = Array.isArray(response?.candidates) ? response.candidates[0] : undefined;
  const finishReason = candidate?.finishReason;
  const provider = finishReasons.has(finishReason) ? { finishReason } : {};
  const fields = { metrics, provider };
  const invalid = () => geminiFailure('GEMINI_INVALID_RESPONSE', 'Gemini returned an unsupported response.', fields);
  const empty = () => geminiFailure('GEMINI_EMPTY_RESPONSE', 'Gemini returned no observable text or function calls.', fields);
  const promptBlock = response?.promptFeedback?.blockReason;
  if ((promptBlock && promptBlock !== 'BLOCKED_REASON_UNSPECIFIED') || blockedFinishReasons.has(finishReason)) {
    return geminiFailure('GEMINI_BLOCKED', 'Gemini blocked the request or response.', fields);
  }
  if (finishReason === 'MAX_TOKENS' || finishReason === 'CONTINUATION') {
    return geminiFailure('GEMINI_OUTPUT_LIMIT', 'Gemini stopped at an output token limit.', fields);
  }
  if (finishReason && finishReason !== 'STOP' && finishReason !== 'FINISH_REASON_UNSPECIFIED') return invalid();
  if (response?.candidates !== undefined && !Array.isArray(response.candidates)) return invalid();
  if (!candidate?.content) return empty();

  const { content } = candidate;
  if (content.role !== 'model' || !Array.isArray(content.parts)) return invalid();
  const calls = [];
  const textParts = [];
  const providerIds = new Set();
  for (const part of content.parts) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return invalid();
    if (part.functionCall !== undefined) {
      const call = part.functionCall;
      if (!call || typeof call.name !== 'string' || !call.name.trim() || call.name.length > 100
          || call.willContinue || call.partialArgs?.length) return invalid();
      const providerCallId = call.id;
      if (providerCallId !== undefined) {
        if (typeof providerCallId !== 'string' || !providerCallId.trim() || providerIds.has(providerCallId)) return invalid();
        providerIds.add(providerCallId);
      }
      calls.push({
        toolCallId: randomUUID(),
        name: call.name,
        args: call.args === undefined ? {} : call.args,
        ...(providerCallId === undefined ? {} : { providerCallId }),
      });
    }
    if (part.thought !== true && typeof part.text === 'string') textParts.push(part.text);
  }
  const text = textParts.join('');
  if (!calls.length && !text.trim()) return empty();

  const turn = { status: calls.length ? 'tool_calls' : 'text', ...(text.trim() ? { text } : {}), calls, ...fields };
  // Keep the complete provider content available for continuation without serializing it into traces.
  Object.defineProperty(turn, 'content', { value: content, enumerable: false });
  return turn;
}

export function continueGeminiConversation(contents, turn, outcomes) {
  if (turn.status !== 'tool_calls' || !turn.content || outcomes.length !== turn.calls.length) {
    throw new TypeError('Provide exactly one outcome for each call in a Gemini tool turn.');
  }
  const byId = new Map(outcomes.map((outcome) => [outcome.tool?.toolCallId, outcome]));
  const parts = turn.calls.map((call) => {
    const outcome = byId.get(call.toolCallId);
    if (outcome?.tool?.name !== call.name || !['succeeded', 'rejected', 'failed'].includes(outcome.status)) {
      throw new TypeError('Tool outcome must match its Gemini call.');
    }
    const response = outcome.status === 'succeeded'
      ? { output: outcome.result }
      : { error: { code: outcome.error.code, message: outcome.error.message },
        ...(Object.hasOwn(outcome, 'fallback') ? {
          fallback: { source: 'configured_fallback', simulated: true, output: outcome.fallback,
            message: 'The live call failed. If you use the fallback data, disclose that it is configured and unverified.' },
        } : {}),
      };
    return {
      functionResponse: {
        name: call.name,
        ...(call.providerCallId === undefined ? {} : { id: call.providerCallId }),
        response,
      },
    };
  });
  return [...contents, turn.content, { role: 'user', parts }];
}
