/**
 * Состояния и адреса экранов для снимков и автопроверок интерфейса (scripts/ui-shots.ts, scripts/ui-check.ts).
 * Состояния собираются движком — так снимки не зависят от того, как устроены формы.
 */
// @ts-nocheck — служебный модуль для Bun
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  autoLabelCategories, emptyState, importMmbackup, mergeAccountSettings, setCategoryClass, exampleGoals, detectInstallments,
  suggestionToObligation, remainingFromTerm, tenge, makeRecurring, withAssetChoice, type AppState,
} from '../engine/index';
import { TODAY as PROFILE_TODAY, SPECS2, build, independenceProfiles, namedProfiles, spiralCase } from '../tests/support/position-profiles';

const ROOT = join(import.meta.dir, '..');
export const BASE = process.env.UI_URL ?? 'http://localhost:5199';
export const TODAY = '2026-10-28';

const fixture = (name: string) => new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures', name)));

function imported(file: string): AppState {
  const data = importMmbackup(fixture(file));
  const s = emptyState();
  // как настоящий импорт (D96): категории без правила размечаются сами по названию
  const auto = autoLabelCategories(s.settings.classification, data, s.settings.classes);
  return { ...s, imported: data, importedAt: TODAY, settings: { ...s.settings, classification: auto.settings, classes: auto.classes, accounts: mergeAccountSettings([], data.accounts) } };
}

/** Всё настроено: разметка, ответ о счёте, доходы, рассрочки, цели с деньгами — для «полных» экранов. */
function configured(): AppState {
  const st = imported('synthetic.mmbackup');
  let cls = st.settings.classification;
  const map: Record<string, [string, 'income' | 'expense']> = {
    'cat-food': ['E_base', 'expense'], 'cat-transport': ['E_base', 'expense'], 'cat-phone': ['E_base', 'expense'], 'cat-fun': ['E_fun', 'expense'],
    'cat-family': ['E_family', 'expense'], 'cat-fee': ['E_other', 'expense'], 'cat-old': ['E_other', 'expense'], 'cat-salary': ['I_work', 'income'], 'cat-stipend': ['I_stipend', 'income'],
  };
  for (const [id, [c, k]] of Object.entries(map)) {
    const cat = st.imported!.categories.find((x) => x.id === id);
    if (cat) cls = setCategoryClass(cls, cat, c as never, k);
  }
  st.settings.classification = cls;
  st.settings.accounts = st.settings.accounts.map((a) => (a.accountId === 'acc-tech' ? { ...a, excluded: true, reviewed: true } : a));
  st.settings.incomeSchedule = [
    { id: 'sal', title: 'Зарплата', dayOfMonth: 5, amount: tenge(180_000), kind: 'work' },
    { id: 'stip', title: 'Стипендия', dayOfMonth: 10, amount: tenge(38_000), kind: 'stable', end: '2027-06-30' },
  ];
  st.settings.position = { desiredMonthly: tenge(300_000) };
  st.settings.savingsFlows = { mode: 'estimate', confirmed: true };
  for (const s of detectInstallments(st, TODAY).suggestions) {
    const r = remainingFromTerm(s, 12);
    if (r.ok) st.obligations.push(suggestionToObligation(s, { id: `ob-${s.key}`, remaining: r.remaining, today: TODAY }));
  }
  const targets: Record<string, number> = { 'goal-trip': 600_000, 'goal-trip-tickets': 400_000, 'goal-trip-stay': 200_000, 'goal-repair': 150_000 };
  st.goals = exampleGoals(TODAY).map((g) => (targets[g.id] ? { ...g, targetMin: tenge(targets[g.id]!), unconfirmed: false } : { ...g, unconfirmed: false }));
  st.fundings = [
    { id: 'f1', goalId: 'goal-savings', accountId: 'acc-kaspi', amount: tenge(100_000), date: TODAY, decisionId: null },
    { id: 'f2', goalId: 'goal-reserve', accountId: 'acc-kaspi', amount: tenge(150_000), date: TODAY, decisionId: null },
  ];
  st.lastBackupAt = TODAY;
  // новая модель (D96): Halyk — копилка, первая настройка пройдена, одно «Отложил» без перевода
  st.settings.accounts = st.settings.accounts.map((a) => (a.accountId === 'acc-halyk' ? { ...a, kind: 'savings' } : a));
  st.settings.firstRunDone = true;
  st.goals.push({ ...st.goals.find((g) => g.id === 'goal-savings')!, id: 'goal-laptop', title: 'Ноутбук', targetMin: tenge(350_000), deadline: '2027-03-01', order: 20, history: [] });
  st.fundings.push({ id: 'f3', goalId: 'goal-trip-tickets', accountId: 'acc-kaspi', amount: tenge(20_000), date: '2026-10-21', decisionId: 'd0', pending: true });
  return st;
}

