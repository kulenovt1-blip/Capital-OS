/**
 * «Импорт» (D84): одна главная кнопка; сверка одной строкой, если всё сошлось, и раскрытыми расхождениями, если нет;
 * «Принять импорт» — в нижней полосе; после принятия открывается мастер. Разметки здесь нет — только ссылка.
 */
import { LEVEL_NAMES, autoLabelCategories, formatDateRu, importMmbackup, mergeAccountSettings, parseState, reconcileAccounts, settleSetAsides, type AppState, type ImportedData, type Money, type ReconcileReport } from '../../engine/index';
import { append, h, readFileBytes, toast } from '../dom';
import { getDemo, getState, replaceState, today, update } from '../store';
import { recheckPath } from '../path';
import { ov } from '../ctx';
import { fmt, fmtExact, info, nWord, row, rows, stickyBar, sub } from '../ui';
import { explainList } from '../explain';
import { go, refresh } from '../main';
import { isInstalled } from '../install';

let pending: { data: ImportedData; report: ReconcileReport; fileName: string } | null = null;
let lastError: string | null = null;

function reconcileBlock(rep: ReconcileReport): HTMLElement {
  const bad = rep.accounts.filter((a) => a.status !== 'ok');
  const n = rep.accounts.length;
  const detail = h(
    'details',
    { class: 'fold', 'data-key': 'import:accounts' },
    h('summary', null, 'Подробно по счетам'),
    rows(rep.accounts.map((a) => row({ title: a.title, sub: `по операциям ${fmtExact(a.computed)} · в MoneyManager ${a.reported === null ? 'нет данных' : fmtExact(a.reported)}`, value: a.status === 'ok' ? '✓' : a.status === 'mismatch' ? fmtExact(a.diff, true) : 'без эталона', cls: a.status === 'ok' ? '' : 'bad', mark: a.status !== 'ok' }))),
  );
  if (!bad.length) return h('div', { class: 'stack' }, h('div', { class: 'okline' }, `✓ Все ${nWord(n, 'счёт сходится', 'счёта сходятся', 'счетов сходятся')} до тиына`), detail);
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'badline' }, h('strong', null, `Сверка не сошлась по ${nWord(bad.length, 'счёту', 'счетам', 'счетам')}`), h('p', { style: 'margin:4px 0 0' }, 'Сумма операций не совпала с балансом в MoneyManager — цифрам по этим счетам нельзя верить.')),
    rows(bad.map((a) => row({ title: a.title, sub: a.status === 'no_reference' ? 'в MoneyManager нет баланса для сверки' : `по операциям ${fmtExact(a.computed)} · в MoneyManager ${fmtExact(a.reported ?? (0 as never))}`, value: a.status === 'mismatch' ? fmtExact(a.diff, true) : '—', cls: 'bad', mark: true }))),
    detail,
  );
}

function period(d: ImportedData): string {
  return `${d.meta.firstDate ? formatDateRu(d.meta.firstDate) : '—'} — ${d.meta.lastDate ? formatDateRu(d.meta.lastDate) : '—'}`;
}

const MONTHS_FROM = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_TO = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const monthName = (m: string, to = false): string => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return `${(to ? MONTHS_TO : MONTHS_FROM)[mo - 1]} ${y}`;
};

/**
 * D252: в бэкапе бывают дыры — у мамы владельца записи идут март–июль 2025, потом 16 месяцев пустоты, потом ноябрь 2026.
 * Строка «25.03.2025 — 01.12.2026» это скрывает и обещает историю, которой нет. Ищем перерывы больше месяца.
 */
function gaps(d: ImportedData): string[] {
  const ms = [...new Set(d.operations.map((o) => o.date.slice(0, 7)))].sort();
  const out: string[] = [];
  for (let i = 1; i < ms.length; i++) {
    const [ay, am] = ms[i - 1]!.split('-').map(Number) as [number, number];
    const [by, bm] = ms[i]!.split('-').map(Number) as [number, number];
    const dist = (by - ay) * 12 + (bm - am);
    if (dist > 1) out.push(`с ${monthName(ms[i - 1]!)} по ${monthName(ms[i]!, true)} — ${nWord(dist - 1, 'месяц', 'месяца', 'месяцев')} без записей`);
  }
  return out;
}

