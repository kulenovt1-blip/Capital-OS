import { STATES, TODAY } from '../scripts/ui-states';
import { buildSimInput } from '../engine/plan';
const st = STATES.manual!();
const { input, warnings } = buildSimInput(st, TODAY as never);
const bad = (v: unknown, path = ''): string[] => {
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [`${path} = ${v}`];
  if (v && typeof v === 'object') return Object.entries(v as object).flatMap(([k, x]) => bad(x, path ? `${path}.${k}` : k));
  return [];
};
console.log('нечисла во входе:', bad(input).join(', ') || 'нет');
console.log('расходы:', JSON.stringify(input.expenses));
console.log('предупреждения:', warnings.map((w) => w.code).join(', '));
import { simulate } from '../engine/simulate';
const r = simulate({ ...input, horizonMonths: 3 });
console.log('нечисла в результате:', bad(r.months).slice(0, 6).join(', ') || 'нет');
