import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    launchOptions: {
      executablePath: existsSync('/usr/bin/chromium')
        ? '/usr/bin/chromium'
        : undefined,
      args: ['--no-sandbox'],
    },
  },
  projects: [
    {
      name: 'mobile',
      testIgnore: [
        '**/checkout.spec.ts',
        '**/admin.spec.ts',
        '**/saby.spec.ts',
        '**/v22.spec.ts',
      ],
      use: {
        viewport: { width: 393, height: 852 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      testIgnore: [
        '**/checkout.spec.ts',
        '**/admin.spec.ts',
        '**/saby.spec.ts',
        '**/v22.spec.ts',
      ],
      use: { viewport: { width: 1440, height: 1000 } },
    },
    {
      name: 'telegram',
      testMatch: [
        '**/checkout.spec.ts',
        '**/admin.spec.ts',
        '**/saby.spec.ts',
        '**/v22.spec.ts',
      ],
      use: {
        baseURL: 'http://127.0.0.1:5174',
        viewport: { width: 393, height: 852 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: 'node --import tsx tests/start-api.ts',
      url: 'http://127.0.0.1:3333/api/health',
      env: { PORT: '3333' },
    },
    {
      command: 'node --import tsx tests/start-api.ts',
      url: 'http://127.0.0.1:3334/api/health',
      env: { PORT: '3334' },
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://127.0.0.1:5173',
      env: { API_PROXY: 'http://127.0.0.1:3333', VITE_CATALOG_MODE: 'demo' },
    },
    {
      command: 'npm run dev -- --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      env: { API_PROXY: 'http://127.0.0.1:3334', VITE_CATALOG_MODE: 'demo' },
    },
  ],
});
