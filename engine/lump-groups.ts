/**
 * Крупные траты по одной, а не категорией целиком (D242).
 *
 * Владелец на своих данных: «не может у меня в месяц одна подписка стоить 2к, она не подлежит медиане»
 * и «нет возможности каждую отметить по отдельности».
 *
 * Что было не так. Категория «Подписки» за год дала 26 076 ₸, медиана обычного месяца — 0 ₸,
 * и прогноз предлагал размазать 2 173 ₸ в месяц. А внутри категории лежали две разные вещи:
 * Claude Pro 9 990 ₸ 13.10 и 12.11 — это подписка, которая идёт каждый месяц и дальше,
 * и Yandex+ 1 999 ₸ в июле — разовое. Ни одно из двух чисел не равно 2 173 ₸,
 * и ответить «да/нет» сразу за обе было нечем.
 *
 * Что делаем. Разбиваем траты категории на группы по описанию, по датам внутри группы
 * определяем периодичность, и спрашиваем про каждую отдельно её собственной суммой.
 * Деление «всего за год ÷ 12» остаётся только там, где ритма не видно.
 */
import { median, mulDiv, sum, ZERO, type Money } from './money';
import { daysBetween, monthKey, type IsoDate } from './date';
import type { ClassifiedOp } from './classify';

/** Как часто повторяется группа. */
export type Cadence = 'monthly' | 'quarterly' | 'half' | 'yearly' | 'once' | 'irregular';

export interface LumpGroup {
  /** Ключ ответа в настройках: `classId/описание`. */
  id: string;
  classId: string;
  /** Название категории — «Подписки». */
  classLabel: string;
  /** Что это — «Claude Pro»; для трат без описания «без описания · 9 990 ₸». */
  title: string;
  count: number;
  /** Типичная сумма одного платежа (медиана). */
  amount: Money;
  /** Всего за окно. */
  total: Money;
  cadence: Cadence;
  /** Раз в сколько месяцев; 0 — ритма нет. */
  everyMonths: number;
  /** Платят до сих пор: последний платёж не старше полутора интервалов. */
  active: boolean;
  /** Сколько это стоит в месяц, если продолжится. */
  monthly: Money;
  last: IsoDate;
  dates: IsoDate[];
  /** Группа собрана из мелочи, которую по отдельности спрашивать не о чем. */
  rest: boolean;
  /**
   * Спрашиваем ли про неё. Мелочь не спрашиваем, но и не выбрасываем:
   * она уже сидит в медиане обычного месяца, и вычитать медиану целиком из подтверждённых
   * было бы вычитанием дважды.
   */
  ask: boolean;
}

