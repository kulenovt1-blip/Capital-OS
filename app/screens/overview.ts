/**
 * «Обзор» (D96): главное число — сколько можно тратить до следующих денег и ≈ в день; рядом — сколько всего на руках
 * и сколько из них в копилках. Подушка одной строкой, платежи, «Требует внимания»; капитал и счета — в «Подробнее».
 */
import { monthlyCard } from './monthly';
import { addDays, arrivedIncomes, buildSimInput, expensePart, cushionState, cushionStatus, heroMode, spareSavings, spendGap, mulDiv, type Money, detectNewIncomes, flattenTree, lockedByDate, dataFreshness, type Overview, type GoalNode } from '../../engine/index';
import { h } from '../dom';
import { pickBackup } from './import';
import { act, getDemo, getState, today } from '../store';
import { badAccounts, ov, positionNow, progress, reserveCtx } from '../ctx';
import { firstStepOf, roadOf } from '../road';
import { unassignedSavings } from '../../engine/index';
import { attentionItems } from '../attention';
import { attention, fmt, fmtDay, fmtShort, hero, info, monthGen, monthTo, newId, nWord, row, rows, sub, whenAvailable } from '../ui';
import { dayStrip, flowBar, ladder, splitBar, vessel, type FlowPart } from '../viz';
import { registerExplain } from '../explain';
import { defineSheet, go, refresh, sheetHref } from '../main';
import { isSimpleMode } from '../../engine/index';
import { openCapabilities } from '../whatsnew';
import { iconBox } from '../tiles';
import { autoTour, spendTour } from '../tours';

registerExplain(
  'overview',
  'Как посчитано',
  () => {
    const o = ov();
    return [...o.capital.explanation.filter((s) => s.level !== 'warn'), ...o.explanation];
  },
  () => freeChain(ov()),
);

/**
 * «Как посчитано» для главного числа (D96, D100): только строки «название — сумма», без сплошного текста.
 * Слагаемые раскрываются вложенными строками (каждый счёт, каждая цель, каждый платёж).
 */
/**
 * Копилки картинкой (D241): по сосуду на цель — видно сразу, какая близка, а какая едва начата.
 * Строкой «Цель · 230 из 500 тыс» это читалось только после сложения в уме.
 */
export function topGoals(o: Overview): GoalNode[] {
  return o.goalTree.filter((n) => n.goal.status === 'active' && !n.goal.folder && n.goal.targetMin > 0).slice(0, 3);
}

