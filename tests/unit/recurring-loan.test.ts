/**
 * D235: регулярный платёж, который на самом деле кредит.
 * Случай из бэкапа друга владельца: «Ипотека» 70 000 ₸ × 60 мес. и «Кредит» 124 262 ₸ × 12 мес. заведены
 * регулярными платежами. У `recurring` остаток всегда ноль и в долги он не входит, поэтому приложение
 * считало его ежемесячную нагрузку (177 606 ₸), но долгов показывало 20 033 ₸ — капитал был завышен.
 */
import { describe, expect, it } from 'vitest';
import { convertRecurringToLoan, loanLikeRecurring, makeInstallment, makeRecurring, obligationStatus, totalRemaining, RECURRING_LOAN_MIN_PAYMENTS, type Obligation } from '../../engine/obligations';
import { tenge } from '../../engine/money';

const TODAY = '2026-11-21' as never;
const rec = (title: string, amount: number, months: number, first = '2026-11-27') =>
  makeRecurring({ id: `ob-${title}`, title, owner: 'self', amount: tenge(amount), firstDate: first as never, months });
const NO_DATA = { operations: [], tags: [] };
const statuses = (obs: readonly Obligation[]) => obs.map((o) => obligationStatus(o, NO_DATA, TODAY, { matchWindowDays: 5 }));
const ask = (obs: readonly Obligation[], answered: string[] = []) => loanLikeRecurring(obs, statuses(obs), answered);

describe('D235: регулярный платёж, похожий на кредит', () => {
  it('спрашивает по названию, даже если график короткий: «Кредит» 124 262 ₸ × 12', () => {
    const [f] = ask([rec('Кредит', 124_262, 12)]);
    expect(f?.reason).toBe('title');
    expect(f?.left).toBe(12);
    expect(f?.suggested).toBe(tenge(1_491_144)); // сумма оставшихся платежей — то, что подставляется в вопрос
  });

  it('спрашивает по длине графика, даже если название нейтральное', () => {
    expect(ask([rec('Платёж', 70_000, RECURRING_LOAN_MIN_PAYMENTS)])[0]?.reason).toBe('long');
    expect(ask([rec('Платёж', 70_000, RECURRING_LOAN_MIN_PAYMENTS - 1)])).toEqual([]);
  });

  it('подписки не трогает: короткий график и обычное название', () => {
    expect(ask([rec('Netflix', 4_990, 12), rec('Интернет', 7_000, 12), rec('Аренда', 150_000, 12)])).toEqual([]);
  });

  it('ответ «это подписка» запоминается — больше не спрашивает', () => {
    const obs = [rec('Ипотека', 70_000, 60)];
    expect(ask(obs)).toHaveLength(1);
    expect(ask(obs, ['ob-Ипотека'])).toEqual([]);
  });

  it('долг и рассрочку не переспрашивает — у них остаток уже есть', () => {
    const inst = makeInstallment({ id: 'ob-i', title: 'Ипотека', owner: 'self', kind: 'debt', remaining: tenge(4_200_000), remainingAsOf: TODAY, payment: tenge(70_000), firstDate: '2026-12-20' as never });
    expect(loanLikeRecurring([inst], statuses([inst]))).toEqual([]);
  });

  it('превращение в кредит: остаток попадает в долги, платёж и дата сохраняются', () => {
    const before = rec('Ипотека', 70_000, 60, '2026-12-20');
    expect(totalRemaining(statuses([before]), () => true)).toBe(tenge(0)); // было: ипотеки в долгах нет
    const r = convertRecurringToLoan(before, tenge(4_200_000), TODAY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.kind).toBe('debt');
    expect(r.value.id).toBe(before.id);
    expect(r.value.title).toBe('Ипотека');
    expect(r.value.schedule[0]).toEqual({ date: '2026-12-20', amount: tenge(70_000) });
    expect(totalRemaining(statuses([r.value]), () => true)).toBe(tenge(4_200_000));
    expect(loanLikeRecurring([r.value], statuses([r.value]))).toEqual([]); // вопрос закрыт
  });

  it('превращение отказывается от нуля и от не-регулярного', () => {
    expect(convertRecurringToLoan(rec('Ипотека', 70_000, 60), tenge(0), TODAY).ok).toBe(false);
    const inst = makeInstallment({ id: 'ob-i', title: 'Рассрочка', owner: 'self', remaining: tenge(1), remainingAsOf: TODAY, payment: tenge(1), firstDate: TODAY });
    expect(convertRecurringToLoan(inst, tenge(100), TODAY).ok).toBe(false);
  });
});
