/**
 * Автопроверки интерфейса (bun scripts/ui-check.ts): каждый экран после импорта synthetic и broken-balance,
 * телефон в светлой и тёмной теме. Нужен запущенный сервер: PORT=5199 bun scripts/dev-server.ts &
 *
 * Проверяется:
 *  - в видимом тексте нет кодов и мусора (I_work, icon:, npm, localhost, R1, urgency, NaN, undefined, «0.0%», «: ,»);
 *  - всё, на что можно нажать, не меньше 44×44, поля ввода — 52 в высоту
 *    (исключение по WCAG 2.5.8 — ссылка внутри строки текста);
 *  - текст не мельче 13 px (кроме подписей осей графика);
 *  - контраст текста не ниже 4,5:1 (крупный жирный — 3:1);
 *  - у каждого поля есть подпись;
 *  - после broken-balance красная метка доверия с «Kaspi Gold» и «0,01» на «Обзоре», «Целях», «Доходе», «Прогнозе», в «Ещё»;
 *  - на «Обзоре» (390×844, synthetic) верх главной плашки выше 300 px.
 * Код выхода 1, если есть нарушения.
 */
// @ts-nocheck — служебный скрипт для Bun
import { chromium } from 'playwright';
import { serializeState } from '../engine/index';
import { BASE, TODAY, STATES, SCREENS, put, todayOf } from './ui-states';
import { clipped, FORBIDDEN, inPage, noAnchor, restIsBiggest, wallOfText, zeroAction } from './ui-rules';

/**
 * Экраны, на которых пока не за что зацепиться глазу (D240). Это долг, а не разрешение: список должен
 * убывать. Новый экран сюда не добавляется — он чинится. Когда экран починен, проверка сама об этом скажет.
*/
/**
 * Стены текста, которые уже есть (D244). Тоже долг: список обязан только убывать,
 * новый экран сюда не вписывается — он чинится.
 */
const WALL_DEBT = new Set<string>([]);

const TEXT_ONLY = new Set([
  'fc-scenarios', 'fc-goal', 'income-kinds', 'explain-forecast', 'path-month',
  'goal-bind', 'plan-sheet', 'fc-draw', 'reserve-info', 'plan-own', 'setup-income', 'setup-obligations',
]);



/** Предельная высота главных экранов в экранах телефона (D121). */
// forecast: 2.5 → 3.2: добавлен блок «запас в будущем» с графиком (аудит UX); остальное — вопросы и цели, сжимать их дальше нечем
const HEIGHT_LIMIT: Record<string, number> = { forecast: 3.2, overview: 1.6, position: 4 };

/**
 * Что обязано быть на экране «Финансовый профиль» в каждом состоянии (T16), без учёта регистра: так ловится пропавший блок,
 * а не только лишний мусор. Слов «безопасно», «гарантированно», «обеспечено» на экране нет в любом состоянии (D126).
 */
const POSITION_EXPECT: Record<string, { has: string[]; hasNot?: string[] }> = {
  'pos-l4': { has: ['Ступень 4 из 5', 'Защищён от ударов', 'Как читать экран', 'Всего капитал', 'План', 'Как дойти', 'Могу не смотреть на цены', 'Деньги на год обычной жизни'], hasNot: ['Сдерживает уровень', 'предварительно', 'Независимость', 'Могу не работать', 'При желаемых расходах'] },
  'pos-l5': { has: ['Ступень 5 из 5', 'Могу не смотреть на цены', 'Верхняя ступень'], hasNot: ['предварительно', 'Независимость', 'Могу не работать'] },
  'pos-limit': { has: ['нужно исправить', 'кассовый разрыв'] },
  'pos-border': { has: ['Ты на границе ступеней'] },
  'pos-spiral': { has: ['Долги растут быстрее, чем гасятся', 'Есть просроченные платежи', 'Снять за месяц'], hasNot: ['двух из трёх проверок'] },
  'pos-short': { has: ['предварительно', 'Нужно хотя бы три полных месяца', 'данных мало'], hasNot: ['При желаемых расходах', 'Независимость'] },
};
const POSITION_BANNED = /\b(безопасно|гарантированно|обеспечено)\b/i;

