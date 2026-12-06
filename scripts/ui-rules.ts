/**
 * Правила, которыми смотрят на страницу оба прогона интерфейса: scripts/ui-check.ts (экраны на известных
 * состояниях) и scripts/fuzz-screens.ts (те же экраны на множестве бэкапов из tests/support/backup-profiles.ts).
 * Один набор правил на оба — иначе прогон по бэкапам видел бы не то же, что основная проверка.
 */
// @ts-nocheck — служебный модуль для Bun

/** Слова и начертания, которых в видимом тексте быть не должно. */
export const FORBIDDEN: [RegExp, string][] = [
  [/\b[IEFTU]_[a-z_]+\b/i, 'код типа'],
  [/icon:/, 'icon:'],
  [/\bnpm\b/, 'npm'],
  [/localhost/, 'localhost'],
  [/\bR[12]\b/, 'R1/R2'],
  [/urgency/, 'urgency'],
  [/NaN/, 'NaN'],
  [/undefined/, 'undefined'],
  [/\d\.\d\s?%/, 'процент с точкой'],
  [/: ,/, '«: ,»'],
  // никаких целей и данных конкретного человека в интерфейсе (D93)
  [/Финансовая база|Переезд в другой город|Буфер адаптации/, 'чужие личные цели'],
  [/за горизонтом/, '«за горизонтом»'],
  [/\b20\d\d-\d\d\b(?!-)/, 'месяц в виде 2026-05'],
];

