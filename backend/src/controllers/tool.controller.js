import * as tools from '../services/tool.service.js';

export async function listTools(_req, res) {
  res.json({ data: await tools.listToolMetadata(res.locals.userId) });
}

export async function getTool(_req, res) {
  res.json({ data: await tools.getToolMetadata(res.locals.userId, res.locals.input.params.toolName) });
}

export async function registerTool(_req, res) {
  res.status(201).json({ data: await tools.registerTool(res.locals.userId, res.locals.input.body) });
}
