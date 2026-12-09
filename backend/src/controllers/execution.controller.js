import { cancelOnDisconnect } from '../middleware/execution-request.js';
import * as executions from '../services/execution.service.js';

export async function createExecution(_req, res) {
  const { params, body } = res.locals.input;
  const { signal, dispose } = cancelOnDisconnect(res);
  try {
    const data = await executions.createExecution({
      ...body, userId: res.locals.userId, agentId: params.agentId, source: 'playground', signal,
    });
    if (!res.destroyed) res.status(201).location(`/api/agents/${params.agentId}/executions/${data.id}`).json({ data });
  } finally {
    dispose();
  }
}

export async function listExecutions(_req, res) {
  const { params, query } = res.locals.input;
  res.json(await executions.listExecutions(res.locals.userId, params.agentId, query));
}

export async function getExecution(_req, res) {
  const { agentId, executionId } = res.locals.input.params;
  const data = await executions.getExecution(res.locals.userId, agentId, executionId);
  res.json({ data });
}
