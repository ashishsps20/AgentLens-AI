import { config } from '../config.js';
import { Agent, Execution, RegressionRun } from '../models/index.js';
import { ToolDefinition } from '../models/tool-definition.js';
import { toolCatalog } from '../tools/catalog.js';

export async function getWorkspace(req, res) {
  const settings = {
    maxCases: config.REGRESSION_MAX_CASES,
    httpEnabled: true,
    httpTimeoutMs: config.HTTP_TOOL_TIMEOUT_MS,
    toolMaxResultBytes: config.TOOL_MAX_RESULT_BYTES,
    maxInputChars: config.EXECUTION_MAX_INPUT_CHARS,
  };
  if (req.query.view !== 'overview') return res.json({ data: settings });

  const filter = { userId: res.locals.userId };
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - 6);
  const [agents, customTools, counts, activity, recentExecutions, recentRegressions] = await Promise.all([
    Agent.countDocuments(filter),
    ToolDefinition.countDocuments(filter),
    Execution.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          executions: { $sum: 1 },
          succeeded: { $sum: { $cond: [{ $eq: ['$status', 'succeeded'] }, 1, 0] } },
          failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
          passedAssessments: { $sum: { $cond: [{ $eq: ['$assessment.status', 'passed'] }, 1, 0] } },
          failedAssessments: { $sum: { $cond: [{ $eq: ['$assessment.status', 'failed'] }, 1, 0] } },
        },
      },
    ]),
    Execution.aggregate([
      { $match: { ...filter, createdAt: { $gte: start } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          runs: { $sum: 1 },
        },
      },
    ]),
    Execution.find(filter)
      .select('agentId status source createdAt metrics.latencyMs')
      .populate({ path: 'agentId', select: 'name', match: filter })
      .sort({ createdAt: -1, _id: -1 })
      .limit(5)
      .lean(),
    RegressionRun.find(filter)
      .select('agentId status createdAt baselineVersionId candidateVersionId')
      .populate({ path: 'agentId', select: 'name', match: filter })
      .sort({ createdAt: -1, _id: -1 })
      .limit(3)
      .lean(),
  ]);
  const totals = counts[0] ?? {
    executions: 0,
    succeeded: 0,
    failed: 0,
    passedAssessments: 0,
    failedAssessments: 0,
  };
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start.getTime() + index * 86400000).toISOString().slice(0, 10);
    return { day, runs: activity.find((row) => row._id === day)?.runs ?? 0 };
  });
  res.json({
    data: {
      agents,
      tools: toolCatalog.length + customTools,
      executions: totals.executions,
      succeeded: totals.succeeded,
      failed: totals.failed,
      passedAssessments: totals.passedAssessments,
      failedAssessments: totals.failedAssessments,
      activity: days,
      recentExecutions,
      recentRegressions,
    },
  });
}
