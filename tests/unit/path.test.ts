/**
 * Журнал пути (D223): снимки ступени и условий и события «условие закрыто / откатилось».
 * Главное, что проверяется: приложение молчит, когда сравнивать не с чем или когда правила поменялись,
 * и говорит ровно тогда, когда у человека действительно что-то изменилось.
 */
import { describe, it, expect } from 'vitest';
import {
  addSnapshot, emptyPathLog, lastSnapshot, pathEntries, pathEventText, pathEvents, PATH_KEEP_DAYS, PATH_LOG_MAX, PATH_MODEL,
  type PathSnapshot,
} from '../../engine/path';
import { daysBetween, L4_RESERVE_MONTHS, L5_LIFE_RESERVE_MONTHS, LEVEL_BOUNDS, positionViewOf, type Money } from '../../engine/index';
import { roadOf } from '../../app/road';
import { personaState, PERSONA_TODAY } from '../support/personas';

const snap = (o: Partial<PathSnapshot> = {}): PathSnapshot => ({
  date: '2026-11-29', model: PATH_MODEL, level: 4, levelName: 'Защищён от ударов', nextLevel: 5,
  conds: [
    { kind: 'life', title: 'Деньги на год обычной жизни', done: false },
    { kind: 'share', title: 'На обязательное — до половины дохода', done: true },
    { kind: 'rate', title: 'Откладываешь от 10 % дохода', done: true },
    { kind: 'habit', title: 'Откладываешь стабильно', done: true },
  ],
  g: 84, gross: 1_000_000 as Money, debt: 200_000 as Money, net: 800_000 as Money, reserveMonths: 11.4,
  ...o,
});
/** Тот же снимок, но у условия `kind` другое состояние. */
const withCond = (s: PathSnapshot, kind: string, done: boolean): PathSnapshot => ({ ...s, conds: s.conds.map((c) => (c.kind === kind ? { ...c, done } : c)) });

describe('версия модели ступеней', () => {
  it('собрана из самих порогов: сдвинется порог — сдвинется версия', () => {
    expect(PATH_MODEL).toContain(LEVEL_BOUNDS.join('/'));
    expect(PATH_MODEL).toContain(String(L4_RESERVE_MONTHS));
    expect(PATH_MODEL).toContain(String(L5_LIFE_RESERVE_MONTHS));
  });
});

describe('о чём приложение говорит', () => {
  it('первый снимок — молча: сравнивать не с чем', () => {
    expect(pathEvents(null, snap())).toEqual([]);
  });
  it('ничего не изменилось — молча', () => {
    expect(pathEvents(snap(), snap({ date: '2026-12-01' }))).toEqual([]);
  });
  it('условие закрылось — одно событие, со счётом «сколько из сколько»', () => {
    const was = withCond(snap(), 'life', false);
    const now = withCond(snap(), 'life', true);
    const ev = pathEvents(was, now);
    expect(ev).toEqual([{ kind: 'cond_done', title: 'Деньги на год обычной жизни', nextLevel: 5, done: 4, total: 4 }]);
    expect(pathEventText(ev[0]!)).toContain('4 из 4');
  });
  it('условие перестало выполняться — говорим, но как факт', () => {
    const ev = pathEvents(snap(), withCond(snap(), 'rate', false));
    expect(ev).toEqual([{ kind: 'cond_undone', title: 'Откладываешь от 10 % дохода', nextLevel: 5 }]);
  });
  it('ступень выросла и упала', () => {
    expect(pathEvents(snap(), snap({ level: 5, levelName: 'Могу не смотреть на цены', nextLevel: null, conds: [] }))[0]).toEqual({ kind: 'level_up', from: 4, to: 5, name: 'Могу не смотреть на цены' });
    expect(pathEvents(snap(), snap({ level: 3, levelName: 'Есть подушка', nextLevel: 4, conds: [] }))[0]).toEqual({ kind: 'level_down', from: 4, to: 3, name: 'Есть подушка' });
  });
  it('поменялась модель ступеней — молчим: правила изменило приложение, а не человек', () => {
    expect(pathEvents(snap({ model: 'старая' }), withCond(snap(), 'life', true))).toEqual([]);
  });
  it('следующая ступень другая — условия не сравниваются: это другие условия', () => {
    const was = snap({ level: 3, nextLevel: 4, conds: [{ kind: 'reserve', title: 'Запас на жизнь', done: false }] });
    const now = snap({ level: 4, nextLevel: 5 });
    const ev = pathEvents(was, now);
    expect(ev.map((x) => x.kind)).toEqual(['level_up']);
  });
  it('условия без прошлого состояния (новое условие) событием не считаются', () => {
    const was = snap({ conds: snap().conds.slice(0, 3) });
    expect(pathEvents(was, snap()).filter((e) => e.kind === 'cond_done')).toEqual([]);
  });
});

