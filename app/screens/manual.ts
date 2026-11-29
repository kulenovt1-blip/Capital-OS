/**
 * «Заполнить вручную» (D239): человек без истории в MoneyManager настраивает своё положение сам
 * и начинает пользоваться приложением сразу, а записи подкладывает потом.
 *
 * Три раздела, решение владельца: первый обязательный, второй и третий — для точности. Каждый раздел
 * видно насквозь: что он даёт и чего в нём не хватает. Числа отсюда — оценка человека, и приложение
 * говорит это везде, где показывает производное от них.
 */
import { MANUAL_BASKETS, basketsTotal, manualStartOf, manualVsMeasured, spendSource, type ManualBasket, type Money } from '../../engine/index';
import { field, h } from '../dom';
import { act, getState, today } from '../store';
import { ov } from '../ctx';
import { fmt, moneyInput, nWord, readMoney, row, rows, sub } from '../ui';
import { go, sheetHref } from '../main';
import { incomeList, incomeQuickForm } from '../blocks';

const money = (v: Money | undefined) => (typeof v === 'number' ? v : undefined);

/** Заголовок раздела: номер, название, что даёт, и галочка, когда заполнен. */
function head(n: number, title: string, gives: string, done: boolean): HTMLElement {
  return h(
    'div',
    { class: 'stack' },
    h('div', { class: 'one-line' }, h('strong', null, `${n}. ${title}`), done ? h('span', { class: 'tag' }, 'заполнено') : null),
    h('p', { class: 'muted' }, gives),
  );
}

/** Раздел 1, деньги: ручные счёта — тот же список, что в «Редкое → Активы», но здесь он первый шаг. */
function moneyBlock(): HTMLElement {
  const st = getState();
  const total = st.manualAccounts.reduce((a, m) => a + m.balance, 0);
  return h(
    'div',
    { class: 'stack' },
    st.manualAccounts.length
      ? h('div', { class: 'stack' },
          rows(st.manualAccounts.map((m) => row({ title: m.title, sub: `указано ${m.balanceDate}`, value: fmt(m.balance), href: sheetHref('manual', m.id) }))),
          h('p', { class: 'muted' }, `Всего ${fmt(total as Money)}`))
      : h('p', { class: 'muted' }, 'Ни одного счёта. Добавь хотя бы один — с него считается всё остальное.'),
    h('a', { class: 'btn primary wide', href: sheetHref('manual', 'new') }, st.manualAccounts.length ? '＋ Ещё счёт' : '＋ Добавить счёт'),
  );
}

/** Раздел 1, траты: одно число и честный вопрос, насколько человек в нём уверен. */
function spendBlock(): HTMLElement {
  const st = getState();
  const m = st.settings.manualStart;
  const fromBaskets = basketsTotal(m);
  const cur = money(m?.monthlySpend);
  const conf = m?.spendConfidence;
  const save = async (v: Money, confidence: 'known' | 'rough') => {
    await act((s) => ({ ...s, settings: { ...s.settings, manualStart: { ...s.settings.manualStart, monthlySpend: v, spendConfidence: confidence, filledAt: today() } } }), 'Оценка трат сохранена');
  };
  const input = moneyInput('spend', cur);
  const err = h('div');
  const form = h(
    'form',
    { class: 'stack' },
    field('Сколько уходит в месяц, ₸', input, 'на всё: еда, дорога, связь, одежда, развлечения. Без платежей по кредитам — их укажем во втором разделе'),
    h('div', { class: 'chips' },
      h('button', { class: 'btn primary', type: 'submit', value: 'known' }, 'Знаю точно'),
      h('button', { class: 'btn', type: 'submit', value: 'rough' }, 'Примерно, на глаз'),
    ),
    err,
  );
  let pressed: 'known' | 'rough' = 'rough';
  for (const b of form.querySelectorAll('button[type=submit]')) b.addEventListener('click', () => (pressed = (b as HTMLButtonElement).value as 'known' | 'rough'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = readMoney(form, 'spend');
    if (v === null || v <= 0) {
      err.replaceChildren(h('p', { class: 'warnline' }, 'Нужна сумма больше нуля. Если не знаешь — назови любую близкую и отметь «примерно»: приложение так и напишет.'));
      return;
    }
    void save(v, pressed);
  });
  return h(
    'div',
    { class: 'stack' },
    fromBaskets !== null
      ? h('p', { class: 'okline' }, `Считается по корзинам из третьего раздела: ${fmt(fromBaskets)} в месяц. Это число важнее, чем одно общее.`)
      : cur !== undefined
        ? h('p', { class: 'okline' }, `Сейчас ${fmt(cur)} в месяц${conf === 'rough' ? ' — ты отметил, что примерно' : ''}.`)
        : null,
    form,
  );
}

