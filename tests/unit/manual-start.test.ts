/**
 * D239: ручной старт без истории. До него приложение было читалкой бэкапа — человек без записей
 * видел пустое приложение: все шаги заперты «после импорта», ступени нет, «обычно уходит» 0.
 */
import { describe, expect, it } from 'vitest';
import { emptyState } from '../../engine/state';
import { buildOverview } from '../../engine/overview';
import { setupSteps, setupProgress } from '../../engine/setup';
import { dataAccuracy } from '../../engine/accuracy';
import { basketsTotal, manualStartOf, manualVsMeasured, spendSource, MANUAL_DIFF_ASK_PERCENT } from '../../engine/manual-start';
import { makeInstallment } from '../../engine/obligations';
import { tenge, type Money } from '../../engine/money';
import type { AppState } from '../../engine/state';

const TODAY = '2026-11-30' as never;
const card = (balance: number) => ({ id: 'm1', title: 'Карта', balance: tenge(balance), balanceDate: TODAY, liquidity: { kind: 'instant' as const }, comment: '' });
const salary = { id: 'sal', title: 'Зарплата', dayOfMonth: 5, amount: tenge(200_000), kind: 'work' as const };

/** Состояние ручного старта: деньги, доход, оценка трат — по отдельности, чтобы проверять неполноту. */
function manual(p: { money?: number; income?: boolean; spend?: number; baskets?: Record<string, Money>; obligation?: boolean } = {}): AppState {
  const s = emptyState();
  return {
    ...s,
    manualAccounts: p.money === undefined ? [] : [card(p.money)],
    obligations: p.obligation ? [makeInstallment({ id: 'ob', title: 'Аренда', owner: 'self', kind: 'debt', remaining: tenge(600_000), remainingAsOf: TODAY, payment: tenge(100_000), firstDate: '2026-12-01' })] : [],
    settings: {
      ...s.settings,
      incomeSchedule: p.income ? [salary] : [],
      ...(p.spend !== undefined || p.baskets ? { manualStart: { ...(p.spend !== undefined ? { monthlySpend: tenge(p.spend) } : {}), ...(p.baskets ? { baskets: p.baskets } : {}), filledAt: TODAY } } : {}),
    },
  };
}