/** Проверки внутри страницы: возвращает список нарушений. */
export function inPage(): string[] {
  const out: string[] = [];
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden]') && !el.closest('.skip');
  };
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} «${(el.textContent ?? '').trim().slice(0, 30) || el.getAttribute('aria-label') || ''}»`;

  // цели нажатия
  for (const el of document.querySelectorAll('button, a[href], summary, select, input:not([type=hidden]), textarea')) {
    if (!visible(el) || el.classList.contains('visually-hidden')) continue;
    const cs = getComputedStyle(el);
    if (el.tagName === 'A' && cs.display === 'inline') continue; // ссылка внутри строки текста
    let target: Element = el;
    if (el.matches('input[type=checkbox], input[type=radio]')) target = el.closest('label') ?? el;
    const r = target.getBoundingClientRect();
    const field = el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea');
    const minH = field ? 52 : 44;
    if (r.width < 43.5 || r.height < minH - 0.5) out.push(`мелкая цель ${Math.round(r.width)}×${Math.round(r.height)}: ${name(el)}`);
  }

  // подписи у полей
  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    if (!visible(el) && !(el as HTMLInputElement).type?.includes('file')) continue;
    const labelled = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el as HTMLInputElement).labels?.length || el.closest('label');
    if (!labelled) out.push(`поле без подписи: ${name(el)}`);
  }

  // размер текста и контраст: элементы с собственным текстом
  const parse = (c: string) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = '1'] = m[1]!.split(/\s*,\s*/);
    return [Number(r), Number(g), Number(b), Number(a)];
  };
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const bgOf = (el: Element | null): number[] => {
    const layers: number[][] = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c[3]! > 0) {
        layers.push(c);
        if (c[3]! >= 1) break;
      }
    }
    let base = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
    if (base[3] === 0) base = parse(getComputedStyle(document.body).backgroundColor) ?? [255, 255, 255, 1];
    for (const l of layers.reverse()) base = [0, 1, 2].map((i) => l[i]! * l[3]! + base[i]! * (1 - l[3]!)).concat(1);
    return base;
  };
  const seen = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue;
    const el = n.parentElement;
    if (!el || !visible(el) || el.closest('svg, script, style, option, .visually-hidden')) continue;
    if (el.closest('button[disabled], [aria-disabled=true], input[disabled]')) continue;
    const cs = getComputedStyle(el);
    const fs = parseFloat(cs.fontSize);
    if (fs < 12.95) {
      const k = `small:${name(el)}`;
      if (!seen.has(k)) (seen.add(k), out.push(`мелкий текст ${fs}px: ${name(el)}`));
    }
    const fg = parse(cs.color);
    if (!fg) continue;
    const bg = bgOf(el);
    const blended = [0, 1, 2].map((i) => fg[i]! * fg[3]! + bg[i]! * (1 - fg[3]!));
    let op = 1;
    for (let e: Element | null = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const shown = [0, 1, 2].map((i) => blended[i]! * op + bg[i]! * (1 - op));
    const L1 = lum(shown);
    const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const large = fs >= 24 || (fs >= 18.66 && Number(cs.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5) - 0.01) {
      const k = `contrast:${name(el)}`;
      if (!seen.has(k)) (seen.add(k), out.push(`контраст ${ratio.toFixed(2)}: ${name(el)}`));
    }
  }
  return out;
}

/**
 * «Не за что зацепиться глазам» (D240). Жалоба владельца 30.11: «максимально пустая страница… всё
 * приложение — сплошной текст». Проверяется не «есть ли хоть что-нибудь», а есть ли **одно главное**:
 * в первом экране (844 px) должен быть либо рисунок (график, полоска, шкала), либо текст заметно
 * крупнее остального — то, на что глаз падает первым. Зелёной строки или жирного слова для этого мало.
 *
 * Возвращает описание нарушения или null. Запускается в браузере.
 */
export function noAnchor(): string | null {
  const FOLD = 844;
  const seen = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    return r.top < FOLD && r.bottom > 8 && r.width > 0 && r.height > 0;
  };
  // рисунок: график, полоска прогресса, шкала, картинка — глазу есть на чём остановиться
  for (const sel of ['svg', 'canvas', 'img', '.bar', '.dbar', '.hero-bar', '.progress', '.gauge', '.pn-bar', '.rs-bar', '.sc-bars', '.pos-bars', '.chart-wrap', '.acc-meter', '.rd-conds', '.pos-focus']) {
    for (const el of document.querySelectorAll(sel)) if (seen(el)) return null;
  }
  // или текст заметно крупнее остального
  let maxBig = 0;
  const sizes: number[] = [];
  for (const el of document.querySelectorAll('main *, body > *:not(nav):not(header) *')) {
    if (!seen(el) || el.children.length > 0) continue;
    const txt = (el.textContent ?? '').trim();
    if (!txt) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    sizes.push(fs);
    if (fs > maxBig) maxBig = fs;
  }
  if (!sizes.length) return null;
  sizes.sort((a, b) => a - b);
  const body = sizes[Math.floor(sizes.length / 2)] ?? 16; // обычный размер на этом экране
  if (maxBig >= body * 1.6) return null;
  const root = document.querySelector('.sheet .sh-body') ?? document.querySelector('main') ?? document.body;
  // форма — не «сплошной текст»: поля ввода и есть то, ради чего человек пришёл
  if (root.querySelector('input, select, textarea')) return null;
  const text = (root as HTMLElement).innerText.trim();
  if (text.length < 120) return null; // почти пустой экран ловится отдельным правилом
  return `нечем зацепить глаз: нет ни рисунка, ни крупного числа — самый большой текст ${Math.round(maxBig)} px против обычных ${Math.round(body)} px (${text.length} знаков)`;
}

/**
 * Стена текста (D244): абзац, в котором нет ни одной зацепки — ни выделения, ни заголовка, ни числа крупнее.
 * Владелец: «я не требовал исключительно картинки, есть куча способов — где-то внимание, где-то размер,
 * где-то контур». Правило ловит обратное: сплошной ровный текст, по которому глазу не за что зацепиться.
 * Возвращает список находок; пустой список — хорошо.
 */
export function wallOfText(): string[] {
  const out: string[] = [];
  const scope = document.querySelector('.sheet') ?? document.querySelector('.screen') ?? document.body;
  const base = parseFloat(getComputedStyle(document.body).fontSize) || 16;
  for (const el of scope.querySelectorAll('p, .muted, .one-line, .warnline, li')) {
    const e = el as HTMLElement;
    if (e.closest('details:not([open])')) continue;
    const txt = (e.innerText ?? '').trim();
    if (txt.length < 180) continue;
    const cs = getComputedStyle(e);
    // крупнее обычного, жирнее обычного, или внутри есть выделение — зацепка есть
    const big = parseFloat(cs.fontSize) >= base * 1.15;
    const bold = Number(cs.fontWeight) >= 600;
    const marked = e.querySelector('strong, b, mark, .tag, .val, svg, a, [class*="bar"], .rt-lead, .rt-body') !== null;
    if (big || bold || marked) continue;
    out.push(`стена текста ${txt.length} знаков без единой зацепки: «${txt.slice(0, 44).replace(/\s+/g, ' ')}…»`);
  }
  return [...new Set(out)];
}

/**
 * D256: действие над нулём. «Разметить 0 категорий» прошло все проверки и попало владельцу на экран:
 * ни одно правило не смотрело на смысл числа в кнопке. Ищем «0 чего-нибудь» там, где по этому нажимают.
 */
export function zeroAction(): string[] {
  const out: string[] = [];
  const scope = document.querySelector('.sheet') ?? document.querySelector('.screen') ?? document.body;
  // свёрнутое не пропускаем: человек всё равно откроет и увидит — именно так «Разметить 0 категорий» и дошло
  for (const el of scope.querySelectorAll('a, button, summary, [role="button"]')) {
    const e = el as HTMLElement;
    const txt = (e.textContent ?? '').trim().replace(/\s+/g, ' ');
    if (/(^|[^\d.,])0\s+[А-Яа-яЁё]/.test(txt)) out.push(`действие над нулём: «${txt.slice(0, 60)}»`);
  }
  return out;
}

/**
 * D256: диаграмма, где самая большая часть называется «остальное», не отвечает ни на что.
 * У владельца так вышло 55 % — и это тоже прошло все проверки.
 */
export function restIsBiggest(): string[] {
  const out: string[] = [];
  const scope = document.querySelector('.sheet') ?? document.querySelector('.screen') ?? document.body;
  for (const chart of scope.querySelectorAll('.viz-area, .viz-list')) {
    // D261: хвост списка теперь называется «Ещё N категорий» и лежит в summary — следим и за ним
    const parts = [...chart.querySelectorAll('.viz-area-cell, .vl-row, .vl-tail > summary')].map((p) => {
      const t = (p as HTMLElement).textContent ?? '';
      const m = t.match(/(\d+)\s*%/);
      return { rest: /остальн|ещё \d+ категор/i.test(t), pct: m ? Number(m[1]) : 0 };
    });
    const rest = parts.find((p) => p.rest);
    if (!rest || !rest.pct) continue;
    const top = Math.max(...parts.filter((p) => !p.rest).map((p) => p.pct), 0);
    // сравниваем строго: в подписях проценты округлены, и настоящие 50,4 против 49,6 выглядят как ничья
    if (rest.pct > top) out.push(`в диаграмме «остальное» ${rest.pct} % — крупнее любой названной части (${top} %)`);
  }
  return out;
}

/**
 * D259: подпись, которая не влезла. У владельца в «Всего на счетах» сегмент «На жизнь» занимал полтора
 * процента ширины, его подпись вылезала за край и перекрывалась соседним сегментом. Ни одно правило
 * не смотрело, помещается ли текст в то, во что его положили.
 */
export function clipped(): string[] {
  const out: string[] = [];
  const scope = document.querySelector('.sheet') ?? document.querySelector('.screen') ?? document.body;
  const clipper = (el: HTMLElement): HTMLElement | null => {
    for (let e = el.parentElement; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') return e;
      if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return null;
    }
    return null;
  };
  for (const el of scope.querySelectorAll('span, b, strong, i, em, div, p')) {
    const e = el as HTMLElement;
    if (e.children.length || !e.offsetParent) continue;
    const txt = (e.textContent ?? '').trim();
    if (!txt) continue;
    const cs = getComputedStyle(e);
    if (cs.whiteSpace !== 'nowrap' && cs.whiteSpace !== 'pre') continue;
    const box = clipper(e);
    if (!box) continue;
    const a = e.getBoundingClientRect();
    const bb = box.getBoundingClientRect();
    // содержимое, центрированное в узкой колонке, вылезает в обе стороны — scrollWidth такого не видит
    const over = Math.round(Math.max(bb.left - a.left, a.right - bb.right));
    if (over > 2 && cs.textOverflow !== 'ellipsis') out.push(`подпись не помещается и обрезана (${over}px за край): «${txt.slice(0, 40).replace(/\s+/g, ' ')}»`);
  }
  return out;
}
