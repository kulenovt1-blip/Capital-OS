/**
 * D236 и D237 — находки прогона по множеству бэкапов (scripts/fuzz-backups.ts).
 *
 * D237: операция без категории считалась правкой баланса. У человека, который не пользуется категориями
 * (быстрая запись в MoneyManager), так помечались ВСЕ траты: «обычно уходит» 0 ₸, при этом шаг настройки
 * говорил «всё размечено», а «Точность» — «нет данных за 6 месяцев», хотя записи были.
 * D236: операции с датой вперёд давали «Последняя трата — -155 дн. назад» и зелёную галочку свежести.
 */
import { describe, expect, it } from 'vitest';
import { emptyState } from '../../engine/state';
import { buildOverview } from '../../engine/overview';
import { autoLabelCategories, confirmGuessedCategories } from '../../engine/simple';
import { classifyAll, uncategorizedFact, UNCATEGORIZED_ASK_MIN } from '../../engine/classify';
import { dataAccuracy } from '../../engine/accuracy';
import { setupSteps } from '../../engine/setup';
import { tenge } from '../../engine/money';
import { acc, cat, dataset, exp, inc } from '../support/build';

const TODAY = '2026-11-21' as never;
const cats = [cat('c-food', 'Продукты'), cat('c-sal', 'Зарплата', 'income')];

/** `comments` — комментарии трат без категории (по одной в месяц, 6 месяцев). */
function state(comments: string[], extra: ReturnType<typeof exp>[] = []) {
  const ops = [inc('2026-06-05', 'a', 200_000, 'c-sal'), ...extra];
  const months = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
  comments.forEach((c, i) => {
    const m = months[i % months.length]!;
    ops.push({ ...exp(`${m}-12`, 'a', 30_000, 'c-food'), categoryId: null, comment: c } as never);
  });
  return withMarkup(dataset({ accounts: [acc('a')], categories: cats, operations: ops }));
}

/** Состояние «категории размечены»: иначе шаг настройки спотыкается о неразмеченную категорию, а не о наш вопрос. */
function withMarkup(data: ReturnType<typeof dataset>) {
  const s = emptyState();
  const auto = autoLabelCategories(s.settings.classification, data, s.settings.classes);
  return { ...s, imported: data, importedAt: TODAY, settings: { ...s.settings, classification: confirmGuessedCategories(auto.settings), classes: auto.classes } };
}
const factOf = (st: ReturnType<typeof state>) => uncategorizedFact(st.imported!, st.settings.classification, TODAY);

describe('D237: траты без категории', () => {
  it('одна-две правки баланса вопроса не вызывают', () => {
    expect(factOf(state(['Корректировка баланса', 'Начальный остаток']))).toBeNull();
  });

  it('правки баланса не считаются тратами, сколько бы их ни было — по комментарию видно, что это правки', () => {
    expect(factOf(state(['Корректировка', 'Начальный остаток', 'Тех. остаток', 'Размен', 'Пересчёт', 'сверка']))).toBeNull();
  });

  it(`${UNCATEGORIZED_ASK_MIN} и больше трат без категории и без такого комментария — приложение спрашивает`, () => {
    const f = factOf(state(['', '', '']));
    expect(f?.count).toBe(3);
    expect(f?.total).toBe(tenge(90_000));
    expect(f?.answer).toBeNull();
    expect(factOf(state(['', '']))).toBeNull();
  });

  it('до ответа считаются правками: как было до D237, числа не меняются молча', () => {
    const st = state(['', '', '', '', '', '']);
    const ops = classifyAll(st.imported!, st.settings.classification).ops;
    expect(ops.filter((c) => c.cls === 'T_correction')).toHaveLength(6);
    expect(buildOverview(st, TODAY).spend.usualMonthly).toBe(tenge(0));
  });

  it('ответ «обычные траты» — в «Нужно проверить», и «обычно уходит» перестаёт быть нулём', () => {
    const st = state(['', '', '', '', '', '']);
    const answered = { ...st, settings: { ...st.settings, classification: { ...st.settings.classification, uncategorized: 'spending' as const } } };
    const ops = classifyAll(answered.imported!, answered.settings.classification).ops;
    expect(ops.filter((c) => c.cls === 'U_E_check')).toHaveLength(6);
    const o = buildOverview(answered, TODAY);
    expect(o.spend.usualMonthly).toBeGreaterThan(0);
    expect(o.spend.uncheckedMonthly).toBeGreaterThan(0);
    expect(factOf(answered)?.answer).toBe('spending');
  });

  it('шаг «Разметить категории» не говорит «всё размечено», пока вопрос открыт', () => {
    const st = state(['', '', '', '', '', '']);
    const step = (x: typeof st) => setupSteps(x, TODAY).find((s) => s.id === 'classes')!;
    expect(step(st).done).toBe(false);
    expect(step(st).status).toContain('без категории');
    const answered = { ...st, settings: { ...st.settings, classification: { ...st.settings.classification, uncategorized: 'correction' as const } } };
    expect(step(answered).done).toBe(true);
    expect(step(answered).status).toBe('всё размечено');
  });

  it('«Точность» называет настоящую причину нуля, а не «нет данных за 6 месяцев»', () => {
    const st = state(['', '', '', '', '', '']);
    const a = dataAccuracy(st, TODAY, buildOverview(st, TODAY));
    const zero = a.facts.find((f) => f.text.includes('Обычные траты посчитаны как 0'));
    expect(zero?.text).toContain('без категории');
    expect(a.facts.find((f) => f.text.startsWith('Истории трат'))?.text).toContain('почти вся без категорий');
  });
});

describe('D236: операции с датой вперёд', () => {
  const ahead = () => {
    const ops = [
      inc('2026-10-05', 'a', 200_000, 'c-sal'),
      exp('2026-10-12', 'a', 30_000, 'c-food'),
      exp('2027-04-12', 'a', 40_000, 'c-food'), // записал платёж вперёд
      exp('2027-05-12', 'a', 40_000, 'c-food'),
    ];
    return withMarkup(dataset({ accounts: [acc('a')], categories: cats, operations: ops }));
  };

  it('«последняя трата» считается по записям до сегодня, без отрицательных дней', () => {
    const st = ahead();
    const a = dataAccuracy(st, TODAY, buildOverview(st, TODAY));
    const last = a.facts.find((f) => f.text.includes('Последняя трата'))!;
    expect(last.text).not.toMatch(/-\d/);
    expect(last.text).toBe('Последняя трата — 40 дн. назад');
    expect(last.ok).toBe(false); // 40 дней — данные несвежие, и галочки быть не должно
  });

  it('и говорит, почему сумма может не совпадать с MoneyManager', () => {
    const st = ahead();
    const a = dataAccuracy(st, TODAY, buildOverview(st, TODAY));
    expect(a.facts.some((f) => f.text.includes('2 траты записаны датой вперёд'))).toBe(true);
  });

  it('без таких операций лишней строки нет', () => {
    const st = withMarkup(dataset({ accounts: [acc('a')], categories: cats, operations: [exp('2026-11-20', 'a', 1_000, 'c-food')] }));
    expect(dataAccuracy(st, TODAY, buildOverview(st, TODAY)).facts.some((f) => f.text.includes('датой вперёд'))).toBe(false);
  });
});
