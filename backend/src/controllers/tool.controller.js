import * as tools from '../services/tool.service.js';

export async function listTools(_req, res) {
  res.json({ data: await tools.listToolMetadata() });
}

export async function getTool(_req, res) {
  res.json({ data: await tools.getToolMetadata(res.locals.input.params.toolName) });
}

export async function registerTool(_req, res) {
  res.status(201).json({ data: await tools.registerTool(res.locals.input.body) });
}
