import { STATES, TODAY } from '../scripts/ui-states';
import { baseForecast } from '../engine/index';
import { money } from '../engine/explain';
const st = STATES.manual!();
const f = baseForecast(st, TODAY as never);
console.log('месяцев в прогнозе:', f.months.length);
for (const m of f.months.slice(0, 4)) console.log(' ', m.month, '| приход', money(m.income), '| расход', money(m.spending), '| остаток', money(m.endMoney));
console.log('замечания:', f.notices?.map((n) => n.text).join(' | ') ?? '—');
