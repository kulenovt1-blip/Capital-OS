/**
 * Каркас PWA (D76): маршруты по hash, нижняя панель из 5 пунктов (в простом режиме 4, D196), шапка с датой и доверием к цифрам,
 * подэкраны (sheet) поверх экрана — тоже в адресе, поэтому работает кнопка «назад» телефона.
 *
 * Адрес: #/<экран>[/<раздел>][~<подэкран>[/<аргумент>]]. Старые адреса (#/settings/income, #/classes…) ведут на новые места.
 */
import { initInstall } from './install';
import './styles.css';
import { h, clear, hideToast, type Child } from './dom';
import { getDemo, getHealth, getState, loadState, subscribe, today, update } from './store';
import { iconSvg } from './icons';
import { recoveryScreen, storageBanner } from './recovery';
import { demoBanner } from './screens/examples';
import { trust } from './ctx';
import { accuracyNow, accuracyPanel, meter } from './accuracy-ui';
import { initTheme } from './theme';
import { isSimpleMode } from '../engine/index';

export type NavId = 'overview' | 'portrait' | 'goals' | 'position' | 'forecast' | 'more';

export interface Route {
  path: string;
  title: string;
  /** Название в простом режиме (D7): «Обзор» там называется «Сегодня», «Профиль» — «План». */
  simpleTitle?: string;
  /** Какой пункт нижней панели подсвечен. */
  nav: NavId;
  /** Подэкран «Ещё»: в шапке «‹ Назад» к родителю. */
  parent?: string;
  /** Родитель в простом режиме: «Прогноз» там не на нижней панели, а внутри «Ещё». */
  simpleParent?: string;
  /** Что стоит в шапке справа вместо значка доверия; null — значок доверия. Только в простом режиме. */
  chip?: () => HTMLElement | null;
  /** Весь экран без нижней панели (мастер). */
  lock?: boolean;
  render: (rerender: () => void, section?: string) => HTMLElement;
}

export interface SheetView {
  title: string;
  body: Child;
  /** Полоса главного действия внизу подэкрана. */
  bar?: HTMLElement;
}

export const routes: Route[] = [];
const sheets = new Map<string, (arg: string) => SheetView | null>();

export function addRoute(r: Route): void {
  routes.push(r);
}

/** Подэкран по имени: строится заново при каждом изменении состояния. */
export function defineSheet(name: string, build: (arg: string) => SheetView | null): void {
  sheets.set(name, build);
}

/** Старые адреса → новые (D81). */
const REDIRECTS: Record<string, string> = {
  classes: 'markup',
  'classes/categories': 'markup',
  'classes/uncategorized': 'markup', // D237: вопрос про траты без категории живёт на «Раскладке трат»
  settings: 'more',
  'settings/money': 'more',
  'settings/accounts': 'accounts',
  'settings/income': 'incomes',
  'settings/obligations': 'debts',
  'settings/savings': 'accounts/savings',
  'settings/debts': 'rare/debts',
  'settings/manual': 'rare/manual',
  'settings/adjustments': 'rare/adjustments',
  'settings/backup': 'backup',
  'settings/install': 'install',
  'settings/calc': 'advanced',
  'settings/classification': 'advanced/rules',
  'settings/params': 'advanced/params',
  'settings/strategy': 'advanced/strategy',
  'settings/scenarios': 'advanced/scenarios',
  'import/review': 'setup/accounts',
};

interface Parsed {
  path: string;
  section?: string;
  sheet?: string;
  arg: string;
}