/** Раздел 3: корзины. Сумма корзин заменяет общее число — она ближе к тому, как потом ляжет история. */
function basketsBlock(): HTMLElement {
  const st = getState();
  const cur = st.settings.manualStart?.baskets ?? {};
  const err = h('div');
  const form = h(
    'form',
    { class: 'stack' },
    ...MANUAL_BASKETS.map(([k, title, hint]) => field(`${title}, ₸`, moneyInput(k, money(cur[k])), hint)),
    err,
    h('button', { class: 'btn primary wide', type: 'submit' }, 'Сохранить разбивку'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next: Partial<Record<ManualBasket, Money>> = {};
    let any = false;
    for (const [k] of MANUAL_BASKETS) {
      const v = readMoney(form, k);
      if (v !== null && v > 0) ((next[k] = v), (any = true));
    }
    if (!any) {
      err.replaceChildren(h('p', { class: 'warnline' }, 'Заполни хотя бы одну корзину — иначе разбивки нет.'));
      return;
    }
    void act((s) => ({ ...s, settings: { ...s.settings, manualStart: { ...s.settings.manualStart, baskets: next, filledAt: today() } } }), 'Разбивка сохранена');
  });
  const total = basketsTotal({ baskets: cur });
  return h('div', { class: 'stack' }, total !== null ? h('p', { class: 'okline' }, `Сумма корзин: ${fmt(total)} в месяц — именно она идёт в расчёты.`) : null, form);
}

/**
 * D239, часть 2: появился бэкап, и записи не сошлись с оценкой. Решение владельца — показать разницу
 * и дать выбрать. Это и есть самое полезное, что приложение может сказать человеку в этот момент:
 * не «ты ошибся», а «вот на сколько, решай сам, по какому числу жить».
 */
function compareBlock(): HTMLElement | null {
  const st = getState();
  const o = ov();
  const pick = spendSource(st, o.baseline.manual ? (0 as Money) : o.baseline.median, o.baseline.months.length);
  const m = manualStartOf(st);
  const cmp = pick.ask ?? manualVsMeasured(m, o.baseline.manual ? null : o.baseline.median);
  if (!cmp) return null;
  const choose = (prefer: 'manual' | 'measured') => () =>
    void act(
      (s) => ({ ...s, settings: { ...s.settings, manualStart: { ...s.settings.manualStart, prefer, comparedWith: cmp.measured } } }),
      prefer === 'measured' ? 'Считаем по записям' : 'Считаем по твоей оценке',
    );
  const more = cmp.diffPercent > 0;
  return h(
    'div',
    { class: 'card stack', id: 'compare' },
    h('strong', null, 'Твоя оценка и записи не сошлись'),
    rows([
      row({ title: 'Ты оценивал', value: fmt(cmp.declared) }),
      row({ title: 'По записям в MoneyManager', value: fmt(cmp.measured) }),
      row({ title: 'Разница', value: `${more ? '+' : '−'}${Math.abs(cmp.diffPercent)}%`, cls: 'bad' }),
    ]),
    h('p', { class: 'muted' },
      more
        ? 'По записям уходит больше, чем ты думал. Обычно так и бывает: мелкие траты из памяти выпадают. Записи точнее — они не зависят от того, что вспомнилось.'
        : 'По записям уходит меньше, чем ты думал. Либо месяц был скромный, либо часть трат ещё не записана.'),
    h('div', { class: 'chips' },
      h('button', { class: 'btn primary', type: 'button', onclick: choose('measured') }, 'Считать по записям'),
      h('button', { class: 'btn', type: 'button', onclick: choose('manual') }, 'Оставить мою оценку'),
    ),
    h('p', { class: 'muted' }, 'Поменять можно здесь же. Если записей пока мало, своя оценка может быть ближе к правде, чем один неполный месяц.'),
  );
}