/** Последняя запись в файле: человек её помнит, и по ней сразу видно, свежий ли бэкап. */
function lastOp(d: ImportedData): string | null {
  const ops = d.operations.filter((o) => o.kind === 'expense' || o.kind === 'income');
  if (!ops.length) return null;
  const last = ops.reduce((a, b) => (a.date >= b.date ? a : b));
  const cat = d.categories.find((c) => c.id === (last as { categoryId?: string }).categoryId);
  const name = (cat?.title || cat?.label || '').trim();
  return `${formatDateRu(last.date)} · ${name || 'без категории'} · ${fmtExact((last as { amount: Money }).amount)}`;
}

/** Забрать файл, который service worker положил после «Поделиться → Capital OS»; забирается один раз. */
async function takeSharedFile(): Promise<File | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const c = await caches.open('capital-os-share');
    const res = await c.match('shared-file');
    if (!res) return null;
    await c.delete('shared-file');
    const name = decodeURIComponent(res.headers.get('x-file-name') ?? 'MoneyManager.mmbackup');
    return new File([await res.blob()], name);
  } catch {
    return null;
  }
}

/**
 * «Поделиться → Capital OS» не появляется или не срабатывает: живая проверка и четыре шага (D187).
 * Приложение само показывает то, что может узнать: установлено ли оно как приложение и работает ли service worker.
 */
function shareHelp(): HTMLElement {
  const installed = isInstalled();
  const worker = 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;
  const line = (ok: boolean, yes: string, no: string) => h('div', { class: ok ? 'ok' : 'no' }, ok ? `✓ ${yes}` : `✗ ${no}`);
  return h(
    'details',
    { class: 'fold', 'data-key': 'import:share' },
    h('summary', null, 'Через «Поделиться» из MoneyManager'),
    h(
      'div',
      { class: 'stack' },
      h('div', { class: 'share-check' }, line(installed, 'Открыто как установленное приложение', 'Открыто в браузере: «Поделиться» работает только у установленного приложения'), line(worker, 'Приложение готово принять файл', 'Приложение ещё не готово принять файл: открой его один раз при интернете')),
      h(
        'ol',
        { class: 'help-steps' },
        h('li', null, 'В Chrome: ⋮ → «Установить приложение» (не «Добавить на главный экран» — ярлык не принимает файлы).'),
        h('li', null, 'Установил давно — удали значок и установи заново: Android запоминает «Поделиться» при установке.'),
        h('li', null, 'Открой Capital OS один раз при включённом интернете, потом можно и без него.'),
        h('li', null, 'В MoneyManager: «Настройки → Данные → Резервное копирование → Создать резервную копию» → «Поделиться» → Capital OS.'),
      ),
      h('p', { class: 'muted' }, 'Capital OS нет в списке — проверь пункты 1–2 или нажми в MoneyManager «Сохранить в загрузки» и выбери файл кнопкой выше.'),
    ),
  );
}

/** Прочитать файл бэкапа и показать сверку на «Импорте». */
async function loadFile(f: File): Promise<void> {
  if (getDemo()) return void toast('Сначала выйди из примера (плашка вверху) — он не принимает свои данные', 'error');
  try {
    const data = importMmbackup(await readFileBytes(f));
    pending = { data, report: reconcileAccounts(data), fileName: f.name };
    lastError = null;
  } catch (e) {
    pending = null;
    lastError = e instanceof Error ? e.message : String(e);
  }
  if (!location.hash.startsWith('#/import')) go('#/import');
  else refresh();
}

/**
 * Выбор бэкапа в одно нажатие (D192): в MoneyManager кнопки «Поделиться» для бэкапа нет, поэтому окно выбора файла
 * открывается сразу с «Обзора» и «Ещё», без перехода на «Импорт»; после выбора — сразу сверка.
 */