export function goalsRow(o: Overview): HTMLElement | null {
  const active = o.goalTree.filter((n) => n.goal.status === 'active' && !n.goal.folder && n.goal.targetMin > 0);
  if (!active.length) return null;
  const top = active.slice(0, 3);
  return h('a', { class: 'card stack', href: '#/goals' },
    h('div', { class: 'viz-head' }, h('strong', null, 'Копилки'), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')),
    h('div', { class: 'viz-vessels' }, top.map((n) => vessel({
      label: n.goal.title,
      fill: Math.min(1000, n.pctPermille) / 1000,
      note: n.achieved ? 'готово' : `ещё ${fmtShort(n.remainingMin)}`,
      tone: n.achieved ? 'good' : 'primary',
    }))),
    active.length > top.length ? h('div', { class: 'muted' }, `и ещё ${active.length - top.length}`) : null);
}

/**
 * Куда уходит месяц (D241): обязательные платежи, обычные траты и остаток — одной лентой.
 * Раньше это были три отдельные строки текста в разных местах, и соотношение между ними нигде не было видно.
 */
export function monthFlow(o: Overview): HTMLElement | null {
  // доход в месяц «Положение» уже посчитало (flow.income в тенге) — своего счёта здесь не заводим
  const v = positionNow();
  const income = v.flow ? Math.round(v.flow.income * 100) : 0;
  const must = o.spend.obligationsMonthly;
  const usual = o.spend.usualMonthly;
  if (income <= 0 || must + usual <= 0) return null;
  const left = Math.max(0, income - must - usual);
  return h('div', { class: 'card stack' },
    h('div', { class: 'viz-head' }, h('strong', null, 'Куда уходит месяц'), h('span', { class: 'muted' }, `доход ${fmtShort(income as never)}`)),
    flowBar([
      { label: 'Обязательное', value: must, tone: 'warn', note: fmtShort(must) },
      { label: 'Обычное', value: usual, tone: 'primary', note: fmtShort(usual) },
      { label: 'Остаётся', value: left, tone: 'good', note: fmtShort(left as never) },
    ]));
}

function freeChain(o: Overview): HTMLElement {
  const sp = o.spend;
  const till = `до ${fmtDay(o.nextIncome.date)}`;
  const spendAcc = o.capital.accounts.filter((p) => !p.excluded && sp.kinds[p.accountId] === 'spend' && p.availableFrom <= today() && p.balance !== 0);
  const goalTitle = new Map(o.goals.map((g) => [g.id, g.title]));
  const byGoal = new Map<string, number>();
  for (const f of o.fundings) if (sp.kinds[f.accountId] === 'spend') byGoal.set(f.goalId, (byGoal.get(f.goalId) ?? 0) + f.amount);
  const goalsList = [...byGoal.entries()].filter(([, v]) => v > 0);
  // знак — рядом с суммой, а не с названием (замечание владельца)
  const head = (sign: string, title: string, value: number) => row({ title: h('strong', null, title), value: h('strong', null, `${sign}${fmt(value as never)}`) });
  const part = (title: string, value: number, subText?: string) => row({ title, value: fmt(value as never), cls: 'sub-row', ...(subText ? { sub: subText } : {}) });
  return h(
    'div',
    { class: 'stack' },
    hero(`Свободно после обычных трат ${till}`, fmt(sp.canSpend), `≈ ${fmt(sp.perDay)} в день сверх обычного · ${nWord(sp.days, 'день', 'дня', 'дней')} до дохода`, { neg: sp.canSpend < 0 }),
    rows(
      head('', 'На счетах для трат', sp.spendNow),
      spendAcc.map((p) => part(p.title, p.balance)),
      head('−', 'Отложено на цели — перевода ещё нет в бэкапе', sp.setAsideOnSpend),
      goalsList.map(([g, v]) => part(goalTitle.get(g) ?? 'цель', v)),
      head('−', `Платежи по долгам ${till}`, o.reserveUntilIncome),
      o.untilIncome.map((u) => part(u.title, u.amount, fmtDay(u.date))),
      head('−', `Обычные траты ${till}`, sp.usualUntilIncome),
      head('= ', 'Свободно после обычных трат', sp.canSpend),
    ),
    sub('Для сравнения'),
    rows(
      row({ title: 'Сверх обычного в день', sub: `${fmt(sp.canSpend)} ÷ ${nWord(sp.days, 'день', 'дня', 'дней')} — сверх того, что и так уходит`, value: fmt(sp.perDay) }),
      row({ title: 'Обычно уходит в день', sub: 'повседневное и регулярное, обычный месяц ÷ 30', value: fmt(sp.usualPerDay) }),
      sp.uncheckedMonthly > 0 ? row({ title: 'Из них не проверено', sub: 'категории, которые приложение не узнало, — по среднему за месяц', value: fmt(mulDivDay(sp.uncheckedMonthly)), href: '#/baskets' }) : null,
      row({ title: 'В копилках', sub: 'не входят — их не тратишь', value: fmt(sp.inSavings) }),
    ),
    rareLine(),
  );
}

defineSheet('payments', () => {
  const o = ov();
  return {
    title: 'Платежи на 30 дней',
    body: o.upcoming30.length
      ? rows(o.upcoming30.map((u) => row({ title: `${u.title}${u.owner === 'family' ? ' (семья)' : ''}`, sub: fmtDay(u.date), value: fmt(u.amount) })))
      : h('p', { class: 'muted' }, 'Платежей нет.'),
  };
});

defineSheet('excluded', () => {
  const o = ov();
  return {
    title: 'Не учитываются',
    body: h(
      'div',
      { class: 'stack' },
      rows(o.capital.accounts.filter((p) => p.excluded).map((p) => row({ title: p.title, value: h('span', { class: 'muted' }, fmt(p.balance)) }))),
      h('a', { class: 'btn', href: '#/accounts' }, 'Изменить в «Счета»'),
    ),
  };
});

export type OverviewBuilder = () => Overview;
/** Совместимость: раньше вторая стадия разработки подменяла построитель обзора. */
export function setOverviewBuilder(_b: OverviewBuilder): void {}

/** Месячная сумма → в день (как «обычно уходит»: × 12 ÷ 365). */
const mulDivDay = (m: Money): Money => mulDiv(m, 12, 365);

/**
 * Редкие траты (подарки, одежда…) — отдельной строкой, теми же числами, что в прогнозе (D109).
 * В «≈ в день» их не смешиваем: за неделю до дохода они почти никогда не случаются, а в среднем «съели» бы большую часть.
 */
function rareLine(): HTMLElement | null {
  const st = getState();
  if (!st.imported) return null;
  // редкие — те же, что в прогнозе: за год / 12 и крупные сверх обычного месяца (D109, D119)
  const rare = buildSimInput(st, today()).input.expenses.filter((e) => expensePart(st, e.key) === 'rare');
  const total = rare.reduce((a, e) => a + e.monthly, 0) as Money;
  if (total <= 0) return null;
  const names = [...rare].sort((a, b) => b.monthly - a.monthly).slice(0, 2).map((e) => e.title.split(' (')[0]!.toLowerCase());
  return h('a', { href: sheetHref('explain', 'forecast'), style: 'color:inherit;display:block' }, `+ редкие траты ≈ ${fmt(total)} в месяц (${names.join(', ')}${rare.length > 2 ? '…' : ''}) ›`);
}

/** Карточка «Пришли деньги» (аудит UX): вкладки «Доход» больше нет — вопрос возникает на «Обзоре» ровно тогда, когда в бэкапе появился новый приход. */
function arrivedCard(): HTMLElement | null {
  const st = getState();
  const found = arrivedIncomes(st, today(), ov());
  if (!found.length) return null;
  const x = found[0]!;
  // карточка-действие с кнопкой (D193), а не строка со стрелкой
  return h(
    'section',
    { class: 'act-card', 'data-tour': 'arrived' },
    iconBox('arrive'),
    h('div', { class: 'ac-main' }, h('strong', null, `+${fmtShort(x.amount)}${found.length > 1 ? ` · ещё ${found.length - 1}` : ''}`), h('div', { class: 'ct-sub' }, `${x.title}, ${fmtDay(x.date)}`)),
    h('a', { class: 'btn primary', href: '#/income' }, 'Распределить'),
  );
}

/**
 * Главная цифра зависит от состояния (решение владельца 29.11; находка 4 аудита 11).
 *
 * Было: всегда «сколько свободно до ближайшего дохода». На краях окна это ломалось в обе стороны. Берик с дырой
 * 110 тыс ₸ в месяц за три дня до дохода видел «не хватает 1 205 ₸» — число честное, но оно говорит о трёх днях,
 * а не о его жизни. Олжас с 9,48 млн за день до зарплаты видел «свободно 79 тыс ₸ · ≈ 79 тыс ₸ в день»: деление
 * на один день превращало остаток карты в «дневной бюджет».
 *
 * Стало: при месячном минусе наверху стоит сам минус («не хватает ≈ 110 тыс ₸ в месяц» — то же число и те же слова,
 * что в «Плане»), а окно до дохода уходит в подстроку. Без минуса — прежнее «свободно до дохода», но при окне в
 * пару дней вместо «в день» говорим, что доход уже завтра: делить остаток на один день бессмысленно.
 *
 * Чего здесь намеренно нет: растягивания окна до следующего дохода. Окно задаёт не только эту цифру, но и резерв под
 * платежи, и «обычные траты до дохода» (D174), а доходы внутрь окна движок не добавляет — растянуть окно значило бы
 * переписать `canSpend`. Это уже правка модели, а не подписи.
 */
/** Месяцы в родительном падеже: «30 ноября». */
const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

export function heroBlock(o: Overview): HTMLElement {
  const sp = o.spend;
  const till = o.nextIncome.source === 'schedule' ? `до ${fmtDay(o.nextIncome.date)}` : 'на 30 дней';
  const v = positionNow();
  const mode = heroMode(o, v.status === 'ok' ? v.runway : null);
  if (mode.kind === 'deficit') {
    const near =
      sp.canSpend < 0
        ? `${till} не хватает ${fmtShort((-sp.canSpend) as never)} на платежи и обычные траты`
        : `на счетах ${till} свободно ${fmtShort(sp.canSpend)}`;
    return hero(h('span', null, 'Не хватает в месяц', info('free')), `≈ ${fmtShort(mode.monthly)}`, h('span', null, near), {
      extra: h('div', { class: 'stack tight' }, h('a', { class: 'link', href: '#/forecast~save-where' }, 'Что можно сделать ›'), h('a', { class: 'link', href: sheetHref('explain', 'overview') }, 'Как посчитано ›')),
    });
  }
  // К4 аудита UX: при нехватке «Можно тратить −1,96 млн» звучит абсурдно и пугает без выхода — говорим прямо и даём шаг
  if (mode.kind === 'transfer' || mode.kind === 'gap') {
    const gap = spendGap(sp);
    // деньги в копилках есть — прямо говорим, что делать (D182), а не только «не хватает»
    if (mode.kind === 'transfer' && gap) {
      return hero(h('span', null, `Перевести с копилки ${till}`, info('free')), fmtShort(gap.gap), h('span', null, `на счетах для трат не хватает на платежи и обычные траты; в копилках лежит ${fmtShort(gap.savings)}`), {
        extra: h('div', { class: 'stack tight' }, h('a', { class: 'link', href: sheetHref('explain', 'overview') }, 'Как посчитано ›')),
      });
    }
    return hero(h('span', null, `Не хватает ${till}`, info('free')), fmtShort((-sp.canSpend) as never), h('span', null, 'чтобы дожить до дохода: платежи и обычные траты'), {
      extra: h('div', { class: 'stack tight' }, h('a', { class: 'link', href: '#/forecast~save-where' }, 'Что можно сделать ›'), h('a', { class: 'link', href: sheetHref('explain', 'overview') }, 'Как посчитано ›')),
    });
  }
  const label = o.nextIncome.source === 'schedule' ? h('span', null, `Свободно до ${fmtDay(o.nextIncome.date)}`, info('free')) : h('span', null, 'Свободно на 30 дней', info('free'));
  // D193: одна строка. «После обычных трат» — смысл числа (С8: чтобы лимит не читался как «можно потратить всё»); «обычно уходит» — в «Как посчитано»
  // окно в пару дней: «≈ 79 тыс ₸ в день» — это не дневной бюджет, а весь остаток, делённый на один день
  const subline = mode.soon
    ? h('span', null, `после обычных трат · ${o.nextIncome.title ? `«${o.nextIncome.title}»` : 'доход'} ${sp.days <= 1 ? 'придёт завтра' : `придёт через ${sp.days} дн.`}`)
    : h('span', null, `после обычных трат · ≈ ${fmtShort(sp.perDay)} в день`);
  const spare = spareSavings(o);
  // D219: у человека с крупными свободными копилками «свободно 3 562 ₸» без оговорки звучит абсурдно — число про карты до дохода, а копилки тоже его
  const spareLine = spare > 0 ? h('div', { class: 'subline' }, `ещё ${fmtShort(spare)} в копилках сверх подушки — ни за чем не закреплены`) : null;
  return hero(label, fmtShort(sp.canSpend), subline, {
    extra: h('div', { class: 'stack tight' }, spendStrip(o), spareLine, h('a', { class: 'link', href: sheetHref('explain', 'overview') }, 'Как посчитано ›')),
  });
}

/**
 * Полоса дней до следующего дохода (D241): сколько месяца прошло и где сегодня. Раньше это было словами
 * («придёт через 5 дн.»), и срок не читался с одного взгляда — а именно от него зависит, много это или мало.
 */
function spendStrip(o: Overview): HTMLElement | null {
  if (o.spend.days <= 0) return null;
  const t = today();
  const dayOfMonth = Number(t.slice(8, 10));
  const total = new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0).getDate();
  if (!Number.isFinite(total) || total < 28) return null;
  const right = o.nextIncome.source === 'schedule' ? `доход ${fmtDay(o.nextIncome.date)}` : 'конец месяца';
  return dayStrip({
    done: dayOfMonth,
    total,
    left: `1 ${MONTH_GEN[Number(t.slice(5, 7)) - 1]}`,
    mid: 'сегодня',
    right,
    inverse: true,
  });
}


