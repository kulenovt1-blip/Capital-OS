/**
 * «Пройденный путь» (D222): что было с деньгами на прошлую дату — восстановление по тем же данным, из которых считается сегодняшний день.
 * Чистые функции от состояния и даты: без доступа к времени и хранилищу, деньги — целые тиыны. Математику движка не меняют.
 *
 * Три слоя, разные по честности — на экране они подписаны по-разному:
 *  1. Деньги на счетах. Точны: в бэкапе MoneyManager лежат все операции, и сверка импорта доказывает, что по ним получается
 *     сегодняшний остаток до тиына. Значит, остаток на любую прошлую дату — тот же расчёт с другой датой (`computeCapital` на дату).
 *     Ручные счета и имущество сюда не входят: их баланс известен только на дату ввода, и тянуть его в прошлое было бы выдумкой.
 *  2. Долги. Восстановлены: остаток сегодня + платежи, сделанные после этой даты (то же определение, что у «Динамики» в
 *     `position/series.ts`; `historyEqualsSeries` в тестах держит их вместе). Отсюда два ограничения, которые нельзя замазать:
 *     рассрочка, начавшаяся позже выбранной даты, в прошлом выглядит так, будто была уже тогда; а долг, закрытый до того, как
 *     приложение о нём узнало, в прошлом не виден совсем.
 *  3. Капитал = деньги − долги, то есть наследует ограничения долгов.
 *
 * Ступень на прошлую дату — не здесь: это `positionViewOf(state, дата)`, уже чистая функция от даты. Отдельная пометка нужна и там:
 * прошлое пересчитывается по сегодняшней разметке категорий и сегодняшним порогам (`PATH_MODEL` в `path.ts`).
 */
import { add, sub, sum, tiyn, ZERO, type Money } from './money';
import { addMonths, endOfMonth, minDate, monthKey, startOfMonth, type IsoDate, type MonthKey } from './date';
import type { AppState } from './state';
import { buildOverview } from './overview';
import { computeCapital } from './ledger';
import type { ClassifiedOp } from './classify';

/** Сколько месяцев истории показывать самое большее (5 лет: дальше ряд не читается, а бэкапы такой длины редки). */
export const HISTORY_MAX_MONTHS = 60;

export interface HistoryPoint {
  date: IsoDate;
  /** Деньги на счетах MoneyManager с корректировками (ручные счета и имущество не входят). Точно. */
  gross: Money;
  /** Долг людям на дату. */
  payables: Money;
  /** Весь долг на дату: рассрочки и заведённые долги (восстановлены по платежам) + долг людям. */
  debt: Money;
  /** Капитал подтверждённого слоя: деньги − долг. */
  net: Money;
  /** На эту дату в бэкапе уже есть операции. */
  hasData: boolean;
  /** Дата раньше начала долга, который приложение знает: его остаток в этой точке завышен (см. заголовок файла). */
  debtGuessed: boolean;
}

/** Подготовленные данные для многих дат: самое тяжёлое («Обзор» и разбор операций) считается один раз. */
export interface HistoryContext {
  today: IsoDate;
  hasData: boolean;
  /** Месяц первой операции. */
  firstMonth: MonthKey;
  firstDate: IsoDate | null;
  /** Остаток рассрочек и заведённых долгов сегодня. */
  obligationsNow: Money;
  /** Самая ранняя дата, с которой приложение знает платежи по долгам (раньше неё остаток долга — догадка). */
  debtsKnownFrom: IsoDate | null;
  ops: readonly ClassifiedOp[];
  state: AppState;
}

/** null — в бэкапе нет операций: восстанавливать нечего. */
export function historyContext(state: AppState, today: IsoDate): HistoryContext | null {
  const data = state.imported;
  if (!data || data.operations.length === 0) return null;
  const o = buildOverview(state, today);
  if (!o.classification) return null;
  let firstDate = data.operations[0]!.date;
  for (const op of data.operations) if (op.date < firstDate) firstDate = op.date;
  const liab = o.capital.liabilities;
  const obligationsNow = sum([liab.installmentsOwn, liab.installmentsFamily, liab.debtsManual]);
  // долги известны с самой ранней из дат, на которые введены остатки; нет заведённых долгов — ограничения нет
  let known: IsoDate | null = null;
  for (const st of o.obligations) known = known === null ? st.obligation.remainingAsOf : minDate(known, st.obligation.remainingAsOf);
  return { today, hasData: true, firstMonth: monthKey(firstDate), firstDate, obligationsNow, debtsKnownFrom: known, ops: o.classification.ops, state };
}

