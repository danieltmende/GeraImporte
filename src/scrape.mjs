#!/usr/bin/env node
import { parseArgs } from './config.mjs';
import { runImport } from './runner.mjs';

function onLog({ time, level, message }) {
  const prefix = level === 'error' ? '✗' : level === 'success' ? '✓' : level === 'skip' ? '↷' : '•';
  console.log(`[${time}] ${prefix} ${message}`);
}

const args = parseArgs(process.argv.slice(2));

runImport({
  onLog,
  resume: args.resume,
  limit: args.limit,
  dryRun: args.dryRun,
}).catch((error) => {
  console.error('Falha fatal:', error instanceof Error ? error.message : error);
  process.exit(1);
});