/** Истории меньше 3 полных месяцев — числа приблизительные (шаг 4 аудита, D105). */
export function historyNote(o: Overview): HTMLElement | null {
  const n = o.baseline.months.length;
  // меньше месяцев, чем просил человек в настройках, — значит, данных мало (а не настройка «считать по 2 мес.»)
  if (n >= 3 || n >= getState().settings.baselineMonths) return null;
  const have = n === 0 ? 'Полных месяцев в данных ещё нет' : `В данных ${nWord(n, 'полный месяц', 'полных месяца', 'полных месяцев')}`;
  return h('div', { class: 'warnline' }, `${have} — «обычно уходит», подушка и прогноз пока приблизительные. С 3 месяцами истории станут точнее.`);
}

/** Данные из MoneyManager давно не обновлялись — числа «сейчас» могут не совпадать с реальностью (D180). */
export function freshnessNote(): HTMLElement | null {
  const st = getState();
  const f = dataFreshness(st.importedAt, today());
  if (f.level === 'none' || f.level === 'fresh') return null;
  const ago = nWord(f.days!, 'день', 'дня', 'дней');
  return h('button', { class: 'warnline', type: 'button', onclick: pickBackup, style: 'display:block;width:100%;text-align:left;color:inherit;font:inherit;border:0;cursor:pointer' }, f.level === 'stale'
    ? `Данные из MoneyManager старые: загружены ${fmtDay(st.importedAt!)}, ${ago} назад. Свободные деньги и подсказки могут быть неверны — загрузи свежий бэкап ›`
    : `Данные загружены ${fmtDay(st.importedAt!)}, ${ago} назад. Если с тех пор были траты, загрузи свежий бэкап ›`);
}


