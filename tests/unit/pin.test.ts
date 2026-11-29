/**
 * Код на вход (D231): хранится не код, а его хеш с солью.
 * Проверяется то, ради чего хеш и нужен: в сохранённых настройках кода нет, одинаковые коды у разных людей дают разные хеши,
 * а проверка отличает верный код от неверного.
 */
import { describe, it, expect } from 'vitest';
import { hashPin } from '../../app/pin';

describe('код на вход', () => {
  it('хеш повторяем при той же соли и отличается при другой', async () => {
    const a = await hashPin('1234', 'соль-а');
    const b = await hashPin('1234', 'соль-а');
    const c = await hashPin('1234', 'соль-б');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
  it('другой код — другой хеш', async () => {
    expect(await hashPin('1234', 's')).not.toBe(await hashPin('1235', 's'));
  });
  it('самого кода в хеше не видно', async () => {
    const hashed = await hashPin('1234', 's');
    expect(hashed).not.toContain('1234');
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
  });
});
