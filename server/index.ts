import { createApp } from './app';
import { demoProducts } from '../src/catalog';
const { app, store } = createApp({
  dataDir: process.env.DATA_DIR ?? 'data',
  botToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  adminIds: (process.env.ADMIN_TELEGRAM_IDS ?? '')
    .split(',')
    .filter(Boolean)
    .map(Number)
    .filter(Number.isSafeInteger),
  publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:3000',
  manager:
    process.env.TELEGRAM_MANAGER?.trim().replace(/^@/, '') || 'usmanagerus',
  botUsername: process.env.TELEGRAM_BOT_USERNAME || undefined,
  aiServiceUrl: process.env.AI_SERVICE_URL || undefined,
  aiUsageMode:
    process.env.AI_USAGE_MODE === 'internal-test' ? 'internal-test' : undefined,
  allowDemo: process.env.ALLOW_DEMO === '1',
  production: process.env.NODE_ENV === 'production',
  seed: process.env.SEED_DEMO === '1' ? demoProducts : undefined,
});
const server = app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () =>
  console.log('ВИТРИНА US API ready'),
);
const cleanup = setInterval(() => store.purgeSnapshots(), 3600000);
cleanup.unref();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () =>
    server.close(() => {
      clearInterval(cleanup);
      store.close();
      process.exit(0);
    }),
  );
