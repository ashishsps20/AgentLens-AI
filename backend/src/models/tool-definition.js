import { model, Schema } from 'mongoose';
import { toolNames } from '../tools/catalog.js';
import { registerToolSchema } from '../tools/definition.js';

const toolDefinitionSchema = new Schema({
  name: {
    type: String, required: true, trim: true, immutable: true,
    validate: { validator: (name) => !toolNames.includes(name), message: 'Tool name is reserved for a built-in tool.' },
  },
  description: { type: String, required: true, trim: true, immutable: true },
  type: { type: String, required: true, enum: ['http', 'mock'], immutable: true },
  parameterSchema: { type: Schema.Types.Mixed, required: true, immutable: true },
  httpConfig: { type: Schema.Types.Mixed, immutable: true },
  mockResponse: { type: Schema.Types.Mixed, immutable: true },
  version: { type: Number, min: 1, validate: Number.isSafeInteger, required: true, default: 1, immutable: true },
}, { timestamps: true, minimize: false });

toolDefinitionSchema.index({ name: 1 }, { unique: true });

toolDefinitionSchema.pre('validate', function () {
  const { name, description, type, parameterSchema, httpConfig, mockResponse } = this;
  const definition = { name, description, type, parameterSchema };
  if (httpConfig !== undefined) definition.httpConfig = httpConfig;
  if (mockResponse !== undefined) definition.mockResponse = mockResponse;
  const result = registerToolSchema.safeParse(definition);
  if (!result.success) {
    for (const issue of result.error.issues) this.invalidate(issue.path.join('.') || 'type', issue.message);
    return;
  }
  if (this.isNew) this.set(result.data);
});

export const ToolDefinition = model('ToolDefinition', toolDefinitionSchema);
