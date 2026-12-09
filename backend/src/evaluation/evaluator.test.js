import { describe, expect, it } from 'vitest';
import { evaluateExecution } from './evaluator.js';

const toolName = 'search_doctors';
const membership = (type, name = toolName) => ({ type, toolName: name });
const argument = (argumentPath, expectedValue, name = toolName) => ({
  type: 'tool_argument_equals', toolName: name, argumentPath, expectedValue,
});
const event = (type, toolCallId, data, name = toolName) => ({ type, toolCallId, toolName: name, data });
const attempt = (id, args, name) => event('tool_call', id, { arguments: args }, name);
const start = (id, name) => event('tool_started', id, undefined, name);

function evaluate(assertions, trace, overrides = {}, options) {
  return evaluateExecution({ assertions }, { status: 'succeeded', traceSummary: { complete: true }, trace, ...overrides }, options);
}

describe('deterministic evaluation of tool activity', () => {
  it('distinguishes an attempt, a rejection, and a handler that starts and then fails', () => {
    const assertions = [membership('tool_attempted'), membership('tool_executed')];
    const rejected = evaluate(assertions, [attempt('a', {}), event('tool_rejected', 'a')]);
    expect(rejected).toMatchObject({
      status: 'failed', summary: { passed: 1, failed: 1, unevaluated: 0 },
      details: [{ state: 'passed', toolCallId: 'a' }, { state: 'failed', observed: false }],
    });
    const failedHandler = evaluate(assertions, [attempt('b', {}), start('b'), event('tool_error', 'b')]);
    expect(failedHandler).toMatchObject({
      status: 'passed', details: [{ state: 'passed', toolCallId: 'b' }, { state: 'passed', toolCallId: 'b' }],
    });
  });

  it('checks tool absence on complete evidence and ignores final response claims', () => {
    const result = evaluate([
      membership('tool_attempted'), membership('tool_not_attempted', 'unregistered_tool'), membership('tool_not_executed'),
    ], [], { finalResponse: 'I called search_doctors.' });
    expect(result.details.map(({ state, observed }) => [state, observed]))
      .toEqual([['failed', false], ['passed', false], ['passed', false]]);
  });

  it('does not pass negative assertions on incomplete or legacy evidence, and preserves observed mismatches', () => {
    const assertions = [membership('tool_not_executed'), membership('tool_not_attempted')];
    for (const traceSummary of [undefined, { complete: false, omittedEvents: 1 }]) {
      const result = evaluate(assertions, [attempt('a', {})], { traceSummary });
      expect(result).toMatchObject({
        status: 'error', summary: { passed: 0, failed: 1, unevaluated: 1 },
        details: [{ state: 'error' }, { state: 'failed', toolCallId: 'a', observed: true }],
      });
    }
  });

  it('makes incomplete evidence harmless when a positive assertion has definitive evidence', () => {
    const result = evaluate([membership('tool_executed')], [attempt('a', {}), start('a')], {
      traceSummary: { complete: false, omittedPayloads: 1 },
    });
    expect(result.status).toBe('passed');
  });

  it('cannot use conflicting call IDs as evidence of successful correlation', () => {
    const result = evaluate([argument('fee', 500), membership('tool_executed')], [
      attempt('collision', { fee: 500 }), attempt('collision', { fee: 1000 }), start('collision'),
    ]);
    expect(result.status).toBe('error');
    expect(result.details.map(({ state }) => state)).toEqual(['error', 'error']);
  });
});

