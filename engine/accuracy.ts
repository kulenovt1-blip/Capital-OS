/**
 * «Точность расчётов»: насколько приложению можно верить с тем, что у него есть (аудит UX, бэкап мамы: пустая история молча давала нули).
 * Это не математика модели, а честная оценка полноты данных по пяти фактам; формулы и цифры приложения она не меняет.
 */
import type { AppState } from './state';
import type { Overview } from './overview';
import type { IsoDate } from './date';
import { daysBetween, fullMonthsBefore } from './date';
import { uncategorizedFact } from './classify';
import { manualStartOf } from './manual-start';
import { plural } from './explain';

export type AccuracyLevel = 'none' | 'low' | 'mid' | 'good';

export interface AccuracyFact {
  ok: boolean;
  text: string;
  /** Что сделать, чтобы стало лучше (нет — если не зависит от человека). */
  fix?: { text: string; href: string };
}

export interface Accuracy {
  level: AccuracyLevel;
  label: string;
  /** Одна фраза: чего это стоит для цифр. */
  meaning: string;
  facts: AccuracyFact[];
  /** Сколько из 6 прошлых полных месяцев содержат хотя бы 5 трат. */
  filledMonths: number;
}

const MIN_OPS = 5;

/** Сколько дней суммы, введённые руками, ещё считаются свежими: дальше их надо обновить (D239). */
export const MANUAL_MONEY_FRESH_DAYS = 14;

