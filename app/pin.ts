/**
 * Код на вход (D231). Честно о том, что это: занавеска, а не защита.
 *
 * Данные лежат в IndexedDB браузера и остаются читаемыми: кто умеет открыть отладчик, прочитает их и с кодом, и без.
 * Настоящая защита — шифрование ключом из кода, но тогда забытый код означал бы потерянные данные, а владелец выбрал,
 * чтобы код просто «прятал от чужих глаз». Поэтому код можно сбросить прямо с экрана входа, и об этом там написано:
 * экран, который делает вид, что защищает, хуже, чем экран, который честно говорит, от чего он помогает.
 *
 * От чего помогает: приложение не откроется само собой у кого-то в руках — ни случайно, ни из любопытства.
 * Хранится не код, а его хеш с солью: иначе код читался бы глазами в файле бэкапа.
 */
import { getState, update } from './store';

const ITER = 100_000;

/** Хеш кода с солью (PBKDF2-SHA256). Соль — на устройство, в настройках. */
export async function hashPin(code: string, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: ITER, hash: 'SHA-256' }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const newSalt = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const pinSet = (): boolean => !!getState().settings.pin;

export async function setPin(code: string): Promise<void> {
  const salt = newSalt();
  const hash = await hashPin(code, salt);
  await update((s) => ({ ...s, settings: { ...s.settings, pin: { salt, hash } } }));
}

export async function clearPin(): Promise<void> {
  await update((s) => {
    const { pin: _drop, ...rest } = s.settings;
    return { ...s, settings: rest };
  });
}

export async function checkPin(code: string): Promise<boolean> {
  const p = getState().settings.pin;
  if (!p) return true;
  return (await hashPin(code, p.salt)) === p.hash;
}

/** Открыт ли сеанс. Сбрасывается при перезагрузке страницы — как в банковских приложениях. */
let open = false;
export const sessionOpen = (): boolean => open;
export const openSession = (): void => void (open = true);
