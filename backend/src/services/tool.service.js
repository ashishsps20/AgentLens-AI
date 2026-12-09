import { config, serverCredentials } from '../config.js';
import { inspectTracePayload } from '../execution/trace.js';
import { isApprovedHttpEndpoint } from '../tools/http-executor.js';
import { ApiError } from '../middleware/error-handler.js';
import { ToolDefinition } from '../models/tool-definition.js';
import { getBuiltinTool, listTools, resolveTool } from '../tools/registry.js';

function publicMetadata({ name, description, type, parameterSchema, version, httpConfig, fallbackResponse }) {
  return { name, description, type, parameters: parameterSchema, version,
    ...(type === 'http' ? {
      endpointApproved: isApprovedHttpEndpoint(httpConfig, config.HTTP_TOOL_ALLOWED_ENDPOINTS),
      hasFallback: fallbackResponse !== undefined,
    } : {}),
  };
}

export async function listToolMetadata(userId) {
  return (await listTools(userId)).map(publicMetadata);
}

export async function getToolMetadata(userId, name) {
  const definition = await resolveTool(userId, name);
  if (!definition) throw new ApiError(404, 'TOOL_NOT_FOUND', 'Tool not found.');
  return publicMetadata(definition);
}

export async function registerTool(userId, definition) {
  if (getBuiltinTool(definition.name)) {
    throw new ApiError(409, 'TOOL_NAME_CONFLICT', 'Tool name is reserved for a built-in tool.');
  }
  if (definition.type === 'http' && !isApprovedHttpEndpoint(definition.httpConfig, config.HTTP_TOOL_ALLOWED_ENDPOINTS)) {
    throw new ApiError(400, 'ENDPOINT_NOT_ALLOWED', 'HTTP endpoint is not approved.');
  }
  if (definition.fallbackResponse !== undefined) {
    const payload = inspectTracePayload(definition.fallbackResponse, serverCredentials());
    if (payload.omitted || Buffer.byteLength(payload.encoded) > config.TOOL_MAX_RESULT_BYTES) {
      throw new ApiError(400, 'INVALID_FALLBACK_RESPONSE', 'Fallback data is sensitive or exceeds the tool response limit.');
    }
  }
  try {
    return publicMetadata(await ToolDefinition.create({ ...definition, userId }));
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.name === 1) {
      throw new ApiError(409, 'TOOL_NAME_CONFLICT', 'A tool with this name already exists.');
    }
    throw error;
  }
}