/** Браузер кодирует кириллицу в адресе («ob-tag:телефон» → «ob-tag:%D1%82…»): без раскодирования карточка платежа с русским тегом не открывалась. */
function decodePart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function parseHash(): Parsed {
  const raw = location.hash.replace(/^#\/?/, '');
  const [page = '', sheetPart] = raw.split('~');
  const [path = '', ...rest] = page.split('/');
  const section = rest.join('/') || undefined;
  const [sheet, ...args] = (sheetPart ?? '').split('/');
  return { path, ...(section ? { section } : {}), ...(sheet ? { sheet } : {}), arg: decodePart(args.join('/')) };
}

/** Адрес текущего экрана без подэкрана. */
export function baseHash(): string {
  return '#/' + location.hash.replace(/^#\/?/, '').split('~')[0];
}

/**
 * D260: сколько переходов было с загрузки приложения. Раньше вместо этого стоял флаг «лист открыли кодом»,
 * и он не поднимался, когда лист открывали ссылкой, — а ссылками открывается почти всё. «Назад» из листа,
 * открытого из другого листа, прыгал сразу на экран: Портрет → группа → категория возвращало на Портрет,
 * минуя группу. Считаем переходы: если хоть один был, возвращаться по истории безопасно.
 */
let navSteps = 0;
export function sheetHref(name: string, arg = ''): string {
  return `${baseHash()}~${name}${arg ? `/${arg}` : ''}`;
}
export function openSheet(name: string, arg = ''): void {
  location.hash = sheetHref(name, arg);
}
export function closeSheet(): void {
  // шаг назад по истории возвращает туда, откуда пришли, — на предыдущий лист или на экран.
  // Если лист открыт прямой ссылкой снаружи, истории нет: уходим на свой экран.
  if (navSteps > 0) history.back();
  else location.replace(baseHash());
}
/** Перейти на экран, закрыв подэкран. */
export function go(hash: string): void {
  location.hash = hash;
}

const app = document.getElementById('app')!;

function current(p: Parsed): Route {
  return routes.find((r) => r.path === p.path) ?? routes[0]!;
}

const ICONS: Record<NavId, string> = {
  overview: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4v-5h-6v5H5a1 1 0 0 1-1-1z',
  goals: 'M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 11a1 1 0 1 0 1 1M14 10l6-6M17 4h3v3',
  // «Портрет»: столбики месяца — пришло, ушло, остаток
  portrait: 'M4 20V9M10 20V4M16 20v-7M4 20h16',
  position: 'M12 4 20 18H4zM12 10l4 6H8z',
  forecast: 'M4 19h16M5 15l4-5 4 3 6-8',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};
// D251: «Портрет» занял место «Целей» в панели — он нужен каждое открытие, цели открывают раз в месяц
// и они есть карточкой на обзоре. Сами «Цели» переехали в «Ещё».
const NAV: [NavId, string][] = [
  ['overview', 'Обзор'],
  ['portrait', 'Портрет'],
  ['position', 'Профиль'],
  ['forecast', 'Прогноз'],
  ['more', 'Ещё'],
];

function icon(id: NavId): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[id]);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', id === 'more' ? '3.2' : '2');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(p);
  return svg;
}

/** Простой режим (D7): четыре вкладки. «Прогноз» уходит в «Ещё», «Профиль» называется «План» (D217; раньше «Дорога»). */
const NAV_SIMPLE: [NavId, string][] = [
  ['overview', 'Сегодня'],
  ['portrait', 'Портрет'],
  ['position', 'План'],
  ['more', 'Ещё'],
];

const simpleNow = (): boolean => isSimpleMode(getState().settings);
const titleOf = (r: Route): string => (simpleNow() && r.simpleTitle ? r.simpleTitle : r.title);
const parentOf = (r: Route): string | undefined => (simpleNow() && r.simpleParent ? r.simpleParent : r.parent);

function nav(active: NavId): HTMLElement {
  const simple = simpleNow();
  // «Прогноз» не на панели — его экран подсвечивает «Ещё», откуда он открывается
  const on = simple && active === 'forecast' ? 'more' : active;
  return h(
    'nav',
    { class: `bn${simple ? ' four' : ''}`, 'aria-label': 'Разделы' },
    h('div', { class: 'brand' }, 'Capital OS'),
    (simple ? NAV_SIMPLE : NAV).map(([id, label]) => h('a', { href: `#/${id}`, class: id === on ? 'on' : '', 'aria-current': id === on ? 'page' : undefined }, h('span', { class: 'ic' }, icon(id)), h('span', null, label))),
  );
}

const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function dateLine(): string {
  const [y, m, d] = today().split('-').map(Number);
  const wd = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
  return `${WEEKDAYS[wd]}, ${d} ${MONTHS[m! - 1]}`;
}

/**
 * Значок доверия к цифрам в шапке каждого экрана: серый / жёлтый / красный; нажатие — причины со ссылками (D80).
 * «Точность расчётов» живёт здесь же (аудит UX): это свойство всех цифр, а не одного экрана. Ошибки сверки важнее точности.
 */
/** Значку доверия есть что сказать (жёлтый или красный): такой значок ничем не заменяется, даже в простом режиме. */
export function trustNeedsAttention(): boolean {
  // в примере нечему требовать внимания: данные выдуманные, и сверять их не с чем (находка 3 аудита 11)
  if (getDemo()) return false;
  const t = trust();
  const a = accuracyNow();
  return t.level === 'bad' || t.level === 'warn' || (a.level === 'low' || a.level === 'mid');
}

/**
 * Спрятать суммы (D230): точки вместо чисел на всех экранах, как в банковских приложениях.
 * Кнопка в шапке, а не в настройках: прятать нужно в ту секунду, когда кто-то подошёл, а не через три экрана.
 */
export function hideAmountsButton(): HTMLElement {
  const on = getState().settings.hideAmounts === true;
  return h(
    'button',
    {
      class: `eye-btn${on ? ' on' : ''}`,
      type: 'button',
      'aria-pressed': on ? 'true' : 'false',
      'aria-label': on ? 'Показать суммы' : 'Спрятать суммы',
      title: on ? 'Показать суммы' : 'Спрятать суммы',
      onclick: () => void update((s) => ({ ...s, settings: { ...s.settings, hideAmounts: !on } })),
    },
    iconSvg(on ? 'eyeOff' : 'eye', 20),
  );
}