/** Описание в ключ: регистр и лишние пробелы не должны плодить разные группы. */
export function groupKey(comment: string): string {
  return comment.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** Периодичность по медиане промежутков между платежами. */
function cadenceOf(gapDays: number): { cadence: Cadence; everyMonths: number } {
  if (gapDays <= 10) return { cadence: 'irregular', everyMonths: 0 };
  if (gapDays <= 45) return { cadence: 'monthly', everyMonths: 1 };
  if (gapDays <= 135) return { cadence: 'quarterly', everyMonths: 3 };
  if (gapDays <= 250) return { cadence: 'half', everyMonths: 6 };
  if (gapDays <= 450) return { cadence: 'yearly', everyMonths: 12 };
  return { cadence: 'irregular', everyMonths: 0 };
}

/** Повторяющаяся трата меньше этого в месяц — отдельным вопросом не спрашиваем, сольём в «остальное». */
export const GROUP_MIN = 50000 as Money;
/**
 * Для разовой траты порог выше: у подписки спрашиваем про её цену, а разовая покупка
 * размазывается по году и в месяц весит мало — такие вопросы только засоряют экран.
 * Совпадает с `HIDDEN.lumpsMin`: ниже этого прогноз и категорию целиком не трогает.
 */
export const ONCE_MIN = 200000 as Money;

/**
 * Разложить траты одной категории за окно на группы.
 * `months` — длина окна в месяцах: по нему размазываются траты без ритма.
 */
export function lumpGroups(
  ops: readonly ClassifiedOp[],
  classId: string,
  classLabel: string,
  fromMonth: string,
  today: IsoDate,
  months: number,
): LumpGroup[] {
  const mine = ops.filter((x) => x.cls === classId && x.op.kind === 'expense' && monthKey(x.op.date) >= fromMonth && x.op.date < today);
  if (!mine.length) return [];
  const buckets = new Map<string, { title: string; items: { date: IsoDate; amount: Money }[] }>();
  for (const x of mine) {
    const comment = (x.op.comment ?? '').split('\n')[0]!.trim();
    const amount = (x.op as { amount: Money }).amount;
    const key = groupKey(comment) || `сумма:${amount}`;
    const title = comment || 'без описания';
    const b = buckets.get(key) ?? { title, items: [] };
    b.items.push({ date: x.op.date, amount });
    buckets.set(key, b);
  }

  const groups: LumpGroup[] = [];
  const small: { date: IsoDate; amount: Money }[] = [];
  for (const [key, b] of buckets) {
    const items = b.items.slice().sort((p, q) => (p.date < q.date ? -1 : p.date > q.date ? 1 : 0));
    const dates = items.map((i) => i.date);
    const amounts = items.map((i) => i.amount);
    const total = sum(amounts);
    const amount = median(amounts);
    const last = dates[dates.length - 1]!;
    let cadence: Cadence = 'once';
    let everyMonths = 0;
    if (items.length >= 2) {
      const gaps: number[] = [];
      for (let i = 1; i < dates.length; i++) gaps.push(daysBetween(dates[i - 1]!, dates[i]!));
      gaps.sort((p, q) => p - q);
      const g = gaps[Math.floor((gaps.length - 1) / 2)]!;
      // промежутки должны быть похожи: 90 и 153 дня — это не «раз в квартал», а просто две траты
      const steady = gaps[gaps.length - 1]! <= gaps[0]! * 1.5 + 7;
      // по двум платежам ритм считаем только когда он очевиден: месяц в месяц или год в год
      const clear = items.length >= 3 || (g >= 25 && g <= 35) || (g >= 355 && g <= 375);
      const c = steady && clear ? cadenceOf(g) : { cadence: 'irregular' as Cadence, everyMonths: 0 };
      cadence = c.cadence;
      everyMonths = c.everyMonths;
      if (everyMonths > 0 && daysBetween(last, today) > g * 1.6 + 10) {
        // платить перестали: ритм был, но последний платёж давно — считаем как разовое прошлое
        cadence = 'irregular';
        everyMonths = 0;
      }
    }
    const monthly = everyMonths > 0 ? (mulDiv(amount, 1, everyMonths) as Money) : (mulDiv(total, 1, Math.max(1, months)) as Money);
    if (monthly < (everyMonths > 0 ? GROUP_MIN : ONCE_MIN)) {
      small.push(...items);
      continue;
    }
    groups.push({
      id: `${classId}/${key}`,
      classId,
      classLabel,
      title: b.title.slice(0, 60),
      count: items.length,
      amount,
      total,
      cadence,
      everyMonths,
      active: everyMonths > 0,
      monthly,
      last,
      dates,
      rest: false,
      ask: true,
    });
  }

  if (small.length) {
    const total = sum(small.map((i) => i.amount));
    const monthly = mulDiv(total, 1, Math.max(1, months)) as Money;
    {
      const dates = small.map((i) => i.date).sort();
      groups.push({
        id: `${classId}/—остальное`,
        classId,
        classLabel,
        title: 'остальное по мелочи',
        count: small.length,
        amount: median(small.map((i) => i.amount)),
        total,
        cadence: 'irregular',
        everyMonths: 0,
        active: false,
        monthly,
        last: dates[dates.length - 1]!,
        dates,
        rest: true,
        ask: monthly >= ONCE_MIN,
      });
    }
  }
  groups.sort((a, b) => b.monthly - a.monthly);
  return groups;
}

/**
 * Ответ по группе: сначала её собственный, потом — старый ответ за всю категорию
 * (до D242 вопрос был один на категорию, и эти ответы должны продолжать работать).
 */
export function groupAnswer(lumps: Record<string, boolean> | undefined, g: LumpGroup): boolean | undefined {
  return lumps?.[g.id] ?? lumps?.[g.classId];
}

/** Сколько в месяц добавляют подтверждённые группы категории. */
export function confirmedMonthly(groups: readonly LumpGroup[], lumps: Record<string, boolean> | undefined): Money {
  return sum(groups.filter((g) => g.ask && groupAnswer(lumps, g) === true).map((g) => g.monthly)) || ZERO;
}

/** Мелочь, про которую не спрашивали: она уже входит в медиану обычного месяца. */
export function unaskedMonthly(groups: readonly LumpGroup[]): Money {
  return sum(groups.filter((g) => !g.ask).map((g) => g.monthly)) || ZERO;
}
