import { model, Schema } from 'mongoose';
import { toolList } from './embedded.js';

const agentSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  allowedTools: toolList,
}, { timestamps: true });

export const Agent = model('Agent', agentSchema);