const CONFIGURED = ['portrait', 'pt-group-exp', 'pt-group-inc', 'position', 'debt-new', 'debt-edit', 'plan-payoff', 'plan-study', 'plan-inst', 'plan-inst-result', 'explain-forecast', 'path', 'path-month', 'pin', 'income-more', 'forecast-more', 'baskets', 'basket-sheet', 'cushion', 'cushion-fill', 'distribute', 'to-date', 'folder-sheet', 'plan-job', 'plan-own', 'setaside-other', 'arrived-pick', 'goal-laptop', 'overview', 'explain-overview', 'help', 'prefs', 'fc-scenarios', 'fc-goal', 'goals', 'goal-new', 'goal-sheet', 'goal-fund', 'goal-edit', 'income', 'income-result', 'forecast', 'more', 'setup', 'import', 'markup', 'accounts', 'account-sheet', 'savings', 'incomes', 'income-kinds', 'debts', 'backup', 'install', 'rare', 'rare-manual', 'manual-new', 'income-item', 'position', 'advanced', 'adv-rules', 'adv-params', 'adv-scenarios', 'type-sheet', 'direction', 'road-how', 'ladder', 'new-type', 'goal-status', 'goal-history', 'goal-bind', 'goal-unfund', 'income-kind', 'income-kind-new', 'income-new', 'trust', 'save-where', 'save-cat', 'plan-sheet', 'plan-pick', 'fc-draw', 'reserve-info'];
const PLAN: [string, string[]][] = [
  ['configured', CONFIGURED],
  // простой режим (D7): «Сегодня», «План», «Цели», «Ещё», «Прогноз» внутри «Ещё»
  ['simple', ['overview', 'explain-overview', 'position', 'goals', 'more', 'forecast']],
  ['imported', ['start', 'start-savings', 'start-goals', 'overview', 'setup', 'setup-classes', 'setup-income', 'setup-obligations', 'setup-goals', 'markup', 'forecast', 'goals', 'debts', 'oneoff-q']],
  ['empty', ['overview', 'position', 'setup', 'goals', 'income', 'forecast', 'import', 'more']],
  ['broken', ['overview', 'goals', 'income', 'forecast', 'more', 'import']],
  // экран «Положение» во всех видах, в которых он рисуется по-разному (T16); «overview» — строка уровня и «Запас хватит на N мес.»
  ...['pos-l4', 'pos-l5', 'pos-limit', 'pos-border', 'pos-spiral', 'pos-short'].map((n): [string, string[]] => [n, ['position', 'overview', 'reserve-info']]),
  // D235: вопрос «это кредит?» — сам лист, строка в списке обязательств, «Требует внимания» на обзоре и связка с жильём
  ['rec-loan', ['recurring-loan', 'debts', 'overview', 'manual-flat']],
  // D237: вопрос про траты без категории — на «Раскладке трат», в «Требует внимания» и в шагах настройки
  ['no-cats', ['markup-uncat', 'markup', 'overview', 'setup']],
  // D256: формы данных, на которых приложение ломалось у владельца, — теперь в каждом прогоне
  ['tail', ['baskets', 'portrait', 'overview']],
  ['thin', ['portrait', 'overview', 'forecast']],
  ['answered', ['overview', 'portrait', 'markup', 'setup', 'start']],
  // D239: ручной старт — пустой, заполненный и момент сравнения с записями
  ['manual-empty', ['overview', 'manual', 'setup']],
  ['manual', ['manual', 'manual-level2', 'overview', 'position', 'goals', 'forecast', 'setup', 'more']],
  ['manual-vs', ['manual-compare', 'overview']],
];
const TRUST_SCREENS = new Set(['overview', 'goals', 'income', 'forecast', 'more']);


