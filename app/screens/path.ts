/**
 * «Пройденный путь» (D222, D223): что было с деньгами раньше — то, чего не умеет MoneyManager («сколько у меня было 15 марта?»).
 *
 * Две части, и они нарочно подписаны по-разному, потому что по-разному надёжны:
 *  - «Восстановлено по бэкапу» — пересчёт тех же операций на прошлую дату. Деньги на счетах точны; долги восстановлены
 *    по платежам; ступень пересчитана по сегодняшней разметке и сегодняшним порогам, поэтому это оценка, а не запись.
 *  - «Записано приложением» — журнал: снимки, которые приложение делало само, начиная с этого обновления. Их можно
 *    читать как факт: так приложение видело положение в тот день.
 * Что в истории заведомо неверно — не прячем, а перечисляем внизу («Чего в истории нет»).
 */
import {
  formatDateRu, historyContext, historyLimits, historyMonthEnds, monthKey, pathEntries, pathEventText, pointOn,
  positionViewOf, type HistoryContext, type HistoryPoint, type IsoDate, type Money,
} from '../../engine/index';
import { lineChart, type Series } from '../chart';
import { field, h } from '../dom';
import { getState, today } from '../store';
import { fmt, fmtShort, info, row, rows, sub } from '../ui';
import { defineSheet, refresh, sheetHref } from '../main';

/** Сколько месяцев показываем сразу; остальное — по кнопке. */
const SHOW_MONTHS = 12;
let showAll = false;

const dmy = (d: IsoDate): string => formatDateRu(d);
const nfDown = (x: number): string => (Math.floor(x * 10 + 1e-9) / 10).toFixed(1).replace('.', ',');

/** Три числа точки — одинаково на всех частях экрана. */
function pointRows(p: HistoryPoint): HTMLElement {
  return rows(
    row({ title: 'Деньги на счетах', sub: 'из операций MoneyManager — точно', value: fmt(p.gross), chevron: false }),
    row({ title: 'Долги и рассрочки', sub: p.debtGuessed ? 'восстановлено — на эту дату могло быть иначе' : 'остаток восстановлен по платежам', value: fmt(p.debt), chevron: false }),
    row({ title: 'Капитал', sub: 'деньги за вычетом долгов', value: fmt(p.net), chevron: false }),
  );
}

/** «Сколько было на дату»: ответ считается сразу, без перерисовки экрана. */
function datePicker(ctx: HistoryContext): HTMLElement {
  const t = today();
  const input = h('input', { type: 'date', name: 'on', value: t, max: t, ...(ctx.firstDate ? { min: ctx.firstDate } : {}) }) as HTMLInputElement;
  const out = h('div', { class: 'stack tight' });
  const draw = (): void => {
    const d = input.value;
    if (!d || (ctx.firstDate && d < ctx.firstDate)) {
      out.replaceChildren(h('p', { class: 'muted' }, ctx.firstDate ? `Данные начинаются ${dmy(ctx.firstDate)} — раньше этой даты истории нет.` : 'Выбери дату.'));
      return;
    }
    const p = pointOn(ctx, d);
    out.replaceChildren(
      h('div', { class: 'big' }, fmt(p.gross)),
      h('p', { class: 'muted' }, `столько было на счетах ${dmy(p.date)}`),
      pointRows(p),
    );
  };
  input.addEventListener('change', draw);
  input.addEventListener('input', draw);
  draw();
  const card = h('section', { class: 'card stack', 'aria-label': 'Сколько было на дату' }, h('strong', null, 'Сколько было на дату'), field('Дата', input, 'любой день с начала данных'), out);
  return card;
}

/** График: деньги и капитал по месяцам. Смысл, а не украшение: видно, росло или таяло. */
function chart(points: HistoryPoint[]): HTMLElement | null {
  const shown = points.slice(-24);
  if (shown.length < 3) return null;
  const series: Series[] = [
    { name: 'Деньги на счетах', slot: 1, values: shown.map((p) => p.gross), short: 'деньги' },
    { name: 'Капитал', slot: 2, values: shown.map((p) => p.net), short: 'капитал' },
  ];
  // ширина — как на «Прогнозе»: внутри карточки, иначе подписи на концах линий обрезаются
  const width = Math.min(720, document.documentElement.clientWidth - 56);
  return h('section', { class: 'card' }, lineChart(shown.map((p) => monthKey(p.date)), series, 'Деньги и капитал по месяцам', width));
}

