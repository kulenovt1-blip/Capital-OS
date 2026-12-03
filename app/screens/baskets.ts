/**
 * «Раскладка трат» (D96): категории расходов по 4 корзинам — повседневное, регулярное, разовое, долги и рассрочки.
 * Корзина = поведение типа в расчётах; переложить категорию — одно нажатие. Тонкая разметка типами — «Разметка».
 */
import {
  BASKET_HINTS, BASKET_LABELS, ONEOFF_LABELS, basketClass, basketOfClass, classGroup, classRegistry, confirmGuessedCategories, oneoffOf, setCategoryClass,
  unconfirmedCategories, type Basket, type OneoffKind,
} from '../../engine/index';
import { field, h } from '../dom';
import { act, getState, today } from '../store';
import { ov } from '../ctx';
import { catName, categoryRows, type CatRow } from '../blocks';
import { fmt, fmtDay, fmtShort, row, rows, sub } from '../ui';
import { areaMap, shareBar } from '../viz';
import { defineSheet, closeSheet, refresh, sheetHref } from '../main';

const ORDER: Basket[] = ['everyday', 'regular', 'oneoff', 'debts'];
/** Подэкран категории: открыт вопрос «как дальше» для «Разового». */
let askOneoff: string | null = null;

/**
 * Второй вопрос появляется ниже первого, поэтому на телефоне его можно не заметить (D221): подводим к нему экран.
 * Задержка — чтобы подэкран успел перерисоваться, как в «Планирую…».
 */