export function pickBackup(): void {
  const input = h('input', { type: 'file', accept: '.mmbackup,application/octet-stream,application/zip', class: 'visually-hidden' });
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    input.remove();
    if (f) void loadFile(f);
  });
  document.body.appendChild(input);
  input.click();
}

export function renderImport(_rerender: () => void): HTMLElement {
  const st = getState();
  const input = h('input', { type: 'file', accept: '.mmbackup,application/octet-stream,application/zip', id: 'mm-file', class: 'visually-hidden', 'aria-label': 'Файл бэкапа .mmbackup' });
  const load = loadFile;
  const rerender = refresh;
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (f) await load(f);
  });
  // файл, присланный через «Поделиться → Capital OS» (D183)
  void takeSharedFile().then((f) => {
    if (!f) return;
    toast('Файл получен через «Поделиться»');
    return load(f);
  });
  const pick = (primary: boolean, label: string) => h('label', { class: `btn ${primary ? 'primary big' : ''} wide file-btn` }, label, input);

  const root = h('div', { class: 'screen' });
  if (pending) {
    const p = pending;
    const ok = p.report.ok;
    const accept = async () => {
      const data = p.data;
      pending = null;
      let moved = 0;
      let labeled = 0;
      const known = new Set(getState().settings.accounts.map((a) => a.accountId));
      const hadData = !!getState().imported;
      await update((s) => {
        // новые категории размечаются сами по названию; «Отложил» — найти переводы на копилки (D96)
        const auto = autoLabelCategories(s.settings.classification, data, s.settings.classes);
        labeled = auto.added;
        const next: AppState = { ...s, imported: data, importedAt: today(), settings: { ...s.settings, classification: auto.settings, classes: auto.classes, accounts: mergeAccountSettings(s.settings.accounts, data.accounts) } };
        const settled = settleSetAsides(next, today());
        moved = settled.moved;
        return settled.state;
      });
      // новые счета при повторном импорте: сказать, кем приложение их посчитало (D103)
      const o = ov();
      const fresh = hadData ? o.capital.accounts.filter((p) => !known.has(p.accountId) && !p.excluded && p.source === 'moneymanager') : [];
      const freshText = fresh.length ? `новые счета: ${fresh.map((p) => `«${p.title}» — ${o.spend.kinds[p.accountId] === 'savings' ? 'копилка' : 'для трат'}`).join(', ')} (проверь в «Счетах»)` : '';
      const extra = [labeled ? `новых категорий разложено: ${labeled}` : '', moved ? `переводы на копилку найдены: ${fmt(moved as never)}` : '', freshText].filter(Boolean).join(' · ');
      toast(`${ok ? 'Импорт принят' : 'Импорт принят с расхождением — цифры помечены красным'}${extra ? ` · ${extra}` : ''}`);
      // D251: сначала факты про человека, потом выводы и вопросы. Раньше вело на «Обзор» — человек первым делом
      // получал «не хватает N ₸», посчитанное по модели, которую он ещё не видел.
      go('#/portrait');
      // новые данные — новое положение: журнал пути проверяется ещё раз, окно появится, когда экран успокоится (D223)
      recheckPath();
    };
    // D252: экран принятия отвечает на вопрос «это мои данные?», а не «сошлось ли до тиына».
    // Узнаваемое — свои счета с остатками (их можно сверить с банком прямо сейчас) и последняя запись.
    const hole = gaps(p.data);
    const last = lastOp(p.data);
    append(root, [
      sub('Это твои данные?'),
      // сверху — счета с деньгами: по ним человек и узнаёт свои данные, нули внизу ни о чём не говорят
      rows(
        p.data.accounts
          .filter((a) => !a.removed)
          .map((a) => ({ a, v: p.report.accounts.find((x) => x.title === a.title)?.computed ?? (0 as never) }))
          .sort((x, y) => Number(y.v) - Number(x.v))
          .map(({ a, v }) => row({ title: a.title, value: fmtExact(v) })),
      ),
      h('p', { class: 'muted one-line' }, 'Сверь любой остаток со своим банком — так поймёшь, что файл свежий.'),
      last ? h('p', { class: 'one-line' }, h('span', { class: 'muted' }, 'Последняя запись: '), last) : null,
      hole.length ? h('div', { class: 'rd-warn' }, h('strong', null, hole.length > 1 ? 'В записях перерывы' : 'В записях перерыв'), ...hole.map((t) => h('div', null, t)), h('div', { class: 'muted' }, 'Приложение покажет последний месяц с записями — за пустые месяцы считать нечего.')) : null,
      ok ? null : reconcileBlock(p.report),
      p.data.warnings.length ? h('details', { class: 'fold' }, h('summary', null, `Предупреждения импорта (${p.data.warnings.length})`), h('ul', { class: 'explain-list' }, p.data.warnings.map((w) => h('li', { class: 'warn' }, w.text)))) : null,
      pick(false, 'Выбрать другой файл'),
      stickyBar(
        h('button', { class: 'btn link', type: 'button', onclick: () => ((pending = null), rerender()) }, 'Отмена'),
        h('button', { class: `btn ${ok ? 'primary' : 'danger'}`, type: 'button', onclick: accept }, ok ? 'Показать мой месяц ›' : 'Принять, несмотря на расхождение'),
      ),
    ]);
    return root;
  }

  if (!st.imported) {
    append(root, [
      h('div', { class: 'card stack' },
        h('strong', null, 'Посмотри, что было с деньгами'),
        h('p', { style: 'margin:0' }, 'Загрузи бэкап MoneyManager — и сразу увидишь свой последний месяц: ', h('strong', null, 'сколько пришло, сколько ушло и куда'), '. Без единого вопроса.'),
        h('p', { class: 'muted', style: 'margin:0' }, 'Ступень и план — следующим шагом, когда проверишь данные.'),
        h('p', { class: 'muted', style: 'margin:0' }, 'Файл .mmbackup читается на этом устройстве и никуда не отправляется.')),
      pick(true, 'Выбрать файл .mmbackup'),
      h('a', { class: 'btn wide', href: '#/examples' }, 'Посмотреть на примере'),
      lastError ? h('div', { class: 'error-box', role: 'alert' }, `Не удалось прочитать файл: ${lastError}`) : null,
      shareHelp(),
    ]);
    return root;
  }

  const data = st.imported;
  const rep = reconcileAccounts(data);
  const o = ov();
  const unclassified = o.classification?.unclassified.length ?? 0;
  append(root, [
    sub(h('span', null, 'Текущие данные', info('reconcile'))),
    h('p', { class: 'one-line' }, `Импорт ${st.importedAt ? formatDateRu(st.importedAt) : '—'} · ${period(data)} · ${nWord(data.operations.length, 'операция', 'операции', 'операций')}`),
    reconcileBlock(rep),
    data.warnings.length
      ? h('details', { class: 'fold', 'data-key': 'import:warnings' }, h('summary', null, `Замечания импорта (${data.warnings.length})`), h('ul', { class: 'explain-list' }, data.warnings.map((w) => h('li', null, w.text))))
      : null,
    lastError ? h('div', { class: 'error-box', role: 'alert' }, `Не удалось прочитать файл: ${lastError}`) : null,
    rows(
      unclassified ? row({ title: `Разметить ${nWord(unclassified, 'категорию', 'категории', 'категорий')}`, href: '#/markup' }) : row({ title: 'Разметка', sub: 'всё размечено ✓', href: '#/markup' }),
      row({ title: 'Счета «не учитывать в балансе»', href: '#/setup/accounts' }),
    ),
    pick(true, 'Загрузить новый бэкап'),
    h('p', { class: 'one-line' }, 'Новый бэкап заменит данные; настройки, цели и рассрочки сохранятся.'),
    h('details', { class: 'fold', 'data-key': 'import:explain' }, h('summary', null, 'Сверка подробно'), explainList(rep.explanation)),
    shareHelp(),
  ]);
  return root;
}