/** Цель «Подушка» верхнего уровня, если она заведена. */
const cushionNode = (o: Overview) => flattenTree(o.goalTree).find((x) => x.goal.role === 'safety' && x.goal.parentId === undefined && x.goal.status === 'active');

/**
 * Сколько нужно закрепить за подушкой, если деньги на неё уже есть, но не закреплены (К6 аудита UX); иначе null.
 * Те же условия, что у строки подушки на «Обзоре», — для шага «Сегодня» в простом режиме (D7).
 */
export function cushionPinGap(o: Overview): Money | null {
  const n = cushionNode(o);
  const status = cushionStatus(n);
  if (!n || status === 'none' || status === 'unknown' || status === 'ready') return null;
  if (o.spend.onHand < n.goal.targetMin) return null;
  if ((getState().settings.sanityAnswered ?? []).includes('cushion_ignores_money')) return null;
  return n.remainingMin;
}

/** Подушка — одной строкой: готова или сколько осталось (D96). */
function cushionRow(o: Overview): HTMLElement | null {
  const n = cushionNode(o);
  const status = cushionStatus(n);
  // К4 (D157): строка говорит о цели, а не о деньгах — «Подушки нет» при запасе на полгода была неправдой; при запасе ≥ 3 мес. цель не навязывается
  if (!n || status === 'none') return (reserveCtx()?.coverMonths ?? 0) >= 3 ? null : rows(row({ title: 'Цель «Подушка» не создана', sub: 'запас на случай, если доход пропадёт', href: '#/goals~cushion' }));
  // сумму не посчитать — так и сказать, а не «0 ₸ из 0 ₸» (D103)
  if (status === 'unknown') return rows(row({ title: 'Размер подушки пока не посчитать', sub: 'нет записей о тратах за последние месяцы — задай сумму сам или загрузи свежий бэкап', href: '#/goals~cushion', cls: 'warn' }));
  const ready = status === 'ready';
  // D241: готовая подушка уже видна сосудом в «Копилках» — вторая строка про то же была бы повтором
  if (ready && topGoals(o).some((t) => t.goal.id === n.goal.id)) return null;
  // К6 аудита UX: деньги есть, но не закреплены за подушкой — одна понятная строка с действием, без формулы (она — на карточке цели)
  const notPinned = !ready && o.spend.onHand >= n.goal.targetMin;
  // ответ «так задумано» (с листа «Перенести в подушку» или с «Прогноза») — не напоминать об этом снова
  if (notPinned && (getState().settings.sanityAnswered ?? []).includes('cushion_ignores_money')) return null;
  return rows(
    row({
      title: ready ? 'Подушка готова' : notPinned ? 'Подушка: деньги есть, но не закреплены' : `Подушка: осталось ${fmtShort(n.remainingMin)}`,
      sub: notPinned ? `Закрепить ${fmtShort(n.remainingMin)}` : `${fmtShort(n.progress)} из ${fmtShort(n.goal.targetMin)}`,
      value: ready ? h('span', { class: 'good' }, '✓') : undefined,
      href: notPinned ? '#/goals~cushion-fill' : '#/goals',
    }),
  );
}

