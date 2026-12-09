import { ToolDefinition } from '../models/tool-definition.js';
import { toolCatalog } from './catalog.js';

const builtins = new Map(toolCatalog.map(({ name, description, parameters }) => [
  name, { name, description, type: 'builtin', parameterSchema: parameters, version: 1 },
]));

function customDefinition({ name, description, type, parameterSchema, version, httpConfig, mockResponse, fallbackResponse }) {
  return {
    name, description, type, parameterSchema, version,
    ...(type === 'http'
      ? { httpConfig, ...(fallbackResponse === undefined ? {} : { fallbackResponse }) }
      : { mockResponse }),
  };
}

export function getBuiltinTool(name) {
  return builtins.get(name);
}

export async function resolveTool(userId, name) {
  const builtin = getBuiltinTool(name);
  if (builtin) return builtin;
  const stored = await ToolDefinition.findOne({ userId, name }).lean();
  return stored ? customDefinition(stored) : null;
}

export async function listTools(userId) {
  const custom = await ToolDefinition.find({ userId }).sort({ name: 1 }).lean();
  return [...builtins.values(), ...custom.filter(({ name }) => !builtins.has(name)).map(customDefinition)];
}

export async function toolExists(userId, name) {
  return builtins.has(name) || Boolean(await ToolDefinition.exists({ userId, name }));
}

export async function findUnknownTools(userId, names) {
  const customNames = names.filter((name) => !builtins.has(name));
  if (!customNames.length) return [];
  const storedNames = await ToolDefinition.distinct('name', { userId, name: { $in: customNames } });
  const found = new Set(storedNames);
  return customNames.filter((name) => !found.has(name));
}
