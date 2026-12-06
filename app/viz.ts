/**
 * Визуальный язык (D241): набор рисующих кирпичей, из которых собираются экраны.
 *
 * Повод — владелец о листе «Как дойти»: «максимально пустая страница, вообще без понятия за что цепляться
 * глазам… всё приложение — сплошной текст». Разбор показал, что дело не в отдельных экранах: в приложении
 * не было общего словаря форм, поэтому каждый экран пересказывал числа словами. Здесь этот словарь.
 *
 * Правила языка:
 *  - форма значит одно и то же везде: кольцо и сосуд — «сколько из сколько», полоса — доля или срок,
 *    пунктир — «не факт, а ориентир» (следующая ступень, «надо быть тут», «если будет хуже»);
 *  - рисунок несёт число, а не украшает его: у каждого кирпича есть подпись с цифрой;
 *  - всё рисуется SVG без зависимостей и работает в обеих темах через переменные CSS;
 *  - ничего не считает само: на вход идут уже посчитанные движком значения.
 */
import { esc, h, rawSvg } from './dom';
import { plural } from './ui';

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const pctText = (v: number): string => `${Math.round(clamp01(v) * 100)} %`;

/** Кольцо «сколько из сколько»: заполнение, крупное число в центре и подпись под ним. */
export function ring(p: { value: number; title: string; caption?: string; size?: number; tone?: 'primary' | 'good' | 'warn' }): HTMLElement {
  const size = p.size ?? 200;
  const r = size / 2 - 14;
  const c = 2 * Math.PI * r;
  const tone = p.tone ?? 'primary';
  const svg = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" class="viz-ring" role="img" aria-label="${esc(p.title)}${p.caption ? `, ${esc(p.caption)}` : ''}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="viz-ring-track"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="viz-ring-fill t-${tone}"
      stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - clamp01(p.value))).toFixed(1)}"
      transform="rotate(-90 ${size / 2} ${size / 2})"/>
  </svg>`;
  return h('div', { class: 'viz-ring-wrap' }, rawSvg(svg, 'viz-ring-svg'), h('div', { class: 'viz-ring-mid' }, h('strong', null, p.title), p.caption ? h('span', null, p.caption) : null));
}

/** Полоса дней: сколько месяца прошло и где сегодня. `done` — прошедших дней, `total` — всего. */
export function dayStrip(p: { done: number; total: number; left: string; right: string; mid?: string; inverse?: boolean }): HTMLElement {
  const cells: HTMLElement[] = [];
  // больше 62 клеток на телефоне не различить: сжимаем пропорционально, иначе 60 из 240 выглядели бы как «почти всё»
  const real = Math.max(1, Math.round(p.total));
  const total = Math.min(62, real);
  const ratio = Math.max(0, Math.min(1, p.done / real));
  const done = Math.round(ratio * total);
  for (let i = 0; i < total; i++) cells.push(h('i', { class: i < done - 1 ? 'past' : i === done - 1 ? 'now' : '' }));
  return h('div', { class: `viz-strip${p.inverse ? ' on-inverse' : ''}` },
    h('div', { class: 'viz-strip-bars', 'aria-hidden': 'true' }, ...cells),
    h('div', { class: 'viz-strip-cap' }, h('span', null, p.left), p.mid ? h('span', { class: 'mid' }, p.mid) : null, h('span', null, p.right)));
}

export interface FlowPart {
  label: string;
  value: number;
  tone: 'warn' | 'primary' | 'good' | 'muted' | 'bad';
  /** Что писать в легенде рядом с названием: обычно сумма. */
  note?: string;
}

/** Лента потока: одна полоса в несколько цветов с легендой. Доли считаются от суммы значений. */
export function flowBar(parts: readonly FlowPart[]): HTMLElement {
  const total = parts.reduce((a, x) => a + Math.max(0, x.value), 0);
  if (total <= 0) return h('div', { class: 'muted' }, 'Пока нечего делить');
  const segs = parts
    .filter((x) => x.value > 0)
    .map((x) => {
      const share = x.value / total;
      // сумма стоит в самом сегменте, а не в подписи под ним: число там, где полоса, и подпись влезает в одну строку
      return h('div', { class: `seg t-${x.tone}`, style: `width:${(share * 100).toFixed(2)}%`, title: `${x.label}: ${pctText(share)}${x.note ? ` · ${x.note}` : ''}` }, share >= 0.16 && x.note ? x.note : share >= 0.12 ? pctText(share) : '');
    });
  return h('div', { class: 'viz-flow' },
    h('div', { class: 'viz-flow-bar' }, ...segs),
    h('div', { class: 'viz-flow-keys' }, ...parts.filter((x) => x.value > 0).map((x) => h('span', { class: 'key' }, h('s', { class: `t-${x.tone}` }), x.label))));
}

/** Лесенка ступеней: пройденные сплошные, текущая с номером, следующая пунктиром. */
export function ladder(p: { level: number; max: number; inverse?: boolean }): HTMLElement {
  const w = 54;
  const gap = 8;
  const total = p.max;
  const width = total * w + (total - 1) * gap;
  const h0 = 18;
  const step = (78 - h0) / Math.max(1, total - 1);
  const blocks = Array.from({ length: total }, (_, i) => {
    const lv = i + 1;
    const bh = h0 + step * i;
    const x = i * (w + gap);
    const y = 80 - bh;
    if (lv > p.level) return `<rect x="${x + 1}" y="${y}" width="${w - 2}" height="${bh}" rx="5" class="viz-ladder-next"/>`;
    return `<rect x="${x}" y="${y}" width="${w}" height="${bh}" rx="5" class="viz-ladder-done${lv === p.level ? ' is-now' : ''}"/>`;
  }).join('');
  const nowX = (p.level - 1) * (w + gap) + w / 2;
  const nowY = 80 - (h0 + step * (p.level - 1));
  const mark = p.level >= 1 && p.level <= total
    ? `<circle cx="${nowX}" cy="${nowY - 2}" r="9" class="viz-ladder-mark"/><text x="${nowX}" y="${nowY + 2}" text-anchor="middle" class="viz-ladder-num">${p.level}</text>`
    : '';
  return rawSvg(`<svg viewBox="0 -12 ${width} 94" role="img" aria-label="Ступень ${p.level} из ${total}">${blocks}${mark}</svg>`, `viz-ladder${p.inverse ? ' on-inverse' : ''}`);
}

/** Сосуд цели: заливка — сколько набрано, пунктир — где надо быть к сроку; под ним подпись и сумма. */
export function vessel(p: { fill: number; pace?: number | null; label: string; note?: string; tone?: 'primary' | 'good' | 'bad' }): HTMLElement {
  const tone = p.tone ?? 'primary';
  const f = clamp01(p.fill);
  const inner = 96;
  const fh = Math.max(f > 0 ? 6 : 0, inner * f);
  const paceY = p.pace === null || p.pace === undefined ? null : 8 + inner * (1 - clamp01(p.pace));
  const art = rawSvg(`<svg viewBox="0 0 78 112" role="img" aria-label="${esc(p.label)}">
      <rect x="3" y="3" width="72" height="106" rx="14" class="viz-vessel-case"/>
      <rect x="8" y="${8 + inner - fh}" width="62" height="${fh}" rx="10" class="viz-vessel-fill t-${tone}"/>
      ${paceY === null ? '' : `<line x1="3" y1="${paceY}" x2="75" y2="${paceY}" class="viz-vessel-pace"/>`}
      <text x="39" y="${f > 0.45 ? 8 + inner - fh + 22 : Math.min(98, 8 + inner - fh - 8)}" text-anchor="middle" class="viz-vessel-num${f > 0.45 ? ' on-fill' : ''}">${pctText(f)}</text>
    </svg>`, 'viz-vessel-art');
  return h('div', { class: 'viz-vessel' }, art,
    h('div', { class: 'viz-vessel-label' }, p.label),
    p.note ? h('div', { class: 'viz-vessel-note' }, p.note) : null);
}

/** Дуга: показатель 0–100 полукольцом с числом внутри. */
export function arc(p: { value: number; max?: number; label: string }): HTMLElement {
  const v = clamp01(p.value / (p.max ?? 100));
  const len = 94;
  return rawSvg(`<svg viewBox="0 0 74 50" role="img" aria-label="${esc(p.label)}: ${Math.round(p.value)}">
      <path d="M7 42a30 30 0 0 1 60 0" class="viz-arc-track"/>
      <path d="M7 42a30 30 0 0 1 60 0" class="viz-arc-fill" stroke-dasharray="${len}" stroke-dashoffset="${(len * (1 - v)).toFixed(1)}"/>
      <text x="37" y="40" text-anchor="middle" class="viz-arc-num">${Math.round(p.value)}</text>
    </svg>`, 'viz-arc');
}

export interface AreaItem { label: string; value: number; note?: string; href?: string }

/** Карта площадей: площадь блока равна доле. Первый — крупный слева, остальные столбиком справа. */
export function areaMap(items: readonly AreaItem[], opts: { height?: number; restLabel?: string } = {}): HTMLElement {
  const all = items.filter((x) => x.value > 0).slice().sort((a, b) => b.value - a.value);
  if (!all.length) return h('div', { class: 'muted' }, 'Нечего показать');
  // D261: карта вмещает пять плиток, поэтому при десятке категорий «остальное» неизбежно становится
  // одним из самых больших кусков: у мамы владельца — 37 %. Карта честна только когда категорий мало;
  // во всех остальных случаях список показывает их все и ничего не прячет.
  if (all.length > 4) return areaList(all, opts.restLabel ?? 'остальное');
  const H = opts.height ?? 280;
  // плитка ниже 48 px не вмещает строку подписи и мала как цель для пальца (минимум 44),
  // поэтому мелкие сливаются в «остальное»: берём столько плиток, сколько читается и нажимается
  const MIN_PX = 48;
  const pack = (n: number): AreaItem[] =>
    n >= all.length ? all.slice() : [...all.slice(0, n - 1), { label: opts.restLabel ?? 'остальное', value: all.slice(n - 1).reduce((a, x) => a + x.value, 0) }];
  let live = pack(Math.min(5, all.length));
  for (let n = Math.min(5, all.length); n >= 2; n--) {
    const cand = pack(n);
    const col = cand.slice(1);
    const colTotal = col.reduce((a, x) => a + x.value, 0) || 1;
    if (!col.length || Math.min(...col.map((x) => (x.value / colTotal) * H)) >= MIN_PX) {
      live = cand;
      break;
    }
  }
  const total = live.reduce((a, x) => a + x.value, 0);
  const [first, ...rest] = live;
  const restTotal = rest.reduce((a, x) => a + x.value, 0);
  const cell = (x: AreaItem, i: number, style: string, px: number): HTMLElement => {
    const share = x.value / total;
    const amount = `${x.note ?? ''}${x.note ? ' · ' : ''}${pctText(share)}`;
    // в низкой плитке две строки не помещаются и обрезаются на половине буквы — там одна строка
    const body = px < 62 ? [h('span', { class: 'n' }, `${x.label} · ${pctText(share)}`)] : [h('span', { class: 'n' }, x.label), h('span', { class: 'a' }, amount)];
    const cls = `viz-area-cell c${i % 5}${px < 62 ? ' tiny' : ''}`;
    return x.href ? h('a', { class: cls, style, href: x.href }, ...body) : h('div', { class: cls, style }, ...body);
  };
  // D256: карта вмещает пять плиток, и при длинном хвосте «остальное» становилось самым крупным куском
  // (у владельца — 55 %). Диаграмма, где самая большая часть называется «остальное», не отвечает ни на что:
  // для таких данных форма неверна, и вместо карты показываем ранжированный список — там хвоста нет вовсе.
  const tail = live.find((x) => x.label === (opts.restLabel ?? 'остальное'));
  if (tail && tail.value >= first!.value) return areaList(all, opts.restLabel ?? 'остальное');
  const firstShare = first!.value / total;
  return h('div', { class: 'viz-area', style: `height:${H}px` },
    cell(first!, 0, `width:${(firstShare * 100).toFixed(1)}%`, H),
    rest.length ? h('div', { class: 'viz-area-col' }, ...rest.map((x, i) => cell(x, i + 1, `height:${((x.value / restTotal) * 100).toFixed(1)}%`, (x.value / restTotal) * H))) : null);
}

/** Ранжированный список долей: держит сколько угодно категорий, читается на телефоне и не прячет хвост. */
/**
 * Ранжированный список долей. Сверху — категории, пока они не покроют почти всё; остальные не исчезают
 * в безымянном куске, а лежат под раскрывающейся строкой (D261). До этого хвост был тупиком: у владельца
 * 23 категории и 24 % трат прятались за словом «остальное», и нажать на него было нельзя.
 */
function areaList(all: readonly AreaItem[], restLabel: string): HTMLElement {
  const total = all.reduce((a, x) => a + x.value, 0) || 1;
  const MIN = 5;
  const MAX = 12;
  // показываем, пока не набралось 85 % — крупное видно всё, мелочь уходит под раскрытие
  let cut = all.length;
  let acc = 0;
  for (let i = 0; i < all.length; i++) {
    acc += all[i]!.value;
    if (i + 1 >= MIN && acc / total >= 0.85) { cut = i + 1; break; }
  }
  cut = Math.min(cut, MAX, all.length);
  const head = all.slice(0, cut);
  const tail = all.slice(cut);
  const tailValue = tail.reduce((a, x) => a + x.value, 0);
  // полосы меряются от самой большой категории, а не от всей суммы: иначе 4 % рядом с 25 % — просто точка,
  // и сравнить глазом нечего. Доля в процентах всё равно напечатана рядом, так что это не обманывает
  const top = all[0]?.value ?? 1;
  const line = (x: AreaItem, i: number): HTMLElement => {
    const share = x.value / total;
    const body = [
      h('span', { class: 'vl-top' }, h('span', { class: 'vl-n' }, x.label), h('span', { class: 'vl-a' }, `${x.note ?? ''}${x.note ? ' · ' : ''}${pctText(share)}`)),
      h('span', { class: `vl-bar c${i % 5}` }, h('i', { style: `width:${Math.max(2, (x.value / top) * 100).toFixed(1)}%` })),
    ];
    return x.href ? h('a', { class: 'vl-row', href: x.href }, ...body) : h('div', { class: 'vl-row' }, ...body);
  };
  return h('div', { class: 'viz-list' },
    ...head.map(line),
    tail.length
      ? h('details', { class: 'fold vl-tail', 'data-key': 'viz:tail' },
          h('summary', null, `Ещё ${tail.length} ${plural(tail.length, 'категория', 'категории', 'категорий')} · ${pctText(tailValue / total)}`),
          h('div', { class: 'viz-list' }, ...tail.map((x, i) => line(x, i + head.length))))
      : null);
}

export interface TimelineItem {
  when: string;
  title: string;
  note?: string;
  value?: string;
  tone?: 'primary' | 'good' | 'warn' | 'bad' | 'muted';
  href?: string;
}

/** Лента событий: рельс с точками. Для прошлого («Пройденный путь») и для будущего («что случится по дороге»). */
export function timeline(items: readonly TimelineItem[]): HTMLElement {
  return h('div', { class: 'viz-time' }, ...items.map((x, i) => {
    const body = h('div', { class: 'viz-time-body' },
      h('div', { class: 'viz-time-when' }, x.when),
      h('div', { class: 'viz-time-title' }, x.title),
      x.note ? h('div', { class: 'viz-time-note' }, x.note) : null,
      x.value ? h('div', { class: `viz-time-val t-${x.tone ?? 'primary'}` }, x.value) : null);
    return h('div', { class: 'viz-time-row' },
      h('div', { class: 'viz-time-rail' },
        h('span', { class: `viz-time-dot t-${x.tone ?? 'primary'}` }),
        i < items.length - 1 ? h('span', { class: 'viz-time-line' }) : null),
      x.href ? h('a', { class: 'viz-time-link', href: x.href }, body) : body);
  }));
}

/** Полоса-сравнение: две-три части одной суммы (на руках / копилки / имущество). */
export function splitBar(parts: readonly FlowPart[]): HTMLElement {
  const live = parts.filter((x) => x.value > 0);
  const total = live.reduce((a, x) => a + Math.max(0, x.value), 0);
  if (total <= 0) return h('div', { class: 'muted' }, 'Пусто');
  const seg = (x: FlowPart) => `width:${((x.value / total) * 100).toFixed(2)}%`;
  // D259: подпись внутри сегмента держится, только пока сегмент шире самой подписи. У владельца в копилках
  // 849 из 862 тыс ₸ — на «жизнь» остаётся полтора процента ширины, подпись вылезала, и соседний сегмент
  // её накрывал. Когда хоть одной доли мало, подписи уходят под полосу — это читается при любых долях.
  const tight = live.some((x) => x.value / total < 0.22);
  if (!tight) {
    return h('div', { class: 'viz-split' }, ...live.map((x) =>
      h('div', { class: `seg t-${x.tone}`, style: seg(x) }, h('span', null, x.label), x.note ? h('b', null, x.note) : null)));
  }
  return h('div', { class: 'viz-split-wrap' },
    h('div', { class: 'viz-split bare' }, ...live.map((x) => h('div', { class: `seg t-${x.tone}`, style: seg(x) }))),
    h('div', { class: 'viz-split-leg' }, ...live.map((x) =>
      h('span', { class: 'sl' }, h('i', { class: `dot t-${x.tone}` }), h('span', null, x.label), x.note ? h('b', null, x.note) : null))));
}

/** Шкала точности: три-четыре деления, закрашено столько, насколько можно верить числам. */
export function meter(on: number, of = 3, label?: string): HTMLElement {
  return h('span', { class: 'viz-meter', role: 'img', 'aria-label': label ?? `${on} из ${of}` },
    ...Array.from({ length: of }, (_, i) => h('i', { class: i < on ? 'on' : '' })));
}

/** Мелкий график-искра: тренд одной линией, без осей. */
export function spark(points: readonly number[], tone: 'primary' | 'good' | 'bad' = 'primary'): HTMLElement {
  if (points.length < 2) return h('span');
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const d = points.map((v, i) => `${((i / (points.length - 1)) * 150).toFixed(1)},${(30 - ((v - min) / span) * 26).toFixed(1)}`).join(' ');
  return rawSvg(`<svg viewBox="0 0 150 34" preserveAspectRatio="none" aria-hidden="true"><polyline points="${d}" class="t-${tone}"/></svg>`, 'viz-spark');
}

/**
 * Два состояния рядом (D241): «сейчас» и «через год» — столбиками в одном масштабе,
 * у будущего — вилка «хуже…лучше» полупрозрачной зоной. Заменяет график с тремя линиями,
 * который владелец назвал нечитаемым: здесь сравниваются ровно два числа, которые человек и держит в голове.
 */
export function compareBars(p: {
  left: { label: string; value: number; note?: string };
  right: { label: string; value: number; note?: string; lo?: number | null; hi?: number | null };
}): HTMLElement {
  const vals = [p.left.value, p.right.value, p.right.lo ?? p.right.value, p.right.hi ?? p.right.value];
  const top = Math.max(1, ...vals.map((v) => Math.abs(v)));
  const H = 108;
  const y = (v: number) => H - (Math.max(0, v) / top) * H;
  const grew = p.right.value >= p.left.value;
  const band = p.right.lo !== undefined && p.right.lo !== null && p.right.hi !== undefined && p.right.hi !== null && p.right.hi > p.right.lo
    ? `<rect x="104" y="${y(p.right.hi)}" width="64" height="${Math.max(2, y(p.right.lo) - y(p.right.hi))}" class="viz-cmp-band"/>`
    : '';
  return h('div', { class: 'viz-cmp' },
    rawSvg(`<svg viewBox="0 -10 180 ${H + 12}" role="img" aria-label="${esc(p.left.label)} и ${esc(p.right.label)}">
        <rect x="12" y="${y(p.left.value)}" width="64" height="${Math.max(3, H - y(p.left.value))}" rx="8" class="viz-cmp-bar is-now"/>
        ${band}
        <rect x="104" y="${y(p.right.value)}" width="64" height="${Math.max(3, H - y(p.right.value))}" rx="8" class="viz-cmp-bar ${grew ? 'is-up' : 'is-down'}"/>
        <path d="M76 ${y(p.left.value)} L104 ${y(p.right.value)}" class="viz-cmp-link"/>
      </svg>`, 'viz-cmp-art'),
    h('div', { class: 'viz-cmp-legend' },
      h('div', { class: 'viz-cmp-col' }, h('div', { class: 'viz-cmp-lbl' }, p.left.label), h('div', { class: 'viz-cmp-val' }, p.left.note ?? '')),
      h('div', { class: 'viz-cmp-col' }, h('div', { class: 'viz-cmp-lbl' }, p.right.label), h('div', { class: `viz-cmp-val ${grew ? 't-good' : 't-bad'}` }, p.right.note ?? ''))));
}

/**
 * Доля одной строки от целого (D243): тонкая полоса под названием в списке.
 * Форма та же, что у `flowBar`, только одна часть — в списке категорий или счетов
 * она показывает, на что уходит больше, без сравнения чисел глазами.
 */
export function shareBar(fraction: number, tone: 'primary' | 'good' | 'warn' | 'bad' = 'primary'): HTMLElement {
  const w = Math.max(1, Math.min(100, fraction * 100));
  return h('span', { class: `viz-share t-${tone}`, 'aria-hidden': 'true' }, h('i', { style: `width:${w.toFixed(1)}%` }));
}
