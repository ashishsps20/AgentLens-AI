import { GoogleGenAI } from '@google/genai';
import { config } from '../config.js';

let client;

export function getGeminiClient() {
  if (!config.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is missing');
  client ??= new GoogleGenAI({
    apiKey: config.GEMINI_API_KEY,
    vertexai: false,
    httpOptions: { timeout: 15_000 },
  });
  return client;
}
