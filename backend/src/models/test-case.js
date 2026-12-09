import { model, Schema } from 'mongoose';
import { assertionList, reference } from './embedded.js';

const testCaseSchema = new Schema({
  agentId: reference('Agent'),
  name: { type: String, required: true, trim: true, maxlength: 120 },
  input: { type: String, required: true, trim: true, maxlength: 30_000 },
  assertions: assertionList,
}, { timestamps: true });

testCaseSchema.index({ agentId: 1, createdAt: -1 });

export const TestCase = model('TestCase', testCaseSchema);