export function renderManual(section?: string): HTMLElement {
  const st = getState();
  const m = manualStartOf(st);
  const root = h('div', { class: 'screen stack' });
  const cmp = compareBlock();
  if (cmp) root.append(cmp);
  if (st.imported) {
    root.append(
      h('div', { class: 'card stack' },
        h('strong', null, 'Бэкап уже загружен'),
        h('p', { class: 'muted' }, 'Числа считаются по записям — это точнее любой оценки. Здесь можно поправить то, чего в MoneyManager нет: счёта вне банка, доход и обязательные платежи.'),
        h('a', { class: 'btn wide', href: '#/data' }, 'Открыть данные')),
    );
  } else {
    root.append(
      h('div', { class: 'card stack' },
        h('strong', null, m.ready ? 'Приложение считает по твоей оценке' : 'Заполни первый раздел — и приложение начнёт считать'),
        h('p', { class: 'muted' },
          m.ready
            ? 'Это работает, но остаётся оценкой: проверить её нечем, пока нет записей. Веди учёт в MoneyManager, а через месяц-другой загрузи бэкап — приложение сравнит твою оценку с тем, как вышло на самом деле.'
            : 'Истории в MoneyManager пока нет. Чтобы не ждать месяцами, скажи сам, сколько у тебя денег, сколько приходит и сколько уходит — этого достаточно, чтобы приложение заработало.'),
        h('a', { class: 'btn wide', href: '#/import' }, 'У меня есть бэкап MoneyManager')),
    );
  }

  const l = (n: 1 | 2 | 3) => m.levels[n - 1]!;
  const sections = h('div', { class: 'stack' });
  sections.append(
    sub('Раздел 1 · обязательный'),
    h('div', { class: 'card stack', id: 'level1' },
      head(1, l(1).title, l(1).gives, l(1).done),
      sub('Деньги'),
      moneyBlock(),
      sub('Доход'),
      incomeList() ?? h('p', { class: 'muted' }, 'Доход не задан: без него приложение не знает, когда придут деньги.'),
      incomeQuickForm(),
      sub('Траты'),
      spendBlock(),
    ),
    sub('Разделы 2 и 3 · для точности'),
    h('div', { class: 'card stack', id: 'level2' },
      head(2, l(2).title, l(2).gives, l(2).done),
      st.obligations.length
        ? rows(st.obligations.map((o) => row({ title: o.title, sub: o.kind === 'recurring' ? 'регулярный платёж' : o.kind === 'debt' ? 'долг' : 'рассрочка', value: fmt(o.schedule[0]?.amount ?? (0 as Money)), href: sheetHref('debt', o.id) })))
        : h('p', { class: 'muted' }, 'Аренда, кредиты, рассрочки, подписки. Если их нет — так и оставь, раздел не обязателен.'),
      h('a', { class: 'btn wide', href: sheetHref('debt-new') }, '＋ Добавить платёж'),
    ),
    h('div', { class: 'card stack', id: 'level3' },
      head(3, l(3).title, l(3).gives, l(3).done),
      basketsBlock(),
    ),
  );
  // с загруженным бэкапом эти формы человеку почти не нужны: он пришёл сюда за сравнением
  root.append(
    st.imported
      ? h('details', { class: 'fold', 'data-key': 'manual:sections' }, h('summary', null, 'Заполнить вручную · деньги вне банка, доход, платежи, корзины'), sections)
      : sections,
  );

  if (!st.imported && m.ready) {
    const o = ov();
    root.append(
      sub('Что приложение теперь считает'),
      rows([
        row({ title: 'Всего денег', value: fmt(o.capital.gross) }),
        row({ title: 'Обычно уходит в месяц', value: fmt(o.spend.usualMonthly) }),
        row({ title: 'Свободно до следующего дохода', value: fmt(o.spend.canSpend) }),
      ]),
      h('p', { class: 'muted' }, `Открыто разделов: ${m.levels.filter((x) => x.done).length} из 3. ${m.levels.filter((x) => !x.done).length ? 'Каждый следующий делает числа точнее.' : 'Всё заполнено — точнее уже только по записям.'}`),
      h('a', { class: 'btn primary wide', href: '#/overview' }, 'Перейти на «Обзор»'),
    );
  }
  if (section && ['level1', 'level2', 'level3', 'compare'].includes(section)) {
    // пришли по ссылке «заполнить раздел 2» — прокручиваем к нему
    setTimeout(() => document.getElementById(section)?.scrollIntoView({ block: 'start' }), 50);
  }
  void go;
  void nWord;
  return root;
}
