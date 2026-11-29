/**
 * Экран входа по коду (D231). Показывается поверх приложения при открытии, если код задан.
 * Что здесь важно: кнопка «Не помню код» есть и работает. Код — занавеска (см. `app/pin.ts`), и экран говорит об этом
 * прямо, вместо того чтобы изображать защиту, которой нет. Данные при сбросе кода не теряются.
 */
import { h } from './dom';
import { checkPin, clearPin, openSession, pinSet, sessionOpen } from './pin';
import { iconSvg } from './icons';

const DIGITS = 4;

/** Показан ли экран сейчас (чтобы не ставить второй). */
let shown = false;

export const needsUnlock = (): boolean => pinSet() && !sessionOpen();

/** Показать экран входа. `onDone` — когда человек вошёл или сбросил код. */
export function showLock(onDone: () => void): void {
  if (shown) return;
  shown = true;
  document.body.classList.add('locked');
  const input = h('input', {
    class: 'pin-input', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '12',
    'aria-label': `Код на вход, ${DIGITS} цифры`, name: 'pin',
  }) as HTMLInputElement;
  const err = h('p', { class: 'pin-err', hidden: true, role: 'alert' }, 'Код не подходит');
  const done = (): void => {
    shown = false;
    document.body.classList.remove('locked');
    layer.remove();
    openSession();
    onDone();
  };
  const tryCode = async (): Promise<void> => {
    if (!input.value) return input.focus();
    if (await checkPin(input.value)) return done();
    err.hidden = false;
    input.value = '';
    input.focus();
  };
  const forgot = h(
    'div',
    { class: 'pin-forgot stack tight', hidden: true },
    h('p', { class: 'muted' }, 'Код ничего не шифрует: он нужен, чтобы приложение не открылось у кого-то в руках. Поэтому его можно сбросить — данные при этом останутся на месте.'),
    h('button', { class: 'btn wide', type: 'button', onclick: () => void clearPin().then(done) }, 'Сбросить код и войти'),
  );
  const layer = h(
    'div',
    { class: 'lock-screen', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Вход по коду' },
    h(
      'form',
      { class: 'lock-card stack', onsubmit: (e: Event) => (e.preventDefault(), void tryCode()) },
      h('span', { class: 'lock-ic', 'aria-hidden': 'true' }, iconSvg('shield', 28)),
      h('h1', null, 'Код на вход'),
      h('p', { class: 'muted' }, 'Чтобы деньги не увидел тот, кому телефон попал в руки.'),
      input,
      err,
      h('button', { class: 'btn primary wide', type: 'submit' }, 'Войти'),
      h('button', { class: 'btn link wide', type: 'button', onclick: () => (forgot.hidden = false) }, 'Не помню код'),
      forgot,
    ),
  );
  document.body.append(layer);
  setTimeout(() => input.focus(), 50);
}
