import { cancelOnDisconnect } from '../middleware/execution-request.js';
import * as regressions from '../services/regression.service.js';

export async function createRegression(_req, res) {
  const { params, body } = res.locals.input;
  const { signal, dispose } = cancelOnDisconnect(res);
  try {
    const data = await regressions.createRegression({ agentId: params.agentId, ...body, signal });
    if (!res.destroyed) res.status(201).location(`/api/agents/${params.agentId}/regressions/${data._id}`).json({ data });
  } finally {
    dispose();
  }
}

export async function listRegressions(_req, res) {
  const { params, query } = res.locals.input;
  res.json(await regressions.listRegressions(params.agentId, query));
}

export async function getRegression(_req, res) {
  const { agentId, regressionId } = res.locals.input.params;
  res.json({ data: await regressions.getRegression(agentId, regressionId) });
}
