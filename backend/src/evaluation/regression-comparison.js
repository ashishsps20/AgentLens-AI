const validAssessment = (status) => status === 'passed' || status === 'failed';
const terminalAssessment = (status) => validAssessment(status) || status === 'error';

export function compareAssessments(baseline, candidate) {
  if (!validAssessment(baseline) || !validAssessment(candidate)) return 'inconclusive';
  if (baseline === candidate) return `unchanged_${baseline}`;
  return candidate === 'passed' ? 'improved' : 'regressed';
}

function statusOf(entry, side) {
  return entry[`${side}ExecutionId`] ? entry[`${side}Assessment`]?.status : 'not_evaluated';
}

const round = (value) => Math.round(value * 100) / 100;
const rate = (passed, evaluable) => evaluable ? round(100 * passed / evaluable) : null;

function countPassRates(statuses) {
  const counts = { passed: 0, failed: 0, error: 0, notEvaluated: 0 };
  for (const status of statuses) {
    counts[terminalAssessment(status) ? status : 'notEvaluated'] += 1;
  }
  const evaluable = counts.passed + counts.failed;
  return { ...counts, evaluable, excluded: statuses.length - evaluable, passRate: rate(counts.passed, evaluable) };
}

function difference(baseline, candidate) {
  if (!baseline.evaluable || !candidate.evaluable) return null;
  return round(100 * (candidate.passed / candidate.evaluable - baseline.passed / baseline.evaluable));
}

function aggregateMetrics(cases, side) {
  const recorded = cases.filter((entry) => entry[`${side}ExecutionId`]);
  const metrics = recorded.map((entry) => entry[`${side}Metrics`]);
  const aggregate = (field) => {
    const values = metrics.map((entry) => entry?.[field]).filter((value) => Number.isFinite(value) && value >= 0);
    return { total: values.length ? values.reduce((sum, value) => sum + value, 0) : null, samples: values.length };
  };
  const latencyMs = aggregate('latencyMs');
  const inputTokens = aggregate('inputTokens');
  const outputTokens = aggregate('outputTokens');
  const totalTokens = aggregate('totalTokens');
  const anyTokens = inputTokens.samples || outputTokens.samples || totalTokens.samples;
  const completeTokens = recorded.length > 0
    && metrics.every((entry) => entry?.tokenUsage === 'complete')
    && [inputTokens, outputTokens, totalTokens].every(({ samples }) => samples === recorded.length);
  return {
    executions: recorded.length,
    latencyMs: { ...latencyMs, average: latencyMs.samples ? latencyMs.total / latencyMs.samples : null },
    inputTokens, outputTokens, totalTokens,
    modelRequests: aggregate('modelRequests'),
    attemptedToolCalls: aggregate('attemptedToolCalls'),
    executedTools: aggregate('executedTools'),
    tokenUsage: completeTokens ? 'complete' : anyTokens ? 'partial' : 'unavailable',
  };
}

export function summarizeRegression(cases) {
  const results = cases.map((entry) => {
    const baseline = statusOf(entry, 'baseline');
    const candidate = statusOf(entry, 'candidate');
    return { baseline, candidate, outcome: compareAssessments(baseline, candidate) };
  });
  const counts = { improved: 0, regressed: 0, unchanged_passed: 0, unchanged_failed: 0, inconclusive: 0 };
  for (const { outcome } of results) counts[outcome] += 1;
  const baseline = countPassRates(results.map((entry) => entry.baseline));
  const candidate = countPassRates(results.map((entry) => entry.candidate));
  const pairs = results.filter((entry) => validAssessment(entry.baseline) && validAssessment(entry.candidate));
  const pairedBaseline = countPassRates(pairs.map((entry) => entry.baseline));
  const pairedCandidate = countPassRates(pairs.map((entry) => entry.candidate));
  return {
    outcomes: results.map(({ outcome }) => outcome),
    summary: {
      selected: cases.length,
      completedComparisons: results.filter((entry) => terminalAssessment(entry.baseline) && terminalAssessment(entry.candidate)).length,
      ...counts,
      baseline, candidate, passRateDifference: difference(baseline, candidate),
      paired: {
        evaluable: pairs.length, excluded: cases.length - pairs.length,
        baselinePassRate: pairedBaseline.passRate, candidatePassRate: pairedCandidate.passRate,
        passRateDifference: difference(pairedBaseline, pairedCandidate),
      },
      metrics: { baseline: aggregateMetrics(cases, 'baseline'), candidate: aggregateMetrics(cases, 'candidate') },
    },
  };
}
