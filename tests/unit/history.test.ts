/**
 * «Пройденный путь» (D222): деньги, долги и капитал на прошлую дату.
 * Главное, что проверяется: восстановленные числа — те же, что у «Динамики» на «Профиле» (одно определение на два экрана),
 * и честность границ — до первой операции истории нет, ручные счета в прошлое не тянутся.
 */
import { describe, it, expect } from 'vitest';
import { historyContext, historyLimits, historyMonthEnds, historySeries, pointOn, HISTORY_MAX_MONTHS } from '../../engine/history';
import { buildPositionSeries } from '../../engine/position/series';
import { positionViewOf } from '../../engine/position/view';
import { monthKey } from '../../engine/date';
import { personaState, PERSONA_TODAY } from '../support/personas';
import type { PersonaId } from '../../app/personas';
import { emptyState } from '../../engine/state';

const IDS: PersonaId[] = ['berik', 'serik', 'aliya', 'olzhas', 'dantal'];

describe('история: одно определение с «Динамикой»', () => {
  it('на датах ряда «Динамики» деньги, долг и капитал совпадают до тиына', () => {
    for (const id of IDS) {
      const st = personaState(id);
      const series = buildPositionSeries(st, PERSONA_TODAY);
      const ctx = historyContext(st, PERSONA_TODAY)!;
      expect(ctx, id).toBeTruthy();
      // [0] — сегодня, дальше концы месяцев: сверяем все точки, на которые у «Динамики» есть число
      series.dates.forEach((d, h) => {
        if (series.netConfirmed[h] === null) return;
        const p = pointOn(ctx, d);
        expect(p.net, `${id} капитал на ${d}`).toBe(series.netConfirmed[h]);
        expect(p.debt, `${id} долг на ${d}`).toBe(series.debt[h]);
        expect(p.payables, `${id} долг людям на ${d}`).toBe(series.payables[h]);
      });
    }
  });
});

describe('история: границы честности', () => {
  it('без операций истории нет', () => {
    expect(historyContext(emptyState(), PERSONA_TODAY)).toBeNull();
    expect(historySeries(emptyState(), PERSONA_TODAY)).toBeNull();
  });
  it('до первой операции точка помечена «нет данных»', () => {
    const st = personaState('serik');
    const ctx = historyContext(st, PERSONA_TODAY)!;
    expect(pointOn(ctx, '2000-01-31').hasData).toBe(false);
    expect(pointOn(ctx, ctx.firstDate!).hasData).toBe(true);
  });
  it('ряд начинается не раньше месяца первой операции и идёт по возрастанию', () => {
    const st = personaState('olzhas');
    const ctx = historyContext(st, PERSONA_TODAY)!;
    const ends = historyMonthEnds(ctx);
    expect(ends.length).toBeGreaterThan(0);
    expect(ends.length).toBeLessThanOrEqual(HISTORY_MAX_MONTHS);
    for (const d of ends) expect(monthKey(d) >= ctx.firstMonth).toBe(true);
    for (let i = 1; i < ends.length; i++) expect(ends[i]! > ends[i - 1]!).toBe(true);
    // последняя точка — конец последнего полного месяца, сегодняшний день в ряд не входит
    expect(ends[ends.length - 1]! < PERSONA_TODAY).toBe(true);
  });
  it('дата позже сегодняшней считается как сегодня: это прошлое, а не прогноз', () => {
    const st = personaState('serik');
    const ctx = historyContext(st, PERSONA_TODAY)!;
    expect(pointOn(ctx, '2030-01-01')).toEqual(pointOn(ctx, PERSONA_TODAY));
  });
  it('ручные счета и имущество в историю не входят', () => {
    // у Алии квартира заведена вручную: сегодняшние деньги «Профиля» её включают, история — нет
    const st = personaState('aliya');
    const ctx = historyContext(st, PERSONA_TODAY)!;
    const p = pointOn(ctx, PERSONA_TODAY);
    const v = positionViewOf(st, PERSONA_TODAY);
    expect(st.manualAccounts.length).toBeGreaterThan(0);
    expect(p.gross / 100).toBeLessThan(v.money.gross);
    const lim = historyLimits(ctx);
    expect(lim.manual.length).toBe(st.manualAccounts.length);
    expect(lim.manual[0]!.date).toBeTruthy();
  });
  it('долг до даты, на которую введён остаток, помечен как восстановленный', () => {
    const st = personaState('serik');
    const ctx = historyContext(st, PERSONA_TODAY)!;
    expect(ctx.debtsKnownFrom).toBeTruthy();
    expect(pointOn(ctx, '2025-09-30').debtGuessed).toBe(true);
    expect(pointOn(ctx, PERSONA_TODAY).debtGuessed).toBe(false);
  });
});

describe('история: деньги на дату — то же, что сегодня, но с другой датой', () => {
  it('деньги растут и падают вместе с операциями, а не стоят на месте', () => {
    const r = historySeries(personaState('olzhas'), PERSONA_TODAY)!;
    const vals = r.points.map((p) => p.gross);
    expect(vals.length).toBeGreaterThan(6);
    expect(new Set(vals).size).toBeGreaterThan(1);
  });
  it('капитал = деньги − долг в каждой точке', () => {
    for (const id of IDS) {
      const r = historySeries(personaState(id), PERSONA_TODAY)!;
      for (const p of r.points) expect(p.net, `${id} ${p.date}`).toBe(p.gross - p.debt);
    }
  });
});
