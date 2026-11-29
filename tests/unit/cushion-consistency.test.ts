/**
 * Подушка на «Обзоре» и в «Целях» — одно состояние (находка 1 аудита 11).
 * До исправления у Олжаса «Обзор» писал «7,43 млн в копилках сверх подушки», а «Цели» рядом предлагали «Создать подушку».
 */
import { describe, it, expect } from 'vitest';
import { buildOverview, cushionState, spareSavings } from '../../engine/index';
import { personaState, PERSONA_TODAY } from '../support/personas';
import type { PersonaId } from '../../app/personas';

const IDS: PersonaId[] = ['berik', 'serik', 'aliya', 'olzhas', 'dantal'];

describe('подушка: одно состояние на два экрана', () => {
  it('есть деньги «сверх подушки» — значит подушка набрана', () => {
    for (const id of IDS) {
      const o = buildOverview(personaState(id), PERSONA_TODAY);
      const c = cushionState(o);
      if (spareSavings(o) > 0) expect(c.ready, `${id}: «сверх подушки» есть, а подушка не набрана`).toBe(true);
    }
  });
  it('подушка набрана ровно тогда, когда свободных денег не меньше суммы', () => {
    for (const id of IDS) {
      const o = buildOverview(personaState(id), PERSONA_TODAY);
      const c = cushionState(o);
      expect(c.ready, id).toBe(c.target > 0 && c.progress >= c.target);
    }
  });
  it('у Олжаса (ступень 4, 9,38 млн в копилках) подушка набрана', () => {
    const o = buildOverview(personaState('olzhas'), PERSONA_TODAY);
    const c = cushionState(o);
    expect(c.own).toBe(false);
    expect(c.ready).toBe(true);
    expect(c.progress).toBeGreaterThan(c.target);
  });
  it('у Берика (ступень 1, пустые копилки) подушка не набрана', () => {
    const c = cushionState(buildOverview(personaState('berik'), PERSONA_TODAY));
    expect(c.ready).toBe(false);
    expect(c.target).toBeGreaterThan(0);
  });
});