describe('type-sensitive argument groups', () => {
  it('matches falsy values and nested own paths, including JSON structures', () => {
    const assertions = [
      argument('filters.enabled', false), argument('filters.fee', 0), argument('filters.text', ''),
      argument('filters.values.0', null), argument('filters.values.1', { b: 2, a: 1 }),
    ];
    const result = evaluate(assertions, [
      attempt('a', { filters: { fee: 0, enabled: false, text: '', values: [null, { a: 1, b: 2 }] } }),
    ]);
    expect(result.status).toBe('passed');
    expect(result.details.map(({ observed }) => observed)).toEqual([false, 0, '', null, { a: 1, b: 2 }]);
  });

  it('distinguishes number from string and missing from explicitly null', () => {
    const result = evaluate([argument('maxFee', 500), argument('extra', null)], [
      attempt('a', { maxFee: '500' }),
    ]);
    expect(result).toMatchObject({
      status: 'failed', details: [
        { assertionIndex: 0, expected: 500, observed: '500', state: 'failed' },
        { assertionIndex: 1, expected: null, observedMissing: true, state: 'failed' },
      ],
    });
    expect(result.details[1]).not.toHaveProperty('observed');
  });

  it('does not traverse inherited properties or evaluate dangerous paths', () => {
    const inherited = Object.create({ value: null });
    const result = evaluate([
      argument('filters.value', null), argument('__proto__.value', null),
      argument('filters.constructor', 0), argument('prototype.value', false),
    ], [attempt('a', { filters: inherited })]);
    expect(result.details[0]).toMatchObject({ state: 'failed', observedMissing: true });
    expect(result.details.slice(1).map(({ state }) => state)).toEqual(['error', 'error', 'error']);
    expect(result.status).toBe('error');
  });

  it('never combines matching arguments across separate attempts to the same tool', () => {
    const expectations = [argument('city', 'Bengaluru'), argument('maxFee', 500)];
    const a = attempt('a', { city: 'Bengaluru', maxFee: 1000 });
    const b = attempt('b', { city: 'Delhi', maxFee: 500 });
    const result = evaluate(expectations, [a, b]);
    expect(result.status).toBe('failed');
    expect(result.details.map(({ state, toolCallId }) => [state, toolCallId])).toEqual([['failed', 'a'], ['failed', 'a']]);
    const success = evaluate(expectations, [a, b, attempt('c', { city: 'Bengaluru', maxFee: 500 })]);
    expect(success.status).toBe('passed');
    expect(success.details.map(({ toolCallId }) => toolCallId)).toEqual(['c', 'c']);
  });

  it('checks original arguments on attempts, and requires the same call to start when execution is asserted', () => {
    const trace = [attempt('a', { maxFee: 500 }), event('tool_rejected', 'a'), attempt('b', { maxFee: 1000 }), start('b')];
    expect(evaluate([argument('maxFee', 500)], trace).status).toBe('passed');
    const result = evaluate([argument('maxFee', 500), membership('tool_executed')], trace);
    expect(result).toMatchObject({
      status: 'failed', details: [
        { state: 'failed', observed: 1000, toolCallId: 'b' },
        { state: 'passed', toolCallId: 'b' },
      ],
    });
    const succeeded = evaluate([argument('maxFee', 500), membership('tool_executed')], [
      ...trace, attempt('c', { maxFee: 500 }), start('c'),
    ]);
    expect(succeeded.status).toBe('passed');
    expect(succeeded.details.map(({ toolCallId }) => toolCallId)).toEqual(['c', 'c']);
  });

  it('evaluates dynamic tools and marks omitted argument evidence as unevaluated', () => {
    const mockName = 'runtime_mock';
    const assertions = [membership('tool_attempted', mockName), argument('product', 'blue', mockName)];
    const result = evaluate(assertions, [attempt('m', { product: 'blue' }, mockName)]);
    expect(result.status).toBe('passed');
    const omitted = evaluate(assertions, [event('tool_call', 'm', { omitted: 'trace_byte_limit' }, mockName)]);
    expect(omitted).toMatchObject({ status: 'error', details: [{ state: 'passed' }, { state: 'error' }] });
  });

  it('bounds and sanitizes observed assessment values without changing the comparison', () => {
    const result = evaluate([argument('extra', 'safe')], [attempt('a', { extra: 'credential value' })], {}, {
      credentials: ['credential value'],
    });
    expect(result).toMatchObject({ status: 'failed', details: [{ observedOmitted: true }] });
    expect(JSON.stringify(result)).not.toContain('credential value');
    const large = evaluate([argument('extra', 'small')], [attempt('a', { extra: 'x'.repeat(5000) })]);
    expect(large.details[0]).toMatchObject({ state: 'failed', observedOmitted: true });
  });
});

it.each(['GEMINI_RATE_LIMIT', 'EXECUTION_TIMEOUT', 'GEMINI_PROVIDER_FAILURE'])(
  'marks terminal operational failure %s as an error assessment regardless of partial evidence', (code) => {
    const result = evaluate([membership('tool_attempted'), membership('tool_not_executed')], [attempt('a', {})], {
      status: 'failed', error: { code, message: 'private provider details' },
    });
    expect(result).toMatchObject({
      status: 'error', summary: { passed: 0, failed: 0, unevaluated: 2 },
      details: [{ state: 'error', assertionIndex: 0 }, { state: 'error', assertionIndex: 1 }],
    });
    expect(JSON.stringify(result)).not.toContain('private provider details');
  },
);