function broken(): AppState {
  const st = imported('broken-balance.mmbackup');
  st.settings.firstRunDone = true;
  return st;
}

/** Профиль из тестовых фикстур «Положения» как состояние для интерфейса: первая настройка пройдена, как у настоящего пользователя. */
function profile(st: AppState, position?: AppState['settings']['position']): AppState {
  return { ...st, settings: { ...st.settings, firstRunDone: true, ...(position ? { position } : {}) } };
}
const named = (name: string) => namedProfiles().find((p) => p.name === name)!.state;

/** Состояния экрана «Положение» (T16): по одному на каждый случай, который экран рисует по-разному. */
const POSITION_STATES: Record<string, () => AppState> = {
  'pos-l4': () => profile(named('B Работающий')),
  'pos-l5': () => profile(independenceProfiles().find((p) => p.name === 'FI3')!.state),
  'pos-limit': () => profile(named('B + трата 3 млн')),
  'pos-border': () => profile(named('D34')),
  'pos-spiral': () => profile(spiralCase(1, 'spiralAB').state),
  'pos-short': () => profile(build({ ...SPECS2[0]!, from: '2026-09' })),
};

export const STATES: Record<string, () => AppState> = {
  empty: () => emptyState(),
  // D239: ручной старт — человек без истории заполнил своё положение сам
  manual: () => {
    const s = emptyState();
    return {
      ...s,
      manualAccounts: [
        { id: 'man-card', title: 'Карта', balance: tenge(250_000), balanceDate: TODAY, liquidity: { kind: 'instant' }, comment: '' },
        { id: 'man-cash', title: 'Наличные', balance: tenge(30_000), balanceDate: TODAY, liquidity: { kind: 'instant' }, comment: '' },
      ],
      settings: {
        ...s.settings,
        incomeSchedule: [{ id: 'sal', title: 'Зарплата', dayOfMonth: 5, amount: tenge(200_000), kind: 'work' }],
        manualStart: { monthlySpend: tenge(120_000), spendConfidence: 'rough', filledAt: TODAY },
      },
    };
  },
  // D239: ручной старт пустой — первый экран человека без истории
  'manual-empty': () => emptyState(),
  // D239: оценка и записи не сошлись — карточка сравнения
  'manual-vs': () => {
    const st = configured();
    return { ...st, settings: { ...st.settings, manualStart: { monthlySpend: tenge(120_000), spendConfidence: 'rough', filledAt: TODAY } } };
  },
  // D237: траты без категории — вопрос «это траты или правки баланса?»
  'no-cats': () => {
    const st = configured();
    const ops = st.imported.operations.map((o) => (o.kind === 'expense' ? { ...o, categoryId: null, comment: '' } : o));
    return { ...st, imported: { ...st.imported, operations: ops } };
  },
  // D256: формы данных, которых не было ни в одной фикстуре, — и ровно они дали пять ляпов у владельца.
  // Длинный хвост: траты размазаны по всем категориям, ни одна не главная. Ломало «Раскладку трат»:
  // при пяти плитках хвост сливался в «остальное» и становился самым большим куском диаграммы.
  tail: () => {
    const st = configured();
    const cats = st.imported.categories.filter((c) => !c.removed && c.type === 'expense');
    let i = 0;
    const ops = st.imported.operations.map((o) => (o.kind === 'expense' && cats.length ? { ...o, categoryId: cats[i++ % cats.length]!.id } : o));
    return { ...st, imported: { ...st.imported, operations: ops } };
  },
  // В идущем месяце одна-единственная операция, настоящая история — в прошлом. Ломало «Портрет»:
  // он брал последний месяц с записями и показывал «1 операция, пришло 351 ₸, ушло 0 ₸».
  thin: () => {
    const st = configured();
    const acc = st.imported.accounts.find((a) => !a.removed);
    const cat = st.imported.categories.find((c) => !c.removed && c.type === 'income');
    if (!acc || !cat) return st;
    const one = { id: 'op-thin', kind: 'income' as const, date: TODAY as IsoDate, amount: tenge(351), accountId: acc.id, categoryId: cat.id, comment: '' };
    const ops = st.imported.operations.filter((o) => o.date.slice(0, 7) !== TODAY.slice(0, 7));
    return { ...st, imported: { ...st.imported, operations: [...ops, one] } };
  },
  // Всё настроено и размечено до нуля, но траты без категории остались. Давало «Разметить 0 категорий»
  // и отправляло из «Портрета» в мастер, заново спрашивающий заполненное.
  answered: () => {
    const st = STATES['no-cats']!();
    return { ...st, settings: { ...st.settings, incomeSchedule: st.settings.incomeSchedule.length ? st.settings.incomeSchedule : [{ id: 'sal', title: 'Зарплата', dayOfMonth: 5, amount: tenge(200_000), kind: 'work' as const }] } };
  },
  // D235: ипотека, заведённая регулярным платежом — вопрос «это кредит?» и строка в связке с жильём
  'rec-loan': () => {
    const st = configured();
    return {
      ...st,
      obligations: [...st.obligations, makeRecurring({ id: 'ob-mortgage', title: 'Ипотека', owner: 'self', amount: tenge(70_000), firstDate: '2026-11-20', months: 60 })],
      manualAccounts: [...st.manualAccounts, withAssetChoice({ id: 'man-flat', title: 'Квартира', balance: tenge(18_000_000), balanceDate: TODAY, liquidity: { kind: 'instant' }, comment: '' }, 'locked')],
    };
  },
  imported: () => imported('synthetic.mmbackup'),
  configured,
  // простой режим с данными: «Сегодня» и четыре вкладки (D7)
  simple: () => {
    const st = configured();
    return { ...st, settings: { ...st.settings, uiMode: 'simple' as const } };
  },
  broken,
  ...POSITION_STATES,
};