describe('журнал', () => {
  it('не больше одной записи в день: та же дата заменяется', () => {
    let log = addSnapshot(emptyPathLog(), snap(), daysBetween);
    log = addSnapshot(log, snap({ g: 90 }), daysBetween);
    expect(log.snapshots.length).toBe(1);
    expect(lastSnapshot(log)!.g).toBe(90);
  });
  it('запись раньше последней не добавляется: журнал идёт вперёд', () => {
    const log = addSnapshot(addSnapshot(emptyPathLog(), snap({ date: '2026-11-29' }), daysBetween), snap({ date: '2026-11-01' }), daysBetween);
    expect(log.snapshots.map((s) => s.date)).toEqual(['2026-11-29']);
  });
  it('старое прореживается до одной записи в месяц, свежее хранится целиком', () => {
    let log = emptyPathLog();
    // по записи в день за 400 дней
    const start = new Date('2025-10-01T00:00:00Z');
    const dates: string[] = [];
    for (let i = 0; i < 400; i++) {
      const d = new Date(start.getTime() + i * 86400000);
      dates.push(d.toISOString().slice(0, 10));
    }
    for (const d of dates) log = addSnapshot(log, snap({ date: d }), daysBetween);
    const today = dates[dates.length - 1]!;
    const recent = log.snapshots.filter((s) => daysBetween(s.date, today) <= PATH_KEEP_DAYS);
    const old = log.snapshots.filter((s) => daysBetween(s.date, today) > PATH_KEEP_DAYS);
    expect(recent.length).toBe(PATH_KEEP_DAYS + 1);
    // 400 дней истории — около 14 месяцев; из старых осталось по одной записи на месяц
    expect(old.length).toBeLessThanOrEqual(12);
    expect(new Set(old.map((s) => s.date.slice(0, 7))).size).toBe(old.length);
    expect(log.snapshots.length).toBeLessThanOrEqual(PATH_LOG_MAX);
    // порядок не ломается
    for (let i = 1; i < log.snapshots.length; i++) expect(log.snapshots[i]!.date > log.snapshots[i - 1]!.date).toBe(true);
  });
  it('записи с событиями читаются подряд', () => {
    let log = addSnapshot(emptyPathLog(), withCond(snap({ date: '2026-11-01' }), 'life', false), daysBetween);
    log = addSnapshot(log, withCond(snap({ date: '2026-11-29' }), 'life', true), daysBetween);
    const e = pathEntries(log);
    expect(e[0]!.events).toEqual([]);
    expect(e[1]!.events.map((x) => x.kind)).toEqual(['cond_done']);
  });
});

describe('условия берутся из «Плана», а не придумываются заново', () => {
  it('у персонажа ступени 4 условия к ступени 5 — те четыре, что на экране', () => {
    const v = positionViewOf(personaState('olzhas'), PERSONA_TODAY);
    const m = roadOf(v)!;
    expect(m.next.level).toBe(5);
    expect(m.next.conds.map((c) => c.kind)).toEqual(['life', 'share', 'rate', 'habit']);
    // ровно та форма, которую журнал сравнивает между снимками
    const conds = m.next.conds.map((c) => ({ kind: c.kind, title: c.title, done: c.done }));
    const was = { ...snap({ level: v.level, levelName: v.levelName, nextLevel: m.next.level }), conds };
    const now = { ...was, conds: conds.map((c, i) => (i === 0 ? { ...c, done: true } : c)) };
    expect(pathEvents(was, now).map((e) => e.kind)).toEqual(['cond_done']);
  });
});
