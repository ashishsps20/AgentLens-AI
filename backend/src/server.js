import mongoose from 'mongoose';
import { app } from './app.js';
import { config } from './config.js';

try {
  if (config.MONGODB_URI) {
    await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  }
  app.listen(config.PORT, () => console.log(`AgentLens API listening on port ${config.PORT}`));
} catch (error) {
  console.error('Could not connect to MongoDB:', error.name);
  process.exitCode = 1;
}
