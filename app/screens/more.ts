/** «Ещё»: что ждёт внимания → главное действие → мои данные → приложение. */
import { field, h, toast } from '../dom';
import { getDemo, getState, today } from '../store';
import { clearPin, pinSet, setPin } from '../pin';
import { ov, progress, steps } from '../ctx';
import { fmt, fmtDay, info, note, nWord, row, rows, stickyBar, sub, toggle } from '../ui';
import { act } from '../store';
import { isInstalled } from '../install';
import { fontPref, themePref } from '../theme';
import { daysBetween, essentialMarkupMissing, isSimpleMode, manualStartOf } from '../../engine/index';
import { closeSheet, defineSheet, sheetHref } from '../main';
import { backupReminder } from '../persist';
import { persistStatus } from '../protect';
import { openWhatsNew } from '../whatsnew';
import { modeTour } from '../tours';
import { pickBackup } from './import';
import { tile, tiles } from '../tiles';

export const APP_VERSION = '0.11.0';
declare const __BUILD__: { sha: string; date: string } | undefined;
/** «сборка a1b2c3d · 11.11» — по хэшу видно, какая версия открыта; в разработке — «разработка». */
export const buildLabel = (): string => (typeof __BUILD__ === 'undefined' ? 'разработка' : `сборка ${__BUILD__.sha} · ${__BUILD__.date.slice(8, 10)}.${__BUILD__.date.slice(5, 7)}`);

export function renderMore(): HTMLElement {
  const st = getState();
  const o = ov();
  const p = progress();
  const all = steps();
  const setupOpen = p.done < p.total;
  const review = all.find((s) => s.id === 'accounts');
  const accountsWait = !!review && !review.done && !review.locked;
  const accounts = (st.imported?.accounts ?? []).filter((a) => !a.removed).length + st.manualAccounts.length;
  const found = o.installments.suggestions.length;
  const backupAge = st.lastBackupAt ? daysBetween(st.lastBackupAt, today()) : null;
  const bakRem = backupReminder(backupAge, o.hasData, persistStatus());
  // D239: «сверка», «импорт», «разметка» — про бэкап. У человека, который заполнил всё руками, hasData
  // тоже true, но бэкапа нет: иначе экран писал ему «сверка не сошлась» и «импорт 28.10» на пустом месте
  const imported = st.imported !== null;
  const reconcileBad = imported && !o.reconcile?.ok;
  const text = fontPref() === '1' ? 'крупный' : 'обычный';
  const bak = st.lastBackupAt ? `бэкап ${fmtDay(st.lastBackupAt)}` : 'бэкап не скачивался';
  const noIncome = !st.settings.incomeSchedule.length;
  const markup = imported && essentialMarkupMissing(o);
  // «Требует внимания» (D193): цветная точка и короткая фраза; объяснение — на экране, куда ведёт строка
  const att = (title: string, href: string, level: 'warn' | 'bad', value?: string) => row({ title, href, value, lead: h('span', { class: `adot ${level}`, 'aria-hidden': 'true' }) });
  // В примере «Требует внимания» молчит целиком: все эти строки — про настройку своих данных и копию своих данных,
  // а на экране чужая выдуманная жизнь (находка 3 аудита 11).
  const attention = getDemo()
    ? []
    : ([
    reconcileBad ? att('Сверка не сошлась', '#/data', 'bad') : null,
    bakRem.show ? att(st.lastBackupAt ? 'Пора сохранить копию' : 'Сохрани копию — её ещё нет', '#/backup', bakRem.level === 'bad' ? 'bad' : 'warn') : null,
    setupOpen ? att('Настройка', '#/setup', 'warn', o.hasData ? `${p.done} из ${p.total}` : 'начать') : null,
    !imported && !manualStartOf(st).ready ? att('Заполнить вручную', '#/manual', 'warn', 'истории нет') : null,
    markup ? att('Отметь обязательные траты', '#/markup', 'warn') : null,
    accountsWait ? att('Подтверди счета', '#/accounts', 'warn') : null,
    noIncome ? att('Укажи доходы', '#/incomes', 'warn') : null,
    found ? att('Найден долг — проверь', '#/debts', 'warn', String(found)) : null,
      ].filter(Boolean) as HTMLElement[]);
  void bak;
  return h(
    'div',
    { class: 'screen' },
    attention.length ? h('div', { class: 'stack' }, sub('Требует внимания'), rows(...attention)) : null,
    // частые действия — плитками (D193); «Обновить данные» сразу открывает выбор файла (D192)
    sub('Действия'),
    tiles(
      tile({ icon: 'arrive', title: 'Пришли деньги', href: '#/income', tour: 'arrived-tile' }),
      tile({ icon: 'upload', title: imported ? 'Обновить данные' : 'Загрузить бэкап', sub: imported ? `импорт ${fmtDay(st.importedAt ?? today())}` : 'из MoneyManager', onClick: pickBackup, tour: 'update', warn: reconcileBad }),
      tile({ icon: 'save', title: 'Сохранить копию', sub: st.lastBackupAt ? `копия ${fmtDay(st.lastBackupAt)}` : 'ещё нет', href: '#/backup', tour: 'save', warn: bakRem.show }),
      imported ? tile({ icon: 'calendar', title: 'Итоги месяцев', href: '#/months' }) : null,
    ),
    // «Прогноз» в простом режиме не на нижней панели (D7), а здесь
    isSimpleMode(st.settings) && o.hasData ? h('div', { class: 'stack' }, sub('Дальше'), rows(row({ title: 'Прогноз', sub: 'что будет с деньгами через месяцы', href: '#/forecast' }))) : null,
    h(
      'div',
      { class: 'stack' },
      sub('Мои данные'),
      rows(
        row({ title: 'Счета', value: o.hasData ? String(accounts) : undefined, href: '#/accounts' }),
        row({ title: 'Доходы', value: noIncome ? 'нет' : String(st.settings.incomeSchedule.length), href: '#/incomes' }),
        row({ title: 'Долги и рассрочки', value: st.obligations.length ? String(st.obligations.length) : 'нет', href: '#/debts' }),
        isSimpleMode(st.settings) ? null : row({ title: 'Разметка трат', href: '#/data' }),
      ),
    ),
    h(
      'div',
      { class: 'stack' },
      sub('Приложение'),
      rows(row({ title: 'Настройки', href: '#/prefs' }), row({ title: 'Что нового', onClick: openWhatsNew }), row({ title: 'Как пользоваться', href: '#/help' }), row({ title: 'На примере', sub: 'пять выдуманных людей — посмотреть, как выглядят ступени', href: '#/examples' })),
    ),
    h('p', { class: 'foot-note' }, `Capital OS · версия ${APP_VERSION} · ${buildLabel()}`),
  );
}

