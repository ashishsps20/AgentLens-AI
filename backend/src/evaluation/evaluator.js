import { isDeepStrictEqual } from 'node:util';
import { containsCredential, inspectTracePayload } from '../execution/trace.js';
import {
  argumentAssertion, assertionTypes, isBoundedExpectedValue, isSafeArgumentPath, maxAssessmentValueBytes, maxAssertions,
} from './assertions.js';

function summarize(details, forceError = false) {
  const summary = { passed: 0, failed: 0, unevaluated: 0 };
  for (const { state, assertionIndex } of details) {
    if (assertionIndex !== undefined) summary[state === 'error' ? 'unevaluated' : state] += 1;
  }
  const status = forceError || summary.unevaluated ? 'error' : summary.failed ? 'failed' : 'passed';
  return { status, details, summary };
}

export function assessmentError(message, assertions, credentials = []) {
  const details = Array.isArray(assertions) && assertions.length > 0 && assertions.length <= maxAssertions
    ? assertions.map((assertion, assertionIndex) => {
      const { type, toolName } = assertion ?? {};
      return {
        assertionIndex, state: 'error', message,
        ...(assertionTypes.includes(type) ? { type } : {}),
        ...(typeof toolName === 'string' && toolName.length <= 100 && !containsCredential(toolName, credentials) ? { toolName } : {}),
      };
    })
    : [{ state: 'error', message }];
  return summarize(details, true);
}

function indexEvidence(execution) {
  const hasTrace = Array.isArray(execution.trace);
  const events = hasTrace ? execution.trace : [];
  const attempts = new Map();
  const starts = new Map();
  const ambiguous = new Set();
  let complete = hasTrace && execution.traceSummary?.complete === true
    && (execution.traceSummary.omittedEvents ?? 0) === 0 && (execution.traceSummary.omittedPayloads ?? 0) === 0;
  for (const event of events) {
    if (!event || typeof event !== 'object') {
      complete = false;
      continue;
    }
    if (event.data?.omitted) complete = false;
    if (event.type !== 'tool_call' && event.type !== 'tool_started') continue;
    if (!event.toolCallId || !event.toolName) {
      complete = false;
      continue;
    }
    const index = event.type === 'tool_call' ? attempts : starts;
    if (index.has(event.toolCallId)) ambiguous.add(event.toolCallId);
    if (event.type === 'tool_call' && starts.has(event.toolCallId)) ambiguous.add(event.toolCallId);
    if (event.type === 'tool_started') {
      const request = attempts.get(event.toolCallId);
      if (!request) complete = false;
      else if (request.toolName !== event.toolName) ambiguous.add(event.toolCallId);
    }
    if (!index.has(event.toolCallId)) index.set(event.toolCallId, event);
  }
  const usable = (index) => [...index.values()].filter(({ toolCallId }) => !ambiguous.has(toolCallId));
  return { attempts: usable(attempts), starts: usable(starts), complete: complete && !ambiguous.size };
}

function readOwnPath(args, path) {
  let value = args;
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object') return { found: false };
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property || !Object.hasOwn(property, 'value') || !property.enumerable) return { found: false };
    value = property.value;
  }
  return { found: true, value };
}

function addValue(detail, field, value, credentials) {
  const payload = inspectTracePayload(value, credentials);
  if (payload.omitted || Buffer.byteLength(payload.encoded) > maxAssessmentValueBytes) {
    detail[`${field}Omitted`] = true;
  } else {
    detail[field] = JSON.parse(payload.encoded);
  }
}

function membershipResult(assertion, base, evidence, preferred) {
  const executed = assertion.type.endsWith('executed');
  const isNegative = assertion.type.startsWith('tool_not_');
  const event = preferred ?? (executed ? evidence.starts : evidence.attempts)
    .find(({ toolName }) => toolName === assertion.toolName);
  const activity = executed ? 'handler invocation' : 'tool request';
  if (event) return {
    ...base, state: isNegative ? 'failed' : 'passed', expected: !isNegative, observed: true,
    toolCallId: event.toolCallId, message: `Observed a matching ${activity}.`,
  };
  if (!evidence.complete) return {
    ...base, state: 'error', expected: !isNegative,
    message: `The trace is incomplete, so absence of a matching ${activity} cannot be verified.`,
  };
  return {
    ...base, state: isNegative ? 'passed' : 'failed', expected: !isNegative, observed: false,
    message: `No matching ${activity} was found.`,
  };
}

