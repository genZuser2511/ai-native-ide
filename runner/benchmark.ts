import { supabase } from './db.js';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { generateText } from 'ai';
import dotenv from 'dotenv';
dotenv.config();

const openrouter = createOpenRouter({
  apiKey: process.env.OPENROUTER_BOT1
});

const MODELS = [
  'anthropic/claude-3.5-sonnet',
  'openai/gpt-4o',
  'google/gemini-pro-1.5',
  'qwen/qwen-2.5-coder-32b-instruct'
];

const TASKS = [
  "Build a REST endpoint for user login",
  "Write a function that parses a CSV string into an array of objects"
];

async function runBenchmark() {
  console.log("🚀 Starting Model Benchmark Suite...\n");
  
  for (const task of TASKS) {
    console.log(`\n=== TASK: ${task} ===`);
    for (const modelId of MODELS) {
      console.log(`\nEvaluating Model: ${modelId}`);
      const startTime = Date.now();
      try {
        const result = await generateText({
          model: openrouter(modelId),
          messages: [{ role: 'user', content: task }],
          maxSteps: 1
        });
        const duration = ((Date.now() - startTime) / 1000).toFixed(2);
        
        console.log(`✅ Success in ${duration}s`);
        console.log(`   Input Tokens: ${result.usage?.promptTokens || 0}`);
        console.log(`   Output Tokens: ${result.usage?.completionTokens || 0}`);
        console.log(`   Output Snippet: ${result.text.substring(0, 50).replace(/\n/g, ' ')}...`);
      } catch (err) {
        const duration = ((Date.now() - startTime) / 1000).toFixed(2);
        console.log(`❌ Failed in ${duration}s: ${err.message}`);
      }
    }
  }
  console.log("\n✅ Benchmark Suite Completed.");
}

runBenchmark();
