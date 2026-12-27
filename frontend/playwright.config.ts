import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

/** Учебный пароль берётся оттуда же, откуда его берёт сервер. */
function demoPassword(): string {
  if (process.env.DEMO_PASSWORD) return process.env.DEMO_PASSWORD;
  for (const file of ['../.env', '../.env.example']) {
    const found = existsSync(file) ? /^DEMO_PASSWORD=(.+)$/m.exec(readFileSync(file, 'utf8')) : null;
    if (found) return found[1].trim();
  }
  throw new Error('Задайте DEMO_PASSWORD: это пароль учебных входов.');
}
process.env.DEMO_PASSWORD = demoPassword();

/** Нужен запущенный сервер (docker compose up). Проверки создают новые планы и чужие не меняют. */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  // Новая версия графа меняла бы вопросы соседних проверок, а очередь у сервера общая.
  workers: 3,
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_URL ?? 'http://127.0.0.1:5173',
    // Установленный Chrome: отдельный браузер скачивать не нужно.
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    // Экран, на котором показывают защиту (ТЗ, раздел 20).
    viewport: { width: 1366, height: 768 },
    locale: 'ru-RU',
    trace: 'retain-on-failure',
  },
  webServer: process.env.E2E_URL ? undefined : {
    command: 'pnpm dev',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
  },
});
