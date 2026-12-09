import { model, Schema } from 'mongoose';
import { reference, toolList } from './embedded.js';

const agentSchema = new Schema({
  userId: { ...reference('User'), immutable: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  allowedTools: toolList,
}, { timestamps: true });

agentSchema.index({ userId: 1, _id: -1 });

export const Agent = model('Agent', agentSchema);
