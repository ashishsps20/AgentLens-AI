import { performance } from 'node:perf_hooks';
import { GoogleGenAI } from '@google/genai';
import { config } from '../config.js';
import { geminiFailure, geminiFunctionDeclarations, readGeminiTurn } from './gemini-functions.js';

let client;
const defaultTimeoutMs = 15_000;

export function getGeminiClient() {
  if (!config.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is missing');
  client ??= new GoogleGenAI({
    apiKey: config.GEMINI_API_KEY,
    vertexai: false,
    httpOptions: { timeout: defaultTimeoutMs, retryOptions: { attempts: 1 } },
  });
  return client;
}

function abortFailure(signal, fields) {
  return signal.reason?.name === 'TimeoutError'
    ? geminiFailure('GEMINI_TIMEOUT', 'Gemini request timed out.', fields)
    : geminiFailure('GEMINI_CANCELLED', 'Gemini request was cancelled.', fields);
}

function classifyProviderError(error, fields) {
  const status = Number.isInteger(error?.status) ? error.status : undefined;
  if (status !== undefined) fields = { ...fields, provider: { httpStatus: status } };
  let invalidKey = false;
  if (status === 400) {
    try {
      const details = JSON.parse(error.message)?.error?.details;
      invalidKey = Array.isArray(details) && details.some(({ reason } = {}) => reason === 'API_KEY_INVALID');
    } catch {
      // The SDK may also throw an unstructured error. Never copy its message into the result.
    }
  }
  if (invalidKey || status === 401 || status === 403) {
    return geminiFailure('GEMINI_AUTHENTICATION', 'Gemini credentials or access were rejected.', fields);
  }
  if (status === 429) return geminiFailure('GEMINI_RATE_LIMIT', 'Gemini rate limit or quota was exceeded.', fields);
  if (status === 408 || status === 504 || error?.name === 'TimeoutError') {
    return geminiFailure('GEMINI_TIMEOUT', 'Gemini request timed out.', fields);
  }
  if (error?.name === 'AbortError') return geminiFailure('GEMINI_CANCELLED', 'Gemini request was cancelled.', fields);
  if (status === 400 || status === 404) {
    return geminiFailure('GEMINI_REQUEST_REJECTED', 'Gemini rejected the request or configured model.', fields);
  }
  return geminiFailure('GEMINI_PROVIDER_FAILURE', 'Gemini request failed.', fields);
}

export async function generateGeminiTurn({
  systemPrompt,
  contents,
  toolDefinitions = [],
  allowedTools = [],
  modelConfig = {},
  functionCallingMode = 'AUTO',
  deadlineAt = Infinity,
  signal,
}, { sdk } = {}) {
  const {
    model = config.GEMINI_MODEL,
    temperature,
    maxOutputTokens,
    timeoutMs = defaultTimeoutMs,
  } = modelConfig;
  if ((!sdk && !config.GEMINI_API_KEY)
      || typeof model !== 'string' || !/^(?:models\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(model)
      || (deadlineAt !== Infinity && !Number.isFinite(deadlineAt))
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000
      || (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0))
      || (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1))
      || !['AUTO', 'ANY', 'NONE'].includes(functionCallingMode)) {
    return geminiFailure('GEMINI_CONFIGURATION', 'Gemini credentials or request settings are missing or invalid.');
  }
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) return geminiFailure('GEMINI_TIMEOUT', 'Gemini request timed out.');
  if (signal?.aborted) return abortFailure(signal);

  const functionDeclarations = geminiFunctionDeclarations(toolDefinitions, allowedTools);
  if (!functionDeclarations.length && functionCallingMode === 'ANY') {
    return geminiFailure('GEMINI_CONFIGURATION', 'Requiring a function call needs at least one eligible tool.');
  }
  const budgetMs = Math.max(1, Math.floor(Math.min(timeoutMs, remaining)));
  const timeoutSignal = AbortSignal.timeout(budgetMs);
  const abortSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const requestConfig = {
    systemInstruction: systemPrompt,
    candidateCount: 1,
    automaticFunctionCalling: { disable: true },
    httpOptions: { timeout: budgetMs, retryOptions: { attempts: 1 } },
    abortSignal,
  };
  if (temperature !== undefined) requestConfig.temperature = temperature;
  if (maxOutputTokens !== undefined) requestConfig.maxOutputTokens = maxOutputTokens;
  if (functionDeclarations.length) {
    requestConfig.tools = [{ functionDeclarations }];
    requestConfig.toolConfig = { functionCallingConfig: { mode: functionCallingMode } };
  }

  const start = performance.now();
  const metrics = () => ({ latencyMs: performance.now() - start });
  try {
    const response = await (sdk ?? getGeminiClient()).models.generateContent({ model, contents, config: requestConfig });
    if (abortSignal.aborted) return abortFailure(abortSignal, { metrics: metrics() });
    return readGeminiTurn(response, metrics().latencyMs);
  } catch (error) {
    const fields = { metrics: metrics() };
    if (abortSignal.aborted) return abortFailure(abortSignal, fields);
    return classifyProviderError(error, fields);
  }
}
