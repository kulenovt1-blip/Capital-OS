/**
 * Ручной старт (D239): человек заполняет своё положение сам, пока истории в MoneyManager нет.
 *
 * Зачем. До этого приложение было читалкой бэкапа: без него `hasData` — ложь, все шаги настройки заперты
 * на «после импорта», «Положение» без ступени, «обычно уходит» 0. Человек, который только начал вести учёт
 * (или ещё не начал), не мог пользоваться приложением вообще — а именно ему совет нужнее всего.
 *
 * Три раздела, решение владельца: первый обязательный, второй и третий — для точности.
 *   1. Деньги, доход, сколько уходит в месяц → приложение считает и показывает всё главное.
 *   2. Обязательные платежи → «свободно» перестаёт быть завышенным, ступень становится верной.
 *   3. Разбивка трат по корзинам → ближе к тому, как потом ляжет настоящая история.
 *
 * Данные первого и третьего разделов — **оценка человека**, и приложение об этом говорит везде, где
 * показывает производные числа: это не измерение, а то, что человек сам про себя думает. Когда появится
 * настоящий бэкап, приложение сравнивает оценку с записями и даёт человеку выбрать (D239, часть 2).
 */
import { add, sum, ZERO, type Money } from './money';
import type { IsoDate } from './date';
import { money, step, type Explanation } from './explain';
import type { AppState } from './state';

/** Корзины третьего раздела: те же понятия, что в «Раскладке трат», чтобы оценка и история говорили об одном. */
export const MANUAL_BASKETS = [
  ['base', 'Еда и повседневное', 'продукты, бытовое, связь'],
  ['housing', 'Жильё', 'аренда, коммунальные'],
  ['transport', 'Дорога', 'транспорт, бензин, такси'],
  ['fun', 'Удовольствия', 'кафе, развлечения, подписки'],
  ['other', 'Остальное', 'одежда, здоровье, помощь родным'],
] as const;
export type ManualBasket = (typeof MANUAL_BASKETS)[number][0];

export interface ManualStart {
  /** Раздел 1: сколько уходит в месяц, по оценке человека. */
  monthlySpend?: Money;
  /** Насколько человек уверен в этой сумме: сам сказал. */
  spendConfidence?: 'known' | 'rough';
  /** Раздел 3: разбивка по корзинам. Если заполнена, сумма корзин — и есть оценка трат. */
  baskets?: Partial<Record<ManualBasket, Money>>;
  /** Когда заполняли: оценка стареет, и об этом надо говорить. */
  filledAt?: IsoDate;
  /** Человек сам закрыл ручной старт («дальше смотрю по записям»), даже если истории мало. */
  dismissed?: true;
  /**
   * Что считать главным, когда есть и оценка, и записи (D239, часть 2): решение человека после того,
   * как приложение показало ему разницу. Не задано — приложение предпочитает записи и показывает сравнение.
   */
  prefer?: 'manual' | 'measured';
  /** Записи, с которыми уже сравнивали: пока медиана та же, второй раз не спрашиваем. */
  comparedWith?: Money;
}

/** Полных месяцев истории, при которых приложение ещё предлагает дополнить оценкой вручную (его же порог «можно судить»). */
export const MANUAL_OFFER_MONTHS = 3;

export type ManualLevel = 1 | 2 | 3;

export interface ManualLevelState {
  level: ManualLevel;
  title: string;
  /** Что даёт заполнение этого раздела. */
  gives: string;
  done: boolean;
  /** Чего не хватает, словами человека. */
  missing: string[];
}

export interface ManualStartState {
  /** Есть ли чем считать без бэкапа: заполнен первый раздел. */
  ready: boolean;
  levels: ManualLevelState[];
  /** Оценка трат в месяц: сумма корзин, если заполнены, иначе одно число из первого раздела. */
  monthlySpend: Money | null;
  /** Откуда взялась оценка — для «Как посчитано». */
  spendFrom: 'baskets' | 'single' | null;
  filledAt: IsoDate | null;
  confidence: 'known' | 'rough' | null;
}

/** Сумма корзин третьего раздела; null — ни одна не заполнена. */
export function basketsTotal(m: ManualStart | undefined): Money | null {
  if (!m?.baskets) return null;
  const vals = MANUAL_BASKETS.map(([k]) => m.baskets![k]).filter((v): v is Money => typeof v === 'number');
  return vals.length ? sum(vals) : null;
}

/** Деньги, заведённые вручную: только они и есть «сколько у меня есть» без бэкапа. */
function manualMoney(state: AppState): Money {
  let s: Money = ZERO;
  for (const a of state.manualAccounts) s = add(s, a.balance);
  return s;
}

