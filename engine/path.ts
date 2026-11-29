/**
 * Журнал пути (D223): приложение само записывает, где человек был, и замечает, когда условие ступени закрылось.
 * Чистые функции: решение «что записать» и «о чём сказать» проверяется тестами без интерфейса.
 *
 * Зачем journal, а не пересчёт: ступень — чистая функция сегодняшних данных, гистерезиса в ней нет (`position/level.ts`).
 * Поэтому «ты только что закрыл третье условие из четырёх» нельзя узнать из одного пересчёта: нужно помнить, как было
 * в прошлый раз. Один и тот же журнал отвечает и на «что изменилось», и на «где я был в марте» (записанная часть
 * «Пройденного пути»; восстановленная — `history.ts`).
 *
 * Правила, чтобы журнал не врал и не надоедал:
 *  - первый снимок — молча: сравнивать не с чем, и человек не «только что» закрыл то, что было закрыто всегда;
 *  - модель ступеней поменялась (пороги другие) — снимки несопоставимы, события не выдаются: иначе новая версия
 *    приложения поздравит с тем, чего человек не делал. Версия модели собирается из самих порогов (`PATH_MODEL`);
 *  - откат (условие перестало выполняться) показывается, но без драматизации — это факт, а не наказание;
 *  - не больше одной записи в день: журнал — не лента пересчётов.
 */
import type { IsoDate } from './date';
import { monthKey } from './date';
import type { Money } from './money';
import {
  L3_RESERVE_MONTHS, L4_DIRECTION_MIN, L4_RESERVE_MONTHS, L5_ESSENTIAL_SHARE_MAX, L5_HABIT_MIN, L5_LIFE_RESERVE_MONTHS,
  L5_SAVING_RATE_MIN, LEVEL_BOUNDS,
} from './position/level';

/**
 * Версия модели ступеней: собрана из самих порогов, поэтому меняется сама, как только двигается любой из них.
 * Снимки разных версий не сравниваются — ни поздравлений, ни «откатов» из-за того, что приложение поменяло правила.
 */
export const PATH_MODEL = [
  LEVEL_BOUNDS.join('/'), L4_DIRECTION_MIN, L3_RESERVE_MONTHS, L4_RESERVE_MONTHS,
  L5_LIFE_RESERVE_MONTHS, L5_ESSENTIAL_SHARE_MAX, L5_SAVING_RATE_MIN, L5_HABIT_MIN,
].join('|');

/** Условие следующей ступени в снимке: `kind` — из `RoadCond`, по нему условия и сравниваются. */
export interface PathCond {
  kind: string;
  title: string;
  done: boolean;
}

export interface PathSnapshot {
  date: IsoDate;
  /** Версия модели ступеней на момент записи. */
  model: string;
  level: number | null;
  levelName: string | null;
  /** Следующая ступень; null — ступень 5 или оценить нечем. */
  nextLevel: number | null;
  conds: PathCond[];
  /** Общая оценка, целое для показа; null — оценить нечем. */
  g: number | null;
  /** Деньги на счетах, долг и капитал подтверждённого слоя (тиыны) — чтобы журнал отвечал и на «сколько было». */
  gross: Money;
  debt: Money;
  net: Money;
  /** Запас в месяцах необходимых расходов; null — не определён. */
  reserveMonths: number | null;
}

export interface PathLog {
  snapshots: PathSnapshot[];
}

export const emptyPathLog = (): PathLog => ({ snapshots: [] });

/** Сколько последних дней журнал хранит целиком; дальше остаётся по одной записи на месяц. */
export const PATH_KEEP_DAYS = 120;
/** Жёсткий предел числа записей (журнал живёт в том же бэкапе, что и остальное). */
export const PATH_LOG_MAX = 500;

export type PathEvent =
  | { kind: 'level_up'; from: number; to: number; name: string }
  | { kind: 'level_down'; from: number; to: number; name: string }
  | { kind: 'cond_done'; title: string; nextLevel: number; done: number; total: number }
  | { kind: 'cond_undone'; title: string; nextLevel: number };

/**
 * О чём стоит сказать, сравнивая прошлый снимок с новым. Пустой список — молчим.
 * `prev === null` — первый снимок: молчим (см. правила в заголовке файла).
 */
