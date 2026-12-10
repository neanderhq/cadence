import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { startAuthEmulator } from './test-native-auth.mjs';

const require = createRequire(import.meta.url);
const origin = new URL(process.env.CADENCE_APP_URL);
assert.equal(origin.protocol, 'http:');
assert.ok(['127.0.0.1', 'localhost'].includes(origin.hostname));
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');

const fixture = await startAuthEmulator();
try {
  console.log('Local email verification links are written to ' + fixture.logPath);
  const child = spawn(process.execPath, [
    require.resolve('next/dist/bin/next'), 'dev', '--hostname', origin.hostname, '--port', origin.port || '80',
  ], { stdio: 'inherit', env: { ...process.env, ...fixture.environment } });
  const stop = () => child.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const [code] = await once(child, 'exit');
    if (code) process.exitCode = code;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
} finally {
  await fixture.close();
}