describe('D239: ручной старт', () => {
  it('пустое приложение: считать нечем и приложение так и говорит', () => {
    const o = buildOverview(emptyState(), TODAY);
    expect(o.hasData).toBe(false);
    expect(dataAccuracy(emptyState(), TODAY, o).label).toBe('Нет данных');
  });

  it('первый раздел неполон — приложение по-прежнему считает, что данных нет, и называет, чего не хватает', () => {
    const st = manual({ money: 250_000 });
    const m = manualStartOf(st);
    expect(m.ready).toBe(false);
    expect(m.levels[0]!.missing).toEqual(['какой доход и когда приходит', 'сколько примерно уходит в месяц']);
    expect(buildOverview(st, TODAY).hasData).toBe(false);
  });

  it('первый раздел заполнен — приложение работает: капитал, свободно, обычные траты', () => {
    const st = manual({ money: 250_000, income: true, spend: 120_000 });
    expect(manualStartOf(st).ready).toBe(true);
    const o = buildOverview(st, TODAY);
    expect(o.hasData).toBe(true);
    expect(o.capital.net).toBe(tenge(250_000));
    expect(o.spend.usualMonthly).toBe(tenge(120_000));
    expect(o.spend.canSpend).toBeGreaterThan(0);
    expect(o.baseline.manual).toBe(true);
  });

  it('и говорит, что это оценка, а не записи', () => {
    const st = manual({ money: 250_000, income: true, spend: 120_000 });
    const o = buildOverview(st, TODAY);
    expect(o.baseline.explanation.map((x) => x.code)).toContain('baseline.manual');
    const a = dataAccuracy(st, TODAY, o);
    expect(a.label).toBe('По твоей оценке');
    expect(a.facts[0]!.ok).toBe(false);
    expect(a.facts[0]!.text).toContain('Истории трат нет');
  });

  it('шаги настройки без бэкапа — короткий список: обязательный закрыт ручным стартом, два «точнее» необязательны', () => {
    const st = manual({ money: 250_000, income: true, spend: 120_000 });
    const steps = setupSteps(st, TODAY);
    expect(steps[0]!.done).toBe(true);
    expect(steps[0]!.action.route).toBe('manual');
    expect(setupProgress(steps)).toEqual({ done: 1, total: 1 });
    expect(steps.some((s) => s.id === 'classes')).toBe(false);
  });

  it('второй раздел: платежи вычитаются, «свободно» падает', () => {
    const a = buildOverview(manual({ money: 250_000, income: true, spend: 120_000 }), TODAY);
    const b = buildOverview(manual({ money: 250_000, income: true, spend: 120_000, obligation: true }), TODAY);
    expect(b.spend.canSpend).toBeLessThan(a.spend.canSpend);
    expect(manualStartOf(manual({ money: 1, income: true, spend: 1, obligation: true })).levels[1]!.done).toBe(true);
  });

  it('третий раздел: сумма корзин заменяет общее число', () => {
    const st = manual({ money: 250_000, income: true, spend: 120_000, baskets: { base: tenge(60_000), housing: tenge(90_000) } });
    const m = manualStartOf(st);
    expect(basketsTotal(st.settings.manualStart)).toBe(tenge(150_000));
    expect(m.monthlySpend).toBe(tenge(150_000));
    expect(m.spendFrom).toBe('baskets');
    expect(buildOverview(st, TODAY).spend.usualMonthly).toBe(tenge(150_000));
  });
});

describe('D239: оценка против записей', () => {
  const declared = (spend: number): AppState => ({ ...manual({ money: 1, income: true, spend }) });

  it('разница считается в процентах от оценки', () => {
    const m = manualStartOf(declared(100_000));
    expect(manualVsMeasured(m, tenge(119_000))?.diffPercent).toBe(19);
    expect(manualVsMeasured(m, tenge(81_000))?.diffPercent).toBe(-19);
    expect(manualVsMeasured(m, null)).toBeNull();
  });

  it('по умолчанию считаем по записям, но спрашиваем — молча подменять нельзя', () => {
    const st = { ...declared(100_000), imported: { accounts: [], categories: [], tags: [], operations: [], reportedBalances: {}, warnings: [], meta: {} } as never };
    const pick = spendSource(st, tenge(140_000), 6);
    expect(pick.from).toBe('measured');
    expect(pick.value).toBe(tenge(140_000));
    expect(pick.ask?.diffPercent).toBe(40);
  });

  it('человек выбрал свою оценку — считаем по ней и больше не спрашиваем', () => {
    const base = declared(100_000);
    const st = { ...base, imported: {} as never, settings: { ...base.settings, manualStart: { ...base.settings.manualStart!, prefer: 'manual' as const } } };
    const pick = spendSource(st, tenge(140_000), 6);
    expect(pick.from).toBe('manual');
    expect(pick.value).toBe(tenge(100_000));
    expect(pick.ask).toBeNull();
  });

  it(`разница меньше ${MANUAL_DIFF_ASK_PERCENT}% вопроса не стоит`, () => {
    const st = { ...declared(100_000), imported: {} as never };
    expect(spendSource(st, tenge(110_000), 6).ask).toBeNull();
    expect(spendSource(st, tenge(116_000), 6).ask).not.toBeNull();
  });

  it('истории мало и оценки нет — приложение предлагает её дать', () => {
    const s = emptyState();
    const st = { ...s, imported: {} as never };
    expect(spendSource(st, tenge(0), 0).offerManual).toBe(true);
    expect(spendSource(st, tenge(50_000), 6).offerManual).toBe(false);
  });
});