export function trustChip(): HTMLElement {
  // «Точность: низкая» и «нет остатка для сверки» — про выдуманные данные примера, а не про деньги человека: в примере молчим
  if (getDemo()) return h('a', { class: 'trust', href: sheetHref('trust'), 'aria-label': 'Доверие к цифрам: пример' }, h('span', { class: 'td' }), h('span', null, 'Пример'));
  const t = trust();
  const a = accuracyNow();
  const lowAcc = t.level !== 'bad' && (a.level === 'low' || a.level === 'mid');
  const cls = t.level === 'bad' ? 'bad' : lowAcc || t.level === 'warn' ? 'warn' : t.level === 'ok' ? 'ok' : '';
  const label = lowAcc ? `Точность: ${a.label.toLowerCase()}` : t.label;
  return h(
    'a',
    { class: `trust ${cls}`, href: sheetHref('trust'), 'aria-label': `Доверие к цифрам: ${label}` },
    lowAcc ? meter(a.level) : h('span', { class: 'td' }),
    h('span', null, label),
  );
}

defineSheet('trust', () => {
  const t = trust();
  const link = (r: { text: string; href: string; bad?: boolean }) =>
    h('a', { class: `row${r.bad ? ' bad' : ''}`, href: r.href, onclick: (e: Event) => (e.preventDefault(), go(r.href)) }, h('div', { class: 'main' }, h('div', { class: 'title' }, r.text)), h('span', { class: 'chev' }, '›'));
  // факты, предположения и оценки — отдельно (D104): сверка сошлась ≠ все цифры проверены
  return {
    title: 'Насколько верить цифрам',
    body: h(
      'div',
      { class: 'stack' },
      accuracyPanel(),
      t.level === 'bad' ? null : h('div', { class: 'okline' }, '✓ Данные загружены и сверены с MoneyManager'),
      t.reasons.length ? [h('h3', { class: 'sub' }, h('span', null, t.level === 'bad' ? 'Что не так' : 'Что стоит проверить')), h('div', { class: 'rows' }, t.reasons.map(link))] : h('div', { class: 'okline' }, '✓ Предположений приложения нет — всё проверено тобой'),
      t.notes.length ? [h('h3', { class: 'sub' }, h('span', null, 'Что основано на оценке')), h('div', { class: 'rows' }, t.notes.map(link))] : null,
    ),
  };
});

/**
 * Куда ведёт «‹ Назад» в шапке (D101): туда, откуда пришёл (как кнопка «назад» телефона),
 * а если экран открыт по ссылке извне — к родителю по разделам.
 */
