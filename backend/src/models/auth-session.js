import { model, Schema } from 'mongoose';
import { reference } from './embedded.js';

const sessionSchema = new Schema({
  userId: { ...reference('User'), immutable: true },
  refreshHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, immutable: true },
}, { timestamps: true });

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthSession = model('AuthSession', sessionSchema);
