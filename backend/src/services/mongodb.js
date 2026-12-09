import mongoose from 'mongoose';
import { config } from '../config.js';

export async function connectMongoDB({ dbName } = {}) {
  if (!config.MONGODB_URI) throw new Error('MONGODB_URI is missing');
  await mongoose.connect(config.MONGODB_URI, { dbName, serverSelectionTimeoutMS: 10_000, socketTimeoutMS: 10_000 });
  return mongoose.connection;
}
