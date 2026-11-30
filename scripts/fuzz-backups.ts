/**
 * Прогон приложения по множеству бэкапов (запуск: `bun scripts/fuzz-backups.ts`).
 *
 * Зачем. Приложение проверялось на аккуратных данных, а каждый реальный бэкап — мамы, друга, владельца —
 * давал новый класс находок. Здесь бэкапы собираются из профилей «как люди ведут учёт» (tests/support/backup-profiles.ts),
 * проходят настоящий импорт (SQLite → движок) и проверяются на инварианты, которые должны держаться на любых данных.
 *
 * Проверяется не «совпало с ожиданием», а «приложение не врёт и не падает»: нет NaN и бесконечностей,
 * капитал сходится по определению, суммы целые в тиынах, в объяснениях нет кодов классов и технических слов,
 * пересчёт из состояния даёт то же самое, экраны не бросают исключений.
 *
 * Ничего не правит и не коммитит: печатает находки и выходит с кодом 1, если они есть.
 */
// @ts-nocheck — служебный скрипт для Bun
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packMmbackup, writeMoneyManagerDb } from '../tests/support/mmbackup-writer';
import { FUZZ_TODAY, PROFILES, type Profile } from '../tests/support/backup-profiles';
import { STATES, TODAY as UI_TODAY } from './ui-states';
import type { MmData } from '../tests/support/mmbackup-writer';
import {
  autoLabelCategories, buildOverview, baseForecast, classifyAll, confirmGuessedCategories, dataAccuracy, emptyState, hiddenFacts, importMmbackup,
  loanLikeRecurring, mergeAccountSettings, parseState, positionViewOf, sanityCheck, serializeState, setupSteps, sparseExpenses, spikeFacts, uncategorizedFact,
  detectInstallments, remainingFromTerm, suggestionToObligation, goalVerdicts, upcomingPayments, makeInstallment, manualStartOf, buildSimInput, tenge, type AppState,
} from '../engine/index';
import { historyContext, historyLimits, historySeries } from '../engine/history';
import { buildPositionSeries } from '../engine/position/series';

const TMP = join(import.meta.dir, '..', '.fuzz');
mkdirSync(TMP, { recursive: true });

interface Finding { profile: string; where: string; what: string }
const findings: Finding[] = [];
const note = (profile: string, where: string, what: string) => findings.push({ profile, where, what });

/** Слова, которых человек в приложении видеть не должен: коды классов, технические значения, пустые места. */
const FORBIDDEN: [RegExp, string][] = [
  [/\bNaN\b/, 'NaN'],
  [/\bInfinity\b/, 'Infinity'],
  [/\bundefined\b/, 'undefined'],
  [/\[object Object\]/, '[object Object]'],
  [/(?<![A-Za-z_])(E_base|E_fun|E_other|E_family|E_installment_own|I_work|I_stipend|I_benefit|I_other|I_interest|F_lent|F_borrowed|F_borrowed_back|U_E_check|U_E_never)(?![A-Za-z_])/, 'код класса'],
  [/\bNULL\b|\bnull\b/, 'null'],
  [/−0 ₸|-0 ₸(?!\d)/, 'минус ноль'],
  [/\s{2,}₸/, 'дырка перед ₸'],
  [/₸₸|₸ ₸/, 'двойной знак валюты'],
  [/-\d+\s*дн/, 'отрицательное число дней'],
  [/−\d+\s*дн\. назад/, 'отрицательное число дней'],
];

/** Все числовые поля объекта, рекурсивно: для проверки на NaN, бесконечность и нецелые тиыны. */
function numbers(v: unknown, path = '', out: [string, number][] = [], seen = new Set<unknown>()): [string, number][] {
  if (typeof v === 'number') out.push([path, v]);
  else if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v);
    if (Array.isArray(v)) v.forEach((x, i) => numbers(x, `${path}[${i}]`, out, seen));
    else for (const [k, x] of Object.entries(v as Record<string, unknown>)) numbers(x, path ? `${path}.${k}` : k, out, seen);
  }
  return out;
}