export function pathEvents(prev: PathSnapshot | null, next: PathSnapshot): PathEvent[] {
  if (!prev || prev.model !== next.model) return [];
  const out: PathEvent[] = [];
  if (prev.level !== null && next.level !== null && next.level !== prev.level) {
    out.push({ kind: next.level > prev.level ? 'level_up' : 'level_down', from: prev.level, to: next.level, name: next.levelName ?? '' });
  }
  // условия сравниваем только внутри одной и той же следующей ступени: иначе это другие условия с теми же названиями
  if (prev.nextLevel !== null && prev.nextLevel === next.nextLevel) {
    const was = new Map(prev.conds.map((c) => [c.kind, c]));
    const total = next.conds.length;
    const done = next.conds.filter((c) => c.done).length;
    for (const c of next.conds) {
      const b = was.get(c.kind);
      if (!b || b.done === c.done) continue;
      if (c.done) out.push({ kind: 'cond_done', title: c.title, nextLevel: next.nextLevel, done, total });
      else out.push({ kind: 'cond_undone', title: c.title, nextLevel: next.nextLevel });
    }
  }
  return out;
}

/** Последний снимок журнала; null — журнал пуст. */
export function lastSnapshot(log: PathLog | undefined): PathSnapshot | null {
  const xs = log?.snapshots ?? [];
  return xs.length ? xs[xs.length - 1]! : null;
}

/**
 * Добавить снимок: не больше одной записи в день (запись того же дня заменяется — считается последняя за день),
 * старше `PATH_KEEP_DAYS` остаётся по одной записи на месяц, всего не больше `PATH_LOG_MAX`.
 * Снимок с датой раньше последней записи не добавляется: журнал идёт вперёд (у человека мог сдвинуться часовой пояс).
 */
export function addSnapshot(log: PathLog | undefined, s: PathSnapshot, daysBefore: (a: IsoDate, b: IsoDate) => number): PathLog {
  const xs = [...(log?.snapshots ?? [])];
  const last = xs[xs.length - 1];
  if (last && last.date > s.date) return { snapshots: xs };
  if (last && last.date === s.date) xs[xs.length - 1] = s;
  else xs.push(s);
  return { snapshots: thin(xs, s.date, daysBefore) };
}

/** Прореживание: свежее — целиком, старое — по одной записи на месяц (последняя в месяце). */
function thin(xs: PathSnapshot[], today: IsoDate, daysBefore: (a: IsoDate, b: IsoDate) => number): PathSnapshot[] {
  const recent: PathSnapshot[] = [];
  const old: PathSnapshot[] = [];
  for (const x of xs) (daysBefore(x.date, today) <= PATH_KEEP_DAYS ? recent : old).push(x);
  const byMonth = new Map<string, PathSnapshot>();
  for (const x of old) byMonth.set(monthKey(x.date), x);
  const out = [...byMonth.values(), ...recent];
  return out.length > PATH_LOG_MAX ? out.slice(out.length - PATH_LOG_MAX) : out;
}

/** Запись журнала — снимок и то, что в нём изменилось против предыдущего. Для экрана «Пройденный путь». */
export interface PathEntry {
  snapshot: PathSnapshot;
  events: PathEvent[];
}

/** Журнал с событиями: что изменилось от записи к записи. По возрастанию даты. */
export function pathEntries(log: PathLog | undefined): PathEntry[] {
  const xs = log?.snapshots ?? [];
  return xs.map((s, i) => ({ snapshot: s, events: pathEvents(i > 0 ? xs[i - 1]! : null, s) }));
}

/** Событие словами — одной строкой, без терминов. */
export function pathEventText(e: PathEvent): string {
  switch (e.kind) {
    case 'level_up':
      return `Ступень ${e.to}: ${e.name}`;
    case 'level_down':
      return `Ступень ${e.to}: ${e.name} (было ${e.from})`;
    case 'cond_done':
      return `Условие закрыто: ${e.title.toLowerCase()} · ${e.done} из ${e.total} к ступени ${e.nextLevel}`;
    case 'cond_undone':
      return `Условие больше не выполняется: ${e.title.toLowerCase()}`;
  }
}