function argumentGroup(group, candidates, complete, details, credentials) {
  let witness;
  let unknown = !complete;

  for (const event of candidates) {
    if (!event.data || event.data.omitted || !Object.hasOwn(event.data, 'arguments')) {
      unknown = true;
      continue;
    }
    const values = group.map(({ assertion }) => readOwnPath(event.data.arguments, assertion.argumentPath));
    const matches = values.map(({ found, value }, i) => found && isDeepStrictEqual(value, group[i].assertion.expectedValue));
    const score = matches.filter(Boolean).length;
    if (!witness || score > witness.score) witness = { event, values, matches, score };
    if (score === group.length) break;
  }

  const matched = witness?.score === group.length;
  group.forEach(({ assertion, base }, i) => {
    const detail = { ...base, state: matched ? 'passed' : unknown ? 'error' : 'failed' };
    addValue(detail, 'expected', assertion.expectedValue, credentials);
    if (witness) {
      detail.toolCallId = witness.event.toolCallId;
      const observed = witness.values[i];
      if (observed.found) addValue(detail, 'observed', observed.value, credentials);
      else detail.observedMissing = true;
    }
    if (matched) detail.message = 'The same call satisfied all argument checks for this tool.';
    else if (unknown) detail.message = 'The available evidence does not establish a matching call for the argument group.';
    else if (!witness) detail.message = 'No eligible tool call supplied arguments for this group.';
    else if (witness.matches[i]) detail.message = 'This value matched, but the same call did not satisfy the full argument group.';
    else detail.message = detail.observedMissing ? 'The argument path was missing.' : 'The argument value differed from the expectation.';
    details[base.assertionIndex] = detail;
  });
  return matched ? witness.event : undefined;
}

export function evaluateExecution(testSnapshot, execution, { credentials = [] } = {}) {
  if (execution.status !== 'succeeded') {
    return assessmentError('The execution did not succeed. See its error and trace for operational details.',
      testSnapshot.assertions, credentials);
  }
  const assertions = testSnapshot.assertions;
  if (!Array.isArray(assertions) || !assertions.length || assertions.length > maxAssertions) {
    return assessmentError('The test case has an invalid assertion list.');
  }

  const evidence = indexEvidence(execution);
  const details = new Array(assertions.length);
  const argumentGroups = new Map();
  const requiredStarts = new Set();
  const matchedCalls = new Map();
  const membership = [];

  Array.from(assertions).forEach((assertion, assertionIndex) => {
    const { type, toolName } = assertion ?? {};
    const base = { assertionIndex };
    if (!assertionTypes.includes(type) || typeof toolName !== 'string' || !toolName.trim()
        || toolName.length > 100 || containsCredential(toolName, credentials)) {
      details[assertionIndex] = { ...base, state: 'error', message: 'The stored assertion is invalid.' };
      return;
    }
    Object.assign(base, { type, toolName });
    if (type === argumentAssertion) {
      if (!isSafeArgumentPath(assertion.argumentPath) || !isBoundedExpectedValue(assertion.expectedValue)) {
        details[assertionIndex] = { ...base, state: 'error', message: 'The stored argument assertion has an unsafe path or invalid expectation.' };
        return;
      }
      if (!argumentGroups.has(toolName)) argumentGroups.set(toolName, []);
      argumentGroups.get(toolName).push({ assertion, base });
      return;
    }
    if (type === 'tool_executed') requiredStarts.add(toolName);
    membership.push({ assertion, base });
  });

  for (const [toolName, group] of argumentGroups) {
    const requireStart = requiredStarts.has(toolName);
    const startedIds = new Set(evidence.starts.filter((event) => event.toolName === toolName).map((event) => event.toolCallId));
    const candidates = evidence.attempts.filter((event) => event.toolName === toolName
      && (!requireStart || startedIds.has(event.toolCallId)));
    const match = argumentGroup(group, candidates, evidence.complete, details, credentials);
    if (match) matchedCalls.set(toolName, match);
  }

  for (const { assertion, base } of membership) {
    const preferred = assertion.type.startsWith('tool_not_') ? undefined : matchedCalls.get(assertion.toolName);
    details[base.assertionIndex] = membershipResult(assertion, base, evidence, preferred);
  }
  return summarize(details);
}
