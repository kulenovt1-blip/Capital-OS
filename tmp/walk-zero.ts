import { chromium } from 'playwright';
import { serializeState } from '../engine/index';
import { BASE, STATES, TODAY, put } from '../scripts/ui-states';
const SCREENS: [string, string][] = [
  ['обзор', '#/overview'], ['как посчитано', '#/overview~explain/overview'], ['положение', '#/position'],
  ['цели', '#/goals'], ['доходы', '#/incomes'], ['прогноз', '#/forecast'], ['раскладка', '#/baskets'],
  ['данные', '#/data'], ['долги', '#/debts'], ['счета', '#/accounts'], ['настройка', '#/setup'],
  ['путь', '#/path'], ['вручную', '#/manual'], ['ещё', '#/more'], ['три вопроса', '#/start'], ['пришли деньги', '#/arrived'],
];
const b = await chromium.launch();
for (const name of ['manual-empty', 'manual'] as const) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?today=${TODAY}`);
  await put(page, serializeState(STATES[name]!(), TODAY as never));
  console.log(`\n████ ${name}`);
  for (const [label, hash] of SCREENS) {
    await page.goto(`${BASE}/?today=${TODAY}${hash}`);
    await page.reload();
    await page.waitForTimeout(250);
    const t: string = await page.evaluate(() => document.body.innerText);
    const body = t.split('\n').slice(6).filter((x) => x.trim()).join(' · ');
    console.log(`\n── ${label} (${body.length})\n   ${body.slice(0, 300)}`);
  }
  await ctx.close();
}
await b.close();
