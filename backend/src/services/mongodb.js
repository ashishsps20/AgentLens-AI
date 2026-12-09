import mongoose from 'mongoose';
import { config } from '../config.js';

export async function connectMongoDB() {
  if (!config.MONGODB_URI) throw new Error('MONGODB_URI is missing');
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  return mongoose.connection;
}
