/**
 * «Портрет» (D250): что на самом деле происходило с деньгами за последний месяц с записями.
 * Экран ничего не предполагает: каждое число — сумма настоящих операций, разложенных теми же
 * классами, что и везде в приложении. Любая строка открывается: группа → категория → операции,
 * и разметка правится там, где видно неправильную операцию. Отдельного режима правки нет.
 */
import { BASKET_LABELS, CLASS_LABELS, basketOfClass, classGroup, classRegistry, monthKey, ZERO, add, type Basket, type ClassifiedOp, type Money, type MonthKey, type OpClass } from '../../engine/index';
import { h } from '../dom';
import { getState, today } from '../store';
import { ov } from '../ctx';
import { fmt, hero, monthWord, note, nWord, row, rows, sub } from '../ui';
import { defineSheet, sheetHref } from '../main';
import { attentionItems } from '../attention';

interface Cat {
  id: string;
  title: string;
  total: Money;
  count: number;
}
interface Slice {
  key: string;
  label: string;
  hint?: string;
  total: Money;
  count: number;
  cats: Cat[];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Деньги, которые пришли, но доходом не являются: взятый в долг — это обязательство, а не заработок. */
const BORROWED: OpClass = 'F_borrowed';

/** У встроенных категорий MoneyManager `title` пустой, а имя лежит в `label` — пустую строку нельзя пропускать дальше. */
function catTitle(id: string | undefined): string {
  if (!id) return 'Без категории';
  const st = getState();
  const c = (st.imported?.categories ?? []).find((x) => x.id === id);
  if (!c) return 'Категория удалена';
  return (st.settings.categoryLabels[c.id] || c.title || c.label || '').trim() || 'Без названия';
}

function collect(ops: readonly ClassifiedOp[], keyOf: (c: ClassifiedOp) => { key: string; label: string; hint?: string } | null): Slice[] {
  const by = new Map<string, Slice>();
  for (const c of ops) {
    const k = keyOf(c);
    if (!k) continue;
    const s = by.get(k.key) ?? { key: k.key, label: k.label, ...(k.hint ? { hint: k.hint } : {}), total: ZERO, count: 0, cats: [] };
    const amount = c.op.kind === 'income' || c.op.kind === 'expense' ? c.op.amount : ZERO;
    s.total = add(s.total, amount);
    s.count += 1;
    const cid = (c.op.kind === 'income' || c.op.kind === 'expense' ? c.op.categoryId : undefined) ?? undefined;
    const cat = s.cats.find((x) => x.id === (cid ?? ''));
    if (cat) {
      cat.total = add(cat.total, amount);
      cat.count += 1;
    } else s.cats.push({ id: cid ?? '', title: catTitle(cid), total: amount, count: 1 });
    by.set(k.key, s);
  }
  const out = [...by.values()];
  for (const s of out) s.cats.sort((a, b) => Number(b.total) - Number(a.total));
  return out.sort((a, b) => Number(b.total) - Number(a.total));
}

export interface PortraitData {
  month: MonthKey;
  prevEmpty: boolean;
  income: Money;
  expense: Money;
  borrowed: Money;
  ops: number;
  incomes: Slice[];
  expenses: Slice[];
}

/** Последний месяц, в котором вообще есть операции: портрет описывает его, а не календарный «сейчас». */
export function portraitData(): PortraitData | null {
  const st = getState();
  const all = ov().classification?.ops ?? [];
  const real = all.filter((c) => classGroup(c.cls) !== 'technical');
  if (!real.length) return null;
  // D256: брали просто последний месяц с записями — 4 декабря это давало «Декабрь 2026 · 1 операция,
  // пришло 351 ₸, ушло 0 ₸». Портрет месяца, в котором ещё ничего не было, не портрет. Берём последний
  // месяц, где есть что показывать; идущий месяц побеждает, как только в нём набралось достаточно записей.
  const MIN_OPS = 5;
  const months = [...new Set(real.map((c) => monthKey(c.op.date)))].sort();
  const count = (m: MonthKey) => real.reduce((a, c) => a + (monthKey(c.op.date) === m ? 1 : 0), 0);
  const idx = (() => {
    for (let i = months.length - 1; i >= 0; i--) if (count(months[i]!) >= MIN_OPS) return i;
    return months.length - 1;
  })();
  const month = months[idx]!;
  const prev = months[idx - 1];
  const mine = real.filter((c) => monthKey(c.op.date) === month);
  const reg = classRegistry(st.settings.classes);
  const sum = (xs: readonly ClassifiedOp[]) => xs.reduce((a, c) => add(a, c.op.kind === 'income' || c.op.kind === 'expense' ? c.op.amount : ZERO), ZERO);
  const incomeOps = mine.filter((c) => classGroup(c.cls) === 'income');
  const expenseOps = mine.filter((c) => classGroup(c.cls) === 'expense');
  const borrowedOps = mine.filter((c) => c.cls === BORROWED);
  return {
    month,
    prevEmpty: prev !== undefined && prev !== prevMonth(month),
    income: sum(incomeOps),
    expense: sum(expenseOps),
    borrowed: sum(borrowedOps),
    ops: mine.length,
    incomes: collect([...incomeOps, ...borrowedOps], (c) =>
      c.cls === BORROWED
        ? { key: BORROWED, label: 'Взяла в долг', hint: 'приходит на счёт, но это не заработок' }
        : { key: c.cls, label: cap((CLASS_LABELS[c.cls as keyof typeof CLASS_LABELS] ?? 'Прочее').replace(/^Доход: /, '')) },
    ),
    expenses: collect(expenseOps, (c) => {
      const b = basketOfClass(c.cls, reg) ?? ('check' as Basket);
      return { key: b, label: BASKET_LABELS[b] };
    }),
  };
}

const prevMonth = (m: MonthKey): MonthKey => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return (mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`) as MonthKey;
};

/** Полоска долей: подписи — в строках под ней, на самой полоске только самые крупные куски. */
function shareStrip(slices: readonly Slice[], total: Money): HTMLElement {
  const t = Number(total) || 1;
  return h(
    'div',
    { class: 'pt-strip', 'aria-hidden': 'true' },
    slices.map((s, i) => {
      const pct = (Number(s.total) / t) * 100;
      return h('i', { class: `a-${i % 5}`, style: `width:${Math.max(1.5, pct).toFixed(1)}%` }, pct >= 17 ? `${Math.round(pct)} %` : '');
    }),
  );
}

function sliceRows(slices: readonly Slice[], total: Money, kind: 'income' | 'expense'): HTMLElement {
  const t = Number(total) || 1;
  return rows(
    slices.map((s, i) =>
      row({
        lead: h('span', { class: `pt-dot a-${i % 5}` }),
        title: s.label,
        sub: s.hint ?? (s.cats.length > 1 ? s.cats.slice(0, 3).map((c) => c.title).join(', ') + (s.cats.length > 3 ? ` и ещё ${s.cats.length - 3}` : '') : nWord(s.count, 'операция', 'операции', 'операций')),
        value: h('span', null, h('span', { class: 'pt-pct' }, `${Math.round((Number(s.total) / t) * 100)} %`), fmt(s.total)),
        href: sheetHref('pt-group', `${kind}|${s.key}`),
      }),
    ),
  );
}

export function renderPortrait(): HTMLElement {
  const root = h('div', { class: 'screen' });
  const d = portraitData();
  if (!d) {
    root.append(note('Пока нет ни одной операции — загрузи бэкап MoneyManager, и здесь появится картина месяца.'));
    return root;
  }
  const net = (Number(d.income) + Number(d.borrowed) - Number(d.expense)) as unknown as Money;
  root.append(
    h('div', { class: 'card stack' },
      h('div', { class: 'pt-head' },
        h('strong', null, cap(monthWord(d.month))),
        h('span', { class: 'muted' }, `${d.month === monthKey(today()) ? 'идёт · ' : ''}${nWord(d.ops, 'операция', 'операции', 'операций')}`)),
      // Три семизначных суммы в одну строку на телефон не влезают: приход и расход рядом, итог — отдельной строкой.
      h('div', { class: 'pt-flow' },
        h('div', null, h('div', { class: 'pt-l' }, 'Пришло'), h('div', { class: 'pt-n good' }, fmt(add(d.income, d.borrowed)))),
        h('div', { class: 'pt-ar' }, '→'),
        h('div', null, h('div', { class: 'pt-l' }, 'Ушло'), h('div', { class: 'pt-n bad' }, fmt(d.expense)))),
      h('div', { class: 'pt-net' },
        h('span', { class: 'pt-l' }, Number(net) < 0 ? 'Не хватило' : 'Осталось'),
        h('strong', { class: Number(net) < 0 ? 'bad' : 'good' }, fmt(net))),
    ),
  );
  if (d.borrowed > 0) {
    root.append(h('div', { class: 'rd-warn' },
      h('strong', null, `${fmt(d.borrowed)} из прихода — не доход`),
      h('div', null, `Это взятые в долг деньги: они приходят на счёт, но их придётся вернуть. Заработано за месяц ${fmt(d.income)}.`)));
  }
  root.append(sub('Откуда пришли'));
  if (d.incomes.length) root.append(shareStrip(d.incomes, add(d.income, d.borrowed)), sliceRows(d.incomes, add(d.income, d.borrowed), 'income'));
  else root.append(note(`За ${monthWord(d.month)} приходов в записях нет — только траты.`));
  root.append(sub('Куда ушли'));
  // пустой раздел без единого слова читается как поломка — говорим прямо
  if (d.expenses.length) root.append(shareStrip(d.expenses, d.expense), sliceRows(d.expenses, d.expense, 'expense'));
  else root.append(note(`За ${monthWord(d.month)} трат в записях нет — только приход.`));
  if (d.prevEmpty) root.append(note(`Перед ${monthWord(d.month)} в записях перерыв — предыдущего месяца в бэкапе нет. Портрет описывает только этот месяц.`));
  root.append(note('Каждое число — сумма настоящих операций. Не похоже на правду — открой строку и увидишь, из чего она сложилась.'));
  root.append(nextStep());
  return root;
}

/**
 * D251: портрет — первый экран после импорта, и с него должна быть дорога дальше.
 * Пока есть неотвеченное, ступень и прогноз честно называются приблизительными; когда всё отвечено — зовём смотреть ступень.
 */
function nextStep(): HTMLElement {
  const items = attentionItems();
  const first = items[0];
  // D256: вело в мастер «Настроим за минуту», а он заново спрашивает всё подряд, включая уже заполненное.
  // Ведём в сам вопрос и называем его: человек должен видеть, на что идёт отвечать.
  return first
    ? h('a', { class: 'card stack pt-next', href: first.href },
        h('strong', null, first.title),
        h('div', { class: 'muted' }, items.length > 1
          ? `Это и ещё ${nWord(items.length - 1, 'вопрос', 'вопроса', 'вопросов')}. Факты выше верны уже сейчас — а ступень и прогноз без ответов будут приблизительными.`
          : 'Факты выше верны уже сейчас — а ступень и прогноз без ответа будут приблизительными.'),
        h('div', { class: 'pt-go' }, 'Ответить ›'))
    : h('a', { class: 'card stack pt-next', href: '#/position' },
        h('strong', null, 'Данные проверены'),
        h('div', { class: 'muted' }, 'Теперь приложение может сказать, на какой ты ступени и как подняться на следующую.'),
        h('div', { class: 'pt-go' }, 'Посмотреть ступень ›'));
}

defineSheet('pt-group', (id) => {
  const [kind, key] = id.split('|') as ['income' | 'expense', string];
  const d = portraitData();
  const s = (kind === 'income' ? d?.incomes : d?.expenses)?.find((x) => x.key === key);
  if (!d || !s) return null;
  const total = kind === 'income' ? add(d.income, d.borrowed) : d.expense;
  return {
    title: s.label,
    body: h('div', { class: 'stack' },
      h('p', { class: 'muted' }, `${fmt(s.total)} · ${nWord(s.count, 'операция', 'операции', 'операций')} · ${Math.round((Number(s.total) / (Number(total) || 1)) * 100)} % за ${monthWord(d.month)}`),
      rows(s.cats.map((c) => row({
        title: c.title,
        sub: nWord(c.count, 'операция', 'операции', 'операций'),
        value: fmt(c.total),
        href: c.id ? (kind === 'expense' ? sheetHref('basket', c.id) : sheetHref('type', `${c.id}|income`)) : undefined,
      }))),
      note(kind === 'expense'
        ? 'Категория открывается — там видно операции и можно переложить её на другую полку.'
        : 'Категория открывается — там можно поменять вид дохода.')),
  };
});
