import mongoose from 'mongoose';
import { app } from './app.js';
import { config } from './config.js';
import * as models from './models/index.js';
import { connectMongoDB } from './services/mongodb.js';

try {
  if (config.MONGODB_URI) {
    await connectMongoDB();
    await Promise.all(Object.values(models).map((model) => model.init()));
  }
  app.listen(config.PORT, () => console.log(`AgentLens API listening on port ${config.PORT}`));
} catch (error) {
  console.error('Could not initialize MongoDB:', error.name);
  process.exitCode = 1;
  await mongoose.disconnect();
}
