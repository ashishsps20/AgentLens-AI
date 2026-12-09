import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { getGeminiClient } from '../src/services/gemini.js';
import { connectMongoDB } from '../src/services/mongodb.js';

async function check(name, configured, action) {
  if (!configured) {
    console.error(`${name}: missing environment configuration`);
    process.exitCode = 1;
    return;
  }

  try {
    await action();
    console.log(`${name}: OK`);
  } catch (error) {
    const status = error?.status;
    const code = error?.cause?.code ?? error?.code;
    const details = [];
    if (Number.isInteger(status)) details.push(`HTTP ${status}`);
    if (Number.isInteger(code) || (typeof code === 'string' && /^(E[A-Z]+|UND_ERR_[A-Z_]+)$/.test(code))) {
      details.push(`code ${code}`);
    }
    const errorType = /^[A-Za-z]*Error$/.test(error?.name) ? error.name : 'Error';
    console.error(`${name}: failed (${[errorType, ...details].join(', ')})`);
    process.exitCode = 1;
  }
}

await Promise.all([
  check('MongoDB', config.MONGODB_URI, async () => {
    try {
      const connection = await connectMongoDB();
      await connection.db.command({ ping: 1 });
    } finally {
      await mongoose.disconnect();
    }
  }),
  check('Gemini', config.GEMINI_API_KEY, async () => {
    const response = await getGeminiClient().models.generateContent({
      model: config.GEMINI_MODEL,
      contents: 'Reply with OK.',
      config: { maxOutputTokens: 64 },
    });
    if (!response.text?.trim()) throw new Error('Gemini returned no text');
  }),
]);
