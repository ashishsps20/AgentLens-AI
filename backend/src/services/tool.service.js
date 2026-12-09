import { config } from '../config.js';
import { ApiError } from '../middleware/error-handler.js';
import { ToolDefinition } from '../models/tool-definition.js';
import { getBuiltinTool, listTools, resolveTool } from '../tools/registry.js';

function publicMetadata({ name, description, type, parameterSchema, version }) {
  return { name, description, type, parameters: parameterSchema, version };
}

export async function listToolMetadata() {
  return (await listTools()).map(publicMetadata);
}

export async function getToolMetadata(name) {
  const definition = await resolveTool(name);
  if (!definition) throw new ApiError(404, 'TOOL_NOT_FOUND', 'Tool not found.');
  return publicMetadata(definition);
}

export async function registerTool(definition) {
  if (getBuiltinTool(definition.name)) {
    throw new ApiError(409, 'TOOL_NAME_CONFLICT', 'Tool name is reserved for a built-in tool.');
  }
  if (definition.type === 'http' && !config.HTTP_TOOL_ALLOWED_ENDPOINTS.includes(definition.httpConfig.endpoint)) {
    throw new ApiError(400, 'ENDPOINT_NOT_ALLOWED', 'HTTP endpoint is not approved.');
  }
  try {
    return publicMetadata(await ToolDefinition.create(definition));
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.name === 1) {
      throw new ApiError(409, 'TOOL_NAME_CONFLICT', 'A tool with this name already exists.');
    }
    throw error;
  }
}