/** У профилей «Положения» своя «сегодня»: их операции построены относительно неё (tests/support/position-profiles.ts). */
export const STATE_TODAY: Record<string, string> = Object.fromEntries(Object.keys(POSITION_STATES).map((k) => [k, PROFILE_TODAY]));
export const todayOf = (state: string): string => STATE_TODAY[state] ?? TODAY;

/** Экран → адрес; «income-result» дополнительно вводит сумму и сравнивает варианты. */
export const SCREENS: [string, string][] = [
  ['overview', '#/overview'], ['setup', '#/setup'], ['goals', '#/goals'], ['income', '#/income'], ['income-result', '#/income-more'],
  ['forecast', '#/forecast'], ['import', '#/import'], ['classes', '#/classes'], ['settings', '#/settings'], ['calc', '#/settings/calc'],
  ['more', '#/more'], ['markup', '#/markup'], ['accounts', '#/accounts'], ['incomes', '#/incomes'], ['debts', '#/debts'],
  ['setup-classes', '#/setup/classes'], ['setup-income', '#/setup/income'], ['setup-obligations', '#/setup/obligations'], ['setup-goals', '#/setup/goals'],
  ['explain-overview', '#/overview~explain/overview'], ['help', '#/help'], ['prefs', '#/prefs'],
  ['fc-scenarios', '#/forecast~fc-scenarios'], ['fc-goal', '#/forecast~fc-goal/goal-trip'],
  ['goal-new', '#/goals~goal-new'], ['goal-sheet', '#/goals~goal/goal-trip'], ['goal-fund', '#/goals~goal-fund/goal-trip'], ['goal-edit', '#/goals~goal-edit/goal-trip'],
  ['backup', '#/backup'], ['install', '#/install'], ['rare', '#/rare'], ['advanced', '#/advanced'], ['adv-rules', '#/advanced/rules'], ['adv-params', '#/advanced/params'], ['adv-scenarios', '#/advanced/scenarios'],
  ['account-sheet', '#/accounts~account/acc-kaspi'], ['savings', '#/accounts/savings'], ['rare-manual', '#/rare/manual'], ['income-kinds', '#/incomes~income-kinds'],
  ['position', '#/position'], ['manual-new', '#/accounts~manual/new'], ['income-item', '#/incomes~income-item/sal'],
  ['debt-new', '#/debts~debt-new'], ['debt-edit', '#/debts~debt/ob-tag:телефон'], ['income-more', '#/income-more'], ['forecast-more', '#/forecast-more'], ['start', '#/start'], ['start-savings', '#/start/savings'], ['start-goals', '#/start/goals'],
  ['portrait', '#/portrait'], ['pt-group-exp', '#/portrait~pt-group/expense|debts'], ['pt-group-inc', '#/portrait~pt-group/income|I_work'],
  ['baskets', '#/baskets'], ['basket-sheet', '#/baskets~basket/cat-food'], ['cushion', '#/goals~cushion'], ['distribute', '#/goals~distribute'], ['folder-sheet', '#/goals~goal/goal-trip'],
  ['explain-forecast', '#/forecast~explain/forecast'],
  ['path', '#/path'], ['path-month', '#/path~path-month/2026-09-30'], ['pin', '#/prefs~pin'],
  ['recurring-loan', '#/debts~recurring-loan/ob-mortgage'], ['manual-flat', '#/accounts~manual/man-flat'],
  ['markup-uncat', '#/classes/uncategorized'],
  ['manual', '#/manual'], ['manual-level2', '#/manual/level2'], ['manual-compare', '#/manual/compare'],
  // D240: листы, которых до 30.11 не видел ни один прогон — 25 из 48. Жалоба владельца пришла ровно с такого
  // листа («Как дойти»): проверенные экраны выглядели хорошо, непроверенные оказались сплошным текстом
  ['road-how', '#/position~road-how'], ['ladder', '#/position~ladder'], ['direction', '#/position~direction/N'], ['trust', '#/overview~trust'], ['explain', '#/overview~explain/overview'],
  ['account', '#/accounts~account/acc-kaspi'],
  ['goal', '#/goals~goal/goal-trip'], ['goal-status', '#/goals~goal-status/goal-trip'], ['goal-history', '#/goals~goal-history/goal-trip'],
  ['goal-bind', '#/goals~goal-bind/goal-trip'], ['goal-unfund', '#/goals~goal-unfund/goal-trip'],
  ['debt-sheet', '#/debts~debt/ob-tag:телефон'],
  ['income-kind', '#/incomes~income-kind/work'], ['income-kind-new', '#/incomes~income-kind-new'], ['income-new', '#/incomes~income-new'],
  ['basket-cat', '#/baskets~basket/cat-food'], ['type-sheet', '#/markup~type/cat-food|expense'], ['new-type', '#/markup~new-type'],
  ['oneoff-q', '#/baskets~oneoff-q/cat-old'], ['plan-sheet', '#/forecast~plan'], ['plan-pick', '#/forecast~plan-pick'],
  ['fc-draw', '#/forecast~fc-draw'],
  ['reserve-info', '#/overview~reserve-info'], ['save-where', '#/forecast~save-where'], ['save-cat', '#/forecast~save-cat/cat-food'], ['to-date', '#/forecast~to-date'], ['cushion-fill', '#/goals~cushion-fill'],
  ['plan-job', '#/forecast~plan/job'], ['plan-payoff', '#/forecast~plan/payoff'], ['plan-study', '#/forecast~plan/study'], ['plan-inst', '#/forecast~plan/inst'], ['plan-inst-result', '#/forecast~plan/inst'], ['plan-own', '#/forecast~plan/own'], ['setaside-other', '#/income~setaside-other'], ['arrived-pick', '#/income~arrived-pick'], ['goal-laptop', '#/goals~goal/goal-laptop'],
];
export async function put(page, json: string): Promise<void> {
  // приложение при первой загрузке пишет своё пустое состояние: без паузы оно затирает наше (гонка, из-за которой экраны иногда открывались «Нет данных»)
  await page.waitForTimeout(800);
  await page.evaluate(
    (v) =>
      new Promise<void>((res, rej) => {
        const r = indexedDB.open('capital-os', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => {
          const t = r.result.transaction('kv', 'readwrite');
          t.objectStore('kv').put(v, 'state');
          t.oncomplete = () => (r.result.close(), res());
          t.onerror = () => rej(t.error);
        };
        r.onerror = () => rej(r.error);
      }),
    json,
  );
}

