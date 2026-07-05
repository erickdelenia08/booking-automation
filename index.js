import 'dotenv/config';
import { runBot } from './core/orchestrator.js';

try {
  await runBot();
} catch (error) {
  console.error('Fatal bot error:', error?.message || error);
}