/** Все строки объекта, рекурсивно: для проверки текстов, которые человек увидит. */
function strings(v: unknown, path = '', out: [string, string][] = [], seen = new Set<unknown>()): [string, string][] {
  if (typeof v === 'string') out.push([path, v]);
  else if (v && typeof v === 'object' && !seen.has(v)) {
    seen.add(v);
    if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${path}[${i}]`, out, seen));
    else for (const [k, x] of Object.entries(v as Record<string, unknown>)) strings(x, path ? `${path}.${k}` : k, out, seen);
  }
  return out;
}

/** JSON с отсортированными ключами: порядок ключей после пересборки объекта другой, а смысл тот же. */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
}

const MONEY_HINT = /amount|balance|median|total|remaining|capital|net|gross|monthly|payment|sum|spend|free|canSpend|deficit|target|value|baseline|runway|cushion|liabilit|payable|receivable|onHand|inSavings|property/i;

/** Поля, где значение — служебный идентификатор, а не текст для человека: код класса в них законен. */
const DATA_PATH = /(^|\.)(id|ids|code|cls|classId|classes|categoryId|accountId|obligationId|incomeId|goalId|kind|href|route|key|uid|ref|tagIds|source|status|basis|level|mode|currency)(\[\d+\])?($|\.|\[)|(^|\.)(ops|rules|operations|categories|tags|accounts)\[/;

/**
 * `units: 'tenge'` — «Положение» считает показатели в тенге обычными числами (D138), там дробная часть законна.
 * Везде иначе деньги — целые тиыны, и дробь означала бы потерянную копейку.
 */
function checkShape(profile: string, where: string, v: unknown, units: 'tiyn' | 'tenge' = 'tiyn'): void {
  for (const [path, n] of numbers(v)) {
    if (Number.isNaN(n)) note(profile, where, `NaN в ${path}`);
    else if (!Number.isFinite(n)) note(profile, where, `бесконечность в ${path}`);
    else if (units === 'tiyn' && MONEY_HINT.test(path) && !Number.isInteger(n)) note(profile, where, `нецелые тиыны в ${path}: ${n}`);
  }
  for (const [path, str] of strings(v)) {
    if (DATA_PATH.test(path)) continue;
    for (const [re, label] of FORBIDDEN) if (re.test(str)) note(profile, where, `${label} в тексте ${path}: «${str.slice(0, 90)}»`);
  }
}

/** Состояние «человек прошёл настройку»: разметка по названиям, доход из расписания не задан. */
function stateOf(data: ReturnType<typeof importMmbackup>): AppState {
  const base = emptyState();
  const auto = autoLabelCategories(base.settings.classification, data, base.settings.classes);
  return {
    ...base,
    imported: data,
    importedAt: FUZZ_TODAY,
    settings: {
      ...base.settings,
      classification: confirmGuessedCategories(auto.settings),
      classes: auto.classes,
      accounts: mergeAccountSettings(base.settings.accounts, data.accounts),
    },
  };
}

// ───────────────────── независимый подсчёт по тем же данным ─────────────────────

/**
 * Второй счёт — прямо по описанию бэкапа, мимо движка. Нужен, чтобы ловить не падения, а вранье:
 * все три находки на реальных бэкапах были «приложение уверенно показало неверное число», а не исключение.
 */
/** Категории, которые приложение по своим решениям не считает «обычными тратами»: сбережения, долги, рассрочки. */
const OUT_OF_SPENDING = new Set(['cat-save-out', 'cat-lent', 'cat-repay', 'cat-inst']);

function tally(data: MmData, today: string) {
  const live = data.tx.filter((t) => !t.isRemoved && t.date <= today);
  const months = new Set<string>();
  const expByMonth = new Map<string, number>();
  const incByMonth = new Map<string, number>();
  let last = '';
  for (const t of live) {
    const m = t.date.slice(0, 7);
    months.add(m);
    if (t.date > last) last = t.date;
    const map = t.type === 'Expense' ? expByMonth : incByMonth;
    // приложение сознательно считает отдельно: перевод на копилку — не трата, платежи по долгам — по графику
    if (t.type === 'Expense' && OUT_OF_SPENDING.has(t.category ?? '')) continue;
    map.set(m, (map.get(m) ?? 0) + t.amount);
  }
  for (const t of data.tr.filter((x) => !x.isRemoved && x.date <= today)) months.add(t.date.slice(0, 7));
  const cur = today.slice(0, 7);
  const fullMonths = [...months].filter((m) => m < cur).sort();
  const expenses = fullMonths.map((m) => expByMonth.get(m) ?? 0);
  const incomes = fullMonths.map((m) => incByMonth.get(m) ?? 0);
  const mid = (xs: number[]) => (xs.length === 0 ? 0 : [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]!);
  return {
    recordedFullMonths: fullMonths,
    lastOp: last,
    /** Медиана месячных трат по месяцам с записями — честная оценка «обычного месяца», в тиынах. */
    medianExpense: mid(expenses),
    medianIncome: mid(incomes),
    anyExpense: live.some((t) => t.type === 'Expense'),
    anyIncome: live.some((t) => t.type === 'Income'),
  };
}


/**
 * Прогноз обязан тратить столько же, сколько приложение показывает в «обычно уходит». Иначе выходит
 * картинка «деньги растут вечно»: именно так и было у человека с ручным стартом (D239) — прогноз брал
 * траты только из размеченных операций, а их не было. Проверка формы этого не ловит: NaN там нет, есть ноль.
 */
function checkForecastSpends(id: string, state: AppState, o: ReturnType<typeof buildOverview>): void {
  if (o.spend.usualMonthly <= 0) return;
  let f;
  try {
    f = baseForecast(state, o.today ?? FUZZ_TODAY);
  } catch (e) {
    note(id, 'прогноз', `исключение: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  // первый полный месяц прогноза: в текущем месяце часть уже прошла
  const m = f.months[1] ?? f.months[0];
  if (!m) return;
  const out = m.expenses + m.obligations;
  if (out <= 0) {
    note(id, 'смысл', `приложение говорит «обычно уходит» ${(o.spend.usualMonthly / 100).toFixed(0)} ₸, а прогноз на ${m.month} не тратит ничего`);
    return;
  }
  const want = o.spend.usualMonthly + o.spend.obligationsMonthly;
  const ratio = out / want;
  if (ratio < 0.5 || ratio > 2) note(id, 'смысл', `прогноз на ${m.month} тратит ${(out / 100).toFixed(0)} ₸ против ${(want / 100).toFixed(0)} ₸ по «обычно уходит» (в ${ratio.toFixed(2)} раза)`);
}

/** Свойства, которые обязаны держаться на любых данных: сравнение с независимым счётом и монотонность. */
function checkMeaning(p: Profile, data: MmData, state: AppState, o: ReturnType<typeof buildOverview>): void {
  const t = tally(data, FUZZ_TODAY);
  const v = positionViewOf(state, FUZZ_TODAY);
  const acc = dataAccuracy(state, FUZZ_TODAY, o);

  // 1. человек тратит — «обычно уходит 0» допустимо только вместе с честным «судить не по чему» (класс находки D234, D104)
  if (t.medianExpense > 0 && o.spend.usualMonthly === 0) {
    // ноль допустим, когда приложение само говорит, что судить не по чему, или задаёт человеку вопрос (D104, D234, D237)
    const loud = acc.facts.some((f) => !f.ok && /Истории трат|Последняя трата|Обычные траты посчитаны как 0/.test(f.text));
    const asks = state.imported ? uncategorizedFact(state.imported, state.settings.classification, FUZZ_TODAY)?.answer === null : false;
    if (!loud && !asks) {
      note(p.id, 'смысл', `по данным в обычный месяц уходит ${(t.medianExpense / 100).toFixed(0)} ₸, а приложение показывает «обычно уходит» 0 и уверяет, что истории достаточно`);
      note(p.id, 'смысл', `«Точность»: ${acc.facts.map((f) => `${f.ok ? '✓' : '✗'} ${f.text}`).join(' · ')}`);
    }
  }
  // 2. и не имеет права ошибаться в разы: шире коридора — либо врёт, либо прячет траты в классах, которые не показывает
  if (t.medianExpense > 0 && o.spend.usualMonthly > 0) {
    const ratio = o.spend.usualMonthly / t.medianExpense;
    if (ratio < 0.33 || ratio > 3) note(p.id, 'смысл', `«обычно уходит» ${(o.spend.usualMonthly / 100).toFixed(0)} ₸ против ${(t.medianExpense / 100).toFixed(0)} ₸ по данным (в ${ratio.toFixed(2)} раза)`);
  }
  // 3. нечем судить — так и надо говорить: мало месяцев с записями, а точность «хорошая» (класс находки D104)
  if (t.recordedFullMonths.length < 3 && acc.level === 'good') {
    note(p.id, 'смысл', `месяцев с записями ${t.recordedFullMonths.length}, а точность расчётов названа хорошей`);
  }
  // 4. данных нет совсем — не может быть уверенной ступени
  if (!t.anyExpense && !t.anyIncome && v.status === 'ok') {
    note(p.id, 'смысл', 'ни одной операции, а «Положение» выдаёт ступень');
  }
  // 5. обязательства с платежами вперёд либо в долгах, либо приложение задаёт вопрос (класс находки D235)
  const future = o.obligations.flatMap((x) => x.effectiveUpcoming).reduce((a, e) => a + e.amount, 0);
  const asked = loanLikeRecurring(state.obligations, o.obligations, []).length;
  if (future > 0 && o.capital.liabilities.total === 0 && asked === 0 && state.obligations.length > 0) {
    note(p.id, 'смысл', `впереди платежей на ${(future / 100).toFixed(0)} ₸, в долгах 0, и вопроса человеку нет`);
  }
  // 6. «хватит на N месяцев» без денег быть не может
  if (v.runway.months !== null && v.runway.months > 0 && v.money.gross <= 0) {
    note(p.id, 'смысл', `запас на ${v.runway.months} мес. при капитале ${v.money.gross} ₸`);
  }
  // 7. день и срок должны сходиться с суммой: perDay × days ≈ canSpend
  if (o.spend.days > 0 && o.spend.canSpend > 0) {
    const est = o.spend.perDay * o.spend.days;
    if (Math.abs(est - o.spend.canSpend) > o.spend.days * 100 + o.spend.canSpend * 0.02) {
      note(p.id, 'смысл', `«в день» ${(o.spend.perDay / 100).toFixed(0)} ₸ × ${o.spend.days} дн. = ${(est / 100).toFixed(0)} ₸, а свободно ${(o.spend.canSpend / 100).toFixed(0)} ₸`);
    }
  }

  // 8. прогноз обязан тратить то, что приложение показывает
  checkForecastSpends(p.id, state, o);

  // 9. монотонность: долг не может улучшить положение, деньги — ухудшить
  const withDebt: AppState = {
    ...state,
    obligations: [...state.obligations, makeInstallment({ id: 'ob-probe', title: 'Проверочный долг', owner: 'self', kind: 'debt', remaining: tenge(3_000_000), remainingAsOf: FUZZ_TODAY, payment: tenge(100_000), firstDate: '2026-12-01' })],
  };
  const withMoney: AppState = {
    ...state,
    manualAccounts: [...state.manualAccounts, { id: 'man-probe', title: 'Проверочный счёт', balance: tenge(3_000_000), balanceDate: FUZZ_TODAY, liquidity: { kind: 'instant' }, comment: '' }],
  };
  try {
    const d = buildOverview(withDebt, FUZZ_TODAY);
    const m = buildOverview(withMoney, FUZZ_TODAY);
    if (d.capital.net !== o.capital.net - tenge(3_000_000)) note(p.id, 'смысл', `долг 3 000 000 ₸ изменил капитал не на свою сумму: ${o.capital.net} → ${d.capital.net}`);
    if (m.capital.net !== o.capital.net + tenge(3_000_000)) note(p.id, 'смысл', `счёт на 3 000 000 ₸ изменил капитал не на свою сумму: ${o.capital.net} → ${m.capital.net}`);
    const lv = (x: AppState) => positionViewOf(x, FUZZ_TODAY).level;
    const base = lv(state), ld = lv(withDebt), lm = lv(withMoney);
    if (base !== null && ld !== null && ld > base) note(p.id, 'смысл', `долг 3 млн ₸ поднял ступень: ${base} → ${ld}`);
    if (base !== null && lm !== null && lm < base) note(p.id, 'смысл', `лишние 3 млн ₸ опустили ступень: ${base} → ${lm}`);
  } catch (e) {
    note(p.id, 'монотонность', `исключение: ${e instanceof Error ? e.message : String(e)}`);
  }
}

let ok = 0;
for (const p of PROFILES) {
  const dbPath = join(TMP, `${p.id}.db`);
  const bkPath = join(TMP, `${p.id}.mmbackup`);
  let state: AppState;
  try {
    const data = p.build();
    writeMoneyManagerDb(dbPath, data, p.breakBalance ?? 0, { noReportedBalances: p.noReportedBalances, removedCats: [] });
    packMmbackup(dbPath, bkPath);
    const bytes = new Uint8Array(await Bun.file(bkPath).arrayBuffer());
    const data2 = importMmbackup(bytes); // бросает, если бэкап не читается
    checkShape(p.id, 'импорт', data2);
    state = stateOf(data2);
  } catch (e) {
    note(p.id, 'импорт', `исключение: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }

  // 1. обзор: главные числа и определение капитала
  let o;
  try {
    o = buildOverview(state, FUZZ_TODAY);
    checkShape(p.id, 'обзор', o);
    const net = o.capital.gross - o.capital.liabilities.total;
    if (o.capital.net !== net) note(p.id, 'обзор', `капитал не сходится: net ${o.capital.net} ≠ ${o.capital.gross} − ${o.capital.liabilities.total}`);
    if (o.spend.onHand > o.capital.gross) note(p.id, 'обзор', `на руках ${o.spend.onHand} больше, чем всего на счетах ${o.capital.gross}`);
    if (o.baseline.median < 0) note(p.id, 'обзор', `медиана базовых трат отрицательная: ${o.baseline.median}`);
    // пересчёт того же состояния обязан дать то же самое (чистота движка)
    if (canon(buildOverview(state, FUZZ_TODAY)) !== canon(o)) note(p.id, 'обзор', 'два вызова дали разный результат');
  } catch (e) {
    note(p.id, 'обзор', `исключение: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }

  // 2. остальные экраны и расчёты — ни один не должен бросать и выдавать мусор
  const parts: [string, () => unknown, ('tiyn' | 'tenge')?][] = [
    ['положение', () => positionViewOf(state, FUZZ_TODAY), 'tenge'],
    ['динамика', () => buildPositionSeries(state, FUZZ_TODAY), 'tenge'],
    ['точность', () => dataAccuracy(state, FUZZ_TODAY, o)],
    ['надёжность', () => sanityCheck(state, FUZZ_TODAY)],
    ['прогноз', () => baseForecast(state, FUZZ_TODAY)],
    ['цели', () => goalVerdicts(state, FUZZ_TODAY)],
    ['шаги настройки', () => setupSteps(state, FUZZ_TODAY, o)],
    ['скрытое', () => hiddenFacts(state, FUZZ_TODAY, o)],
    ['всплески', () => spikeFacts(state, FUZZ_TODAY, o)],
    ['редкие траты', () => sparseExpenses(state, FUZZ_TODAY, o)],
    ['рассрочки из операций', () => detectInstallments(state, FUZZ_TODAY)],
    ['похоже на кредит', () => loanLikeRecurring(state.obligations, o.obligations, [])],
    ['пройденный путь', () => historySeries(state, FUZZ_TODAY)],
    ['границы пути', () => { const h = historyContext(state, FUZZ_TODAY); return h ? historyLimits(h) : null; }],
    ['платежи вперёд', () => upcomingPayments(o.obligations, FUZZ_TODAY, '2027-11-21')],
  ];
  for (const [where, run, units] of parts) {
    try {
      checkShape(p.id, where, run(), units ?? 'tiyn');
    } catch (e) {
      note(p.id, where, `исключение: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 2.5 смысл: сравнение с независимым счётом и свойства, которые обязаны держаться
  try {
    checkMeaning(p, p.build(), state, o);
  } catch (e) {
    note(p.id, 'смысл', `исключение: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 3. заведённые из операций рассрочки не должны ломать капитал
  try {
    const sug = detectInstallments(state, FUZZ_TODAY).suggestions;
    if (sug.length) {
      let st2 = state;
      for (const s of sug) {
        const r = remainingFromTerm(s, 12);
        if (r.ok) st2 = { ...st2, obligations: [...st2.obligations, suggestionToObligation(s, { id: `ob-${s.key}`, remaining: r.remaining, today: FUZZ_TODAY })] };
      }
      const o2 = buildOverview(st2, FUZZ_TODAY);
      checkShape(p.id, 'обзор с рассрочками', o2);
      if (o2.capital.net !== o2.capital.gross - o2.capital.liabilities.total) note(p.id, 'обзор с рассрочками', `капитал не сходится: ${o2.capital.net} ≠ ${o2.capital.gross} − ${o2.capital.liabilities.total}`);
      checkShape(p.id, 'положение с рассрочками', positionViewOf(st2, FUZZ_TODAY), 'tenge');
    }
  } catch (e) {
    note(p.id, 'рассрочки', `исключение: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 4. сохранение и чтение обратно — то же состояние
  try {
    const round = parseState(serializeState(state, FUZZ_TODAY));
    if (!round.ok) note(p.id, 'сохранение', `своё же состояние не читается: ${round.error}`);
    else if (canon(buildOverview(round.value, FUZZ_TODAY)) !== canon(o)) note(p.id, 'сохранение', 'после сохранения и чтения числа изменились');
  } catch (e) {
    note(p.id, 'сохранение', `исключение: ${e instanceof Error ? e.message : String(e)}`);
  }

  ok++;
}

// D239: состояния без бэкапа — по тем же инвариантам. NaN в прогнозе у человека с ручным стартом
// прятался за экраном «сначала загрузи бэкап», и прогон его не видел, потому что смотрел только бэкапы.
for (const name of ['manual-empty', 'manual', 'manual-vs'] as const) {
  const st = STATES[name]?.();
  if (!st) continue;
  try {
    const o = buildOverview(st, UI_TODAY as never);
    checkShape(name, 'обзор', o);
    if (o.capital.net !== o.capital.gross - o.capital.liabilities.total) note(name, 'обзор', 'капитал не сходится');
    const parts: [string, () => unknown, ('tiyn' | 'tenge')?][] = [
      ['положение', () => positionViewOf(st, UI_TODAY as never), 'tenge'],
      ['точность', () => dataAccuracy(st, UI_TODAY as never, o)],
      ['прогноз', () => baseForecast(st, UI_TODAY as never)],
      ['вход симуляции', () => buildSimInput(st, UI_TODAY as never).input],
      ['шаги настройки', () => setupSteps(st, UI_TODAY as never)],
      ['цели', () => goalVerdicts(st, UI_TODAY as never)],
      ['ручной старт', () => manualStartOf(st)],
    ];
    checkForecastSpends(name, st, o);
    for (const [where, run, units] of parts) {
      try {
        checkShape(name, where, run(), units ?? 'tiyn');
      } catch (e) {
        note(name, where, `исключение: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const round = parseState(serializeState(st, UI_TODAY as never));
    if (!round.ok) note(name, 'сохранение', `своё же состояние не читается: ${round.error}`);
    else if (canon(buildOverview(round.value, UI_TODAY as never)) !== canon(o)) note(name, 'сохранение', 'после сохранения и чтения числа изменились');
    ok++;
  } catch (e) {
    note(name, 'состояние', `исключение: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const byProfile = new Map<string, Finding[]>();
for (const f of findings) byProfile.set(f.profile, [...(byProfile.get(f.profile) ?? []), f]);
console.log(`Пройдено: ${ok} (${PROFILES.length} бэкапов + 3 без бэкапа)`);
for (const p of [...PROFILES, { id: 'manual-empty', what: 'пустое приложение' }, { id: 'manual', what: 'заполнено вручную, бэкапа нет' }, { id: 'manual-vs', what: 'оценка против записей' }]) {
  const fs = byProfile.get(p.id);
  if (!fs) continue;
  console.log(`\n■ ${p.id} — ${p.what}`);
  const seen = new Set<string>();
  for (const f of fs) {
    const k = `${f.where}|${f.what}`;
    if (seen.has(k)) continue;
    seen.add(k);
    console.log(`   · ${f.where}: ${f.what}`);
  }
  if (fs.length > seen.size) console.log(`   (и ещё ${fs.length - seen.size} повторов)`);
}
writeFileSync(join(TMP, 'findings.json'), JSON.stringify(findings, null, 1));
console.log(`\nНаходок: ${findings.length} в ${byProfile.size} профилях`);
if (!process.env.FUZZ_KEEP) rmSync(TMP, { recursive: true, force: true });
process.exit(findings.length ? 1 : 0);