export function manualStartOf(state: AppState): ManualStartState {
  const m = state.settings.manualStart;
  const fromBaskets = basketsTotal(m);
  const spend = fromBaskets ?? m?.monthlySpend ?? null;
  const hasMoney = state.manualAccounts.length > 0;
  const hasIncome = state.settings.incomeSchedule.length > 0;
  const hasSpend = spend !== null && spend > 0;
  const obligations = state.obligations.length > 0;

  const missing1: string[] = [];
  if (!hasMoney) missing1.push('сколько сейчас денег на счетах');
  if (!hasIncome) missing1.push('какой доход и когда приходит');
  if (!hasSpend) missing1.push('сколько примерно уходит в месяц');

  const levels: ManualLevelState[] = [
    {
      level: 1,
      title: 'Главное',
      gives: 'приложение начнёт считать: свободные деньги, запас, ступень, прогноз',
      done: missing1.length === 0,
      missing: missing1,
    },
    {
      level: 2,
      title: 'Обязательные платежи',
      gives: 'без них «свободно» завышено, а ступень неверная: платежи не вычитаются',
      done: obligations,
      missing: obligations ? [] : ['аренда, кредиты, рассрочки, подписки — если они есть'],
    },
    {
      level: 3,
      title: 'Из чего состоят траты',
      gives: 'точнее запас и прогноз, и оценку легче сравнить с записями, когда они появятся',
      done: fromBaskets !== null,
      missing: fromBaskets !== null ? [] : ['разбивка по корзинам: еда, жильё, дорога, удовольствия, остальное'],
    },
  ];
  return {
    ready: missing1.length === 0,
    levels,
    monthlySpend: spend,
    spendFrom: fromBaskets !== null ? 'baskets' : m?.monthlySpend ? 'single' : null,
    filledAt: m?.filledAt ?? null,
    confidence: m?.spendConfidence ?? null,
    ...(hasMoney ? {} : {}),
  };
}

/** Короткая строка о том, что числа держатся на оценке человека, а не на записях. */
export function manualStartNote(s: ManualStartState): string {
  const when = s.filledAt ? ` от ${s.filledAt.slice(8, 10)}.${s.filledAt.slice(5, 7)}` : '';
  const sure = s.confidence === 'rough' ? ' Ты отметил, что сумма трат примерная.' : '';
  return `Числа держатся на твоей оценке${when}, а не на записях из MoneyManager.${sure}`;
}

/** Шаги «Как посчитано» для трат, взятых из ручного старта. */
export function manualSpendExplanation(s: ManualStartState): Explanation {
  if (s.monthlySpend === null) return [];
  const out: Explanation = [
    step('baseline.manual', `Обычные траты: ${money(s.monthlySpend)} — ${s.spendFrom === 'baskets' ? 'сумма корзин, которые ты заполнил' : 'твоя оценка, одним числом'}`, { level: 'warn', amount: s.monthlySpend }),
  ];
  if (s.confidence === 'rough') out.push(step('baseline.manual.rough', 'Ты отметил, что сумма примерная — значит, запас и прогноз тоже примерные', { level: 'warn' }));
  return out;
}

/**
 * Сравнение оценки с записями: когда появился бэкап, человек видит, насколько промахнулся, и решает сам (D239).
 * `measured` — медиана по записям; null — записей всё ещё мало.
 */
export interface ManualVsMeasured {
  declared: Money;
  measured: Money;
  /** Разница в процентах от оценки, со знаком: +19 означает «по записям на 19% больше». */
  diffPercent: number;
}
export function manualVsMeasured(s: ManualStartState, measured: Money | null): ManualVsMeasured | null {
  if (s.monthlySpend === null || s.monthlySpend <= 0 || measured === null || measured <= 0) return null;
  return { declared: s.monthlySpend, measured, diffPercent: Math.round(((measured - s.monthlySpend) / s.monthlySpend) * 100) };
}

/**
 * Какое число трат показывать, когда есть и оценка человека, и записи (D239).
 *
 * Правила по решению владельца: записи точнее оценки, поэтому по умолчанию берутся они. Но молча
 * подменять число нельзя — человек должен увидеть, насколько промахнулся, и решить сам. Пока он не решил,
 * приложение считает по записям и показывает сравнение.
 */
export interface SpendSource {
  value: Money;
  from: 'measured' | 'manual';
  /** Сравнение, которое стоит показать человеку: есть оба числа, разница заметна и он ещё не выбирал. */
  ask: ManualVsMeasured | null;
  /** Истории мало — приложение предлагает дополнить её оценкой вручную. */
  offerManual: boolean;
}

export function spendSource(state: AppState, measured: Money, measuredMonths: number): SpendSource {
  const m = manualStartOf(state);
  const declared = m.monthlySpend;
  const enough = measuredMonths >= MANUAL_OFFER_MONTHS;
  const thin = measured <= 0 || !enough;
  const offerManual = state.imported !== null && thin && declared === null && !state.settings.manualStart?.dismissed;
  if (declared === null) return { value: measured, from: 'measured', ask: null, offerManual };
  if (measured <= 0) return { value: declared, from: 'manual', ask: null, offerManual: false };
  const cmp = manualVsMeasured(m, measured);
  const prefer = state.settings.manualStart?.prefer;
  // спрашиваем один раз на эту медиану и только когда разница заметна: иначе вопрос ради вопроса
  const asked = state.settings.manualStart?.comparedWith === measured;
  const ask = cmp !== null && prefer === undefined && !asked && Math.abs(cmp.diffPercent) >= MANUAL_DIFF_ASK_PERCENT ? cmp : null;
  return { value: prefer === 'manual' ? declared : measured, from: prefer === 'manual' ? 'manual' : 'measured', ask, offerManual: false };
}

/** С какой разницы между оценкой и записями стоит спрашивать: меньше — шум. */
export const MANUAL_DIFF_ASK_PERCENT = 15;