/** Ближайший шаг плана одной фразой для «Сегодня»; null — плана нет (ступень 5, данных мало) или все условия выполнены. */
export function roadStepNow(): string | null {
  const v = positionNow();
  if (v.status !== 'ok' || v.level === null) return null;
  const m = roadOf(v);
  return m ? firstStepOf(m)?.text ?? null : null;
}

/**
 * «План» на «Обзоре» (дизайн A+; D217 — раньше «Дорога»): пять ступеней в линию, следующая и ближайший шаг с полоской. Нажатие — «Профиль» с полным планом.
 * На ступени 5 плана нет — карточка говорит, что это вершина. Ничего не считает: данные из `positionNow` и `roadOf`.
 */
function roadCard(): HTMLElement | null {
  const v = positionNow();
  if (v.status !== 'ok' || v.level === null) return null;
  const lvl = v.level;
  const nodes = [1, 2, 3, 4, 5].map((n) => h('span', { class: `rs-n ${n < lvl ? 'past' : n === lvl ? 'here' : n === lvl + 1 ? 'next' : 'far'}`, 'aria-hidden': 'true' }, String(n)));
  const line = h('div', { class: 'rs-line', 'aria-hidden': 'true' }, h('span', { class: 'rs-fill', style: `width:calc((100% - 28px) * ${(lvl - 1) / 4})` }), ...nodes);
  const m = roadOf(v);
  if (!m) {
    if (lvl !== 5) return null;
    return h('a', { class: 'rs', href: '#/position', 'aria-label': `План: ступень 5 из 5 — ${v.levelName}` },
      h('div', { class: 'rs-head' }, h('span', { class: 'rs-k' }, 'План'), h('span', { class: 'rs-more' }, 'Профиль ›')),
      line,
      h('div', { class: 'rs-next' }, `Верхняя ступень · «${v.levelName}»`),
      h('div', { class: 'rs-step' }, h('div', { class: 'rs-step-k' }, 'Держать: год обычной жизни в запасе и обязательное до половины дохода')));
  }
  const first = firstStepOf(m);
  return h(
    'a',
    { class: `rs${lvl === 1 ? ' tone-warm' : ''}`, href: '#/position', 'aria-label': `План: сейчас ступень ${lvl}, следующая — ${m.next.name}` },
    h('div', { class: 'rs-head' }, h('span', { class: 'rs-k' }, 'План'), h('span', { class: 'rs-more' }, 'Весь план ›')),
    line,
    h('div', { class: 'rs-next' }, `Следующая: ступень ${m.next.level} · «${m.next.name}»`),
    first
      ? h('div', { class: 'rs-step' },
          h('div', { class: 'rs-step-k' }, `Шаг: ${first.text}`),
          first.ratio !== null ? h('div', { class: 'rs-bar' }, h('span', { class: 'dbar', 'aria-hidden': 'true' }, h('span', { class: 'dfill', style: `width:${Math.round(first.ratio * 100)}%` })), h('span', { class: 'rs-val' }, first.value)) : first.value ? h('div', { class: 'rs-val' }, first.value) : null)
      : null,
  );
}

