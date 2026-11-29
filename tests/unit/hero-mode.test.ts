/**
 * Главная цифра «Обзора» (D229, находка 4 аудита 11): что именно стоит наверху.
 * Проверяются оба случая, из-за которых решение и принималось: месячная дыра не должна превращаться в «не хватает 1 205 ₸»,
 * а остаток карты за день до зарплаты не должен делиться на один день и называться дневным бюджетом.
 */
import { describe, it, expect } from 'vitest';
import { buildOverview, heroMode, HERO_SOON_DAYS, positionViewOf, type Overview } from '../../engine/index';
import { personaState, PERSONA_TODAY } from '../support/personas';
import type { PersonaId } from '../../app/personas';

const modeOf = (id: PersonaId) => {
  const st = personaState(id);
  const o = buildOverview(st, PERSONA_TODAY);
  const v = positionViewOf(st, PERSONA_TODAY);
  return { o, mode: heroMode(o, v.status === 'ok' ? v.runway : null) };
};

describe('главная цифра: месячный минус важнее окна', () => {
  it('у Берика (дыра ≈110 тыс ₸ в месяц) наверху месячный минус, а не остаток трёх дней', () => {
    const { o, mode } = modeOf('berik');
    expect(mode.kind).toBe('deficit');
    if (mode.kind !== 'deficit') return;
    // то же число, что «План» показывает условием «Доходы покрывают расходы»
    expect(mode.monthly).toBeGreaterThan(50_000_00);
    // окно до дохода при этом маленькое — именно оно и вводило в заблуждение
    expect(Math.abs(o.spend.canSpend)).toBeLessThan(mode.monthly / 10);
  });
  it('без месячного минуса наверху остаётся «свободно»', () => {
    for (const id of ['serik', 'aliya', 'olzhas', 'dantal'] as PersonaId[]) {
      expect(modeOf(id).mode.kind, id).toBe('free');
    }
  });
});

describe('главная цифра: короткое окно', () => {
  it('у Олжаса доход завтра — «в день» не показываем', () => {
    const { o, mode } = modeOf('olzhas');
    expect(mode.kind === 'free' && mode.soon).toBe(true);
    expect(o.spend.days).toBeLessThanOrEqual(HERO_SOON_DAYS);
  });
  it('окно длиннее трёх дней — «в день» показываем', () => {
    const o = buildOverview(personaState('olzhas'), PERSONA_TODAY);
    const far: Overview = { ...o, spend: { ...o.spend, days: HERO_SOON_DAYS + 1 } };
    const mode = heroMode(far, null);
    expect(mode.kind === 'free' && mode.soon).toBe(false);
  });
  it('без расписания доходов (горизонт 30 дней) это не «вот-вот»', () => {
    const o = buildOverview(personaState('olzhas'), PERSONA_TODAY);
    const noSchedule: Overview = { ...o, nextIncome: { ...o.nextIncome, source: 'default' }, spend: { ...o.spend, days: 1 } };
    const mode = heroMode(noSchedule, null);
    expect(mode.kind === 'free' && mode.soon).toBe(false);
  });
});

describe('главная цифра: нехватка на картах', () => {
  it('минус на картах при деньгах в копилках — предлагаем перевести', () => {
    const o = buildOverview(personaState('olzhas'), PERSONA_TODAY);
    const tight: Overview = { ...o, spend: { ...o.spend, canSpend: -50_000_00 as never } };
    expect(heroMode(tight, null).kind).toBe('transfer');
  });
  it('минус на картах и копилок нет — просто «не хватает»', () => {
    const o = buildOverview(personaState('berik'), PERSONA_TODAY);
    const tight: Overview = { ...o, spend: { ...o.spend, canSpend: -50_000_00 as never, inSavings: 0 as never, locked: [] } };
    expect(heroMode(tight, { status: 'no_deficit', deficit: 0 }).kind).toBe('gap');
  });
});