/** «Данные»: импорт из MoneyManager и бэкап приложения — оба про файлы с данными. */
export function renderData(): HTMLElement {
  const st = getState();
  const o = ov();
  const unclassified = o.classification?.unclassified.length ?? 0;
  // D239: всё в этом списке — про бэкап, кроме копии настроек. Без бэкапа здесь не «данных пока нет»,
  // а путь, которым человек уже пошёл: заполнено вручную
  const imported = st.imported !== null;
  const manual = manualStartOf(st);
  const reconcileBad = imported && !o.reconcile?.ok;
  return h(
    'div',
    { class: 'screen' },
    rows(
      row({ title: 'Импорт из MoneyManager', sub: imported ? `последний ${fmtDay(st.importedAt ?? today())} · ${reconcileBad ? 'сверка: расхождение' : 'сверка ✓'}` : 'бэкапа ещё не было', href: '#/import', mark: reconcileBad }),
      imported ? null : row({ title: 'Заполнено вручную', sub: manual.ready ? `разделов открыто: ${manual.levels.filter((l) => l.done).length} из 3` : 'первый раздел не заполнен', href: '#/manual', mark: !manual.ready }),
      row({ title: 'Бэкап приложения', sub: st.lastBackupAt ? `последний ${fmtDay(st.lastBackupAt)}` : 'ещё не скачивался', href: '#/backup' }),
      imported ? row({ title: 'Раскладка трат', sub: 'повседневное, регулярное, разовое, долги', href: '#/baskets' }) : null,
      imported ? row({ title: 'Разметка подробно', sub: unclassified ? `не размечено: ${unclassified}` : 'типы операций и правила', href: '#/markup', mark: unclassified > 0 }) : null,
    ),
    h('p', { class: 'one-line' }, 'Импорт — свежие операции из MoneyManager. Бэкап — копия всего, что ты настроил здесь.'),
  );
}

/** «Настройки»: вид, установка (если ещё не установлено), редкое и для продвинутых. */
/**
 * Код на вход (D231). Экран говорит, от чего код помогает и от чего нет, до того как человек его поставит:
 * обещать защиту, которой нет, хуже, чем не иметь кода вовсе.
 */
