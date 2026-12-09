import { app } from './app.js';
import { config } from './config.js';
import { connectMongoDB } from './services/mongodb.js';

try {
  if (config.MONGODB_URI) {
    await connectMongoDB();
  }
  app.listen(config.PORT, () => console.log(`AgentLens API listening on port ${config.PORT}`));
} catch (error) {
  console.error('Could not connect to MongoDB:', error.name);
  process.exitCode = 1;
}
