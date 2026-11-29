/**
 * D234: месяц без единой записи — это «не вёл учёт», а не «потратил ноль».
 * Случай из бэкапа друга владельца (ноябрь 2026): записи за пару месяцев, потом девять месяцев тишины.
 * По прежнему правилу (D31) пустые месяцы входили в окно нулями, медиана «обычного месяца» падала в 0,
 * а месяцы с записями приложение само же считало всплеском на фоне нулей.
 */
import { describe, expect, it } from 'vitest';
import { emptyState } from '../../engine/state';
import { buildOverview } from '../../engine/overview';
import { classifyAll, setCategoryClass, type OpClass } from '../../engine/classify';
import { baselineMonthly, dataMonths, skippedMonths } from '../../engine/ledger';
import { spikeFacts } from '../../engine/spikes';
import { tenge } from '../../engine/money';
import { acc, cat, dataset, exp, inc } from '../support/build';

const TODAY = '2026-11-04' as never;
const cats = [cat('c-food', 'Продукты'), cat('c-sal', 'Зарплата', 'income')];

/** `months` — месяцы, в которые человек вообще что-то записывал. Траты одинаковые: 60 000 ₸ в месяц. */
function state(months: readonly string[]) {
  const ops = months.flatMap((m) => [exp(`${m}-03`, 'a', 40_000, 'c-food'), exp(`${m}-17`, 'a', 20_000, 'c-food'), inc(`${m}-05`, 'a', 200_000, 'c-sal')]);
  const s = emptyState();
  let cls = s.settings.classification;
  cls = setCategoryClass(cls, cats[0]!, 'E_base' as OpClass, 'expense');
  cls = setCategoryClass(cls, cats[1]!, 'I_work' as OpClass, 'income');
  const data = dataset({ accounts: [acc('a')], categories: cats, operations: ops });
  return { ...s, imported: data, importedAt: TODAY, settings: { ...s.settings, classification: cls } };
}
const opsOf = (st: ReturnType<typeof state>) => classifyAll(st.imported!, st.settings.classification).ops;

const CONTINUOUS = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
// «вёл два месяца, потом забил»: май–июнь есть, июль–октябрь пустые
const RAGGED = ['2026-05', '2026-06'];

describe('D234: рваный учёт', () => {
  it('непрерывный учёт: правило ничего не меняет — медиана по всем шести месяцам, про пропуски молчим', () => {
    const ops = opsOf(state(CONTINUOUS));
    const b = baselineMonthly(ops, TODAY, 'E_base', 6);
    expect(b.months).toEqual(CONTINUOUS);
    expect(b.median).toBe(tenge(60_000));
    expect(skippedMonths(ops, TODAY, 6)).toBe(0);
    expect(b.explanation.some((s) => s.code === 'baseline.gaps')).toBe(false);
  });

  it('рваный учёт: медиана берётся с месяцев с записями, а не падает в ноль', () => {
    const ops = opsOf(state(RAGGED));
    expect(dataMonths(ops, TODAY, 6)).toEqual(RAGGED);
    expect(skippedMonths(ops, TODAY, 6)).toBe(4);
    const b = baselineMonthly(ops, TODAY, 'E_base', 6);
    expect(b.median).toBe(tenge(60_000)); // по прежнему правилу: медиана [60к, 60к, 0, 0, 0, 0] = 0
    expect(b.values).toEqual([tenge(60_000), tenge(60_000)]);
  });

  it('рваный учёт: приложение говорит, сколько месяцев оно пропустило, а не делает это молча', () => {
    const b = baselineMonthly(opsOf(state(RAGGED)), TODAY, 'E_base', 6);
    const gaps = b.explanation.find((s) => s.code === 'baseline.gaps');
    expect(gaps?.level).toBe('warn');
    expect(gaps?.text).toContain('Учёт вёлся 2 мес. из 6');
  });

  it('рваный учёт: месяцы с записями больше не выглядят всплеском на фоне нулей', () => {
    const st = state(RAGGED);
    const facts = spikeFacts(st, TODAY, buildOverview(st, TODAY));
    expect(facts.filter((f) => f.id.startsWith('E_base'))).toEqual([]);
  });

  it('рваный учёт не задирает «обычные траты»: цифра та же, что при непрерывном учёте с теми же суммами', () => {
    expect(buildOverview(state(RAGGED), TODAY).baseline.median).toBe(buildOverview(state(CONTINUOUS), TODAY).baseline.median);
  });
});
