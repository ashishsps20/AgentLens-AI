import * as executions from '../services/execution.service.js';

export async function createExecution(_req, res) {
  const { params, body } = res.locals.input;
  const cancellation = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) cancellation.abort();
  };
  res.once('close', onClose);
  try {
    const data = await executions.createExecution({
      ...body, agentId: params.agentId, source: 'playground', signal: cancellation.signal,
    });
    if (!res.destroyed) res.status(201).location(`/api/agents/${params.agentId}/executions/${data.id}`).json({ data });
  } finally {
    res.off('close', onClose);
  }
}

export async function listExecutions(_req, res) {
  const { params, query } = res.locals.input;
  res.json(await executions.listExecutions(params.agentId, query));
}

export async function getExecution(_req, res) {
  const { agentId, executionId } = res.locals.input.params;
  const data = await executions.getExecution(agentId, executionId);
  res.json({ data });
}
