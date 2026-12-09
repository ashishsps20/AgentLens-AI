const sensitiveKeys = new Set([
  'authorization', 'proxyauthorization', 'headers', 'cookie', 'cookies', 'setcookie',
  'apikey', 'password', 'secret', 'accesstoken', 'refreshtoken', 'revieweraccesstoken', 'credential', 'credentials',
  'thought', 'thoughtsignature', 'rawresponse', 'rawproviderresponse',
]);

export function containsCredential(value, credentials) {
  return typeof value === 'string' && credentials.some((secret) => secret && value.includes(secret));
}

// Parsed request bodies and provider arguments are JSON. Inspect decoded strings,
// including object keys, without growing the call stack on nested input.
export function jsonContainsCredential(value, credentials) {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (containsCredential(item, credentials)) return true;
    if (item && typeof item === 'object') {
      for (const key of Object.keys(item)) {
        if (containsCredential(key, credentials)) return true;
        pending.push(item[key]);
      }
    }
  }
  return false;
}

export function inspectTracePayload(value, credentials = []) {
  let omitted;
  try {
    const encoded = JSON.stringify(value, (key, item) => {
      if (['__proto__', 'prototype', 'constructor'].includes(key)
          || sensitiveKeys.has(key.toLowerCase().replace(/[-_]/g, ''))
          || containsCredential(key, credentials) || containsCredential(item, credentials)) {
        omitted = 'sensitive_data';
        return undefined;
      }
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol'
          || (typeof item === 'number' && !Number.isFinite(item))) {
        omitted ??= 'not_json';
        return undefined;
      }
      return item;
    });
    return omitted ? { omitted } : { encoded };
  } catch {
    return { omitted: 'not_json' };
  }
}

export function createTraceCollector({ maxEvents, maxBytes, credentials = [] }) {
  const events = [];
  let omittedEvents = 0;
  let omittedPayloads = 0;
  let bytes = 2;

  function add({ type, at = new Date(), toolName, toolCallId, data }) {
    if (events.length >= maxEvents) {
      omittedEvents += 1;
      return;
    }
    const sensitiveName = containsCredential(toolName, credentials);
    const event = {
      type, at,
      ...(toolName === undefined ? {} : { toolName: sensitiveName ? '[omitted]' : toolName }),
      ...(toolCallId === undefined ? {} : { toolCallId }),
    };
    let omitted = sensitiveName ? 'sensitive_data' : undefined;
    if (data !== undefined && !omitted) {
      const payload = inspectTracePayload(data, credentials);
      omitted = payload.omitted;
      if (!omitted) {
        if (Buffer.byteLength(payload.encoded) > maxBytes - bytes) omitted = 'trace_byte_limit';
        else event.data = JSON.parse(payload.encoded);
      }
    }
    const size = () => Buffer.byteLength(JSON.stringify(event)) + (events.length ? 1 : 0);
    if (!omitted && bytes + size() > maxBytes) omitted = 'trace_byte_limit';
    if (omitted) event.data = { omitted };
    if (bytes + size() > maxBytes) {
      omittedEvents += 1;
      return;
    }
    if (omitted) omittedPayloads += 1;
    bytes += size();
    events.push(event);
  }

  function summary() {
    return { complete: omittedEvents === 0 && omittedPayloads === 0, omittedEvents, omittedPayloads };
  }

  return { events, add, summary };
}

export function snapshotContainsSensitiveData(snapshot, credentials) {
  // Parameter declarations describe fields. Simulated results can contain actual secret values.
  return containsCredential(JSON.stringify(snapshot), credentials)
    || snapshot.toolDefinitions?.some(tool => {
      const value = tool?.type === 'mock' ? tool.mockResponse : tool?.fallbackResponse;
      return value !== undefined && inspectTracePayload(value, credentials).omitted;
    });
}
