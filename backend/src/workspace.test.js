import { authenticated, mockActiveSession, userId } from './testing/auth-fixture.js';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { app } from './app.js';
import { config } from './config.js';
import { Agent, Execution, RegressionRun, ToolDefinition } from './models/index.js';
import { toolCatalog } from './tools/catalog.js';

const read = path => authenticated(request(app).get(path));
beforeEach(() => {
  mockActiveSession();
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('requires a signed-in account and exposes the runtime settings without loading analytics', async () => {
  const aggregate = vi.spyOn(Execution, 'aggregate');
  await request(app).get('/api/workspace?view=overview').expect(401);
  await read('/api/workspace').expect(200, {
    data: {
      maxCases: config.REGRESSION_MAX_CASES,
      httpEnabled: true,
      httpTimeoutMs: config.HTTP_TOOL_TIMEOUT_MS,
      toolMaxResultBytes: config.TOOL_MAX_RESULT_BYTES,
      maxInputChars: config.EXECUTION_MAX_INPUT_CHARS,
    },
  });
  expect(aggregate).not.toHaveBeenCalled();
});
it('returns independent workspace totals, dated UTC activity, and bounded recent lists', async () => {
  vi.spyOn(Agent, 'countDocuments').mockResolvedValue(7);
  vi.spyOn(ToolDefinition, 'countDocuments').mockResolvedValue(3);
  vi.spyOn(Execution, 'aggregate')
    .mockResolvedValueOnce([
      { executions: 132, succeeded: 120, failed: 10, passedAssessments: 5, failedAssessments: 2 },
    ])
    .mockResolvedValueOnce([{ _id: new Date().toISOString().slice(0, 10), runs: 4 }]);
  for (const model of [Execution, RegressionRun]) {
    const query = {
      select: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    };
    vi.spyOn(model, 'find').mockReturnValue(query);
  }
  const {
    body: { data },
  } = await read('/api/workspace?view=overview').expect(200);
  expect(Agent.countDocuments).toHaveBeenCalledWith({ userId });
  expect(ToolDefinition.countDocuments).toHaveBeenCalledWith({ userId });
  expect(Execution.aggregate.mock.calls[0][0][0]).toEqual({ $match: { userId } });
  expect(Execution.aggregate.mock.calls[1][0][0].$match.userId).toEqual(userId);
  expect(Execution.find).toHaveBeenCalledWith({ userId });
  expect(RegressionRun.find).toHaveBeenCalledWith({ userId });
  expect(data).toMatchObject({
    agents: 7,
    tools: 3 + toolCatalog.length,
    executions: 132,
    succeeded: 120,
    failed: 10,
    passedAssessments: 5,
    failedAssessments: 2,
    recentExecutions: [],
    recentRegressions: [],
  });
  expect(data.activity).toHaveLength(7);
  expect(data.activity.map((day) => day.runs)).toEqual([0, 0, 0, 0, 0, 0, 4]);
});
