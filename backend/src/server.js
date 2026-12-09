import mongoose from 'mongoose';
import { app } from './app.js';
import { config } from './config.js';
import * as models from './models/index.js';
import { connectMongoDB } from './services/mongodb.js';

try {
  if (config.MONGODB_URI) {
    await connectMongoDB();
    await Promise.all(Object.values(models).map((model) => model.init()));
    // The per-user index is ready before retiring the original workspace-wide index.
    const indexes = await models.ToolDefinition.collection.indexes();
    if (indexes.some(index => index.name === 'name_1' && index.unique &&
      Object.keys(index.key).length === 1 && index.key.name === 1)) {
      await models.ToolDefinition.collection.dropIndex('name_1').catch(error => {
        if (error.code !== 27) throw error; // Another instance already dropped it.
      });
    }
  }
  app.listen(config.PORT, () => console.log(`AgentLens API listening on port http://localhost:${config.PORT}`));
} catch (error) {
  console.error('Could not initialize MongoDB:', error.name);
  process.exitCode = 1;
  await mongoose.disconnect();
}
