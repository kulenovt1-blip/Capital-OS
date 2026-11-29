/**
 * Прогон экранов по множеству бэкапов (запуск: `bun scripts/fuzz-screens.ts`, нужен сервер на 5199).
 *
 * scripts/fuzz-backups.ts проверяет числа движка; здесь те же бэкапы открываются в браузере и каждый
 * главный экран проверяется правилами scripts/ui-rules.ts: нет кодов и мусора в тексте, нет ошибок
 * страницы, экран не шире телефона, по чему можно нажать — не меньше 44 px, у полей есть подписи.
 *
 * Зачем отдельно от ui-check: тот смотрит известные состояния (synthetic, профили «Положения»),
 * а здесь — неаккуратные данные живых людей, на которых и находились все настоящие ошибки.
 *
 * Фильтр: `bun scripts/fuzz-screens.ts ragged no-categories` — только эти профили.
 */
// @ts-nocheck — служебный скрипт для Bun
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { autoLabelCategories, confirmGuessedCategories, emptyState, importMmbackup, mergeAccountSettings, serializeState } from '../engine/index';
import { packMmbackup, writeMoneyManagerDb } from '../tests/support/mmbackup-writer';
import { FUZZ_TODAY, PROFILES } from '../tests/support/backup-profiles';
import { BASE, put } from './ui-states';
import { FORBIDDEN, inPage } from './ui-rules';

/** Экраны, которые человек видит чаще всего и на которых числа и вопросы появляются впервые. */
const SCREENS: [string, string][] = [
  ['обзор', '#/overview'],
  ['как посчитано', '#/overview~explain/overview'],
  ['положение', '#/position'],
  ['цели', '#/goals'],
  ['доход', '#/income'],
  ['прогноз', '#/forecast'],
  ['раскладка трат', '#/baskets'],
  ['данные', '#/data'],
  ['точность', '#/data'],
  ['долги', '#/debts'],
  ['счета', '#/accounts'],
  ['настройка', '#/setup'],
  ['пройденный путь', '#/path'],
  ['ещё', '#/more'],
];

const only = process.argv.slice(2);
const list = only.length ? PROFILES.filter((p) => only.includes(p.id)) : PROFILES;
const TMP = join(import.meta.dir, '..', '.fuzz-screens');
mkdirSync(TMP, { recursive: true });

const problems: string[] = [];
const browser = await chromium.launch();
for (const p of list) {
  const dbPath = join(TMP, `${p.id}.db`);
  const bkPath = join(TMP, `${p.id}.mmbackup`);
  writeMoneyManagerDb(dbPath, p.build(), p.breakBalance ?? 0, { noReportedBalances: p.noReportedBalances, removedCats: [] });
  packMmbackup(dbPath, bkPath);
  const data = importMmbackup(new Uint8Array(await Bun.file(bkPath).arrayBuffer()));
  const base = emptyState();
  const auto = autoLabelCategories(base.settings.classification, data, base.settings.classes);
  const state = {
    ...base,
    imported: data,
    importedAt: FUZZ_TODAY,
    settings: { ...base.settings, classification: confirmGuessedCategories(auto.settings), classes: auto.classes, accounts: mergeAccountSettings(base.settings.accounts, data.accounts) },
  };
  const json = serializeState(state, FUZZ_TODAY);
  for (const scheme of ['light', 'dark'] as const) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/?today=${FUZZ_TODAY}`);
    await put(page, json);
    for (const [name, hash] of SCREENS) {
      await page.goto(`${BASE}/?today=${FUZZ_TODAY}${hash}`);
      await page.reload();
      await page.waitForTimeout(300);
      const found: string[] = [];
      const text = await page.evaluate(() => document.body.innerText);
      for (const [re, label] of FORBIDDEN) {
        const m = text.match(re);
        if (m) found.push(`в тексте ${label}: «${text.slice(Math.max(0, m.index - 20), m.index + 25).replace(/\s+/g, ' ')}»`);
      }
      found.push(...(await page.evaluate(inPage)));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) found.push(`страница шире экрана на ${overflow} px`);
      // пустой экран — тоже находка: человек пришёл с данными и увидел ничего
      if (text.trim().length < 40) found.push(`экран почти пустой: «${text.trim().slice(0, 40)}»`);
      if (found.length) problems.push(`[${scheme}] ${p.id} / ${name}\n  · ${found.join('\n  · ')}`);
    }
    if (errors.length) problems.push(`[${scheme}] ${p.id}: ошибки страницы — ${[...new Set(errors)].slice(0, 3).join(' | ')}`);
    await ctx.close();
  }
  process.stdout.write(`${p.id} `);
}
await browser.close();
rmSync(TMP, { recursive: true, force: true });
console.log(`\n\nПрофилей: ${list.length}, экранов на каждый: ${SCREENS.length}, в двух темах`);
if (problems.length) {
  console.log(`\n${problems.join('\n\n')}`);
  console.log(`\nНарушений: ${problems.length}`);
  process.exit(1);
}
console.log('Все экраны чисты ✓');
