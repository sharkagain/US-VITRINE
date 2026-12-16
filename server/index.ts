import { createApp } from './app';
import { demoProducts } from '../src/catalog';
const { app, store, saby } = createApp({
  sabyCredentialFile: process.env.SABY_CREDENTIAL_FILE || undefined,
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
  braveImageSearchKey: process.env.BRAVE_IMAGE_SEARCH_KEY || undefined,
  serperApiKey: process.env.SERPER_API_KEY || undefined,
  photoSearchProvider: process.env.PHOTO_SEARCH_PROVIDER || undefined,
  photoImportHosts: process.env.PHOTO_IMPORT_HOSTS || undefined,
  photoAutoImport: process.env.PHOTO_AUTO_IMPORT === '1',
  photoSpinImport: process.env.PHOTO_SPIN_IMPORT === '1',
  adminIllustrations: process.env.ASTRA_ADMIN_ILLUSTRATIONS === '1',
  buyerIllustrations: process.env.ASTRA_BUYER_ILLUSTRATIONS === '1',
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
saby.start();
const cleanup = setInterval(() => store.purgeSnapshots(), 3600000);
cleanup.unref();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () =>
    server.close(async () => {
      await saby.stop();
      clearInterval(cleanup);
      store.close();
      process.exit(0);
    }),
  );
