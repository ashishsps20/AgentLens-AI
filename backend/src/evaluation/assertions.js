export const argumentAssertion = 'tool_argument_equals';
export const assertionTypes = [
  'tool_attempted', 'tool_executed', argumentAssertion, 'tool_not_attempted', 'tool_not_executed',
];
export const maxAssertions = 20;
export const maxAssessmentValueBytes = 4096;
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function isSafeArgumentPath(path) {
  return typeof path === 'string' && path.length <= 200
    && /^[^.\s]+(?:\.[^.\s]+)*$/.test(path)
    && path.split('.').every((key) => !unsafeKeys.has(key));
}

function isJsonValue(value, depth = 0) {
  if (depth > 12) return false;
  if (Array.isArray(value)) return value.every((entry) => isJsonValue(entry, depth + 1));
  if (value !== null && typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    return (prototype === Object.prototype || prototype === null)
      && Object.entries(value).every(([key, item]) => !unsafeKeys.has(key) && isJsonValue(item, depth + 1));
  }
  return value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value);
}

export function isBoundedExpectedValue(value) {
  return isJsonValue(value) && Buffer.byteLength(JSON.stringify(value)) <= maxAssessmentValueBytes;
}