export function dataAccuracy(state: AppState, today: IsoDate, o: Overview): Accuracy {
  if (!state.imported) {
    // D239: ручной старт — числа есть, но это оценка человека, и панель говорит именно это, а не «нет данных»
    const m = manualStartOf(state);
    if (!m.ready) return { level: 'none', label: 'Нет данных', meaning: 'Загрузи бэкап MoneyManager или заполни своё положение вручную.', facts: [], filledMonths: 0 };
    const dateOf = state.manualAccounts.reduce<string | null>((acc, a) => (acc === null || a.balanceDate > acc ? a.balanceDate : acc), null);
    const moneyAge = dateOf ? daysBetween(dateOf, today) : null;
    const moneyFresh = moneyAge !== null && moneyAge >= 0 && moneyAge <= MANUAL_MONEY_FRESH_DAYS;
    const lvl2 = m.levels[1]!.done;
    const lvl3 = m.levels[2]!.done;
    return {
      level: 'low',
      label: 'По твоей оценке',
      meaning: 'Это не измерение, а то, что ты сам про себя сказал. Числа работают, но проверить их пока нечем.',
      facts: [
        { ok: false, text: 'Истории трат нет — «обычно уходит» взято из твоей оценки', fix: { text: 'Загрузить бэкап MoneyManager', href: '#/import' } },
        {
          ok: moneyFresh,
          text: moneyAge === null ? 'Деньги на счетах не указаны' : moneyAge === 0 ? 'Деньги на счетах указаны сегодня' : `Деньги на счетах указаны ${moneyAge} дн. назад`,
          ...(moneyFresh ? {} : { fix: { text: 'Обновить суммы на счетах', href: '#/manual' } }),
        },
        { ok: state.settings.incomeSchedule.length > 0, text: state.settings.incomeSchedule.length > 0 ? 'Доход задан' : 'Доход не задан', ...(state.settings.incomeSchedule.length ? {} : { fix: { text: 'Добавить доход', href: '#/manual' } }) },
        { ok: lvl2, text: lvl2 ? 'Обязательные платежи указаны' : 'Обязательные платежи не указаны — «свободно» может быть завышено', ...(lvl2 ? {} : { fix: { text: 'Указать платежи', href: '#/manual/level2' } }) },
        { ok: lvl3, text: lvl3 ? 'Траты разбиты по корзинам' : 'Траты одним числом — разбивка по корзинам сделает запас и прогноз точнее', ...(lvl3 ? {} : { fix: { text: 'Разбить траты', href: '#/manual/level3' } }) },
      ],
      filledMonths: 0,
    };
  }
  const months = fullMonthsBefore(today, 6);
  const per = new Map<string, number>();
  let last: string | null = null;
  let ahead = 0;
  for (const op of state.imported.operations) {
    if (op.kind !== 'expense') continue;
    // операции с датой вперёд (человек записал будущие платежи) не делают данные свежими и не считаются
    // «последней тратой»: иначе выходило «Последняя трата — -155 дн. назад» и зелёная галочка свежести (D236)
    if (op.date > today) {
      ahead++;
      continue;
    }
    const m = op.date.slice(0, 7);
    per.set(m, (per.get(m) ?? 0) + 1);
    if (last === null || op.date > last) last = op.date;
  }
  const filled = months.filter((m) => (per.get(m) ?? 0) >= MIN_OPS).length;
  const uncat = uncategorizedFact(state.imported, state.settings.classification, today);
  const age = last ? daysBetween(last, today) : null;
  const recent = age !== null && age <= 14;
  const reconcileOk = !!o.reconcile?.ok;
  const hasIncome = state.settings.incomeSchedule.length > 0;
  // история «есть», но если она вся без категорий, судить по ней нельзя — галочку не ставим (D237)
  const historyOk = filled >= 5 && !(uncat !== null && uncat.answer === null && uncat.share > 0.5);
  const facts: AccuracyFact[] = [
    {
      ok: historyOk,
      text: uncat !== null && uncat.answer === null && uncat.share > 0.5 ? `Истории трат: ${filled} из 6 прошлых месяцев, но почти вся без категорий` : `Истории трат: ${filled} из 6 прошлых месяцев`,
      ...(historyOk ? {} : { fix: { text: filled < 3 ? `Нужно вести записи ещё ${3 - filled} мес. — до этого «обычно уходит», запас и ступень приблизительны` : 'Чем больше полных месяцев с записями, тем надёжнее запас', href: '#/data' } }),
    },
    {
      ok: recent,
      text: age === null ? 'Свежих трат нет' : age === 0 ? 'Последняя трата — сегодня' : `Последняя трата — ${age} дн. назад`,
      ...(recent ? {} : { fix: { text: 'Выгрузи свежий бэкап MoneyManager', href: '#/import' } }),
    },
    { ok: reconcileOk, text: reconcileOk ? 'Остатки на счетах сошлись с MoneyManager' : 'Остатки на счетах не сошлись', ...(reconcileOk ? {} : { fix: { text: 'Открой сверку', href: '#/import' } }) },
    { ok: hasIncome, text: hasIncome ? 'Расписание доходов задано' : 'Доходы не заданы — прогноз идёт «вслепую»', ...(hasIncome ? {} : { fix: { text: 'Добавь доход', href: '#/incomes' } }) },
    // D236: иначе человек видит в приложении одну сумму, в MoneyManager другую и не понимает, кто из них врёт
    ...(ahead > 0
      ? [{
          ok: true as const,
          text: `${ahead} ${plural(ahead, 'трата записана', 'траты записаны', 'трат записаны')} датой вперёд: в сегодняшние числа они не входят, а в MoneyManager баланс их уже учитывает — поэтому суммы могут не совпадать`,
          fix: { text: 'Посмотреть траты в данных', href: '#/data' },
        }]
      : []),
    o.baseline.partialDays !== undefined
      ? { ok: false, text: `«Обычно уходит» оценено по ${o.baseline.partialDays} дням записей — это грубо, пока нет полного месяца` }
      : o.baseline.median > 0
        ? { ok: true, text: 'Обычные траты посчитаны' }
        : // D237: раньше причина была одна на все случаи — «нет данных за 6 месяцев», даже когда записи есть, просто без категорий
          uncat !== null && uncat.answer !== 'spending'
          ? { ok: false, text: `Обычные траты посчитаны как 0: записи есть, но ${uncat.count} из них без категории и пока считаются правками баланса`, fix: { text: 'Сказать, что это за траты', href: '#/classes/uncategorized' } }
          : { ok: false, text: 'Обычные траты посчитаны как 0 — нет данных за 6 месяцев' },
  ];
  const level: AccuracyLevel = filled < 3 || !reconcileOk || !hasIncome ? 'low' : historyOk && recent ? 'good' : 'mid';
  const label = level === 'low' ? 'Низкая' : level === 'mid' ? 'Средняя' : 'Хорошая';
  const meaning =
    level === 'low'
      ? 'Цифры приблизительные: запас, ступень и прогноз могут сильно отличаться от реальности.'
      : level === 'mid'
        ? 'Цифрам можно доверять в целом, но запас и динамика ещё могут уточниться.'
        : 'Данных хватает: приложение опирается на полную историю.';
  return { level, label, meaning, facts, filledMonths: filled };
}