function scrollToAsk(): void {
  setTimeout(() => document.querySelector('.sheet .ask-next')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
}

function rowsByBasket(): Map<Basket | 'other', CatRow[]> {
  const st = getState();
  const reg = classRegistry(st.settings.classes);
  const out = new Map<Basket | 'other', CatRow[]>();
  for (const r of categoryRows(st)) {
    if (r.kind !== 'expense') continue;
    // долги, переводы на сбережения, поправки — не траты, в корзины не входят
    if (r.current !== 'mixed' && r.current !== 'UNCLASSIFIED' && classGroup(r.current) !== 'expense') continue;
    const b = r.current === 'mixed' || r.current === 'UNCLASSIFIED' ? null : basketOfClass(r.current, reg);
    const key = b ?? 'other';
    out.set(key, [...(out.get(key) ?? []), r]);
  }
  return out;
}

/** Своё название категории (D100): пустое — вернуть название из MoneyManager. */
function renameForm(catId: string, current: string): HTMLElement {
  const input = h('input', { name: 'cat-name', value: current, autocomplete: 'off', placeholder: 'Например: Продукты' });
  const form = h('form', { class: 'stack' }, field('Название', input, 'видно только здесь, в MoneyManager не меняется'), h('button', { class: 'btn wide', type: 'submit' }, 'Сохранить название'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    void act((s) => {
      const labels = { ...s.settings.categoryLabels };
      if (v) labels[catId] = v;
      else delete labels[catId];
      return { ...s, settings: { ...s.settings, categoryLabels: labels } };
    }, v ? `Категория называется «${v}»` : 'Название из MoneyManager');
  });
  return form;
}

/** Последние операции категории — чтобы понять, что это за категория. */
function lastOps(catId: string): HTMLElement | null {
  const ops = (getState().imported?.operations ?? []).filter((o) => o.kind !== 'transfer' && o.categoryId === catId).slice(-3).reverse();
  if (!ops.length) return null;
  return h(
    'div',
    { class: 'stack tight' },
    sub('Последние операции'),
    rows(ops.map((o) => row({ title: (o.kind !== 'transfer' && o.comment.trim().split('\n')[0]) || 'без комментария', sub: fmtDay(o.date), value: o.kind === 'transfer' ? '' : fmt(o.amount) }))),
  );
}

defineSheet('basket', (catId) => {
  const st = getState();
  const r = categoryRows(st).find((x) => x.cat.id === catId);
  if (!r) return null;
  const reg = classRegistry(st.settings.classes);
  const cur = r.kind === 'expense' && r.current !== 'mixed' && r.current !== 'UNCLASSIFIED' ? basketOfClass(r.current, reg) : null;
  const put = (b: Basket, oneoff?: OneoffKind) =>
    act((s) => {
      const { cls, classes } = basketClass(b, s.settings.classes, oneoff);
      return { ...s, settings: { ...s.settings, classes, classification: setCategoryClass(s.settings.classification, r.cat, cls, 'expense') } };
    }, `«${catName(r.cat)}» → ${BASKET_LABELS[b]}${oneoff ? `: ${ONEOFF_LABELS[oneoff.kind]}` : ''}`).then(() => {
      askOneoff = null;
      closeSheet();
    });
  const curDef = r.current !== 'mixed' && r.current !== 'UNCLASSIFIED' ? reg.find((c) => c.id === r.current) : undefined;
  const curOneoff = cur === 'oneoff' ? oneoffOf(curDef) : null;
  // «Разовое» — второй вопрос: как эта трата поведёт себя дальше (D104); от ответа зависит прогноз.
  // D221: ответ на первый вопрос виден галочкой на строке и строкой «Разовое ✓» здесь, карточка выезжает и подписана «2 из 2» —
  // иначе нажатие ничем не отвечает и второй вопрос выглядит так, будто экран не изменился.
  const asking = askOneoff === r.cat.id;
  const until = h('input', { type: 'date', name: 'until', value: curDef?.endDate ?? '', min: today() });
  const oneoffBox = asking
    ? h(
        'div',
        { class: 'card stack rise-in ask-next' },
        h('div', { class: 'ask-step' }, h('span', { class: 'ask-done' }, `${BASKET_LABELS.oneoff} ✓`), h('span', { class: 'ask-count' }, 'вопрос 2 из 2')),
        h('strong', null, 'Как эта трата будет дальше?'),
        rows(
          row({ title: 'Иногда повторяется', sub: 'раз в несколько месяцев — в прогнозе по среднему за год', onClick: () => void put('oneoff', { kind: 'repeat' }) }),
          row({ title: 'Больше не повторится', sub: 'в прогноз не идёт', onClick: () => void put('oneoff', { kind: 'never' }) }),
        ),
        field('Или будет каждый месяц до даты', until, 'например, курсы до лета — в прогнозе до этой даты'),
        h('button', { class: 'btn wide', type: 'button', onclick: () => (until.value ? void put('oneoff', { kind: 'until', date: until.value }) : until.focus()) }, 'Сохранить с датой'),
      )
    : null;
  if (asking) scrollToAsk();
  return {
    title: catName(r.cat),
    body: h(
      'div',
      { class: 'stack' },
      h('p', { class: 'muted' }, `${r.count} опер. на ${fmt(r.total as never)}`),
      cur === 'check' ? h('div', { class: 'warnline' }, 'Приложение не узнало эту категорию. Пока она в «обычно уходит» и прогнозе — по среднему за месяц. Выбери, куда она относится.') : null,
      r.kind === 'expense'
        ? [
            sub('Куда относится'),
            rows(
              ORDER.map((b) => {
                // выбранное нажатием, но ещё не сохранённое (ждём второй вопрос) — «picked»: галочка появляется сразу, до пересчёта
                const picked = asking && b === 'oneoff';
                return row({
                  title: BASKET_LABELS[b],
                  sub: picked
                    ? 'ответь на второй вопрос ниже'
                    : b === 'oneoff' && curOneoff
                      ? `сейчас: ${ONEOFF_LABELS[curOneoff]}${curOneoff === 'until' && curDef?.endDate ? ` ${fmtDay(curDef.endDate)}` : ''}`
                      : BASKET_HINTS[b],
                  // пока ждём второй ответ, у сохранённой корзины вместо галочки «сейчас»: две галочки подряд читались бы как два выбора
                  value: picked ? '✓' : b === cur ? (asking ? 'сейчас' : '✓') : undefined,
                  cls: picked ? 'picked' : b === cur ? 'on' : '',
                  onClick: () => (b === 'oneoff' ? ((askOneoff = r.cat.id), refresh()) : void put(b)),
                });
              }),
            ),
            oneoffBox,
          ]
        : null,
      renameForm(r.cat.id, st.settings.categoryLabels[r.cat.id] ?? ''),
      lastOps(r.cat.id),
      h('a', { class: 'btn link', href: '#/markup' }, 'Тонкая разметка типами ›'),
    ),
  };
});

export function renderBaskets(_rerender: () => void): HTMLElement {
  const st = getState();
  const root = h('div', { class: 'screen' });
  if (!st.imported) {
    // D239: раскладывать категории нечего, но у человека без истории есть корзины оценки — ведём туда
    root.append(h('div', { class: 'card stack' }, h('strong', null, 'Раскладывать пока нечего'),
      // D257: 185 знаков подряд без единой зацепки — нашёл фуззер на состояниях без бэкапа
      h('p', { class: 'muted' }, 'Раскладка делит траты на ', h('strong', null, 'повседневное, регулярное и разовое'), '.'),
      h('p', { class: 'muted' }, 'Пока бэкапа нет, их можно описать по памяти в ручном заполнении — смысл тот же.'),
      h('a', { class: 'btn primary wide', href: '#/manual/level3' }, 'Описать траты корзинами'), h('a', { class: 'btn wide', href: '#/import' }, 'Загрузить бэкап')));
    return root;
  }
  const by = rowsByBasket();
  const auto = new Set(st.settings.classification.rules.filter((x) => x.auto && x.categoryId).map((x) => x.categoryId!));
  const unc = unconfirmedCategories(st.settings.classification);
  const reg = classRegistry(st.settings.classes);
  const oneoffSub = (r: CatRow) => {
    if (r.current === 'mixed' || r.current === 'UNCLASSIFIED') return '';
    const k = oneoffOf(reg.find((c) => c.id === r.current));
    return k ? ` · ${ONEOFF_LABELS[k]}` : '';
  };
  // D243: у каждой строки — полоса доли от всех трат. Раньше, чтобы понять, что продукты в пятнадцать раз
  // больше связи, нужно было сравнить два числа глазами: «70 опер. · 492 858 ₸» против «8 опер. · 31 920 ₸».
  const spendTotal = ORDER.flatMap((b) => by.get(b) ?? []).reduce((a, r) => a + Number(r.total), 0);
  const line = (r: CatRow, b?: Basket) =>
    row({
      title: catName(r.cat),
      sub: h('span', { class: 'cat-sub' },
        spendTotal > 0 && b !== 'check' ? shareBar(Number(r.total) / spendTotal) : null,
        h('span', null, `${r.count} опер. · ${fmt(r.total as never)}${b === 'oneoff' ? oneoffSub(r) : ''}${auto.has(r.cat.id) && b !== 'check' ? ' · по названию — проверь' : ''}`)),
      href: sheetHref('basket', r.cat.id),
    });
  // карта площадей: на что уходит больше всего — видно размером, а не чтением чисел
  const top = ORDER.flatMap((b) => by.get(b) ?? [])
    .map((r) => ({ label: catName(r.cat), value: Number(r.total), note: fmtShort(r.total as never), href: sheetHref('basket', r.cat.id) }))
    .filter((x) => x.value > 0)
    .sort((a, b2) => b2.value - a.value);
  if (top.length >= 2) {
    root.append(h('div', { class: 'card stack' },
      h('div', { class: 'viz-head' }, h('strong', null, 'На что уходит'), h('span', { class: 'muted' }, `всего ${fmtShort(spendTotal as never)}`)),
      areaMap(top, { height: 260, restLabel: 'остальное' }),
      // D256: было три предложения подряд; и «нажми на часть» верно только для карты, а при длинном хвосте
      // здесь список. Оставлено то, без чего не понять: за какой срок и что будет по нажатию.
      h('p', { class: 'muted' }, 'Доля трат за всё время. Нажми категорию, чтобы переложить или переименовать её.')));
  }
  // не узнанные — первыми и с последствием в деньгах (D104)
  const check = by.get('check') ?? [];
  if (check.length) {
    const m = ov().spend.uncheckedMonthly;
    root.append(
      sub(`${BASKET_LABELS.check} · ${check.length}`),
      h('div', { class: 'warnline' }, `Эти категории приложение не узнало. Сейчас они дают ${fmt(m)} в месяц в «обычно уходит» — по среднему, не как траты каждый месяц. Разложи их, и цифры станут точнее.`),
      rows(check.map((r) => line(r, 'check'))),
    );
  }
  if (unc.guessed.length)
    root.append(
      h(
        'div',
        { class: 'card stack' },
        h('div', null, `${unc.guessed.length} ${unc.guessed.length === 1 ? 'категория разложена' : 'категорий разложено'} по названию. Посмотри списки ниже — если всё на своих местах:`),
        h('button', { class: 'btn primary wide', type: 'button', onclick: () => void act((s) => ({ ...s, settings: { ...s.settings, classification: confirmGuessedCategories(s.settings.classification) } }), 'Раскладка подтверждена') }, 'Всё верно'),
      ),
    );
  for (const b of ORDER) {
    const list = by.get(b) ?? [];
    root.append(sub(BASKET_LABELS[b]), h('p', { class: 'muted' }, BASKET_HINTS[b]), list.length ? rows(list.map((r) => line(r, b))) : h('p', { class: 'muted' }, 'пусто'));
  }
  const other = by.get('other') ?? [];
  if (other.length) root.append(sub('Не разложено'), rows(other.map((r) => line(r))));
  const incomes = categoryRows(st).filter((r) => r.kind === 'income');
  if (incomes.length) root.append(sub('Доходы'), h('p', { class: 'muted' }, 'нажми, чтобы переименовать'), rows(incomes.map((r) => line(r))));
  return root;
}
