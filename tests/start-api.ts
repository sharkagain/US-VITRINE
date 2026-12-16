import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../server/app';
import { demoProducts } from '../src/catalog';
import { testBotToken } from './telegram-fixture';
const port = Number(process.env.PORT),
  dataDir = mkdtempSync(path.join(os.tmpdir(), 'vitrina-e2e-'));
const { app, store } = createApp({
  dataDir,
  botToken: testBotToken,
  adminIds: [1001],
  publicUrl: `http://127.0.0.1:${port === 3333 ? 5173 : 5174}`,
  manager: port === 3334 ? 'vitrina_test_manager' : '',
  aiServiceUrl: process.env.AI_SERVICE_URL || undefined,
  aiUsageMode:
    process.env.AI_USAGE_MODE === 'internal-test' ? 'internal-test' : undefined,
  allowDemo: true,
  production: false,
  // Playwright workers share loopback IP; retain a finite limit without shared-IP false failures.
  apiRequestLimit: 5000,
  telegramAuthRequestLimit: 200,
  seed: demoProducts,
});
const server = app.listen(port, '127.0.0.1');
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () =>
    server.close(() => {
      store.close();
      rmSync(dataDir, { recursive: true, force: true });
      process.exit(0);
    }),
  );
