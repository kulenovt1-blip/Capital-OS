/**
 * Журнал пути в приложении (D223): после пересчёта приложение записывает снимок ступени и условий,
 * а если что-то закрылось или откатилось — показывает окно поверх экрана, как «Что нового» (D190).
 *
 * Почему окно, а не строка на экране: закрытие условия — событие одного момента. Строку легко пропустить
 * (владелец закрыл третье условие ступени 4 и не заметил), а окно требует одного нажатия и исчезает.
 * Решения «что записать» и «о чём сказать» — в движке (`engine/path.ts`), здесь только хранение и показ.
 */
import { addSnapshot, daysBetween, historyContext, lastSnapshot, pathEvents, PATH_MODEL, pointOn, shownScore, ZERO, type PathEvent, type PathSnapshot } from '../engine/index';
import type { Slide } from './whatsnew-data';
import { openSlides } from './whatsnew';
import { positionNow } from './ctx';
import { roadOf, type RoadCond } from './road';
import { getDemo, getHealth, getState, today, update } from './store';

/** Ключ условия для сравнения снимков: у ограничений («снять ограничение…») один и тот же `kind`, различаем по названию. */
const condKey = (c: RoadCond): string => (c.kind === 'text' ? `text:${c.title}` : c.kind);

/**
 * Снимок на сегодня. null — записывать нечего:
 *  - нет данных или ступень не определена;
 *  - сверка с MoneyManager не сошлась: числа неверны, и событие было бы ложным.
 */
export function snapshotNow(): PathSnapshot | null {
  const v = positionNow();
  if (v.status !== 'ok' || v.level === null || !v.reconcileOk) return null;
  const m = roadOf(v);
  const ctx = historyContext(getState(), today());
  const p = ctx ? pointOn(ctx, today()) : null;
  return {
    date: today(),
    model: PATH_MODEL,
    level: v.level,
    levelName: v.levelName,
    nextLevel: m ? m.next.level : null,
    conds: m ? m.next.conds.map((c) => ({ kind: condKey(c), title: c.title, done: c.done })) : [],
    g: v.g === null ? null : shownScore(v.g),
    gross: p?.gross ?? ZERO,
    debt: p?.debt ?? ZERO,
    net: p?.net ?? ZERO,
    reserveMonths: v.essentialUnknown ? null : v.money.reserveEssentialMonths,
  };
}

/** Снимок отличается от прошлого настолько, что его стоит записать (иначе каждый запуск — лишняя запись в хранилище). */
function worthWriting(prev: PathSnapshot | null, next: PathSnapshot): boolean {
  if (!prev) return true;
  if (prev.date !== next.date) return true;
  return (
    prev.level !== next.level || prev.nextLevel !== next.nextLevel || prev.g !== next.g ||
    prev.gross !== next.gross || prev.debt !== next.debt || prev.model !== next.model ||
    prev.conds.length !== next.conds.length ||
    prev.conds.some((c, i) => c.kind !== next.conds[i]!.kind || c.done !== next.conds[i]!.done)
  );
}

/** Событие — слайдом окна. Поздравляем сдержанно: это факт о деньгах, а не награда в игре. */
export function eventSlide(e: PathEvent): Slide {
  switch (e.kind) {
    case 'level_up':
      return { icon: 'up', badge: 'Новая ступень', title: `Ступень ${e.to} из 5`, text: `Теперь это «${e.name}». Что изменилось и что дальше — в «Плане».`, where: 'Профиль → План' };
    case 'level_down':
      return { icon: 'down', badge: 'Ступень изменилась', title: `Снова ступень ${e.to} из 5`, text: `Было ${e.from}. Условие перестало выполняться — в «Плане» видно, какое именно и сколько не хватает.`, where: 'Профиль → План' };
    case 'cond_done':
      return {
        icon: 'check',
        badge: 'Условие закрыто',
        title: e.title,
        text: e.done >= e.total ? `Это было последнее условие к ступени ${e.nextLevel}.` : `${e.done} из ${e.total} условий к ступени ${e.nextLevel} закрыто.`,
        where: 'Профиль → План',
      };
    case 'cond_undone':
      return { icon: 'down', badge: 'Условие открылось', title: e.title, text: 'Условие перестало выполняться. Насколько не хватает — в «Плане».', where: 'Профиль → План' };
  }
}

/** Окно показываем только на спокойном экране: не поверх «Что нового», подсказки или подэкрана. */
function showWhenCalm(slides: Slide[], tries = 0): void {
  const busy = !!document.querySelector('.modal-back, .sheet, .tour-layer');
  if (busy) {
    if (tries < 20) setTimeout(() => showWhenCalm(slides, tries + 1), 1500);
    return;
  }
  openSlides(slides, { title: 'Что изменилось на пути', finish: 'Понятно' });
}

let checked = false;

/**
 * Записать снимок и, если что-то изменилось, сказать об этом. Один раз за запуск (и ещё раз после импорта — `recheckPath`).
 * В режиме «На примере» журнал не ведём: это чужая жизнь, а не путь человека.
 */
export async function checkPath(): Promise<void> {
  if (checked || getDemo() || getHealth().mode !== 'ok') return;
  checked = true;
  const s = snapshotNow();
  if (!s) return;
  const prev = lastSnapshot(getState().path);
  const events = pathEvents(prev, s);
  if (worthWriting(prev, s)) await update((st) => ({ ...st, path: addSnapshot(st.path, s, daysBetween) }));
  if (events.length) showWhenCalm(events.slice(0, 3).map(eventSlide));
}

/** После импорта данные другие — проверяем журнал ещё раз. */
export function recheckPath(): void {
  checked = false;
  void checkPath();
}
