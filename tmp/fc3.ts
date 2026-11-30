import { STATES, TODAY } from '../scripts/ui-states';
import { baseForecast } from '../engine/simple';
import { money } from '../engine/explain';
const st = STATES.manual!();
const f = baseForecast(st, TODAY as never);
console.log('поля месяца:', Object.keys(f.months[0]!).join(', '));
for (const m of f.months.slice(0, 4)) console.log(' ', m.month, '| приход', money(m.in), '| расход', money(m.out), '| деньги на конец', money(m.money), '| капитал', money(m.capital));
console.log('разрывы:', f.gaps.length);
