import { model, Schema } from 'mongoose';
import { reference } from './embedded.js';
import { protectDefinition } from './immutable.js';

const promptVersionSchema = new Schema({
  userId: { ...reference('User'), immutable: true },
  agentId: { ...reference('Agent'), immutable: true },
  version: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  systemPrompt: {
    type: String, required: true, maxlength: 30_000, immutable: true,
    validate: { validator: (prompt) => prompt.trim().length > 0, message: 'Provide a nonblank system prompt.' },
  },
  changeNote: { type: String, trim: true, maxlength: 2000, default: '', immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

promptVersionSchema.index({ agentId: 1, version: 1 }, { unique: true });

protectDefinition(promptVersionSchema, 'Prompt versions are immutable. Create a new version.');

export const PromptVersion = model('PromptVersion', promptVersionSchema);