const trail: string[] = [];
const screenKey = () => '#/' + location.hash.replace(/^#\/?/, '').split('~')[0];
function noteScreen(): void {
  const k = screenKey();
  if (trail[trail.length - 1] === k) return;
  if (trail[trail.length - 2] === k) trail.pop();
  else trail.push(k);
  if (trail.length > 50) trail.splice(0, trail.length - 50);
}

function header(r: Route): HTMLElement {
  const parentPath = parentOf(r);
  const parent = parentPath ? routes.find((x) => x.path === parentPath) : undefined;
  const prev = trail.length > 1 ? trail[trail.length - 2]! : null;
  const prevRoute = prev ? routes.find((x) => x.path === prev.slice(2).split('/')[0]) : undefined;
  const back = parent
    ? prev
      ? h('button', { class: 'back', type: 'button', onclick: () => history.back() }, '‹ ', prevRoute ? titleOf(prevRoute) : 'Назад')
      : h('a', { class: 'back', href: `#/${parent.path}` }, '‹ ', titleOf(parent))
    : null;
  const quiet = r.path === 'start' || r.path === 'setup';
  // D251: на «Портрете» плашка доверия неуместна — там не оценки, а суммы настоящих операций;
  // «Точность: низкая» над точными числами читается как недоверие к самим фактам.
  const noTrust = quiet || r.path === 'portrait';
  const chip = noTrust ? null : (simpleNow() ? r.chip?.() : null) ?? trustChip();
  return h(
    'header',
    { class: `top${parent ? ' sub-top' : ''}` },
    back ?? h('div', { class: 'date' }, dateLine()),
    h('div', { class: 'ttl-row' }, h('h1', { tabindex: '-1', id: 'screen-title' }, titleOf(r)), quiet ? null : hideAmountsButton(), chip),
  );
}

function sheetView(p: Parsed): HTMLElement | null {
  if (!p.sheet) return null;
  const build = sheets.get(p.sheet);
  const v = build?.(p.arg);
  if (!v) return null;
  const el = h(
    'div',
    { class: `sheet${v.bar ? ' with-bar' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': v.title },
    h('div', { class: 'sh-head' }, h('button', { class: 'back', type: 'button', onclick: closeSheet }, '‹ Назад'), h('h2', null, v.title)),
    h('div', { class: 'sh-body' }, v.body),
    v.bar ?? null,
  );
  return el;
}

let lastKey = '';
/** Перерисовать текущий экран и подэкран (подэкраны со своим состоянием — «Что если»). */
export function refresh(): void {
  render();
}
function render(): void {
  const p = parseHash();
  // старые адреса
  const full = p.section ? `${p.path}/${p.section}` : p.path;
  const to = REDIRECTS[full] ?? REDIRECTS[p.path];
  if (to) {
    location.replace(`#/${to}${p.sheet ? `~${p.sheet}${p.arg ? `/${p.arg}` : ''}` : ''}`);
    return;
  }
  noteScreen();
  // данные не прочитались — вместо приложения экран восстановления (D91), никаких записей поверх
  if (getHealth().mode === 'unreadable') {
    clear(app);
    app.append(recoveryScreen());
    document.body.classList.remove('sheet-open', 'has-bar');
    document.body.classList.add('lock');
    document.title = 'Не удалось открыть данные · Capital OS';
    return;
  }
  const r = current(p);
  const key = (d: Element) => (d as HTMLElement).dataset.key ?? d.querySelector(':scope > summary')?.textContent ?? '';
  const openDetails = new Set([...app.querySelectorAll('details[open]')].map(key));
  const prevSheet = app.querySelector('.sheet');
  const sheetScroll = prevSheet?.scrollTop ?? 0;
  const scrollY = window.scrollY;
  clear(app);
  const sh = sheetView(p);
  app.append(
    ...([
    h('a', { class: 'skip', href: '#screen-title', onclick: (e: Event) => (e.preventDefault(), document.getElementById('screen-title')?.focus()) }, 'К содержимому'),
    r.lock ? null : nav(r.nav),
    storageBanner(),
    demoBanner(),
    header(r),
    h('main', { id: 'main' }, r.render(render, p.section)),
    sh,
    ].filter(Boolean) as Node[]),
  );
  document.body.classList.toggle('sheet-open', !!sh);
  document.body.classList.toggle('lock', !!r.lock);
  document.body.classList.toggle('has-bar', !!app.querySelector('.sticky-bar'));
  for (const d of app.querySelectorAll('details')) if (openDetails.has(key(d))) (d as HTMLDetailsElement).open = true;
  const k = `${p.path}/${p.section ?? ''}`;
  if (k === lastKey) {
    window.scrollTo(0, scrollY);
    if (sh && prevSheet) sh.scrollTop = sheetScroll;
  }
  document.title = `${sh ? (sh.getAttribute('aria-label') ?? '') + ' · ' : ''}${titleOf(r)} · Capital OS`;
}

/** Прокрутить к блоку раздела и подсветить его (переход по ссылке «#/экран/раздел»). */
function focusSection(section: string): void {
  const el = document.getElementById(`sec-${section}`);
  if (!el) return;
  for (let q: HTMLElement | null = el; q; q = q.parentElement) if (q instanceof HTMLDetailsElement) q.open = true;
  el.scrollIntoView({ block: 'start' });
  window.scrollBy(0, -16);
  el.classList.add('flash');
}

export async function start(): Promise<void> {
  initTheme();
  await loadState();
  window.addEventListener('hashchange', () => {
    const p = parseHash();
    const k = `${p.path}/${p.section ?? ''}`;
    const screenChanged = k !== lastKey;
    navSteps++;
    render();
    if (screenChanged) {
      hideToast();
      window.scrollTo(0, 0);
      if (p.section) focusSection(p.section);
      // фокус на заголовок экрана — для чтения с экрана и клавиатуры
      if (!p.sheet) (document.getElementById('screen-title') as HTMLElement | null)?.focus({ preventScroll: true });
    }
    lastKey = k;
  });
  subscribe(render);
  initInstall(render);
  const p0 = parseHash();
  lastKey = `${p0.path}/${p0.section ?? ''}`;
  render();
  if (p0.section) focusSection(p0.section);
  const env = (import.meta as unknown as { env?: { PROD?: boolean } }).env;
  if ('serviceWorker' in navigator && env?.PROD) {
    navigator.serviceWorker
      .register('./sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        // файлы, загруженные до того, как service worker взял страницу, — в кэш, чтобы первое же открытие без сервера работало
        const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin));
        reg.active?.postMessage({ type: 'cache', urls: [location.href.split('#')[0], ...urls] });
      })
      .catch((e) => console.warn('SW не зарегистрирован', e));
  }
}