/** Платежи по своим и семейным рассрочкам после даты (то же определение, что в `position/series.ts`). */
function paidAfter(ctx: HistoryContext, date: IsoDate): Money {
  let s = ZERO;
  for (const c of ctx.ops) {
    if (c.op.kind === 'transfer') continue;
    if (c.cls !== 'E_installment_own' && c.cls !== 'E_installment_family') continue;
    if (c.op.date > date && c.op.date <= ctx.today) s = add(s, c.op.amount);
  }
  return s;
}

/**
 * Что было на дату. Дата позже сегодняшней считается как сегодня (прошлое, а не прогноз).
 * `hasData: false` — на эту дату в бэкапе ещё не было ни одной операции: числа нулевые, показывать их нельзя.
 */
export function pointOn(ctx: HistoryContext, date: IsoDate): HistoryPoint {
  const d = date > ctx.today ? ctx.today : date;
  const hasData = monthKey(d) >= ctx.firstMonth;
  const st = ctx.state;
  const cap = computeCapital({
    data: st.imported!,
    classified: ctx.ops,
    accountSettings: st.settings.accounts,
    // ручные счета и имущество в прошлое не тянем: их баланс известен только на дату ввода
    manualAccounts: [],
    adjustments: st.adjustments,
    // остаток долгов восстанавливается ниже по платежам, поэтому обязательства здесь не подставляются
    obligations: [],
    today: d,
    ...(st.settings.openingDebts ? { openingDebts: st.settings.openingDebts } : {}),
    ...(st.settings.savingsFlows ? { savingsFlows: st.settings.savingsFlows } : {}),
    ...(st.settings.currencyRates ? { currencyRates: st.settings.currencyRates } : {}),
  });
  const payables = cap.liabilities.payablesFromOps;
  const debt = tiyn(add(add(ctx.obligationsNow, paidAfter(ctx, d)), payables));
  return {
    date: d,
    gross: cap.gross,
    payables,
    debt,
    net: sub(cap.gross, debt),
    hasData,
    debtGuessed: ctx.obligationsNow > 0 && ctx.debtsKnownFrom !== null && d < ctx.debtsKnownFrom,
  };
}

/**
 * Концы месяцев с первого месяца данных по последний полный месяц, по возрастанию, не больше `max` последних.
 * Сегодняшний день в ряд не входит: его показывают сами экраны «сейчас».
 */
export function historyMonthEnds(ctx: HistoryContext, max = HISTORY_MAX_MONTHS): IsoDate[] {
  const out: IsoDate[] = [];
  for (let h = 1; h <= max; h++) {
    const d = endOfMonth(addMonths(startOfMonth(ctx.today), -h));
    if (monthKey(d) < ctx.firstMonth) break;
    out.push(d);
  }
  return out.reverse();
}

/** Ряд по концам месяцев — одним вызовом. */
export function historySeries(state: AppState, today: IsoDate, max = HISTORY_MAX_MONTHS): { ctx: HistoryContext; points: HistoryPoint[] } | null {
  const ctx = historyContext(state, today);
  if (!ctx) return null;
  return { ctx, points: historyMonthEnds(ctx, max).map((d) => pointOn(ctx, d)) };
}

/** Что в восстановленной истории может быть неверно — словами для экрана, без терминов. */
export interface HistoryLimits {
  /** Ручные счета и имущество, которых в истории нет: название и дата, на которую введён баланс. */
  manual: { title: string; date: IsoDate }[];
  /** С какой даты приложение знает остатки долгов; null — заведённых долгов нет. */
  debtsKnownFrom: IsoDate | null;
  /** Первая операция в бэкапе: раньше неё истории нет. */
  firstDate: IsoDate | null;
}

export function historyLimits(ctx: HistoryContext): HistoryLimits {
  const manual = [...ctx.state.manualAccounts]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((m) => ({ title: m.title, date: m.balanceDate }));
  return { manual, debtsKnownFrom: ctx.debtsKnownFrom, firstDate: ctx.firstDate };
}