/** Новый доход в бэкапе — одной строкой: добавить или «это не доход» (D96). */
function newIncomeLine(): HTMLElement | null {
  const st = getState();
  const c = detectNewIncomes(st, today(), ov())[0];
  if (!c) return null;
  const add = () =>
    act(
      (s) => ({ ...s, settings: { ...s.settings, incomeSchedule: [...s.settings.incomeSchedule, { id: newId('inc'), title: c.title, dayOfMonth: c.dayOfMonth, amount: c.amount, kind: 'stable' }] } }),
      `Доход «${c.title}» добавлен`,
    );
  // нерегулярный: в прогнозе — по среднему, в «Хуже» — 0 (D66)
  const addIrregular = () =>
    act(
      (s) => ({ ...s, settings: { ...s.settings, incomeSchedule: [...s.settings.incomeSchedule, { id: newId('inc'), title: c.title, dayOfMonth: c.dayOfMonth, amount: c.amount, kind: 'irregular' }] } }),
      `«${c.title}» добавлен как нерегулярный доход`,
    );
  const no = () => act((s) => ({ ...s, settings: { ...s.settings, dismissedIncomes: [...(s.settings.dismissedIncomes ?? []), c.categoryId] } }), 'Больше не спрошу');
  return h(
    'div',
    { class: 'hint-card stack' },
    h('div', null, h('strong', null, 'Похоже на регулярный доход: '), `«${c.title}» ≈ ${fmt(c.amount)}, около ${c.dayOfMonth}-го — было в ${c.months} из 3 последних месяцев. Это так?`),
    h(
      'div',
      { class: 'btn-row' },
      h('button', { class: 'btn primary', type: 'button', onclick: add }, 'Да, каждый месяц'),
      h('button', { class: 'btn', type: 'button', onclick: addIrregular }, 'Бывает по-разному'),
      h('button', { class: 'btn', type: 'button', onclick: no }, 'Это не доход'),
    ),
    h('p', { class: 'muted' }, 'Сумму и число можно поправить потом в «Ещё → Доходы».'),
  );
}

