// Official Firebase Auth emulator, scoped to this disposable test run.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp as adminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { initializeApp, deleteApp } from '@firebase/app';
import { applyActionCode, getAuth, connectAuthEmulator, createUserWithEmailAndPassword, sendEmailVerification, signInWithEmailAndPassword, signOut } from '@firebase/auth';

const require = createRequire(import.meta.url);
async function unusedPort() {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}

export async function startAuthEmulator() {
  const directory = await mkdtemp(join(tmpdir(), 'cadence-auth-'));
  const ports = await Promise.all([unusedPort(), unusedPort(), unusedPort()]);
  const projectId = 'demo-cadence-' + randomUUID().slice(0, 8);
  const configFile = join(directory, 'firebase.json');
  await writeFile(configFile, JSON.stringify({ emulators: {
    auth: { host: '127.0.0.1', port: ports[0] }, hub: { host: '127.0.0.1', port: ports[1] },
    logging: { host: '127.0.0.1', port: ports[2] }, ui: { enabled: false }, singleProjectMode: true,
  } }));
  const logPath = join(directory, 'emulator.log');
  const log = await open(logPath, 'wx+', 0o600);
  const child = spawn(process.execPath, [require.resolve('firebase-tools/lib/bin/firebase.js'), 'emulators:start', '--only', 'auth', '--project', projectId, '--config', configFile], {
    cwd: directory, env: { ...process.env, CI: 'true', FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true' }, stdio: ['ignore', log.fd, log.fd],
  });
  const origin = 'http://127.0.0.1:' + ports[0];
  const closeProcess = async () => {
    if (child.exitCode === null) { child.kill('SIGINT'); await once(child, 'exit'); }
    await log.close(); await rm(directory, { recursive: true, force: true });
  };
  try {
    let ready = false;
    for (let index = 0; index < 120; index++) {
      if (child.exitCode !== null) {
        const { size } = await log.stat();
        const tail = Buffer.alloc(Math.min(size, 2500));
        const { bytesRead } = await log.read(tail, 0, tail.length, size - tail.length);
        throw new Error('Firebase Auth emulator exited: ' + tail.toString('utf8', 0, bytesRead));
      }
      try { if ((await fetch(origin + '/emulator/v1/projects/' + projectId + '/config')).ok) { ready = true; break; } } catch {}
      await delay(250);
    }
    assert.ok(ready, 'Official Firebase Auth emulator must be available; no fake fallback');
    const prior = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:' + ports[0];
    const app = adminApp({ projectId }, projectId);
    const tenant = await adminAuth(app).tenantManager().createTenant({ displayName: 'Cadence isolated verification', emailSignInConfig: { enabled: true, passwordRequired: true } });
    const environment = { NEANDER_AUTH_PROJECT_ID: projectId, NEANDER_AUTH_TENANT_ID: tenant.tenantId,
      NEANDER_AUTH_API_KEY: 'cadence-emulator-api-key', NEANDER_AUTH_DOMAIN: projectId + '.firebaseapp.com',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:' + ports[0], CADENCE_TEST_AUTH_EMULATOR_URL: origin,
    };
    return { logPath, environment, runtimeEnvironment: { ...environment,
      FIREBASE_AUTH_EMULATOR_HOST: (process.platform === 'darwin' ? 'host.docker.internal' : '127.0.0.1') + ':' + ports[0],
    }, auth: adminAuth(app).tenantManager().authForTenant(tenant.tenantId),
    async close() {
      await deleteAdminApp(app);
      if (prior === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST; else process.env.FIREBASE_AUTH_EMULATOR_HOST = prior;
      await closeProcess();
    } };
  } catch (error) { await closeProcess(); throw error; }
}

export async function redeemEmulatorVerification(auth, config, email) {
  assert.equal(new URL(config.emulatorUrl).hostname, '127.0.0.1');
  const response = await fetch(config.emulatorUrl + '/emulator/v1/projects/' + config.projectId + '/tenants/' + config.tenantId + '/oobCodes');
  assert.equal(response.status, 200);
  const { oobCodes } = await response.json();
  const verification = oobCodes.find(code => code.email === email && code.requestType === 'VERIFY_EMAIL');
  assert.ok(verification, 'The native Auth emulator produced a verification email action');
  await applyActionCode(auth, verification.oobCode);
}

export async function nativeIdToken(context, origin, credentials, create = false) {
  const response = await context.get(origin + '/api/auth/managed');
  assert.equal(response.status(), 200, await response.text());
  const config = await response.json();
  assert.ok(config.emulatorUrl && new URL(config.emulatorUrl).hostname === '127.0.0.1', 'Fixture login is limited to an official local emulator');
  const app = initializeApp(config, randomUUID());
  try {
    const auth = getAuth(app); auth.tenantId = config.tenantId;
    connectAuthEmulator(auth, config.emulatorUrl, { disableWarnings: true });
    if (create) {
      const { user } = await createUserWithEmailAndPassword(auth, credentials.email, credentials.password);
      await sendEmailVerification(user);
      await redeemEmulatorVerification(auth, config, credentials.email);
    }
    const signed = await signInWithEmailAndPassword(auth, credentials.email, credentials.password);
    const token = await signed.user.getIdToken();
    await signOut(auth);
    return token;
  } finally { await deleteApp(app); }
}

export async function nativeLogin(context, origin, credentials, create = false) {
  const idToken = await nativeIdToken(context, origin, credentials, create);
  const result = await context.post(origin + '/api/auth/managed', { headers: { origin }, data: { idToken, name: credentials.name } });
  assert.equal(result.status(), 200, await result.text());
  return result.json();
}