/** Подробности месяца: три числа и ступень, пересчитанная на эту дату (12 мс — считаем по нажатию, а не для всего ряда). */
defineSheet('path-month', (date) => {
  const ctx = historyContext(getState(), today());
  if (!ctx || !date) return null;
  const p = pointOn(ctx, date);
  if (!p.hasData) return { title: dmy(date), body: h('p', { class: 'muted' }, 'На эту дату данных ещё не было.') };
  const v = positionViewOf(getState(), date);
  const levelLine =
    v.status !== 'ok' || v.level === null
      ? h('p', { class: 'muted' }, 'Ступень на эту дату посчитать нечем: истории до неё слишком мало.')
      : rows(
          row({ title: `Ступень ${v.level} из 5`, sub: v.levelName ?? undefined, value: v.g === null ? undefined : `${Math.round(v.g)} из 100`, chevron: false }),
          row({ title: 'Запас', sub: 'месяцев необходимых расходов', value: v.essentialUnknown ? 'не определён' : `${nfDown(v.money.reserveEssentialMonths)} мес.`, chevron: false }),
        );
  return {
    title: dmy(date),
    body: h(
      'div',
      { class: 'stack' },
      pointRows(p),
      sub('Ступень на эту дату'),
      levelLine,
      h('p', { class: 'muted' }, 'Ступень пересчитана по сегодняшней разметке трат и сегодняшним порогам. Тогда приложение могло бы показать другое число: это оценка задним числом, а не запись того дня.'),
    ),
  };
});

/** Месяцы списком, новые сверху. Значение — деньги на конец месяца, под ним — капитал. */
function monthList(points: HistoryPoint[]): HTMLElement {
  const all = [...points].reverse().filter((p) => p.hasData);
  const shown = showAll ? all : all.slice(0, SHOW_MONTHS);
  const list = rows(
    shown.map((p, i) => {
      const prev = shown[i + 1];
      const delta = prev ? ((p.gross - prev.gross) as Money) : null;
      return row({
        title: dmy(p.date),
        sub: `капитал ${fmtShort(p.net)}${delta !== null ? ` · за месяц ${delta >= 0 ? '+' : '−'}${fmtShort(Math.abs(delta) as Money)}` : ''}`,
        value: fmtShort(p.gross),
        href: sheetHref('path-month', p.date),
      });
    }),
  );
  return h(
    'div',
    { class: 'stack tight' },
    sub('По месяцам', info('path')),
    list,
    !showAll && all.length > SHOW_MONTHS
      ? h('button', { class: 'btn wide', type: 'button', onclick: () => ((showAll = true), refresh()) }, `Показать все месяцы (${all.length})`)
      : null,
  );
}

/** Журнал: что приложение записало само. Пока записей меньше двух, объясняем, почему здесь пусто. */
function journal(): HTMLElement {
  const entries = pathEntries(getState().path).slice().reverse();
  if (!entries.length) {
    return h(
      'div',
      { class: 'stack tight' },
      sub('Записано приложением'),
      h('p', { class: 'muted' }, 'Пока ничего: журнал начинается с первого открытия после этого обновления. Дальше приложение будет записывать ступень и условия само — и говорить, когда условие закроется.'),
    );
  }
  return h(
    'div',
    { class: 'stack tight' },
    sub('Записано приложением'),
    rows(
      entries.map((e) => {
        const s = e.snapshot;
        const what = e.events.length ? e.events.map(pathEventText).join(' · ') : `Ступень ${s.level ?? '—'}${s.levelName ? ` · ${s.levelName}` : ''}`;
        return row({ title: dmy(s.date), sub: what, value: fmtShort(s.net), chevron: false });
      }),
    ),
  );
}

/** Чего в истории нет — перечисляем сами, чтобы человек не принял оценку за факт. */
function limitsBlock(ctx: HistoryContext): HTMLElement {
  const lim = historyLimits(ctx);
  const items: string[] = [];
  if (lim.firstDate) items.push(`Данные начинаются ${dmy(lim.firstDate)}: раньше этой даты истории нет.`);
  if (lim.manual.length) items.push(`Ручные счета и имущество (${lim.manual.map((m) => m.title).join(', ')}) в историю не входят: их стоимость известна только на дату ввода.`);
  if (lim.debtsKnownFrom) items.push(`Остатки долгов приложение знает с ${dmy(lim.debtsKnownFrom)}. Раньше этой даты долг показан по платежам: рассрочка, которой тогда ещё не было, выглядит так, будто была.`);
  items.push('Долг, закрытый до того, как ты поставил приложение, в истории не виден совсем — в те месяцы ты выглядишь богаче, чем был.');
  return h(
    'details',
    { class: 'fold' },
    h('summary', null, 'Чего в истории нет'),
    h('div', { class: 'stack tight' }, items.map((t) => h('p', { class: 'muted' }, t))),
  );
}

export function renderPath(_rerender: () => void): HTMLElement {
  const root = h('div', { class: 'screen' });
  const ctx = historyContext(getState(), today());
  if (!ctx) {
    root.append(h('div', { class: 'card stack' }, h('strong', null, 'Истории пока нет'), h('p', { class: 'muted' }, 'Она собирается из операций MoneyManager — загрузи бэкап.'), h('a', { class: 'btn primary wide', href: '#/import' }, 'Загрузить бэкап')));
    return root;
  }
  const points = historyMonthEnds(ctx).map((d) => pointOn(ctx, d));
  root.append(datePicker(ctx));
  const ch = chart(points);
  if (ch) root.append(ch);
  root.append(monthList(points));
  root.append(journal());
  root.append(limitsBlock(ctx));
  return root;
}