function emptyState(): HTMLElement {
  // С1 аудита UX: две равные кнопки и подсказка, где взять файл, — до первого числа не нужно ничего знать про приложение
  return h(
    'div',
    { class: 'screen' },
    hero('Можно тратить', '—', 'Загрузи бэкап MoneyManager — или заполни своё положение сам, если истории ещё нет.'),
    h('button', { class: 'btn primary big wide', type: 'button', onclick: pickBackup }, 'Загрузить бэкап'),
    // D239: второй равный путь для человека, который только начал вести учёт или ещё не начал
    h('a', { class: 'btn big wide', href: '#/manual' }, 'Истории пока нет — заполнить вручную'),
    h('a', { class: 'btn big wide', href: '#/examples' }, 'Посмотреть на примере'),
    h('p', { class: 'one-line' }, 'Данные остаются на этом устройстве. Примеры — выдуманные люди: можно посмотреть, как всё выглядит.'),
    isSimpleMode(getState().settings) ? h('p', { class: 'one-line' }, 'Показано только главное. Полный режим — в «Ещё → Настройки».') : null,
    h(
      'details',
      { class: 'fold', 'data-key': 'overview:backup-help' },
      h('summary', null, 'Где взять бэкап'),
      h(
        'div',
        { class: 'stack' },
        h('p', null, 'В MoneyManager: «Настройки → Данные → Резервное копирование → Создать резервную копию» → «Поделиться» → Capital OS. Или «Сохранить в загрузки» и выбери файл здесь. Файл читается на устройстве и никуда не отправляется.'),
        h('p', { class: 'muted' }, 'Начал вести бюджет недавно — это нормально. Приложение оценит по тому, что есть, и честно покажет, насколько расчёты пока приблизительные.'),
      ),
    ),
    h('button', { class: 'btn wide', type: 'button', onclick: () => openCapabilities() }, 'Что умеет приложение'),
  );
}

/** Первый запуск после импорта: число уже видно, а вопросы — одной карточкой (С1 аудита UX). */
function firstRunCard(): HTMLElement | null {
  if (getState().settings.firstRunDone) return null;
  return h('a', { class: 'hint-card first-run', href: '#/start' }, h('strong', null, 'Число предварительное. '), h('span', null, 'Ответь на 3 коротких вопроса — доходы, счета, цели — и оно станет точнее. Минута ›'));
}

/** Всё, что ждёт ответа, — одной сворачиваемой строкой «Нужно решение · N» (этап 2): вопросы не вклиниваются в экран. */
export function decisionRow(items: ReturnType<typeof attentionItems>, progressNow?: { done: number; total: number }): HTMLElement | null {
  const income = newIncomeLine();
  const n = items.length + (income ? 1 : 0);
  if (!n) return null;
  return h(
    'details',
    { class: 'fold', 'data-key': 'overview:decisions' },
    h('summary', null, `Нужно решение · ${n}`),
    // шкала настройки — про настройку приложения под человека, в примере её прятать (находка 3 аудита 11)
    h('div', { class: 'stack' }, income, attention(items, getDemo() ? undefined : progressNow)),
  );
}

const tagged = (el: HTMLElement, t: string): HTMLElement => (el.setAttribute('data-tour', t), el);

