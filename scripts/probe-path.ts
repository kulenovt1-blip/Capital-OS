/**
 * Проба экрана «Пройденный путь» (bun scripts/probe-path.ts): что реально видно на телефоне.
 * Нужен запущенный сервер: PORT=5199 bun scripts/dev-server.ts &
 */
// @ts-nocheck — служебный скрипт для Bun
import { chromium } from 'playwright';
import { serializeState } from '../engine/index';
import { BASE, TODAY, STATES, put, todayOf } from './ui-states';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.on('console', (m) => m.type() === 'error' && console.log('  [console]', m.text()));
page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
const stateName = process.argv[2] ?? 'configured';
const day = todayOf(stateName);
await page.goto(`${BASE}/?today=${day}`);
await put(page, serializeState(STATES[stateName]!(), day));
for (const hash of ['#/position', '#/path', '#/path~path-month/2026-09-30']) {
  await page.goto(`${BASE}/?today=${day}${hash}`);
  await page.reload();
  await page.waitForTimeout(900);
  const text = await page.evaluate(() => document.body.innerText);
  console.log(`\n=========== ${hash} ===========\n${text}`);
}
await browser.close();
