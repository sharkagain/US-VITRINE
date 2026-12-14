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
      testIgnore: '**/checkout.spec.ts',
      use: {
        viewport: { width: 393, height: 852 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'desktop',
      testIgnore: '**/checkout.spec.ts',
      use: { viewport: { width: 1440, height: 1000 } },
    },
    {
      name: 'telegram',
      testMatch: '**/checkout.spec.ts',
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
      command: 'npm run dev -- --port 5173 --strictPort',
      url: 'http://127.0.0.1:5173',
      env: { VITE_TELEGRAM_MANAGER: '' },
    },
    {
      command: 'npm run dev -- --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      env: { VITE_TELEGRAM_MANAGER: 'vitrina_test_manager' },
    },
  ],
});
