import { describe, expect, it } from 'vitest';
import { compareAssessments, summarizeRegression } from './regression-comparison.js';

function comparison(baseline, candidate, metrics = {}) {
  return {
    ...(baseline ? { baselineExecutionId: 'baseline', baselineAssessment: { status: baseline } } : {}),
    ...(candidate ? { candidateExecutionId: 'candidate', candidateAssessment: { status: candidate } } : {}),
    ...metrics,
  };
}

describe('regression outcomes', () => {
  it.each([
    ['failed', 'passed', 'improved'],
    ['passed', 'failed', 'regressed'],
    ['passed', 'passed', 'unchanged_passed'],
    ['failed', 'failed', 'unchanged_failed'],
    ['error', 'passed', 'inconclusive'],
    ['passed', 'error', 'inconclusive'],
    ['not_evaluated', 'failed', 'inconclusive'],
    ['failed', 'not_evaluated', 'inconclusive'],
  ])('%s to %s yields %s', (before, after, outcome) => {
    expect(compareAssessments(before, after)).toBe(outcome);
  });

  it('keeps completed operational pairs distinct from unfinished cases and uses null for unavailable rates', () => {
    const { summary } = summarizeRegression([comparison('error', 'error'), comparison('not_evaluated')]);
    expect(summary).toMatchObject({
      selected: 2, completedComparisons: 1, inconclusive: 2, passRateDifference: null,
      baseline: { evaluable: 0, excluded: 2, error: 1, notEvaluated: 1, passRate: null },
      candidate: { evaluable: 0, excluded: 2, passRate: null },
      paired: { evaluable: 0, excluded: 2, baselinePassRate: null, candidatePassRate: null, passRateDifference: null },
    });
  });

  it('calculates independent and paired rates from different denominators', () => {
    const { outcomes, summary } = summarizeRegression([
      comparison('failed', 'passed'), comparison('passed', 'error'), comparison('failed', 'failed'),
    ]);
    expect(outcomes).toEqual(['improved', 'inconclusive', 'unchanged_failed']);
    expect(summary).toMatchObject({
      selected: 3, completedComparisons: 3, improved: 1, unchanged_failed: 1, inconclusive: 1,
      baseline: { passed: 1, failed: 2, error: 0, evaluable: 3, excluded: 0, passRate: 33.33 },
      candidate: { passed: 1, failed: 1, error: 1, evaluable: 2, excluded: 1, passRate: 50 },
      passRateDifference: 16.67,
      paired: { evaluable: 2, excluded: 1, baselinePassRate: 0, candidatePassRate: 50, passRateDifference: 50 },
    });
  });

  it('aggregates measured fields and preserves the difference between missing data and a measured zero', () => {
    const { summary } = summarizeRegression([
      comparison('passed', 'passed', {
        baselineMetrics: { latencyMs: 10, inputTokens: 10, outputTokens: 2, totalTokens: 15, tokenUsage: 'complete', modelRequests: 1 },
        candidateMetrics: { latencyMs: 20, inputTokens: 7, tokenUsage: 'partial', attemptedToolCalls: 0, executedTools: 0 },
      }),
      comparison('error', 'failed', { candidateMetrics: { latencyMs: 10, inputTokens: 5, modelRequests: 2 } }),
    ]);
    expect(summary.metrics).toMatchObject({
      baseline: {
        executions: 2, latencyMs: { total: 10, samples: 1, average: 10 }, tokenUsage: 'partial',
        totalTokens: { total: 15, samples: 1 }, attemptedToolCalls: { total: null, samples: 0 },
      },
      candidate: {
        executions: 2, latencyMs: { total: 30, samples: 2, average: 15 }, tokenUsage: 'partial',
        inputTokens: { total: 12, samples: 2 }, totalTokens: { total: null, samples: 0 },
        attemptedToolCalls: { total: 0, samples: 1 }, executedTools: { total: 0, samples: 1 },
        modelRequests: { total: 2, samples: 1 },
      },
    });
  });
});