const browser = await chromium.launch();
let total = 0;
const report: string[] = [];
for (const scheme of ['light', 'dark'] as const) {
  for (const [stateName, screens] of PLAN) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/?today=${todayOf(stateName)}`);
    await put(page, serializeState(STATES[stateName]!(), todayOf(stateName)));
    for (const name of screens) {
      const hash = SCREENS.find(([s]) => s === name)?.[1];
      if (!hash) throw new Error(`нет адреса для «${name}»`);
      await page.goto(`${BASE}/?today=${todayOf(stateName)}${hash}`);
      await page.reload();
      await page.waitForTimeout(350);
      if (name === 'income-result') {
        await page.locator('input[name=amount]').first().fill('180000');
        await page.locator('input[name=amount]').first().press('Enter');
        await page.waitForTimeout(700);
      }
      if (name === 'plan-inst-result') {
        await page.locator('#plan-form input[name=title]').fill('Ноутбук');
        await page.locator('#plan-form input[name=amount]').fill('30000');
        await page.getByRole('button', { name: 'Посчитать' }).click();
        await page.waitForTimeout(700);
      }
      // D245: пока идёт анимация появления, цвет ещё полупрозрачный и контраст меряется неверно —
      // проверка то падала, то проходила на одних и тех же экранах. Ждём, пока анимации закончатся.
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      const problems: string[] = [];
      // самопроверка: заведомо плохие элементы должны найтись (UI_CHECK_SELFTEST=1)
      if (process.env.UI_CHECK_SELFTEST)
        await page.evaluate(() => document.querySelector('main')?.insertAdjacentHTML('afterbegin', '<button style="width:20px;height:20px;min-height:0;min-width:0;padding:0">x</button><p style="font-size:10px;color:#bbb">I_work 0.0% NaN</p><input>'));
      const text = await page.evaluate(() => document.body.innerText);
      for (const [re, label] of FORBIDDEN) {
        const m = text.match(re);
        if (m) problems.push(`в тексте ${label}: «${text.slice(Math.max(0, m.index! - 20), m.index! + 25).replace(/\s+/g, ' ')}»`);
      }
      problems.push(...(await page.evaluate(inPage)));
      // D240: на экране должно быть за что зацепиться глазу. Список TEXT_ONLY — долг: эти экраны
      // пока сплошной текст, и он должен сокращаться, а новые имена в него добавлять нельзя
      const anchor = await page.evaluate(noAnchor);
      // в разных состояниях экран может выглядеть по-разному, поэтому обратной проверки нет: список
      // сокращается руками, когда экран починен
      if (anchor && !TEXT_ONLY.has(name)) problems.push(anchor);
      // ни один экран не шире телефона (T16)
      // D244: адрес с «~» обязан открыть лист. Раньше лист мог вернуть null (неверный id в адресе),
      // страница молча показывала экран под ним, и проверка писала «чисто» про экран, который никто не видел.
      // D244: стены текста — долг. WALL_DEBT держит те, что уже есть; список обязан только уменьшаться.
      if (!WALL_DEBT.has(name)) problems.push(...(await page.evaluate(wallOfText)));
      // D256: смысловые проверки — действие над нулём и диаграмма, где «остальное» крупнее всех
      problems.push(...(await page.evaluate(zeroAction)));
      problems.push(...(await page.evaluate(restIsBiggest)));
      problems.push(...(await page.evaluate(clipped)));
      if (hash.includes('~') && (await page.locator('.sheet').count()) === 0) problems.push(`лист не открылся — под адресом ${hash} показан экран, а не лист`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`горизонтальная прокрутка: страница шире экрана на ${overflow} px`);
      if (name === 'position' && POSITION_EXPECT[stateName]) {
        const low = text.toLowerCase().replace(/[\u00a0\u202f]/g, ' ');
        for (const w of POSITION_EXPECT[stateName]!.has) if (!low.includes(w.toLowerCase())) problems.push(`на экране «Финансовый профиль» нет «${w}»`);
        for (const w of POSITION_EXPECT[stateName]!.hasNot ?? []) if (low.includes(w.toLowerCase())) problems.push(`на экране «Финансовый профиль» не должно быть «${w}»`);
        const banned = text.match(POSITION_BANNED);
        if (banned) problems.push(`запрещённое слово «${banned[0]}» (D126)`);
      }
      if (scheme === 'light' && stateName === 'broken' && TRUST_SCREENS.has(name)) {
        const chip = await page.locator('.trust').first();
        const cls = (await chip.getAttribute('class')) ?? '';
        const t = (await chip.textContent()) ?? '';
        if (!cls.includes('bad') || !t.includes('Kaspi Gold') || !t.includes('0,01')) problems.push(`метка доверия: «${t}» (${cls})`);
      }
      if (scheme === 'light' && stateName === 'configured' && name === 'overview') {
        const top = await page.locator('.hero').first().evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
        if (top > 300) problems.push(`главная плашка начинается на ${Math.round(top)} px`);
      }
      // лимит высоты (D121): главные экраны не растут обратно в стену текста; смотрим в светлой теме, один раз
      if (scheme === 'light' && (stateName === 'configured' || stateName.startsWith('pos-')) && HEIGHT_LIMIT[name] && (stateName === 'configured' || name === 'position')) {
        const screens = (await page.evaluate(() => document.documentElement.scrollHeight)) / 844;
        if (screens > HEIGHT_LIMIT[name]!) problems.push(`экран «${name}» ${screens.toFixed(1)} экрана телефона — больше лимита ${HEIGHT_LIMIT[name]}`);
      }
      if (errors.length) problems.push(...errors.splice(0).map((e) => `ошибка страницы: ${e}`));
      if (problems.length) {
        total += problems.length;
        report.push(`\n[${scheme}] ${stateName} / ${name}`, ...problems.map((p) => `  · ${p}`));
      }
    }
    await ctx.close();
  }
}
await browser.close();
console.log(report.join('\n') || '');
console.log(total ? `\nНарушений: ${total}` : 'Все проверки пройдены ✓');
process.exit(total ? 1 : 0);
