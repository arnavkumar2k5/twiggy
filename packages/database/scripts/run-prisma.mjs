import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const workspaceRoot = resolve(__dirname, '../../..');
const packageRoot = resolve(__dirname, '..');

// Load monorepo root .env without overriding already-exported environment variables.
const rootEnvPath = resolve(workspaceRoot, '.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

// Resolve Prisma's CLI entrypoint from this package's dependencies (cross-platform).
const require = createRequire(import.meta.url);
const prismaEntrypoint = require.resolve('prisma/build/index.js');

const args = process.argv.slice(2);
const child = spawn(process.execPath, [prismaEntrypoint, ...args], {
  cwd: packageRoot,
  env: process.env,
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

child.on('error', (error) => {
  console.error('Failed to invoke Prisma CLI:', error);
  process.exit(1);
});