defineSheet('pin', () => {
  const on = pinSet();
  const code = h('input', { class: 'pin-input', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '12', name: 'code', 'aria-label': 'Новый код' }) as HTMLInputElement;
  const again = h('input', { class: 'pin-input', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '12', name: 'again', 'aria-label': 'Код ещё раз' }) as HTMLInputElement;
  const err = h('p', { class: 'pin-err', hidden: true, role: 'alert' }, '');
  const fail = (t: string): void => void ((err.textContent = t), (err.hidden = false));
  const save = async (): Promise<void> => {
    if (code.value.length < 4) return fail('Нужно хотя бы четыре цифры');
    if (code.value !== again.value) return fail('Коды не совпали');
    await setPin(code.value);
    closeSheet();
    toast('Код на вход установлен');
  };
  const form = h(
    'form',
    { class: 'stack', id: 'pin-form', onsubmit: (e: Event) => (e.preventDefault(), void save()) },
    field('Код (от 4 цифр)', code),
    field('Ещё раз', again),
    err,
  );
  return {
    title: 'Код на вход',
    body: h(
      'div',
      { class: 'stack' },
      h('p', { class: 'muted' }, 'Приложение спросит код при каждом открытии. Это нужно, чтобы деньги не увидел тот, кому телефон попал в руки.'),
      h('div', { class: 'warnline' }, note('Честно: это занавеска, а не защита. Данные в браузере лежат как лежали, и тот, кто умеет, прочитает их и без кода. Код можно сбросить прямо с экрана входа — поэтому данные не потеряются, если ты его забудешь.')),
      on
        ? rows(
            row({ title: 'Код задан', sub: 'спрашивается при каждом открытии', chevron: false }),
            row({ title: 'Убрать код', sub: 'приложение будет открываться сразу', cls: 'bad', onClick: () => void clearPin().then(() => (closeSheet(), toast('Код убран'))) }),
          )
        : null,
      sub(on ? 'Сменить код' : 'Задать код', info('privacy')),
      form,
    ),
    bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'pin-form' }, on ? 'Сменить код' : 'Включить код')),
  };
});

export function renderPrefs(): HTMLElement {
  const text = fontPref() === '1' ? 'крупный' : 'обычный';
  const st = getState();
  const details = !!st.settings.showDetails;
  const simple = isSimpleMode(st.settings);
  const p = st.settings.position;
  return h(
    'div',
    { class: 'screen' },
    rows(
      row({
        title: 'Простой режим',
        sub: 'четыре вкладки, на «Сегодня» три блока; остальное — в полном режиме',
        value: toggle(simple, (v) => void act((s) => ({ ...s, settings: { ...s.settings, uiMode: v ? 'simple' : 'full' } }), v ? 'Простой режим включён' : 'Полный режим включён'), 'Простой режим'),
        chevron: false,
      }),
      row({ title: 'Чем отличаются режимы', sub: 'покажу на настоящем экране', onClick: () => void modeTour() }),
      row({
        title: 'Сразу показывать подробности',
        sub: 'капитал, все счета и числа «Подробнее» открыты на каждом экране',
        value: toggle(details, (v) => void act((s) => ({ ...s, settings: { ...s.settings, showDetails: v } }), v ? 'Подробности открыты сразу' : 'Подробности — по нажатию'), 'Сразу показывать подробности'),
        chevron: false,
      }),
      st.imported ? row({ title: 'Пройти первую настройку заново', sub: 'доходы, копилки, цели — три шага', href: '#/start' }) : null,
    ),
    rows(
      row({ title: 'Вид', sub: `тема: ${themePref() === 'auto' ? 'как в системе' : themePref() === 'dark' ? 'тёмная' : 'светлая'} · текст: ${text}`, href: '#/view' }),
      row({ title: 'Код на вход', sub: pinSet() ? 'спрашивается при открытии' : 'не задан', value: pinSet() ? 'есть' : undefined, href: sheetHref('pin') }),
      isInstalled() ? null : row({ title: 'Установить как приложение', sub: 'значок на экране, работает без интернета', href: '#/install' }),
      simple ? null : row({ title: 'Редкое', sub: 'долги на начало учёта, ручные счета, поправки', href: '#/rare' }),
      simple ? null : row({ title: 'Для продвинутых', sub: 'правила разметки, параметры, сценарии', href: '#/advanced' }),
    ),
  );
}
