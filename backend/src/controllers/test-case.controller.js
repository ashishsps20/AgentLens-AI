import { cancelOnDisconnect } from '../middleware/execution-request.js';
import * as tests from '../services/test-case.service.js';
import { runTestCase as executeTestCase } from '../services/test-execution.service.js';

export async function createTestCase(_req, res) {
  const { params, body } = res.locals.input;
  const data = await tests.createTestCase(params.agentId, body);
  res.status(201).json({ data });
}

export async function listTestCases(_req, res) {
  const { params, query } = res.locals.input;
  res.json(await tests.listTestCases(params.agentId, query));
}

export async function getTestCase(_req, res) {
  const { agentId, testCaseId } = res.locals.input.params;
  const data = await tests.getTestCase(agentId, testCaseId);
  res.json({ data });
}

export async function updateTestCase(_req, res) {
  const { params, body } = res.locals.input;
  const data = await tests.updateTestCase(params.agentId, params.testCaseId, body);
  res.json({ data });
}

export async function runTestCase(_req, res) {
  const { params, body } = res.locals.input;
  const { signal, dispose } = cancelOnDisconnect(res);
  try {
    const data = await executeTestCase({ ...params, promptVersionId: body.promptVersionId, signal });
    if (!res.destroyed) {
      res.status(201).location(`/api/agents/${params.agentId}/executions/${data.executionId}`).json({ data });
    }
  } finally {
    dispose();
  }
}
