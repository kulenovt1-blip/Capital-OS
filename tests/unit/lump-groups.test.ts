import { describe, expect, it } from 'vitest';
import { lumpGroups, groupAnswer, confirmedMonthly, unaskedMonthly, groupKey, type LumpGroup } from '../../engine/lump-groups';
import { tenge, tiyn, type Money } from '../../engine/money';
import type { ClassifiedOp } from '../../engine/classify';

/** Расход в категории `cls` — только те поля, которые читает разбор на группы. */
function exp(date: string, amount: number, comment: string, cls = 'E_subs'): ClassifiedOp {
  return { cls, op: { kind: 'expense', id: `${date}-${amount}-${comment}`, date, amount: tenge(amount), accountId: 'card', categoryId: null, tagIds: [], comment } } as unknown as ClassifiedOp;
}
const groups = (ops: ClassifiedOp[], today = '2026-12-02', months = 12) => lumpGroups(ops, 'E_subs', 'Расход: Подписки', '2025-12', today, months);
const by = (gs: LumpGroup[], t: string) => gs.find((g) => g.title === t)!;

describe('D242: крупные траты разбираются по одной', () => {
  // случай владельца: в категории «Подписки» за год 26 076 ₸, обычный месяц 0 ₸,
  // а внутри — Claude Pro каждый месяц и разовый Yandex+. Среднее 2 173 ₸ не равно ни одному из них.
  const real = [
    exp('2026-07-25', 1_999, 'Yandex+'),
    exp('2026-10-13', 9_990, 'Claude Pro'),
    exp('2026-11-12', 9_990, 'Claude Pro'),
  ];

  it('подписка узнаётся по двум платежам месяц в месяц и стоит свою цену, а не «всё за год ÷ 12»', () => {
    const g = by(groups(real), 'Claude Pro');
    expect(g.cadence).toBe('monthly');
    expect(g.count).toBe(2);
    expect(g.monthly).toBe(tenge(9_990));
    expect(g.active).toBe(true);
  });

  it('разовая мелочь отдельным вопросом не спрашивается, но из счёта не пропадает', () => {
    // Yandex+ раз в год — это 166 ₸ в месяц: вопрос о такой сумме только мешает,
    // а выбросить её нельзя — она уже сидит в медиане обычного месяца
    const gs = groups(real);
    expect(gs.filter((g) => g.ask).map((g) => g.title)).toEqual(['Claude Pro']);
    expect(unaskedMonthly(gs)).toBe(tiyn(16_658));
  });

  it('у каждой группы свой ключ ответа — можно ответить по отдельности', () => {
    const gs = groups([...real, exp('2026-05-04', 12_000, 'Spotify'), exp('2026-08-04', 12_000, 'Spotify'), exp('2026-11-04', 12_000, 'Spotify')]);
    expect(gs.filter((g) => g.ask).map((g) => g.id).sort()).toEqual(['E_subs/claude pro', 'E_subs/spotify']);
    const answers = { 'E_subs/claude pro': true, 'E_subs/spotify': false };
    expect(confirmedMonthly(gs, answers)).toBe(tenge(9_990));
    expect(groupAnswer(answers, by(gs, 'Spotify'))).toBe(false);
  });

  it('раз в квартал — цена делится на три', () => {
    const gs = groups([exp('2026-02-04', 12_000, 'Spotify'), exp('2026-05-04', 12_000, 'Spotify'), exp('2026-08-04', 12_000, 'Spotify'), exp('2026-11-04', 12_000, 'Spotify')]);
    expect(by(gs, 'Spotify').cadence).toBe('quarterly');
    expect(by(gs, 'Spotify').monthly).toBe(tenge(4_000));
  });

  it('скачущие промежутки — это не ритм, такие траты размазываются по окну', () => {
    // 90 и 153 дня — «раз в полгода» тут выдумка
    const gs = groups([exp('2025-12-08', 30_000, 'ремонт'), exp('2026-03-08', 30_000, 'ремонт'), exp('2026-08-08', 30_000, 'ремонт')]);
    expect(by(gs, 'ремонт').cadence).toBe('irregular');
    expect(by(gs, 'ремонт').monthly).toBe(tenge(7_500));
  });

  it('перестал платить — ритм не продлеваем в будущее', () => {
    const gs = groups([exp('2026-01-10', 9_990, 'Netflix'), exp('2026-02-10', 9_990, 'Netflix'), exp('2026-03-10', 9_990, 'Netflix')]);
    const g = by(gs, 'Netflix');
    expect(g.active).toBe(false);
    expect(g.monthly).toBe(tiyn(249_750)); // 29 970 ₸ за три месяца, размазано по окну в 12
  });

  it('старый ответ за всю категорию продолжает работать, пока нет ответа по группе', () => {
    const gs = groups(real);
    expect(groupAnswer({ E_subs: true }, gs[0]!)).toBe(true);
    expect(groupAnswer({ E_subs: true, 'E_subs/claude pro': false }, gs[0]!)).toBe(false);
  });

  it('описание в ключ: регистр и лишние знаки не плодят разные группы', () => {
    expect(groupKey('  Claude  PRO. ')).toBe('claude  pro'.replace(/\s+/g, ' '));
    expect(groups([exp('2026-10-13', 9_990, 'Claude Pro'), exp('2026-11-12', 9_990, 'claude pro')])[0]!.count).toBe(2);
  });

  it('без описания траты группируются по сумме', () => {
    const gs = groups([exp('2026-09-13', 9_990, ''), exp('2026-10-13', 9_990, ''), exp('2026-11-12', 9_990, '')]);
    expect(gs[0]!.title).toBe('без описания');
    expect(gs[0]!.monthly).toBe(tenge(9_990));
  });
});