export function renderOverview(): HTMLElement {
  const o = ov();
  if (!o.hasData) return emptyState();
  // первый раз с данными — подсказка «сколько можно тратить» поверх экрана (D193; заменила плашку «Впервые здесь?»)
  autoTour('overview', '#/overview', spendTour);
  const c = o.capital;
  const sp = o.spend;
  const bad = badAccounts();
  const p = progress();
  const items = attentionItems();
  const till = addDays(today(), 30);
  const total30 = o.upcoming30.reduce((s, u) => s + u.amount, 0);
  const shown = c.accounts.filter((x) => !x.excluded);
  const excluded = c.accounts.filter((x) => x.excluded);
  // по каждой дате — своя сумма (D103): «320 000 с 05.12» вместо «20 000 с 05.12 и 300 000 с 01.02» вводило в заблуждение
  const groups = lockedByDate(sp.locked);
  const lockedLine = groups.length
    ? groups.length === 1
      ? `из них ${fmt(groups[0]!.amount)} снять можно с ${fmtDay(groups[0]!.date)}`
      : `пока не снять: ${groups.slice(0, 2).map((g) => `${fmt(g.amount)} до ${fmtDay(g.date)}`).join(', ')}${groups.length > 2 ? ` и ещё ${groups.length - 2}` : ''}`
    : null;
  // платежи на 30 дней — отдельной строкой; в простом режиме платёж на экране «Сегодня» (D7)
  const paymentsRow = o.upcoming30.length
    ? h(
        'details',
        { class: 'rows acc', 'data-key': 'overview:payments', 'data-tour': 'payments' },
        h(
          'summary',
          { class: 'row' },
          h('div', { class: 'main' }, h('div', { class: 'title' }, 'Платежи на 30 дней'), h('div', { class: 'rsub' }, nWord(o.upcoming30.length, 'платёж', 'платежа', 'платежей'))),
          h('div', { class: 'val' }, fmtShort(total30 as never)),
          h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
        ),
        o.upcoming30.map((u) => row({ title: `${u.title}${u.owner === 'family' ? ' (семья)' : ''}`, sub: fmtDay(u.date), value: fmt(u.amount), cls: 'sub-row' })),
      )
    : null;
  const details = h(
    'details',
    { class: 'fold', 'data-key': 'overview:details', 'data-tour': 'details', open: getState().settings.showDetails ? true : undefined },
    h('summary', null, 'Подробнее: капитал, долги, все счета'),
    h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'cells' },
        h('a', { class: 'cell', href: sheetHref('explain', 'overview') }, h('div', { class: 'k' }, 'Капитал', info('net')), h('div', { class: 'v' }, fmt(c.net))),
        c.liabilities.total ? h('a', { class: 'cell', href: '#/debts' }, h('div', { class: 'k' }, 'Долги', info('liabilities')), h('div', { class: 'v' }, fmt(c.liabilities.total))) : null,
      ),
      sub('Счета'),
      rows(
        shown.map((x) =>
          row({
            title: h('span', null, x.title, x.source === 'savings_flow' ? h('span', null, ' ', h('span', { class: 'tag warn' }, 'оценка')) : null),
            sub: [sp.kinds[x.accountId] === 'savings' ? 'копилка' : 'для трат', whenAvailable(x.liquidity)].filter(Boolean).join(' · '),
            value: fmt(x.balance),
            mark: bad.has(x.accountId),
          }),
        ),
        excluded.length ? row({ title: `Не учитываются (${excluded.length})`, sub: 'в капитал не входят', href: sheetHref('excluded') }) : null,
      ),
    ),
  );
  // этап 2: пять блоков — главное число, счета, ступень с запасом, платежи, «Нужно решение»; остальное — в «Подробнее» и в «Как посчитано»
  const decisions = decisionRow(items, p.done < p.total ? p : undefined);
  return h(
    'div',
    { class: 'screen' },
    tagged(heroBlock(o), 'hero'),
    firstRunCard(),
    arrivedCard(),
    monthlyCard(),
    freshnessNote(),
    historyNote(o),
    // D241: вместо двух плиток с числами — одна полоса «на жизнь / в копилках»: видно соотношение, а не только суммы
    h('a', { class: 'card stack', href: '#/accounts', 'data-tour': 'cells' },
      // onHand — это ВСЕ счета, копилки включены: «на жизнь» = остаток после копилок, иначе сумма удвоилась бы
      h('div', { class: 'viz-head' }, h('strong', null, 'Всего на счетах'), h('span', { class: 'viz-cmp-val' }, fmtShort(sp.onHand))),
      splitBar(([
        { label: 'На жизнь', value: Math.max(0, sp.onHand - sp.inSavings), tone: 'primary', note: fmtShort(Math.max(0, sp.onHand - sp.inSavings) as never) },
        { label: 'В копилках', value: sp.inSavings, tone: 'good', note: fmtShort(sp.inSavings) },
      ] satisfies FlowPart[]).filter((x) => x.value > 0)),
      lockedLine ? h('div', { class: 'muted' }, lockedLine) : null),
    goalsRow(o),
    // D218: квартира и машина — не деньги: отдельной строкой, чтобы «на счетах» не раздувалось на миллионы
    sp.property > 0 ? rows(row({ title: 'Имущество', sub: 'жильё, машина — в капитале, но не в деньгах', value: fmtShort(sp.property), href: '#/accounts' })) : null,
    roadCard(),
    cushionRow(o),
    paymentsRow,
    decisions,
    details,
  );
}
