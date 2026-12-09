import { model, Schema } from 'mongoose';
import { reference } from './embedded.js';

const promptVersionSchema = new Schema({
  agentId: { ...reference('Agent'), immutable: true },
  version: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  systemPrompt: {
    type: String, required: true, maxlength: 30_000, immutable: true,
    validate: { validator: (prompt) => prompt.trim().length > 0, message: 'Provide a nonblank system prompt.' },
  },
  changeNote: { type: String, trim: true, maxlength: 2000, default: '', immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

promptVersionSchema.index({ agentId: 1, version: 1 }, { unique: true });

function rejectEdit() {
  throw new Error('Prompt versions are immutable. Create a new version.');
}

promptVersionSchema.pre('save', function () {
  if (!this.isNew) rejectEdit();
});

promptVersionSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'],
  rejectEdit,
);

promptVersionSchema.pre('bulkWrite', function (operations) {
  if (operations.some(({ updateOne, updateMany, replaceOne }) => updateOne || updateMany || replaceOne)) {
    rejectEdit();
  }
});

export const PromptVersion = model('PromptVersion', promptVersionSchema);
