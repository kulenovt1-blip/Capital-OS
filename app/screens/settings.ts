/**
 * Подэкраны «Ещё» (D88): счета, доходы, долги и рассрочки, бэкап, установка, редкое, для продвинутых.
 * У каждого — короткий список строк; правка одного объекта — в окне поверх экрана. Блоков «Что это / Нужно ли тебе» нет:
 * пояснение — одна серая строка там, где оно реально помогает, остальное — в ⓘ.
 */
import {
  DEFAULT_CLASSIFICATION, INCOME_KIND_HINTS, addDays, closeObligationEarly, INCOME_PATTERN_LABELS, PROPERTY_TITLE_RE, accountsNeedingReview, classRegistry, createIncomeKind, deleteIncomeKind,
  convertRecurringToLoan, emptyState, incomeKindDefaults, incomeKindPreview, incomeKindRegistry, kindBehavior, loanLikeRecurring, makeInstallment, makeRecurring, reviseObligation, OBLIGATION_TITLE_MAX, parseState, remainingFromLastDate, remainingFromTerm,
  serializeState, suggestionToObligation, tenge, updateIncomeKind, validateAdjustment, validateClassification, validateIncomeItem, validateObligation,
  type AccountSettings, type AppState, type CategoryRule, type IncomeKind, type IncomeKindDef, type IncomePattern, type InstallmentSuggestion, type Liquidity, type ManualAccount,
  type Money, type Obligation, type Overview, type RemainingResult, type StrategyId,
  assetChoiceOf, incomeOriginChoice, positionInputErrors, setIncomeOrigin, setIncomeStatus, shouldAskAboutLoan, suggestLockedAsset, withAssetChoice, withPositionInput,
  type AssetChoice, type IncomeOrigin, type IncomeStatus,
} from '../../engine/index';
import { ask, download, field, h, toast } from '../dom';
import { dayStrip, splitBar, type FlowPart } from '../viz';
import { act, getState, replaceState, today, update } from '../store';
import { errorsBox, fmt, fmtDate, fmtDay, fmtShort, info, moneyInput, newId, note, nWord, readChecked, readMoney, readStr, row, rows, seg, stickyBar, sub, toggle, typeLabel, whenAvailable } from '../ui';
import { closeSheet, defineSheet, go, sheetHref } from '../main';
import { installBlock } from '../install';
import { accountsReview, catName, incomeQuickForm } from '../blocks';
import { badAccounts, ov } from '../ctx';
import { scenarioWord } from './forecast';
import { persistLine } from '../persist';
import { persistStatus } from '../protect';

const cap = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
const gray = (text: string) => h('p', { class: 'muted' }, text);
const noData = () => h('div', { class: 'card stack' }, h('strong', null, 'Сначала загрузи бэкап'), h('a', { class: 'btn primary wide', href: '#/import' }, 'Загрузить бэкап'));

// ───────────────────────── когда можно снять ─────────────────────────

function liqLabel(l: Liquidity): string {
  if (l.kind === 'instant') return 'сразу';
  if (l.kind === 'days') return `через ${l.days} дн.`;
  return `после ${fmtDate(l.date)}`;
}

/** «Сразу / Через N дней / После даты» переключателем; поле — только для выбранного. */
function liquidityPicker(value: Liquidity, onChange: (l: Liquidity) => void): HTMLElement {
  let cur = value;
  const box = h('div', { class: 'stack' });
  const draw = () => {
    const days = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', value: cur.kind === 'days' ? cur.days : 30, 'aria-label': 'Через сколько дней' });
    const date = h('input', { type: 'date', value: cur.kind === 'locked_until' ? cur.date : today(), 'aria-label': 'После какой даты' });
    days.addEventListener('change', () => onChange((cur = { kind: 'days', days: Math.max(0, Math.floor(Number(days.value) || 0)) })));
    date.addEventListener('change', () => onChange((cur = { kind: 'locked_until', date: date.value || today() })));
    box.replaceChildren(
      ...([seg([['instant', 'Сразу'], ['days', 'Через N дней'], ['locked_until', 'После даты']] as const, cur.kind, (k) => {
        cur = k === 'instant' ? { kind: 'instant' } : k === 'days' ? { kind: 'days', days: cur.kind === 'days' ? cur.days : 30 } : { kind: 'locked_until', date: cur.kind === 'locked_until' ? cur.date : today() };
        onChange(cur);
        draw();
      }, 'Когда можно снять'),
      cur.kind === 'days' ? field('Сколько дней', days) : null,
      cur.kind === 'locked_until' ? field('С какой даты', date) : null,
      ].filter(Boolean) as Node[]),
    );
  };
  draw();
  return box;
}

// ───────────────────────── счета ─────────────────────────

function accountSettings(st: AppState, id: string): AccountSettings {
  return st.settings.accounts.find((s) => s.accountId === id) ?? { accountId: id, excluded: false, liquidity: { kind: 'instant' } };
}

function patchAccount(id: string, patch: (a: AccountSettings) => AccountSettings, msg: string): Promise<void> {
  return act((s) => {
    const next = { ...patch(accountSettings(s, id)), reviewed: true };
    return { ...s, settings: { ...s.settings, accounts: [...s.settings.accounts.filter((x) => x.accountId !== id), next].sort((x, y) => (x.accountId < y.accountId ? -1 : 1)) } };
  }, msg);
}

/** Курс валюты счёта, введённый человеком (D155): тенге за 1 единицу. Без него счёт в иной валюте в капитал не входит. */
export function currencyRatesBlock(currencies: readonly string[]): HTMLElement {
  const st = getState();
  const box = h('div', { class: 'card stack' }, h('strong', null, 'Курс валюты'), h('p', { class: 'muted' }, 'Сколько тенге за 1 единицу валюты счёта. Курс вводишь ты, он не обновляется сам — меняй, когда изменился.'));
  for (const cur of currencies) {
    const input = h('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: st.settings.currencyRates?.[cur] ?? '', 'aria-label': `Курс: тенге за 1 ${cur}` });
    const save = h('button', { class: 'btn', type: 'button' }, 'Сохранить');
    save.addEventListener('click', () => {
      const v = Number(String(input.value).replace(',', '.'));
      if (!(v > 0)) { toast('Курс должен быть больше нуля'); return; }
      void act((s) => ({ ...s, settings: { ...s.settings, currencyRates: { ...(s.settings.currencyRates ?? {}), [cur]: v } } }), `Курс ${cur}: ${v} ₸`);
    });
    box.append(field(`₸ за 1 ${cur}`, input), save);
  }
  return box;
}

export function renderAccounts(section?: string): HTMLElement {
  const st = getState();
  const root = h('div', { class: 'screen' });
  // D239: без бэкапа счетов из MoneyManager нет, но ручные есть — и это те самые деньги, с которых всё считается
  if (!st.imported) {
    if (section === 'savings') return (root.append(savingsBlock(st)), root);
    root.append(
      h('div', { class: 'card stack' },
        h('strong', null, st.manualAccounts.length ? 'Счета, заведённые вручную' : 'Счетов пока нет'),
        h('p', { class: 'muted' }, 'Счета из MoneyManager появятся здесь после загрузки бэкапа. Пока их нет, считаются те, что ты завёл сам.'),
        st.manualAccounts.length
          ? rows(st.manualAccounts.map((m) => row({ title: m.title, sub: `указано ${m.balanceDate}`, value: fmt(m.balance), href: sheetHref('manual', m.id) })))
          : null,
        h('a', { class: 'btn primary wide', href: sheetHref('manual', 'new') }, '＋ Добавить счёт'),
        h('a', { class: 'btn wide', href: '#/import' }, 'Загрузить бэкап MoneyManager')),
    );
    return root;
  }
  if (section === 'savings') return (root.append(savingsBlock(st)), root);
  const o = ov();
  const bad = badAccounts();
  const need = accountsNeedingReview(st.settings.accounts, st.imported.accounts);
  if (need.length) root.append(sub('Что это за счета?'), accountsReview());
  const foreign = [...new Set(st.imported.accounts.filter((a) => !a.removed && a.currency !== 'KZT').map((a) => a.currency))].sort();
  if (foreign.length) root.append(currencyRatesBlock(foreign));
  const counted = o.capital.accounts.filter((p) => !p.excluded);
  const group = (k: 'spend' | 'savings') => counted.filter((p) => o.spend.kinds[p.accountId] === k);
  const total = (ps: typeof counted) => ps.reduce((a, p) => a + p.balance, 0);
  const line = (p: (typeof counted)[number]) =>
    row({
      title: p.title,
      sub: [o.spend.guessedSavings.includes(p.accountId) ? 'копилка по названию — проверь' : '', p.nonInvestable ? 'имущество — не деньги' : p.availableFrom > today() ? `снять можно с ${fmtDate(p.availableFrom)}` : '', p.source === 'savings_flow' ? 'оценка' : '', p.source === 'manual' ? 'ручной' : ''].filter(Boolean).join(' · ') || undefined,
      value: fmt(p.balance),
      href: p.source === 'manual' ? sheetHref('manual', p.accountId) : sheetHref('account', p.accountId),
      mark: bad.has(p.accountId),
    });
  const locked = counted.filter((p) => p.nonInvestable);
  const spend = group('spend').filter((p) => !p.nonInvestable);
  const savings = group('savings').filter((p) => !p.nonInvestable);
  const excluded = o.capital.accounts.filter((p) => p.excluded);
  // D241: соотношение «для трат / копилки / имущество» — одной полосой наверху.
  // Три заголовка с суммами заставляли складывать и делить в уме, чтобы понять, чего сколько.
  const parts: FlowPart[] = ([
    { label: 'Для трат', value: total(spend), tone: 'primary', note: fmtShort(total(spend) as never) },
    { label: 'Копилки', value: total(savings), tone: 'good', note: fmtShort(total(savings) as never) },
    { label: 'Имущество', value: total(locked), tone: 'muted', note: fmtShort(total(locked) as never) },
  ] satisfies FlowPart[]).filter((x) => x.value > 0);
  if (parts.length > 1) root.append(h('div', { class: 'card' }, splitBar(parts)));
  root.append(
    h('p', { class: 'one-line' }, 'Счета «для трат» — деньги на жизнь. Копилки — то, что не трогаешь: они не входят в «Свободно после обычных трат». Нажми на счёт, чтобы переключить.'),
    sub(`Для трат · ${fmt(total(spend) as never)}`),
    spend.length ? rows(spend.map(line)) : h('p', { class: 'muted' }, 'Нет счетов для трат.'),
    sub(`Копилки · ${fmt(total(savings) as never)}`),
    savings.length ? rows(savings.map(line)) : h('p', { class: 'muted' }, 'Копилок нет. Открой счёт и включи «Копилка».'),
  );
  // имущество — отдельно: это не деньги на жизнь, в «Для трат» и копилках ему не место (D218)
  if (locked.length) root.append(sub(`Имущество · ${fmt(total(locked) as never)}`), h('p', { class: 'one-line' }, 'Входит в капитал, но не в деньги, копилки и запас.'), rows(locked.map(line)));
  if (excluded.length) root.append(sub('Не учитываются'), rows(excluded.map((p) => row({ title: p.title, sub: 'технический счёт', value: h('span', { class: 'muted' }, fmt(p.balance)), href: p.source === 'manual' ? sheetHref('manual', p.accountId) : sheetHref('account', p.accountId) }))));
  const hasSavings = o.capital.accounts.some((p) => p.source === 'savings_flow') || st.settings.savingsFlows.mode !== 'estimate';
  // актив, которого нет в MoneyManager, добавляется отсюда, на виду (D138): жильё, машина, вклад в другом банке, деньги у родителей
  root.append(
    sub('Чего нет в MoneyManager'),
    h('p', { class: 'one-line' }, 'Квартира, машина, вклад в другом банке, деньги у родителей — добавь, и они войдут в капитал.'),
    h('a', { class: 'btn wide', href: sheetHref('manual', 'new') }, '＋ Актив'),
  );
  if (hasSavings)
    root.append(
      h(
        'details',
        { class: 'fold', 'data-key': 'accounts:more', open: st.settings.showDetails ? true : undefined },
        h('summary', null, 'Подробнее'),
        rows(row({ title: 'Сбережения вне MoneyManager', sub: { estimate: 'считаются по сумме переводов', manual: 'прибавляются к ручному счёту', ignore: 'уже в балансах счетов' }[st.settings.savingsFlows.mode], href: '#/accounts/savings' })),
      ),
    );
  return root;
}

defineSheet('account', (id) => {
  const st = getState();
  const o = ov();
  const p = o.capital.accounts.find((x) => x.accountId === id);
  if (!p) return null;
  const s = accountSettings(st, id);
  const kind = o.spend.kinds[id] ?? (s.kind ?? 'spend');
  const goals = st.goals.filter((g) => g.status !== 'cancelled' && g.status !== 'done' && !g.folder);
  const goalSel = h('select', { 'aria-label': 'Весь остаток за целью' }, h('option', { value: '' }, 'нет'), goals.map((g) => h('option', { value: g.id, selected: g.id === s.boundGoalId }, g.title)));
  goalSel.addEventListener('change', () => {
    const v = goalSel.value;
    void patchAccount(id, (a) => {
      const { boundGoalId: _old, ...rest } = a;
      return v ? { ...rest, kind: 'savings', boundGoalId: v } : rest;
    }, v ? `Весь остаток «${p.title}» — за «${goals.find((g) => g.id === v)?.title}»` : `«${p.title}» отвязан от цели`);
  });
  return {
    title: p.title,
    body: h(
      'div',
      { class: 'stack' },
      h('div', { class: 'card' }, h('strong', null, fmt(p.balance)), p.source === 'savings_flow' ? h('div', { class: 'muted' }, 'оценка по сумме переводов', info('savingsFlow')) : null),
      o.spend.guessedSavings.includes(id)
        ? h('div', { class: 'card stack' }, h('div', null, 'Приложение отметило этот счёт копилкой по названию. Это так?'), h('button', { class: 'btn primary wide', type: 'button', onclick: () => void patchAccount(id, (a) => ({ ...a, kind: 'savings' }), `«${p.title}» — копилка`) }, 'Да, это копилка'))
        : null,
      // D218: название похоже на имущество — спросить один раз
      p.source === 'moneymanager' && !p.excluded && !s.property && !s.reviewedProperty && PROPERTY_TITLE_RE.test(p.title)
        ? h('div', { class: 'card stack' },
            h('div', null, 'Название похоже на имущество — квартиру, машину или участок. Если это не деньги, а вещь, приложение не будет считать её запасом и копилкой.'),
            h('div', { class: 'btn-row' },
              h('button', { class: 'btn primary', type: 'button', onclick: () => void patchAccount(id, (a) => ({ ...a, property: true }), `«${p.title}» — имущество: не входит в деньги и запас`) }, 'Да, это имущество'),
              h('button', { class: 'btn', type: 'button', onclick: () => void patchAccount(id, (a) => ({ ...a, reviewedProperty: true }), `«${p.title}» — деньги`) }, 'Нет, это деньги')))
        : null,
      // D218: квартиру или машину, которую ведут счётом в MoneyManager, можно отметить имуществом — тогда это не деньги
      p.source === 'moneymanager' && !p.excluded
        ? rows(row({
            title: 'Это имущество',
            sub: s.property ? 'квартира, машина и т. п.: входит в капитал, но не в деньги, копилки и запас' : 'включи, если это квартира, машина или участок, а не деньги',
            value: toggle(!!s.property, (v) => void patchAccount(id, (a) => { if (v) return { ...a, property: true }; const { property: _p, ...rest } = a; return rest; }, v ? `«${p.title}» — имущество: не входит в деньги и запас` : `«${p.title}» — снова деньги`), 'Это имущество'),
            chevron: false,
          }))
        : null,
      p.nonInvestable ? null : rows(
        row({
          title: 'Копилка',
          sub: kind === 'savings' ? 'не входит в «Свободно после обычных трат»' : 'сейчас — для трат: входит в «Свободно после обычных трат»',
          value: p.excluded ? undefined : toggle(kind === 'savings', (v) => void patchAccount(id, (a) => ({ ...a, kind: v ? 'savings' : 'spend' }), v ? `«${p.title}» — копилка` : `«${p.title}» — для трат`), 'Копилка'),
          chevron: false,
        }),
      ),
      // ставка по копилке (D119): проценты в прогнозе; пусто — не считать
      !p.nonInvestable && kind === 'savings' && !p.excluded && p.source === 'moneymanager'
        ? (() => {
            const inp = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'нет', value: s.rateBp ? String(s.rateBp / 100).replace('.', ',') : '', 'aria-label': 'Ставка, % годовых' }) as HTMLInputElement;
            inp.addEventListener('change', () => {
              const v = Number(inp.value.replace(',', '.').replace(/[^\d.]/g, ''));
              const bp = Number.isFinite(v) && v > 0 && v <= 50 ? Math.round(v * 100) : 0;
              void patchAccount(id, (a) => ({ ...a, rateBp: bp }), bp ? `«${p.title}»: ${String(bp / 100).replace('.', ',')} % годовых в прогнозе` : `«${p.title}»: без процентов`);
            });
            return field('Ставка, % годовых — для прогноза', inp);
          })()
        : null,
      !p.nonInvestable && kind === 'savings' && !p.excluded ? [sub('Снять можно', info('liquid')), liquidityPicker(s.liquidity, (l) => void patchAccount(id, (a) => ({ ...a, liquidity: l }), `«${p.title}»: снять ${liqLabel(l)}`))] : null,
      rows(
        row({
          title: 'Не учитывать совсем',
          sub: 'для технических счетов: ни во «Всего на счетах», ни в прогноз',
          value: toggle(s.excluded, (v) => void patchAccount(id, (a) => ({ ...a, excluded: v }), v ? `«${p.title}» не учитывается` : `«${p.title}» учитывается`), 'Не учитывать совсем'),
          chevron: false,
        }),
      ),
      h('details', { class: 'fold', 'data-key': 'account:bound' }, h('summary', null, 'Подробнее: весь остаток за одной целью'), h('div', { class: 'stack' }, gray('Если копилка — под одну цель: весь её остаток будет за этой целью и сам вырастет при пополнении.'), field('Цель', goalSel))),
    ),
  };
});

/** Куда уходили переводы на сбережения вне MoneyManager. */
function savingsBlock(st: AppState): HTMLElement {
  const sf = st.settings.savingsFlows;
  const est = ov().capital.accounts.find((p) => p.source === 'savings_flow');
  const pick = (mode: 'estimate' | 'manual' | 'ignore', label: string) =>
    act((s) => {
      if (mode === 'manual') {
        const id = s.settings.savingsFlows.mode === 'manual' ? s.settings.savingsFlows.manualAccountId : s.manualAccounts[0]?.id;
        if (!id) return s;
        return { ...s, settings: { ...s.settings, savingsFlows: { mode: 'manual', manualAccountId: id, confirmed: true } } };
      }
      return { ...s, settings: { ...s.settings, savingsFlows: { mode, confirmed: true } } };
    }, label);
  const on = (m: string) => sf.mode === m;
  const manualSel = st.manualAccounts.length
    ? h('select', { 'aria-label': 'Ручной счёт' }, st.manualAccounts.map((m) => h('option', { value: m.id, selected: sf.mode === 'manual' && sf.manualAccountId === m.id }, m.title)))
    : null;
  manualSel?.addEventListener('change', () => void act((s) => ({ ...s, settings: { ...s.settings, savingsFlows: { mode: 'manual', manualAccountId: manualSel.value, confirmed: true } } }), 'Сбережения прибавляются к ручному счёту'));
  return h(
    'div',
    { class: 'stack' },
    gray(`Часть трат размечена как перевод на сбережения вне MoneyManager${est ? ` — всего ${fmt(est.balance)}` : ''}. Где эти деньги сейчас?`),
    rows(
      row({ title: 'Лежат на счёте, которого нет в MoneyManager', sub: 'считать по сумме переводов (без процентов)', value: on('estimate') ? '✓' : undefined, cls: on('estimate') ? 'on' : '', chevron: false, onClick: () => void pick('estimate', 'Сбережения считаются по сумме переводов') }),
      row({ title: 'Есть ручной счёт с настоящим остатком', sub: st.manualAccounts.length ? 'переводы после даты остатка прибавятся к нему' : 'сначала заведи ручной счёт в «Редком»', value: on('manual') ? '✓' : undefined, cls: on('manual') ? 'on' : '', chevron: false, onClick: () => (st.manualAccounts.length ? void pick('manual', 'Сбережения прибавляются к ручному счёту') : (location.hash = '#/rare/manual')) }),
      row({ title: 'Вернулись в MoneyManager', sub: 'например, счётом с начальным остатком — не считать второй раз', value: on('ignore') ? '✓' : undefined, cls: on('ignore') ? 'on' : '', chevron: false, onClick: () => void pick('ignore', 'Сбережения уже в балансах счетов') }),
    ),
    on('manual') && manualSel ? field('Какой ручной счёт', manualSel) : null,
    gray('Какие траты сюда попадают, решает тип «Перевод на сбережения вне приложения» в «Разметке».'),
  );
}

// ───────────────────────── доходы ─────────────────────────

function kindSummary(k: IncomeKindDef, st: AppState): string {
  const adv = st.settings.scenarios.find((x) => x.id === 'adverse')?.patch ?? {};
  const b = kindBehavior(adv, k.id);
  return [k.dependsOnWork ? 'зависит от работы' : 'от работы не зависит', INCOME_PATTERN_LABELS[k.pattern], `в «Хуже» ${b.factorBp / 100} %${b.delayMonths ? `, позже на ${b.delayMonths} мес.` : ''}`, k.ends ? 'заканчивается' : '']
    .filter(Boolean)
    .join(' · ');
}

export function renderIncomes(): HTMLElement {
  const st = getState();
  const reg = incomeKindRegistry(st.settings.incomeKinds);
  const root = h('div', { class: 'screen' });
  const list = st.settings.incomeSchedule;
  root.append(
    h('div', { class: 'goals-sum' }, h('div', { class: 'gs-text' }, list.length ? h('span', null, 'В месяц ', h('strong', null, fmt(list.reduce((a, x) => a + x.amount, 0) as never))) : h('span', null, 'Доходы не заданы')), h('a', { class: 'btn primary', href: sheetHref('income-new') }, '＋ Доход')),
  );
  if (!list.length) root.append(gray(`Без доходов расчёт идёт на ${st.settings.defaultIncomeHorizonDays} дней вперёд, а прогноз идёт без поступлений.`));
  else
    root.append(
      rows(
        list.map((x) =>
          row({
            title: x.title,
            sub: `${x.dayOfMonth}-го · ${reg.find((k) => k.id === (x.kind ?? 'stable'))?.label ?? ''}${x.start ? ` · с ${fmtDate(x.start)}` : ''}${x.end ? ` · до ${fmtDate(x.end)}` : ''}`,
            value: fmt(x.amount),
            href: sheetHref('income-item', x.id),
          }),
        ),
      ),
    );
  root.append(rows(row({ title: 'Виды дохода', sub: 'как доход ведёт себя в сценарии «Хуже»', value: String(reg.length), href: sheetHref('income-kinds') })));
  return root;
}

defineSheet('income-new', () => ({ title: 'Новый доход', body: incomeQuickForm(() => closeSheet()) }));

defineSheet('income-item', (id) => {
  const st = getState();
  const x = st.settings.incomeSchedule.find((i) => i.id === id);
  if (!x) return null;
  const reg = incomeKindRegistry(st.settings.incomeKinds);
  const err = h('div');
  const kindSel = h('select', { name: 'kind' }, reg.map((k) => h('option', { value: k.id, selected: k.id === (x.kind ?? 'stable') }, k.label)));
  const kindHint = h('small', { class: 'hint' });
  const hintOf = (kid: string) => {
    const k = reg.find((y) => y.id === kid);
    return !k ? '' : k.builtin ? INCOME_KIND_HINTS[k.id as 'work' | 'stable' | 'irregular'] : kindSummary(k, st);
  };
  kindHint.textContent = hintOf(kindSel.value);
  kindSel.addEventListener('change', () => (kindHint.textContent = hintOf(kindSel.value)));
  // повышают ли каждый год (D108): два ответа; не спрошено — не растёт, пока не ответишь
  let indexed: 'yes' | 'no' | null = x.indexed === undefined ? null : x.indexed ? 'yes' : 'no';
  const idxBox = h('div');
  // месяц повышения (D119): по истории, без истории — январь; можно указать самому
  const MONTHS_PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
  let indexMonth: number | undefined = x.indexMonth;
  const drawIdx = () =>
    idxBox.replaceChildren(
      h('span', { class: 'field-label' }, 'Повышают каждый год вместе с ценами?'),
      seg([['yes', 'Да'], ['no', 'Нет']] as const, indexed ?? ('' as 'yes'), (v) => ((indexed = v), drawIdx()), 'Повышают каждый год'),
      indexed === 'yes'
        ? h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'В каком месяце?'),
            h('select', { 'aria-label': 'Месяц повышения', onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; indexMonth = v ? Number(v) : undefined; } },
              h('option', { value: '' }, 'как в прошлый раз (по истории; нет истории — в январе)'),
              MONTHS_PREP.map((m, i) => h('option', { value: String(i + 1), selected: indexMonth === i + 1 }, `в ${m}`))))
        : '',
    );
  drawIdx();
  // откуда доход: три ответа (T13); не отвечал — работа, как раньше
  let origin: IncomeOrigin = incomeOriginChoice(x);
  let inHistory: boolean | undefined = x.inHistory;
  const originBox = h('div', { class: 'stack' });
  const ORIGIN_HINT: Record<IncomeOrigin, string> = {
    labor: 'Пропадёт, если пропадёт работа.',
    from_assets: 'Проценты и дивиденды с денег, которые уже учтены в твоём капитале: второй раз в расчёт не берутся.',
    independent: 'Приходит, даже если не работать, и не с твоих накоплений: пенсия, аренда, пособие. Считается независимым доходом.',
  };
  const drawOrigin = () =>
    originBox.replaceChildren(
      h('span', { class: 'field-label' }, 'Откуда этот доход', info('incomeOrigin')),
      seg([['labor', 'Работа'], ['from_assets', 'С моих накоплений'], ['independent', 'Не зависит от меня']] as const, origin, (v) => ((origin = v), drawOrigin()), 'Откуда этот доход'),
      h('small', { class: 'hint' }, ORIGIN_HINT[origin]),
      ...(origin !== 'labor'
        ? [
            h('span', { class: 'field-label' }, 'Эти деньги уже есть в операциях MoneyManager?'),
            seg([['no', 'Нет, ещё не приходили'], ['yes', 'Да, уже приходят']] as const, inHistory === true ? 'yes' : 'no', (v) => ((inHistory = v === 'yes'), drawOrigin()), 'Есть ли доход в операциях'),
            h('small', { class: 'hint' }, inHistory === true ? 'Тогда они уже входят в твой средний доход, второй раз приложение их не прибавит. Признак «не от работы» всё равно сохранится.' : 'Тогда приложение прибавит эту сумму к среднему доходу из операций.'),
          ]
        : []),
    );
  drawOrigin();
  // «Откуда доход» нужен тем, у кого аренда, пенсия, дивиденды: свёрнут, а для вида «зависит от работы» не показывается вовсе
  const originFold = h('details', { class: 'fold', 'data-key': 'income:origin', ...(origin !== 'labor' ? { open: true } : {}) }, h('summary', null, 'Это не зарплата?'), originBox);
  const syncOrigin = () => (originFold.hidden = kindSel.value === 'work' && origin === 'labor');
  syncOrigin();
  kindSel.addEventListener('change', syncOrigin);
  // насколько надёжен: по умолчанию приложение решает само по расписанию и событиям
  const STATUS_OPTS: [IncomeStatus | 'auto', string][] = [['auto', 'Пусть решит приложение'], ['P', 'Постоянный'], ['T', 'Временный: у него есть конец'], ['X', 'Ожидаемый: ещё не пришёл'], ['I', 'Нерегулярный: то есть, то нет']];
  const statusSel = h('select', { name: 'status', 'aria-label': 'Насколько надёжен доход' }, STATUS_OPTS.map(([v, l]) => h('option', { value: v, selected: v === (x.status ?? 'auto') }, l)));
  const form = h(
    'form',
    { class: 'stack', id: 'income-item-form' },
    field('Откуда', h('input', { name: 'title', value: x.title, required: true, autocomplete: 'off' })),
    h('div', { class: 'grid-form' }, field('Какого числа', h('input', { name: 'day', type: 'number', min: 1, max: 31, inputmode: 'numeric', value: x.dayOfMonth })), field('Сколько в месяц, ₸', moneyInput('amount', x.amount))),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Вид', info('incomeKind')), kindSel, kindHint),
    h('div', { class: 'grid-form' }, field('С даты', h('input', { name: 'start', type: 'date', value: x.start ?? '' })), field('По дату', h('input', { name: 'end', type: 'date', value: x.end ?? '' }))),
    originFold,
    idxBox,
    h('details', { class: 'fold', 'data-key': 'income:status' }, h('summary', null, 'Насколько доход надёжен'), h('div', { class: 'stack' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Надёжность', info('incomeStatus')), statusSel))),
    err,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = readMoney(form, 'amount');
    const day = Math.floor(Number(readStr(form, 'day')));
    const errs: string[] = [];
    if (!readStr(form, 'title')) errs.push('Напиши, откуда доход');
    if (!(day >= 1 && day <= 31)) errs.push('Число месяца — от 1 до 31');
    if (amount === null || amount <= 0) errs.push('Сумма должна быть больше нуля');
    const start = readStr(form, 'start');
    const end = readStr(form, 'end');
    const { start: _s, end: _e, indexed: _i, indexMonth: _m, inHistory: _h, ...base } = x;
    const item = setIncomeStatus(setIncomeOrigin({ ...base, title: readStr(form, 'title'), dayOfMonth: day, amount: amount ?? (0 as never), kind: readStr(form, 'kind') as IncomeKind, ...(start ? { start } : {}), ...(end ? { end } : {}), ...(indexed ? { indexed: indexed === 'yes' } : {}), ...(indexed === 'yes' && indexMonth ? { indexMonth } : {}), ...(origin !== 'labor' && inHistory !== undefined ? { inHistory } : {}) }, origin), readStr(form, 'status') as IncomeStatus | 'auto');
    if (!errs.length) errs.push(...validateIncomeItem(item, reg));
    err.replaceChildren(errorsBox(errs) ?? '');
    if (errs.length) return;
    closeSheet();
    await act((s) => ({ ...s, settings: { ...s.settings, incomeSchedule: s.settings.incomeSchedule.map((y) => (y.id === id ? item : y)) } }), `«${item.title}» сохранён`);
  });
  const remove = async () => {
    const i = await ask({ title: `Удалить доход «${x.title}»?`, actions: [{ label: 'Удалить', kind: 'danger' }] });
    if (i !== 0) return;
    closeSheet();
    await act((s) => ({ ...s, settings: { ...s.settings, incomeSchedule: s.settings.incomeSchedule.filter((y) => y.id !== id) } }), `Доход «${x.title}» удалён`);
  };
  return {
    title: x.title,
    body: h('div', { class: 'stack' }, form, h('button', { class: 'btn danger wide', type: 'button', onclick: remove }, 'Удалить доход')),
    bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'income-item-form' }, 'Сохранить')),
  };
});

defineSheet('income-kinds', () => {
  const st = getState();
  const reg = incomeKindRegistry(st.settings.incomeKinds);
  return {
    title: 'Виды дохода',
    body: h(
      'div',
      { class: 'stack' },
      gray('Вид решает, как доход ведёт себя в прогнозе: пропадёт ли вместе с работой, насколько упадёт в сценарии «Хуже», закончится ли.'),
      rows(reg.map((k) => row({ title: k.builtin ? cap(k.label) : h('span', null, cap(k.label), ' ', h('span', { class: 'tag' }, 'свой')), sub: kindSummary(k, st), href: sheetHref('income-kind', k.id) }))),
      h('a', { class: 'btn wide', href: sheetHref('income-kind-new') }, '＋ Новый вид дохода'),
    ),
  };
});

defineSheet('income-kind', (id) => {
  const st = getState();
  const k = incomeKindRegistry(st.settings.incomeKinds).find((x) => x.id === id);
  if (!k) return null;
  const adv = kindBehavior(st.settings.scenarios.find((x) => x.id === 'adverse')?.patch ?? {}, k.id);
  const err = h('div');
  const f = h(
    'form',
    { class: 'stack', id: 'income-kind-form' },
    !k.builtin ? field('Название', h('input', { name: 'label', value: k.label, autocomplete: 'off' })) : null,
    !k.builtin ? field('Пропадёт вместе с работой?', h('select', { name: 'work' }, h('option', { value: '1', selected: k.dependsOnWork }, 'да'), h('option', { value: '0', selected: !k.dependsOnWork }, 'нет'))) : null,
    !k.builtin ? field('Как приходит', h('select', { name: 'pattern' }, (Object.keys(INCOME_PATTERN_LABELS) as IncomePattern[]).map((p) => h('option', { value: p, selected: p === k.pattern }, INCOME_PATTERN_LABELS[p])))) : null,
    field('В сценарии «Хуже» остаётся, %', h('input', { name: 'factor', inputmode: 'decimal', value: String(adv.factorBp / 100) })),
    field('Если ещё не начался — начнётся позже на, мес.', h('input', { name: 'delay', type: 'number', min: 0, max: 24, inputmode: 'numeric', value: adv.delayMonths })),
    !k.builtin ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'ends', checked: k.ends }), ' Закончится (у дохода будет дата окончания)') : null,
    err,
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const factor = Math.round(Number(readStr(f, 'factor').replace(',', '.')) * 100);
    const patch = {
      adverseFactorBp: Number.isFinite(factor) ? factor : -1,
      delayMonths: Math.floor(Number(readStr(f, 'delay')) || 0),
      ...(!k.builtin ? { label: readStr(f, 'label'), dependsOnWork: readStr(f, 'work') === '1', pattern: readStr(f, 'pattern') as IncomePattern, ends: readChecked(f, 'ends') } : {}),
    };
    const r = updateIncomeKind(k.id, patch, getState().settings);
    if (!r.ok) return err.replaceChildren(errorsBox([r.error]) ?? '');
    closeSheet();
    await act((s) => ({ ...s, settings: r.value }), 'Вид сохранён');
  });
  const del = k.builtin ? null : deleteIncomeKind(k.id, st.settings);
  return {
    title: cap(k.label),
    body: h(
      'div',
      { class: 'stack' },
      gray(kindSummary(k, st)),
      f,
      del
        ? del.ok
          ? h('button', {
              class: 'btn danger wide',
              type: 'button',
              onclick: async () => {
                if ((await ask({ title: `Удалить вид «${k.label}»?`, actions: [{ label: 'Удалить', kind: 'danger' }] })) !== 0) return;
                const r = deleteIncomeKind(k.id, getState().settings);
                if (!r.ok) return toast(r.error, 'error');
                closeSheet();
                await act((s) => ({ ...s, settings: r.value }), 'Вид удалён');
              },
            }, 'Удалить вид')
          : gray(del.error)
        : null,
    ),
    bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'income-kind-form' }, 'Сохранить')),
  };
});

defineSheet('income-kind-new', () => {
  const st = getState();
  const adverse = st.settings.scenarios.find((x) => x.id === 'adverse')?.patch ?? {};
  const label = h('input', { name: 'label', placeholder: 'Фриланс, аренда квартиры, помощь родителей…', autocomplete: 'off' });
  const work = h('select', { name: 'work' }, h('option', { value: '0' }, 'нет, от работы не зависит'), h('option', { value: '1' }, 'да, пропадёт вместе с работой'));
  const pattern = h('select', { name: 'pattern' }, (Object.keys(INCOME_PATTERN_LABELS) as IncomePattern[]).map((p) => h('option', { value: p }, INCOME_PATTERN_LABELS[p])));
  const factor = h('input', { name: 'factor', inputmode: 'decimal' });
  const delay = h('input', { name: 'delay', type: 'number', min: 0, max: 24, inputmode: 'numeric' });
  const ends = h('input', { type: 'checkbox', name: 'ends' });
  const preview = h('ul', { class: 'plain preview' });
  const err = h('div');
  let touched = false;
  const answers = () => ({ dependsOnWork: work.value === '1', pattern: pattern.value as IncomePattern, adverseFactorBp: Math.round(Number(factor.value.replace(',', '.')) * 100), delayMonths: Math.floor(Number(delay.value) || 0), ends: ends.checked });
  const applyDefaults = () => {
    if (touched) return;
    const d = incomeKindDefaults({ dependsOnWork: work.value === '1', pattern: pattern.value as IncomePattern }, adverse);
    factor.value = String(d.adverseFactorBp / 100);
    delay.value = String(d.delayMonths);
  };
  const form = h(
    'form',
    { class: 'stack', id: 'income-kind-new-form' },
    field('Название', label),
    field('Пропадёт ли он, если потеряешь основную работу?', work),
    field('Как он приходит?', pattern),
    field('Сколько остаётся в сценарии «Хуже», %', factor, 'подставлено по ответам выше — можно поменять'),
    field('Если доход ещё не начался — на сколько месяцев может задержаться?', delay),
    h('label', { class: 'check' }, ends, ' Он закончится (у дохода будет дата окончания)'),
    h('div', { class: 'card' }, h('strong', null, 'Что это значит в расчётах (на примере 40 000 ₸)'), preview),
    err,
  );
  const sync = () => preview.replaceChildren(...incomeKindPreview(answers(), tenge(40_000)).map((t) => h('li', null, t)));
  work.addEventListener('change', () => (applyDefaults(), sync()));
  pattern.addEventListener('change', () => (applyDefaults(), sync()));
  factor.addEventListener('input', () => ((touched = true), sync()));
  delay.addEventListener('input', () => ((touched = true), sync()));
  form.addEventListener('change', sync);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = createIncomeKind({ label: label.value, ...answers() }, getState().settings);
    if (!r.ok) return err.replaceChildren(errorsBox([r.error]) ?? '');
    closeSheet();
    await act((s) => ({ ...s, settings: r.value }), `Вид «${label.value.trim()}» создан — выбери его у дохода`);
  });
  applyDefaults();
  sync();
  return { title: 'Новый вид дохода', body: form, bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'income-kind-new-form' }, 'Создать вид')) };
});

// ───────────────────────── долги и рассрочки ─────────────────────────

const OB_KIND: Record<Obligation['kind'], string> = { installment: 'рассрочка', debt: 'долг', recurring: 'регулярный платёж' };

/**
 * Долг карточкой (D241): полоса платежей «сколько прошло из скольких» и остаток.
 * Строкой «рассрочка · следующий 05.11 · 30 285 ₸» не было видно ни конца, ни пройденного пути —
 * владелец не смог разобраться со своей ипотекой именно поэтому.
 */
/** Первый платёж дальше этого срока при нулевой оплате — повод спросить: обычно это опечатка в годе (D249). */
const FAR_OFF_DAYS = 45;

function debtCard(ob: Obligation, o: Overview, ask: boolean): HTMLElement {
  const status = o.obligations.find((x) => x.obligation.id === ob.id);
  const next = status?.effectiveUpcoming[0];
  const left = status?.effectiveUpcoming.length ?? 0;
  const done = status?.entries.filter((e) => e.status === 'paid').length ?? 0;
  const total = done + left;
  const remaining = status?.remainingNow ?? ob.remaining;
  const head = h('div', { class: 'viz-head' },
    h('strong', null, `${ob.title}${ob.owner === 'family' ? ' · семья' : ''}`),
    ob.kind === 'recurring' ? null : h('span', { class: 'viz-cmp-val' }, fmt(remaining)));
  if (ask) {
    return h('a', { class: 'card stack bad', href: sheetHref('recurring-loan', ob.id) }, head,
      h('div', { class: 'muted' }, 'Это кредит? Остаток не учтён в долгах ›'));
  }
  const body: (HTMLElement | null)[] = [head];
  const start = ob.schedule[0]?.date;
  // D249: 0 платежей и график, который начинается через год, — это почти всегда опечатка в дате.
  // Пока она не исправлена, платежи не входят ни в «не хватает», ни в прогноз, и нигде об этом не сказано.
  const farOff = done === 0 && !!start && start > addDays(today(), FAR_OFF_DAYS) && remaining > 0;
  if (total > 1) {
    body.push(dayStrip({
      done, total,
      left: done ? `прошло ${done}` : start ? `с ${fmtDate(start)}` : 'начало',
      mid: left ? `осталось ${left}` : 'всё выплачено',
      right: last(status?.effectiveUpcoming)?.date ? fmtDate(last(status!.effectiveUpcoming)!.date) : 'конец',
    }));
  }
  body.push(h('div', { class: 'muted' }, ob.closedAt ? `Погашен досрочно ${fmtDate(ob.closedAt)}` : next ? `Следующий платёж ${fmtDate(next.date)} · ${fmt(next.amount)}` : 'Платежей больше нет'));
  if (farOff) body.push(h('div', { class: 'rd-warn' }, h('strong', null, `Первый платёж только ${fmtDate(start!)}`), h('div', null, 'Платишь уже сейчас? Поправь дату — пока эти платежи не входят в прогноз.')));
  return h('a', { class: `card stack${farOff ? ' warn' : ''}`, href: sheetHref('debt', ob.id) }, ...body);
}

const last = <T,>(a: readonly T[] | undefined): T | undefined => (a && a.length ? a[a.length - 1] : undefined);

export function renderDebts(): HTMLElement {
  const st = getState();
  const o = ov();
  const root = h('div', { class: 'screen' });
  root.append(
    h('div', { class: 'goals-sum' }, h('div', { class: 'gs-text' }, st.obligations.length ? h('span', null, 'Осталось выплатить ', h('strong', null, fmt(o.capital.liabilities.total))) : h('span', null, 'Ничего не заведено')), h('a', { class: 'btn primary', href: sheetHref('debt-new') }, '＋ Добавить')),
  );
  const askLoan = new Set(loanLikeRecurring(st.obligations, o.obligations, st.settings.recurringAnswered ?? []).map((l) => l.obligation.id));
  const s = suggestionsBlock(st, o);
  if (s) root.append(s);
  const c = checksBlock(st, o);
  if (c) root.append(c);
  if (st.obligations.length) {
    root.append(sub('Заведено'), h('div', { class: 'stack' }, st.obligations.map((ob) => debtCard(ob, o, askLoan.has(ob.id)))));
    // D246: список ближайших платежей жил отдельным адресом «Платежи на 30 дней» с одной точкой входа.
    // Его место здесь: это платежи по тем же долгам, что перечислены выше.
    if (o.upcoming30.length) {
      root.append(
        sub('Ближайшие платежи · 30 дней'),
        rows(o.upcoming30.map((u) => row({ title: `${u.title}${u.owner === 'family' ? ' (семья)' : ''}`, sub: fmtDay(u.date), value: fmt(u.amount) }))),
      );
    }
  }
  if (!s && !st.obligations.length) root.append(gray('Рассрочки из операций приложение находит само. Вручную — долги, которых нет в MoneyManager, и регулярные платежи.'));
  return root;
}

defineSheet('debt', (id) => {
  const st = getState();
  const ob = st.obligations.find((x) => x.id === id);
  if (!ob) return null;
  const status = ov().obligations.find((x) => x.obligation.id === id);
  // D260: выплатить раньше срока — обычное дело, а единственным выходом было «Удалить».
  // Удаление стирает и то, что уже выплачено; досрочное закрытие оставляет это в истории.
  const closeEarly = async () => {
    const left = status?.entries.filter((e) => e.status !== 'paid').length ?? 0;
    if ((await ask({
      title: `Погасили «${ob.title}» досрочно?`,
      text: left ? `Останется в истории как выплаченный. ${nWord(left, 'оставшийся платёж', 'оставшихся платежа', 'оставшихся платежей')} перестанут вычитаться из «обычно уходит» и прогноза.` : 'Останется в истории как выплаченный.',
      actions: [{ label: 'Да, погашен' }],
    })) !== 0) return;
    closeSheet();
    await act((s) => ({ ...s, obligations: s.obligations.map((x) => (x.id === ob.id ? closeObligationEarly(x, today()) : x)) }), `«${ob.title}» погашен`);
  };
  const remove = async () => {
    if ((await ask({ title: `Удалить «${ob.title}»?`, text: 'Платежи по ней перестанут учитываться в «Свободно после обычных трат» и прогнозе.', actions: [{ label: 'Удалить', kind: 'danger' }] })) !== 0) return;
    closeSheet();
    await act((s) => ({ ...s, obligations: s.obligations.filter((x) => x.id !== id) }), `«${ob.title}» удалена`);
  };
  const up = status?.effectiveUpcoming ?? [];
  const isRec = ob.kind === 'recurring';
  const curRemaining = status?.remainingNow ?? ob.remaining;
  const curPayment = ob.schedule[0]?.amount ?? (0 as Money);
  const curFirst = status?.nextDue?.date ?? up[0]?.date ?? ob.schedule[0]?.date ?? today();
  const curMonths = Math.max(1, isRec ? up.length || ob.schedule.length : 1);
  const err = h('div');
  const form = h(
    'form',
    { class: 'stack', id: 'debt-edit-form' },
    h('p', { class: 'muted' }, `${OB_KIND[ob.kind].charAt(0).toUpperCase()}${OB_KIND[ob.kind].slice(1)}${ob.owner === 'family' ? ', семейная' : ''}. Менять остаток и платёж можно: график пересчитается от сегодня.`),
    field('Название', h('input', { name: 'title', value: ob.title, maxlength: OBLIGATION_TITLE_MAX, autocomplete: 'off' })),
    isRec ? null : field('Сейчас осталось выплатить, ₸', moneyInput('remaining', curRemaining)),
    h('div', { class: 'grid-form' }, field('Платёж в месяц, ₸', moneyInput('payment', curPayment)), field('Ближайший платёж', h('input', { name: 'first', type: 'date', value: curFirst }))),
    isRec ? field('Сколько месяцев ещё', h('input', { name: 'months', type: 'number', min: 1, value: curMonths, inputmode: 'numeric' })) : null,
    h(
      'details',
      { class: 'fold', 'data-key': 'debt-edit:more' },
      h('summary', null, 'Подробнее · чья, как найти платежи'),
      h(
        'div',
        { class: 'stack' },
        field('Чья', h('select', { name: 'owner' }, h('option', { value: 'self', selected: ob.owner === 'self' }, 'моя'), h('option', { value: 'family', selected: ob.owner === 'family' }, 'семейная'))),
        field('Платежи в MoneyManager с тегом', h('input', { name: 'tag', value: ob.match?.tags?.[0] ?? '', autocomplete: 'off' }), 'по нему платежи находятся сами'),
        field('…или с текстом в комментарии', h('input', { name: 'comment', value: ob.match?.commentContains ?? '', autocomplete: 'off' })),
      ),
    ),
    err,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errs: string[] = [];
    const title = readStr(form, 'title').trim();
    if (!title) errs.push('Нужно название');
    if (title.length > OBLIGATION_TITLE_MAX) errs.push(`Название не длиннее ${OBLIGATION_TITLE_MAX} знаков`);
    const payment = readMoney(form, 'payment');
    const remaining = isRec ? curRemaining : readMoney(form, 'remaining');
    const first = readStr(form, 'first') || curFirst;
    const months = isRec ? Math.max(1, Math.floor(Number(readStr(form, 'months')) || 1)) : curMonths;
    if (payment === null || payment <= 0) errs.push('Платёж должен быть больше нуля');
    if (!isRec && (remaining === null || remaining <= 0)) errs.push('Укажи, сколько осталось выплатить');
    const tag = readStr(form, 'tag');
    const comment = readStr(form, 'comment');
    // остальные признаки привязки (например, категория) не теряются: меняются только тег и текст
    const { tags: _t, commentContains: _c, ...keepMatch } = ob.match ?? {};
    const merged = { ...keepMatch, ...(tag ? { tags: [tag] } : {}), ...(comment ? { commentContains: comment } : {}) };
    const match = Object.keys(merged).length ? merged : undefined;
    let next: Obligation | null = null;
    if (!errs.length) {
      const changed = payment !== curPayment || remaining !== curRemaining || first !== curFirst || months !== curMonths;
      try {
        next = reviseObligation(ob, { title, owner: readStr(form, 'owner') as 'self' | 'family', match, ...(changed ? { numbers: { remaining: remaining!, payment: payment!, firstDate: first, months, asOf: today() } } : {}) });
        errs.push(...validateObligation(next));
      } catch (er) {
        errs.push(er instanceof Error ? er.message : String(er));
      }
    }
    err.replaceChildren(errorsBox(errs) ?? '');
    if (errs.length || !next) return;
    const saved = next;
    closeSheet();
    await act((s) => ({ ...s, obligations: s.obligations.map((x) => (x.id === id ? saved : x)) }), 'Сохранено');
  });
  return {
    title: ob.title,
    body: h('div', { class: 'stack' }, form, ob.closedAt ? null : h('button', { class: 'btn wide', type: 'button', onclick: closeEarly }, 'Погашен досрочно'), h('button', { class: 'btn danger wide', type: 'button', onclick: remove }, 'Удалить')),
    bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'debt-edit-form' }, 'Сохранить')),
  };
});

/**
 * D235: «это кредит или подписка?». У регулярного платежа остаток всегда ноль, поэтому ипотека, заведённая
 * регулярным платежом, не попадает в долги и завышает капитал. Приложение спрашивает остаток, подставляя
 * сумму оставшихся платежей по графику, — человеку остаётся сверить её с банком, а не считать с нуля.
 */
defineSheet('recurring-loan', (id) => {
  const st = getState();
  const ob = st.obligations.find((x) => x.id === id);
  if (!ob || ob.kind !== 'recurring') return null;
  const fact = loanLikeRecurring(st.obligations, ov().obligations, []).find((l) => l.obligation.id === id);
  if (!fact) return null;
  const err = h('div');
  const keep = async () => {
    closeSheet();
    await act(
      (s) => ({ ...s, settings: { ...s.settings, recurringAnswered: [...new Set([...(s.settings.recurringAnswered ?? []), id])] } }),
      `«${ob.title}»: записано — это регулярный платёж, не кредит`,
    );
  };
  const form = h(
    'form',
    { class: 'stack', id: 'recurring-loan-form' },
    h(
      'p',
      { class: 'muted' },
      note(
        `Сейчас «${ob.title}» заведена как регулярный платёж: приложение считает ${fmt(ob.schedule[0]?.amount ?? (0 as Money))} в месяц в обязательных расходах, но в долгах её нет — как у подписки. Если это кредит, в долгах не хватает остатка, и капитал выглядит больше, чем он есть.`,
      ),
    ),
    field('Сколько осталось выплатить, ₸', moneyInput('remaining', fact.suggested), `по графику впереди ${nWord(fact.left, 'платёж', 'платежа', 'платежей')} на ${fmt(fact.suggested)} — если есть проценты, банк покажет другую сумму, поставь её`),
    field('Остаток назван на дату', h('input', { name: 'asOf', type: 'date', value: today() }), 'платежи после этой даты вычтутся сами'),
    err,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const remaining = readMoney(form, 'remaining');
    if (remaining === null || remaining <= 0) return void err.replaceChildren(errorsBox(['Укажи остаток — сколько ещё выплатить']) ?? '');
    const r = convertRecurringToLoan(ob, remaining, readStr(form, 'asOf') || today());
    if (!r.ok) return void err.replaceChildren(errorsBox([r.error]) ?? '');
    const next = r.value;
    closeSheet();
    await act((s) => ({ ...s, obligations: s.obligations.map((x) => (x.id === id ? next : x)) }), `«${ob.title}» теперь кредит с остатком ${fmt(remaining)}`);
  });
  return {
    title: `«${ob.title}» — это кредит?`,
    body: h('div', { class: 'stack' }, form, h('button', { class: 'btn wide', type: 'button', onclick: keep }, 'Нет, это подписка или платёж без остатка')),
    bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'recurring-loan-form' }, 'Это кредит, сохранить остаток')),
  };
});

defineSheet('debt-new', () => {
  const st = getState();
  const tagNames = (st.imported?.tags ?? []).map((t) => t.name);
  const kind = h('select', { name: 'kind' }, h('option', { value: 'installment' }, 'Рассрочка'), h('option', { value: 'debt' }, 'Долг (нет в MoneyManager)'), h('option', { value: 'recurring' }, 'Регулярный платёж'));
  const remField = h('div', { class: 'grid-form' }, field('Осталось выплатить, ₸', moneyInput('remaining')));
  const monthsField = field('Сколько месяцев', h('input', { name: 'months', type: 'number', min: 1, value: 12, inputmode: 'numeric' }));
  const sync = () => {
    remField.hidden = kind.value === 'recurring';
    monthsField.hidden = kind.value !== 'recurring';
  };
  kind.addEventListener('change', sync);
  const err = h('div');
  // D249: форма молча принимала дату последнего платежа вместо следующего — и собирала график на годы вперёд.
  // Теперь под полями видно, что из введённого получилось: сколько платежей и с какого по какое число.
  const firstIn = h('input', { name: 'first', type: 'date', value: today() }) as HTMLInputElement;
  const preview = h('div', { class: 'rd-warn', hidden: true });
  const drawPreview = () => {
    const pay = readMoney(form, 'payment');
    const rem = readMoney(form, 'remaining');
    const k = readStr(form, 'kind') as Obligation['kind'];
    if (k === 'recurring' || !pay || pay <= 0 || !rem || rem <= 0 || !firstIn.value) return void (preview.hidden = true);
    let sch: Obligation['schedule'];
    try {
      sch = makeInstallment({ id: 'preview', title: 'x', owner: 'self', kind: k, remaining: rem, remainingAsOf: readStr(form, 'asOf') || today(), payment: pay, firstDate: firstIn.value }).schedule;
    } catch {
      return void (preview.hidden = true);
    }
    const far = firstIn.value > addDays(today(), FAR_OFF_DAYS);
    preview.hidden = false;
    preview.classList.toggle('t-bad', far);
    const lines: HTMLElement[] = [h('strong', null, `${nWord(sch.length, 'платёж', 'платежа', 'платежей')} · с ${fmtDate(sch[0]!.date)} по ${fmtDate(sch[sch.length - 1]!.date)}`)];
    if (far) lines.push(h('div', null, 'Это дата последнего платежа? Нужна дата следующего — иначе платежи не войдут в прогноз.'));
    preview.replaceChildren(...lines);
  };
  const form = h(
    'form',
    { class: 'stack', id: 'debt-new-form' },
    field('Что это', kind),
    field('Название', h('input', { name: 'title', required: true, placeholder: 'Рассрочка за телефон', autocomplete: 'off' })),
    remField,
    h('div', { class: 'grid-form' }, field('Платёж в месяц, ₸', moneyInput('payment')), field('Дата следующего платежа', firstIn, 'не последнего: обычно это ближайшие дни или следующий месяц')),
    monthsField,
    preview,
    h(
      'details',
      { class: 'fold', 'data-key': 'debt-new:more' },
      h('summary', null, 'Подробнее · чья, как найти платежи'),
      h(
        'div',
        { class: 'stack' },
        field('Остаток назван на дату', h('input', { name: 'asOf', type: 'date', value: today() }), 'если сумма из старой выписки — поставь её дату; платежи после неё вычтутся сами'),
        field('Чья', h('select', { name: 'owner' }, h('option', { value: 'self' }, 'моя'), h('option', { value: 'family' }, 'семейная'))),
        field('Платежи в MoneyManager с тегом', h('input', { name: 'tag', list: 'tag-list', placeholder: 'например, телефон', autocomplete: 'off' }), 'по нему платежи находятся сами'),
        field('…или с текстом в комментарии', h('input', { name: 'comment', autocomplete: 'off' })),
        h('datalist', { id: 'tag-list' }, tagNames.map((t) => h('option', { value: t }))),
      ),
    ),
    err,
  );
  sync();
  form.addEventListener('input', drawPreview);
  form.addEventListener('change', drawPreview);
  queueMicrotask(drawPreview);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const k = readStr(form, 'kind') as Obligation['kind'];
    const payment = readMoney(form, 'payment');
    const remaining = readMoney(form, 'remaining');
    const tag = readStr(form, 'tag');
    const comment = readStr(form, 'comment');
    const match = tag || comment ? { ...(tag ? { tags: [tag] } : {}), ...(comment ? { commentContains: comment } : {}) } : undefined;
    const errs: string[] = [];
    if (!readStr(form, 'title')) errs.push('Нужно название');
    if (payment === null || payment <= 0) errs.push('Платёж должен быть больше нуля');
    if (k !== 'recurring' && (remaining === null || remaining <= 0)) errs.push('Укажи, сколько осталось выплатить');
    let ob: Obligation | null = null;
    if (!errs.length) {
      try {
        const base = { id: newId('ob'), title: readStr(form, 'title'), owner: readStr(form, 'owner') as 'self' | 'family', firstDate: readStr(form, 'first') || today(), ...(match ? { match } : {}) };
        ob = k === 'recurring' ? makeRecurring({ ...base, amount: payment!, months: Math.max(1, Math.floor(Number(readStr(form, 'months')) || 1)) }) : makeInstallment({ ...base, kind: k, remaining: remaining!, remainingAsOf: readStr(form, 'asOf') || today(), payment: payment! });
        errs.push(...validateObligation(ob));
      } catch (er) {
        errs.push(er instanceof Error ? er.message : String(er));
      }
    }
    err.replaceChildren(errorsBox(errs) ?? '');
    if (errs.length || !ob) return;
    const created = ob;
    closeSheet();
    await act((s) => ({ ...s, obligations: [...s.obligations, created] }), `«${created.title}» добавлена`);
  });
  return { title: 'Добавить вручную', body: form, bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'debt-new-form' }, 'Добавить')) };
});

/**
 * Находки автозаполнения: карточка на каждую рассрочку из операций (D67).
 *
 * D254: у мамы владельца в категории «Кредиты» лежат платежи по четырём разным долгам, и находки разошлись
 * по суммам — семь карточек с одинаковым заголовком, одинаковым днём и припиской «платёж пока один».
 * Семь развёрнутых форм по пять полей на экране, где нечего заводить: по одному платежу рассрочку не построить.
 * Такие находки собираются в одну свёрнутую строку на категорию, карточку с формой получают только те,
 * где платёж повторился хотя бы дважды, — то есть где действительно виден график.
 */
export function suggestionsBlock(st: AppState, o: Overview): HTMLElement | null {
  const list = o.installments.suggestions;
  if (!list.length) return null;
  const strong = list.filter((s) => s.count > 1);
  const weak = list.filter((s) => s.count === 1);
  const byCat = new Map<string, InstallmentSuggestion[]>();
  for (const s of weak) {
    const cat = s.key.startsWith('cat:') ? s.key.slice(4, s.key.lastIndexOf(':')) : s.title;
    byCat.set(cat, [...(byCat.get(cat) ?? []), s]);
  }
  const n = strong.length + byCat.size;
  return h('div', { class: 'stack suggest-list' },
    sub(`Найдено в операциях: ${n}`, info('installmentDetect')),
    ...strong.map((x) => suggestionCard(st, x)),
    ...[...byCat].map(([cat, xs]) => (xs.length === 1 ? suggestionCard(st, xs[0]!) : singlePayments(st, cat, xs))));
}

/** Ключ находки — `cat:<id категории>:<сумма>`; название берём у самой категории, а не из заголовка находки (там уже подставлена сумма). */
function suggestCatName(st: AppState, key: string): string {
  const id = key.startsWith('cat:') ? key.slice(4, key.lastIndexOf(':')) : '';
  const c = (st.imported?.categories ?? []).find((x) => x.id === id);
  return c ? catName(c) : 'Эта категория';
}

/** Несколько разовых платежей из одной категории — одной строкой: что нашлось и два действия на всю пачку. */
function singlePayments(st: AppState, key: string, xs: readonly InstallmentSuggestion[]): HTMLElement {
  const cat = suggestCatName(st, xs[0]?.key ?? '');
  const sums = [...xs].sort((a, b) => Number(b.payment) - Number(a.payment)).map((x) => fmt(x.payment)).join(', ');
  const dismissAll = () => act((x) => xs.reduce((acc, s) => dismiss(s.key)(acc), x), `«${cat}»: больше не предложу заводить рассрочки отсюда`);
  return h('details', { class: 'fold', 'data-key': `suggest:single:${key}` },
    h('summary', null, `«${cat}» · ${nWord(xs.length, 'платёж', 'платежа', 'платежей')} разного размера, каждый по одному разу`),
    h('div', { class: 'stack' },
      note(`В категории «${cat}» встретились суммы: ${sums}. Каждая — один раз, поэтому понять по ним график нельзя: это могут быть платежи по уже заведённым долгам, а могут быть разовые переводы.`),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: dismissAll }, 'Это не рассрочки'))));
}

function suggestionCard(st: AppState, s: InstallmentSuggestion): HTMLElement {
  type Method = 'term' | 'remaining' | 'last';
  let method: Method = s.uniform ? 'term' : 'remaining';
  const term = h('input', { name: 'term', type: 'number', min: 1, max: 120, placeholder: '12', inputmode: 'numeric' });
  const paid = h('input', { name: 'paid', type: 'number', min: 0, value: s.count, inputmode: 'numeric' });
  const remaining = moneyInput('remaining');
  const last = h('input', { name: 'last', type: 'date' });
  const title = h('input', { name: 'title', value: s.title, autocomplete: 'off' });
  const owner = h('select', { name: 'owner' }, h('option', { value: 'self', selected: s.owner === 'self' }, 'моя'), h('option', { value: 'family', selected: s.owner === 'family' }, 'семейная'));
  const fTerm = h('div', { class: 'grid-form' }, field('Рассрочка на, мес.', term), field('Сделано платежей', paid, s.mayPredateData ? 'если началась раньше бэкапа — укажи настоящее число' : undefined));
  const fRem = field('Осталось выплатить, ₸', remaining, 'например, из приложения банка');
  const fLast = field('Последний платёж', last);
  const preview = h('p', { class: 'muted' });
  const err = h('div');
  const compute = (): RemainingResult | null => {
    if (method === 'term') return term.value ? remainingFromTerm(s, Math.floor(Number(term.value)), Math.max(0, Math.floor(Number(paid.value) || 0))) : null;
    if (method === 'last') return last.value ? remainingFromLastDate(s, last.value) : null;
    const r = readMoney(form, 'remaining');
    return r === null ? null : r > 0 ? { ok: true, remaining: r, paymentsLeft: Math.ceil(r / s.payment), lastDate: s.nextDate } : { ok: false, error: 'Остаток должен быть больше нуля' };
  };
  const methods: [Method, string][] = [...(s.uniform ? ([['term', 'Знаю срок']] as [Method, string][]) : []), ['remaining', 'Знаю остаток'], ['last', 'Последний платёж']];
  const segBox = h('div');
  const sync = () => {
    segBox.replaceChildren(seg(methods, method, (v) => ((method = v), sync()), 'Как посчитать остаток'));
    fTerm.hidden = method !== 'term';
    fRem.hidden = method !== 'remaining';
    fLast.hidden = method !== 'last';
    const r = compute();
    preview.replaceChildren(
      !r ? 'Укажи данные — здесь появится остаток.' : r.ok ? (method === 'remaining' ? `Это около ${nWord(r.paymentsLeft, 'платежа', 'платежей', 'платежей')} по ${fmt(s.payment)}` : `Осталось ${nWord(r.paymentsLeft, 'платёж', 'платежа', 'платежей')} = ${fmt(r.remaining)}, последний ${fmtDate(r.lastDate)}`) : h('span', { class: 'bad' }, r.error),
    );
  };
  const form = h(
    'form',
    { class: 'stack' },
    segBox,
    fTerm,
    fRem,
    fLast,
    preview,
    h('details', { class: 'fold', 'data-key': `suggest:${s.key}:more` }, h('summary', null, 'Название и чья'), h('div', { class: 'grid-form' }, field('Название', title), field('Чья', owner))),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Завести'), h('button', { class: 'btn', type: 'button', onclick: () => act(dismiss(s.key), 'Скрыто — больше не предложится') }, 'Это не рассрочка')),
    err,
  );
  form.addEventListener('input', () => {
    const r = compute();
    preview.textContent = !r ? 'Укажи данные — здесь появится остаток.' : r.ok ? `Осталось ${fmt(r.remaining)}` : r.error;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = compute();
    if (!r || !r.ok) return err.replaceChildren(errorsBox([r ? r.error : 'Укажи срок, остаток или дату последнего платежа']) ?? '');
    const ob = suggestionToObligation(s, { id: newId('ob'), remaining: r.remaining, today: today(), title: title.value, owner: owner.value as 'self' | 'family' });
    const errs = validateObligation(ob);
    if (errs.length) return err.replaceChildren(errorsBox(errs) ?? '');
    await act((x) => ({ ...x, obligations: [...x.obligations, ob] }), `«${ob.title}» заведена`);
  });
  sync();
  // уже заведена вручную — связать, чтобы её платежи находились
  // D248: связать можно с любым заведённым долгом, а не только с рассрочкой.
  // У мамы владельца кредит на машину заведён как «долг», и список предлагал только «Бритву» и «Ноутбук».
  const linkable = st.obligations;
  const kindWord = (k: Obligation['kind']) => (k === 'installment' ? 'рассрочка' : k === 'debt' ? 'долг' : 'регулярный платёж');
  const linkSel = h('select', { 'aria-label': 'Заведённый долг или рассрочка' }, linkable.map((x) => h('option', { value: x.id }, `${x.title} · ${kindWord(x.kind)}`)));
  const link = linkable.length
    ? h(
        'details',
        { class: 'fold', 'data-key': `suggest:${s.key}:link` },
        h('summary', null, 'Уже заведена вручную'),
        h('div', { class: 'stack' }, field('Какая', linkSel), h('button', { class: 'btn', type: 'button', onclick: () => act((x) => ({ ...x, obligations: x.obligations.map((y) => (y.id === linkSel.value ? { ...y, match: s.match } : y)) }), 'Связано') }, 'Связать')),
      )
    : null;
  return h(
    'div',
    { class: 'card stack' },
    h('div', { class: 'gh' }, h('strong', null, s.title), s.owner === 'family' ? h('span', { class: 'tag' }, 'семья') : null),
    h('div', { class: 'muted' }, `${nWord(s.count, 'платёж', 'платежа', 'платежей')} по ${fmt(s.payment)}, около ${s.dayOfMonth}-го · следующий ${fmtDate(s.nextDate)}`),
    s.warnings.length ? h('div', { class: 'warnline' }, s.warnings.map((w) => h('div', null, w))) : null,
    form,
    link,
  );
}

const dismiss = (key: string) => (x: AppState): AppState => ({ ...x, settings: { ...x.settings, dismissedInstallments: [...new Set([...x.settings.dismissedInstallments, key])].sort() } });

/** Расхождения заведённых рассрочек с операциями — с кнопкой исправления. */
export function checksBlock(st: AppState, o: Overview): HTMLElement | null {
  const checks = o.installments.checks;
  if (!checks.length) return null;
  return h(
    'div',
    { class: 'stack' },
    ...checks.map((c) => {
      const ob = st.obligations.find((x) => x.id === c.obligationId);
      const status = o.obligations.find((x) => x.obligation.id === c.obligationId);
      let fix: HTMLElement | null = null;
      if (ob && status && c.kind === 'amount' && c.amount) {
        const amount = c.amount;
        fix = h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              const next = status.effectiveUpcoming[0]?.date ?? today();
              const upd = makeInstallment({ id: ob.id, title: ob.title, owner: ob.owner, kind: 'installment', remaining: status.remainingNow, remainingAsOf: today(), payment: amount, firstDate: next > today() ? next : today(), ...(ob.match ? { match: ob.match } : {}), interestRateBp: ob.interestRateBp, earlyPayoffAllowed: ob.earlyPayoffAllowed });
              return act((x) => ({ ...x, obligations: x.obligations.map((y) => (y.id === ob.id ? upd : y)) }), 'График обновлён');
            },
          },
          `Обновить платёж на ${fmt(amount)}`,
        );
      } else if (ob && c.kind === 'stalled') {
        fix = h('button', { class: 'btn', type: 'button', onclick: () => act((x) => ({ ...x, obligations: x.obligations.filter((y) => y.id !== ob.id) }), `«${ob.title}» удалена`) }, 'Закрыта — удалить');
      }
      return h('div', { class: 'warnline stack' }, h('div', null, c.text), fix);
    }),
  );
}

// ───────────────────────── бэкап ─────────────────────────

export function renderBackup(): HTMLElement {
  const st = getState();
  const input = h('input', { type: 'file', accept: '.json,application/json', class: 'visually-hidden' });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    const r = parseState(await f.text());
    if (!r.ok) return toast(r.error, 'error');
    // восстановление разрешено и при нечитаемых данных — это и есть выход из такой ситуации (D91)
    await act(() => r.value, 'Бэкап восстановлен', { force: true });
  });
  const erase = async () => {
    const i = await ask({ title: 'Стереть все данные?', text: 'Импорт, разметка, цели, доходы и настройки пропадут с этого устройства. Отменить будет нельзя — сначала скачай бэкап.', actions: [{ label: 'Стереть всё', kind: 'danger' }] });
    if (i !== 0) return;
    if (await replaceState(emptyState())) toast('Данные стёрты');
  };
  return h(
    'div',
    { class: 'screen' },
    gray(persistLine(persistStatus())),
    gray(`Все данные лежат только в этом браузере. Бэкап — один файл с ними: скачивай раз в две недели и перед обновлением.${st.lastBackupAt ? ` Последний — ${fmtDate(st.lastBackupAt)}.` : ''}`),
    h(
      'div',
      { class: 'stack' },
      h(
        'button',
        {
          class: 'btn primary wide',
          type: 'button',
          onclick: async () => {
            // дата скачивания запоминается до сериализации — она попадёт и в сам бэкап
            await update((x) => ({ ...x, lastBackupAt: today() }));
            download(`capital-os-${today()}.json`, serializeState(getState(), today()));
          },
        },
        'Скачать бэкап',
      ),
      h('label', { class: 'btn wide file-btn' }, 'Восстановить из файла', input),
    ),
    h('div', { class: 'foot-note' }, h('button', { class: 'btn danger link', type: 'button', onclick: erase }, 'Стереть все данные')),
  );
}

export function renderInstall(): HTMLElement {
  return h('div', { class: 'screen' }, installBlock());
}

// ───────────────────────── редкое ─────────────────────────

export function renderRare(section?: string): HTMLElement {
  const st = getState();
  const root = h('div', { class: 'screen' });
  if (section === 'debts') return (root.append(sub('Долги на начало учёта', info('openingDebts')), openingDebts(st)), root);
  if (section === 'manual') return (root.append(sub('Ручные счета'), manualAccounts(st)), root);
  if (section === 'adjustments') return (root.append(sub('Корректировки'), adjustments(st)), root);
  const d = st.settings.openingDebts;
  root.append(
    rows(
      row({ title: 'Долги на начало учёта', sub: d.acknowledged ? 'сумма неизвестна, считается 0' : d.receivable || d.payable ? `тебе должны ${fmt(d.receivable)} · ты должен ${fmt(d.payable)}` : 'долг, возникший до первой операции в бэкапе', href: '#/rare/debts' }),
      row({ title: 'Ручные счета', sub: 'счёт, которого нет в MoneyManager', value: st.manualAccounts.length ? String(st.manualAccounts.length) : undefined, href: '#/rare/manual' }),
      row({ title: 'Корректировки', sub: 'разовая поправка баланса с причиной', value: st.adjustments.length ? String(st.adjustments.length) : undefined, href: '#/rare/adjustments' }),
    ),
  );
  return root;
}

function openingDebts(st: AppState): HTMLElement {
  const d = st.settings.openingDebts;
  const neg = ov().capital.explanation.filter((x) => x.code === 'capital.payables_negative' || x.code === 'capital.receivables_negative');
  const err = h('div');
  const form = h('form', { class: 'stack' }, h('div', { class: 'grid-form' }, field('Мне были должны, ₸', moneyInput('rec', d.receivable)), field('Я был должен, ₸', moneyInput('pay', d.payable))), err, h('button', { class: 'btn primary wide', type: 'submit' }, 'Сохранить суммы'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const receivable = readMoney(form, 'rec');
    const payable = readMoney(form, 'pay');
    if (receivable === null || payable === null || receivable < 0 || payable < 0) return err.replaceChildren(errorsBox(['Введи неотрицательные суммы (0, если долга не было)']) ?? '');
    await act((s) => ({ ...s, settings: { ...s.settings, openingDebts: { receivable, payable } } }), 'Долги на начало учёта сохранены');
  });
  return h(
    'div',
    { class: 'stack' },
    gray('Долг, который появился до первой операции в бэкапе: в данных есть только его возврат. Текущие долги веди в MoneyManager категориями с типами «Выдал в долг», «Взял в долг» и т. д.'),
    neg.length ? h('div', { class: 'warnline' }, neg.map((x) => h('div', null, x.text))) : null,
    d.acknowledged
      ? h('div', { class: 'okline' }, '✓ Принято: сумма неизвестна, считается 0', h('button', { class: 'btn link', type: 'button', onclick: () => act((s) => ({ ...s, settings: { ...s.settings, openingDebts: { ...s.settings.openingDebts, acknowledged: false } } }), 'Снова спросим') }, 'Отменить'))
      : neg.length
        ? h('button', { class: 'btn wide', type: 'button', onclick: () => act((s) => ({ ...s, settings: { ...s.settings, openingDebts: { ...s.settings.openingDebts, acknowledged: true } } }), 'Принято: сумма неизвестна, считается 0') }, 'Не знаю — считать 0')
        : null,
    sub('Я знаю суммы'),
    form,
  );
}

function manualAccounts(st: AppState): HTMLElement {
  return h(
    'div',
    { class: 'stack' },
    gray('Жильё, машина, депозит в другом банке, деньги у родителей — то, чего нет в MoneyManager. Задаётся остатком на дату.'),
    st.manualAccounts.length
      ? rows(st.manualAccounts.map((m) => row({ title: m.title, sub: assetChoiceOf(m) === 'locked' ? 'жильё / закрытое — не деньги' : `на ${fmtDate(m.balanceDate)} · снять ${liqLabel(m.liquidity)}${m.deposit ? ` · ${(m.deposit.rateBp / 100).toLocaleString('ru-RU')} % годовых` : ''}`, value: fmt(m.balance), href: sheetHref('manual', m.id) })))
      : null,
    h('a', { class: 'btn wide', href: sheetHref('manual', 'new') }, '＋ Актив'),
  );
}

defineSheet('manual', (id) => {
  const st = getState();
  const m = id === 'new' ? null : st.manualAccounts.find((x) => x.id === id);
  if (id !== 'new' && !m) return null;
  let liq: Liquidity = m?.liquidity ?? { kind: 'instant' };
  // первый вопрос — что это: от ответа зависит, какие поля нужны. Деньги: остаток, дата, когда снять, проценты. Жильё и закрытое: только стоимость и кредит на нём.
  let choice: AssetChoice = m ? assetChoiceOf(m) : 'money';
  let loanId: string | undefined = m?.loanId;
  const loanOptions = st.obligations.filter((o) => o.kind !== 'recurring');
  const balanceLabel = h('span', null, 'Остаток, ₸');
  const moneyOnly = h('div', { class: 'stack' });
  const lockedOnly = h('div', { class: 'stack' });
  const warnBox = h('div');
  const drawWarn = () =>
    warnBox.replaceChildren(
      ...(choice === 'money' && suggestLockedAsset({ liquidity: liq }, today())
        ? [h('div', { class: 'warnline' }, 'Снять можно не раньше чем через месяц. Это жильё или заблокированные деньги? ', h('button', { class: 'btn link', type: 'button', onclick: () => setChoice('locked') }, 'Да, жильё / заблокировано'))]
        : []),
    );
  const segBox = h('div', { class: 'stack' });
  const sync = () => {
    balanceLabel.textContent = choice === 'locked' ? 'Стоимость, ₸' : 'Остаток, ₸';
    moneyOnly.hidden = choice === 'locked';
    lockedOnly.hidden = choice !== 'locked';
    drawWarn();
  };
  const drawSeg = () =>
    segBox.replaceChildren(
      h('span', { class: 'field-label' }, 'Что это', info('assetKind')),
      seg([['money', 'Деньги'], ['locked', 'Жильё, машина, закрытое']] as const, choice, (v) => setChoice(v), 'Что это за актив'),
    );
  function setChoice(v: AssetChoice): void {
    choice = v;
    drawSeg();
    sync();
  }
  drawSeg();
  moneyOnly.append(
    field('Остаток на дату', h('input', { name: 'date', type: 'date', value: m?.balanceDate ?? today() }), 'на какой день назван остаток'),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Когда можно снять'), liquidityPicker(liq, (l) => ((liq = l), drawWarn()))),
    warnBox,
    h(
      'details',
      { class: 'fold', 'data-key': 'manual:more' },
      h('summary', null, 'Проценты'),
      h(
        'div',
        { class: 'stack' },
        field('Ставка, % годовых', h('input', { name: 'rate', inputmode: 'decimal', value: m?.deposit ? String(m.deposit.rateBp / 100).replace('.', ',') : '', placeholder: 'пусто — без процентов' })),
        field('Проценты начисляются', h('select', { name: 'cap' }, h('option', { value: 'monthly', selected: m?.deposit?.capitalization !== 'daily' }, 'раз в месяц'), h('option', { value: 'daily', selected: m?.deposit?.capitalization === 'daily' }, 'каждый день'))),
      ),
    ),
  );
  // D235: кредит, заведённый регулярным платежом, в список связки не попадает (у него нет остатка) — и человек не понимает,
  // почему его ипотеки там нет. Называем её прямо и ведём к вопросу об остатке.
  const recurringLoans = loanLikeRecurring(st.obligations, ov().obligations, []);
  lockedOnly.append(
    ...recurringLoans.map((l) =>
      h('div', { class: 'warnline' },
        `«${l.obligation.title}» заведена как регулярный платёж, поэтому связать её нельзя: у неё нет остатка. `,
        h('a', { class: 'btn link', href: sheetHref('recurring-loan', l.obligation.id) }, 'Указать остаток')),
    ),
    loanOptions.length
      ? h('div', { class: 'stack' },
          // через field(): подпись должна быть связана с полем, иначе её не прочитает ни скринридер, ни ui-check
          field('Кредит или ипотека на это',
            h('select', { name: 'loan', onchange: (e: Event) => { loanId = (e.target as HTMLSelectElement).value || undefined; } },
              h('option', { value: '', selected: !loanId }, 'нет или не связывать'),
              ...loanOptions.map((o) => h('option', { value: o.id, selected: o.id === loanId }, o.title)))),
          note('Тогда на Профиле будет твоя доля: стоимость минус остаток кредита. И «Долговая нагрузка» оценит такой долг по доле в стоимости жилья, а не как обычный: ипотека под квартиру не наказывается за сам размер.'))
      : h('p', { class: 'muted' }, 'Если на этом есть ипотека или кредит, заведи его в «Долги и рассрочки», потом открой этот актив и выбери кредит.'),
  );
  const err = h('div');
  const form = h(
    'form',
    { class: 'stack', id: 'manual-form' },
    segBox,
    field('Название', h('input', { name: 'title', required: true, value: m?.title ?? '', placeholder: 'Квартира, машина, депозит в другом банке', autocomplete: 'off' })),
    field(balanceLabel, moneyInput('balance', m?.balance)),
    moneyOnly,
    lockedOnly,
    field('Комментарий', h('input', { name: 'comment', value: m?.comment ?? '', autocomplete: 'off' })),
    err,
  );
  sync();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errs: string[] = [];
    const title = readStr(form, 'title');
    const balance = readMoney(form, 'balance');
    const rateStr = readStr(form, 'rate').replace(',', '.');
    let rateBp: number | null = null;
    if (rateStr) {
      const mm = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(rateStr);
      if (!mm) errs.push('Ставка: число с точностью до сотых, например 14,5');
      else rateBp = Number(mm[1]) * 100 + Number((mm[2] ?? '').padEnd(2, '0') || 0);
    }
    if (!title) errs.push('Нужно название');
    if (balance === null) errs.push('Остаток: введи сумму в тенге');
    err.replaceChildren(errorsBox(errs) ?? '');
    if (errs.length) return;
    const { deposit: _d, loanId: _l, ...prev } = m ?? ({} as Partial<ManualAccount>);
    const acc: ManualAccount = withAssetChoice({
      ...prev,
      id: m?.id ?? newId('man'),
      title,
      balance: balance!,
      balanceDate: choice === 'locked' ? today() : readStr(form, 'date') || today(),
      liquidity: choice === 'locked' ? ({ kind: 'instant' } as Liquidity) : liq,
      comment: readStr(form, 'comment'),
      ...(choice === 'locked' && loanId && loanOptions.some((o) => o.id === loanId) ? { loanId } : {}),
      ...(choice === 'money' && rateBp !== null ? { deposit: { rateBp, capitalization: readStr(form, 'cap') as 'monthly' | 'daily' } } : {}),
    }, choice);
    closeSheet();
    await act((s) => ({ ...s, manualAccounts: m ? s.manualAccounts.map((x) => (x.id === m.id ? acc : x)) : [...s.manualAccounts, acc] }), m ? 'Актив сохранён' : 'Актив добавлен');
    // жильё или машина: один раз спрашиваем про кредит или ипотеку (долги заводятся отдельно; связать кредит с активом можно потом в карточке актива)
    if (shouldAskAboutLoan(m ?? null, acc)) {
      const i = await ask({ title: 'Есть кредит или ипотека на это?', text: 'Если да — заведи его в «Долги и рассрочки». Потом открой этот актив и выбери кредит: на Профиле появится твоя доля. Спрашиваю один раз.', actions: [{ label: 'Да, завести долг' }], cancel: 'Нет' });
      if (i === 0) go('#/debts~debt-new');
    }
  });
  const remove = m
    ? h('button', {
        class: 'btn danger wide',
        type: 'button',
        onclick: async () => {
          if ((await ask({ title: `Удалить «${m.title}»?`, actions: [{ label: 'Удалить', kind: 'danger' }] })) !== 0) return;
          closeSheet();
          await act((s) => ({ ...s, manualAccounts: s.manualAccounts.filter((x) => x.id !== m.id) }), `«${m.title}» удалён`);
        },
      }, 'Удалить актив')
    : null;
  return { title: m ? m.title : 'Новый актив', body: h('div', { class: 'stack' }, form, remove), bar: stickyBar(null, h('button', { class: 'btn primary', type: 'submit', form: 'manual-form' }, m ? 'Сохранить' : 'Добавить')) };
});

// «О тебе» (возраст и желаемые траты, T13) убран вместе с независимостью (D216): эти числа нужны были только ей. В бэкапе поля читаются, как раньше.


function adjustments(st: AppState): HTMLElement {
  const accs = [...(st.imported?.accounts ?? []).filter((a) => !a.removed), ...st.manualAccounts.map((m) => ({ id: m.id, title: m.title }))];
  const title = (id: string) => accs.find((a) => a.id === id)?.title ?? id;
  const err = h('div');
  const form = h(
    'form',
    { class: 'stack' },
    field('Счёт', h('select', { name: 'acc' }, accs.map((a) => h('option', { value: a.id }, a.title)))),
    h('div', { class: 'grid-form' }, field('Сумма, ₸', moneyInput('amount'), 'минус — уменьшить'), field('Дата', h('input', { name: 'date', type: 'date', value: today() }))),
    field('Причина', h('input', { name: 'comment', required: true, autocomplete: 'off' })),
    err,
    h('button', { class: 'btn primary wide', type: 'submit' }, 'Добавить корректировку'),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const amount = readMoney(form, 'amount');
    const adj = { id: newId('adj'), accountId: readStr(form, 'acc'), date: readStr(form, 'date') || today(), amount: amount ?? (0 as never), comment: readStr(form, 'comment') };
    const errs = amount === null ? ['Введи сумму'] : validateAdjustment(adj);
    err.replaceChildren(errorsBox(errs) ?? '');
    if (errs.length) return;
    await act((s) => ({ ...s, adjustments: [...s.adjustments, adj] }), 'Корректировка добавлена');
  });
  return h(
    'div',
    { class: 'stack' },
    gray('Когда в MoneyManager что-то не внесено и исправить там нельзя. В сверку импорта не входит, в капитал входит.'),
    st.adjustments.length
      ? rows(
          st.adjustments.map((a) =>
            row({
              title: `${fmt(a.amount, true)} · ${title(a.accountId)}`,
              sub: `${fmtDate(a.date)} · ${a.comment}`,
              value: h('span', { class: 'chip' }, 'Удалить'),
              chevron: false,
              onClick: () => void act((s) => ({ ...s, adjustments: s.adjustments.filter((x) => x.id !== a.id) }), 'Корректировка удалена'),
            }),
          ),
        )
      : null,
    sub('Новая корректировка'),
    form,
  );
}

// ───────────────────────── для продвинутых ─────────────────────────

export function renderAdvanced(section?: string): HTMLElement {
  const st = getState();
  const root = h('div', { class: 'screen' });
  if (section === 'rules') return (root.append(sub('Правила разметки'), rulesBlock(st)), root);
  if (section === 'params') return (root.append(sub('Параметры'), paramsBlock(st)), root);
  if (section === 'strategy') return (root.append(sub('Варианты распределения', info('strategies')), strategyBlock(st)), root);
  if (section === 'scenarios') return (root.append(sub('Сценарии «Хуже» и «Лучше»', info('scenarios')), scenariosBlock(st)), root);
  root.append(
    gray('Значения по умолчанию подходят большинству. Меняй, только если знаешь зачем.'),
    rows(
      row({ title: 'Правила разметки', sub: `категория → тип · ${nWord(st.settings.classification.rules.length, 'правило', 'правила', 'правил')}`, href: '#/advanced/rules' }),
      row({ title: 'Параметры', sub: `подушка ${st.settings.reserveMonths} мес. · инфляция ${(st.settings.inflationBp / 100).toLocaleString('ru-RU')} %`, href: '#/advanced/params' }),
      row({ title: 'Варианты распределения', sub: `текущий план — «${STRAT[st.settings.planStrategy as 'A' | 'B' | 'C'] ?? 'Баланс'}»`, href: '#/advanced/strategy' }),
      row({ title: 'Сценарии «Хуже» и «Лучше»', sub: 'насколько хуже или лучше плана', href: '#/advanced/scenarios' }),
    ),
  );
  return root;
}

const STRAT: Record<'A' | 'B' | 'C', string> = { A: 'Безопасность', B: 'Баланс', C: 'Ускорение' };

function rulesBlock(st: AppState): HTMLElement {
  const reg = classRegistry(st.settings.classes);
  const cats = new Map((st.imported?.categories ?? []).map((c) => [c.id, catName(c)]));
  const ruleName = (r: CategoryRule) => (r.categoryId ? cats.get(r.categoryId) ?? 'категория удалена' : r.categoryTitle ?? '—');
  const fam = h('input', { name: 'family', value: st.settings.classification.familyTags.join(', '), placeholder: 'например: родители', autocomplete: 'off' });
  const famForm = h('form', { class: 'stack' }, field('Теги, которые делают рассрочку семейной', fam, 'через запятую'), h('button', { class: 'btn wide', type: 'submit' }, 'Сохранить теги'));
  famForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const familyTags = fam.value.split(',').map((t) => t.trim()).filter(Boolean);
    void act((s) => ({ ...s, settings: { ...s.settings, classification: { ...s.settings.classification, familyTags } } }), 'Теги сохранены');
  });
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', class: 'visually-hidden' });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files?.[0];
    if (!f) return;
    let rules: unknown;
    try {
      rules = JSON.parse(await f.text());
    } catch {
      return toast('В файле не правила: это не JSON', 'error');
    }
    const v = validateClassification({ rules, familyTags: getState().settings.classification.familyTags }, getState().settings.classes.custom.map((c) => c.id));
    if (!v.ok) return toast(v.errors.join('; '), 'error');
    await act((s) => ({ ...s, settings: { ...s.settings, classification: v.value } }), 'Правила загружены');
  });
  const rules = st.settings.classification.rules;
  return h(
    'div',
    { class: 'stack' },
    gray('По этим правилам категории MoneyManager получают тип. Новые правила появляются сами, когда ты размечаешь категории.'),
    rules.length
      ? h(
          'table',
          { class: 'tbl four rules' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Категория'), h('th', { scope: 'col' }, 'Тип'), h('th', { scope: 'col' }, h('span', { class: 'visually-hidden' }, 'Удалить')))),
          h(
            'tbody',
            null,
            rules.map((r, i) =>
              h(
                'tr',
                null,
                h('th', { scope: 'row' }, ruleName(r), r.opKind ? h('div', { class: 'muted' }, r.opKind === 'income' ? 'доход' : 'трата') : null),
                h('td', null, typeLabel(r.class, reg), r.refine?.length ? h('div', { class: 'muted' }, 'с семейным тегом — семейная') : null),
                h('td', null, h('button', { class: 'btn small', type: 'button', 'aria-label': `Удалить правило «${ruleName(r)}»`, onclick: () => act((s) => ({ ...s, settings: { ...s.settings, classification: { ...s.settings.classification, rules: s.settings.classification.rules.filter((_, k) => k !== i) } } }), `Правило «${ruleName(r)}» удалено`) }, '✕')),
              ),
            ),
          ),
        )
      : gray('Правил нет.'),
    h(
      'details',
      { class: 'fold', 'data-key': 'rules:more' },
      h('summary', null, 'Семейные теги, файл правил, сброс'),
      h(
        'div',
        { class: 'stack' },
        famForm,
        h(
          'div',
          { class: 'btn-row' },
          h('button', { class: 'btn', type: 'button', onclick: () => download(`capital-os-rules-${today()}.json`, JSON.stringify(getState().settings.classification.rules, null, 2)) }, 'Скачать правила'),
          h('label', { class: 'btn file-btn' }, 'Загрузить из файла', fileIn),
        ),
        h('button', { class: 'btn link', type: 'button', onclick: () => act((s) => ({ ...s, settings: { ...s.settings, classification: structuredClone(DEFAULT_CLASSIFICATION) } }), 'Правила сброшены к начальным') }, 'Сбросить к начальным правилам'),
      ),
    ),
  );
}

function paramsBlock(st: AppState): HTMLElement {
  const s = st.settings;
  const num = (name: string, v: number, min = 0) => h('input', { name, type: 'number', min, step: 1, inputmode: 'numeric', value: v });
  const form = h(
    'form',
    { class: 'stack' },
    field('Подушка — сколько месяцев обычных базовых трат', num('reserveMonths', s.reserveMonths, 1)),
    field('Обычный месяц считать по последним … полным месяцам', num('baselineMonths', s.baselineMonths, 1), 'берётся медиана — один дорогой месяц её почти не сдвигает'),
    field('Если доходы не заданы — считать срок … дней вперёд', num('defaultIncomeHorizonDays', s.defaultIncomeHorizonDays, 1)),
    field('Платёж по рассрочке засчитывается, если пришёл в пределах ± … дней', num('matchWindowDays', s.matchWindowDays)),
    field('Инфляция, % в год', h('input', { name: 'inflation', inputmode: 'decimal', value: String(s.inflationBp / 100).replace('.', ',') })),
    h('button', { class: 'btn primary wide', type: 'submit' }, 'Сохранить'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = (k: string, min: number) => Math.max(min, Math.floor(Number(readStr(form, k)) || min));
    const infl = Math.round(Number(readStr(form, 'inflation').replace(',', '.')) * 100);
    void act(
      (x) => ({
        ...x,
        settings: { ...x.settings, reserveMonths: n('reserveMonths', 1), baselineMonths: n('baselineMonths', 1), defaultIncomeHorizonDays: n('defaultIncomeHorizonDays', 1), matchWindowDays: n('matchWindowDays', 0), inflationBp: Number.isSafeInteger(infl) && infl >= 0 ? infl : x.settings.inflationBp },
      }),
      'Параметры сохранены',
    );
  });
  return form;
}

function strategyBlock(st: AppState): HTMLElement {
  const s = st.settings.strategy;
  const pctv = (bp: number) => String(bp / 100).replace('.', ',');
  let plan = st.settings.planStrategy as StrategyId;
  const planBox = h('div');
  const drawPlan = () => planBox.replaceChildren(seg([['A', 'Безопасность'], ['B', 'Баланс'], ['C', 'Ускорение']] as const, plan as 'A' | 'B' | 'C', (v) => ((plan = v), drawPlan()), 'Текущий план'));
  drawPlan();
  const form = h(
    'form',
    { class: 'stack' },
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Текущий план'), planBox, h('small', { class: 'hint' }, 'так распределяется прирост в прогнозе; от него считается «цена» вариантов')),
    field('Прогноз на сколько месяцев', h('input', { name: 'months', type: 'number', min: 6, max: 120, inputmode: 'numeric', value: st.settings.simulationMonths })),
    field('«Безопасность»: подушка больше минимума, % от минимума', h('input', { name: 'comfort', inputmode: 'decimal', value: pctv(s.comfortReserveBp) })),
    field('«Безопасность»: какая доля остатка идёт в подушку, %', h('input', { name: 'cushion', inputmode: 'decimal', value: pctv(s.cushionShareBp) })),
    field('За сколько месяцев до срока цель становится срочной', h('input', { name: 'urgency', type: 'number', min: 1, inputmode: 'numeric', value: s.urgencyMonths })),
    field('Обязательный взнос округлять вверх до, ₸', moneyInput('step', s.requiredStep)),
    field('Считать варианты одинаковыми при разнице меньше, ₸', moneyInput('merge', s.mergeTolerance)),
    h('button', { class: 'btn primary wide', type: 'submit' }, 'Сохранить'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const bp = (k: string, d: number) => {
      const v = Math.round(Number(readStr(form, k).replace(',', '.')) * 100);
      return Number.isSafeInteger(v) && v >= 0 ? v : d;
    };
    void act(
      (x) => ({
        ...x,
        settings: {
          ...x.settings,
          planStrategy: plan as 'A' | 'B' | 'C',
          simulationMonths: Math.min(120, Math.max(6, Math.floor(Number(readStr(form, 'months')) || 36))),
          strategy: {
            comfortReserveBp: bp('comfort', s.comfortReserveBp),
            cushionShareBp: Math.min(10000, bp('cushion', s.cushionShareBp)),
            urgencyMonths: Math.max(1, Math.floor(Number(readStr(form, 'urgency')) || s.urgencyMonths)),
            requiredStep: readMoney(form, 'step') ?? s.requiredStep,
            mergeTolerance: readMoney(form, 'merge') ?? s.mergeTolerance,
          },
        },
      }),
      'Сохранено',
    );
  });
  return form;
}

function scenariosBlock(st: AppState): HTMLElement {
  const pctv = (bp: number | undefined) => (bp === undefined ? '' : String(bp / 100).replace('.', ','));
  const kinds = incomeKindRegistry(st.settings.incomeKinds);
  const blocks = st.settings.scenarios
    .filter((sc) => sc.id !== 'base')
    .map((sc) => {
      const p = sc.patch;
      const form = h(
        'form',
        { class: 'stack' },
        // доходы — по видам: встроенные и свои (D75)
        ...kinds.flatMap((k) => {
          const b = kindBehavior(p, k.id);
          return [
            h('div', { class: 'grid-form' }, field(`«${k.label}»: остаётся, %`, h('input', { name: `f-${k.id}`, inputmode: 'decimal', value: pctv(b.factorBp), placeholder: '100' })), field(`«${k.label}»: позже на, мес.`, h('input', { name: `d-${k.id}`, type: 'number', min: 0, max: 24, inputmode: 'numeric', value: b.delayMonths }))),
          ];
        }),
        field('Траты, % от обычного месяца', h('input', { name: 'exp', inputmode: 'decimal', value: pctv(p.expenseFactorBp), placeholder: '100' })),
        h('div', { class: 'grid-form' }, field('Внезапная трата, % месяца базовых трат', h('input', { name: 'oneoff', inputmode: 'decimal', value: pctv(p.oneOffMonthsOfBaseBp), placeholder: '0' })), field('…через сколько месяцев', h('input', { name: 'offset', type: 'number', min: 0, inputmode: 'numeric', value: p.oneOffMonthOffset ?? 1 }))),
        h('button', { class: 'btn primary wide', type: 'submit' }, `Сохранить «${scenarioWord(sc)}»`),
      );
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const bp = (k: string) => {
          const t = readStr(form, k);
          if (!t) return undefined;
          const v = Math.round(Number(t.replace(',', '.')) * 100);
          return Number.isSafeInteger(v) && v >= 0 ? v : undefined;
        };
        const factors: Record<string, number> = {};
        const delays: Record<string, number> = {};
        for (const k of kinds) {
          factors[k.id] = Math.min(30000, bp(`f-${k.id}`) ?? 10000);
          const d = Math.min(24, Math.max(0, Math.floor(Number(readStr(form, `d-${k.id}`)) || 0)));
          // явный 0 для «работы» нужен, чтобы перекрыть старое поле задержки
          if (d || k.id === 'work') delays[k.id] = d;
        }
        const rest = { expenseFactorBp: bp('exp'), oneOffMonthsOfBaseBp: bp('oneoff'), oneOffMonthOffset: Math.max(0, Math.floor(Number(readStr(form, 'offset')) || 0)) };
        const clean = { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), incomeFactorsBp: factors, incomeDelayMonths: delays };
        void act((x) => ({ ...x, settings: { ...x.settings, scenarios: x.settings.scenarios.map((y) => (y.id === sc.id ? { ...y, patch: clean } : y)) } }), `«${scenarioWord(sc)}» сохранён`);
      });
      return h('details', { class: 'fold', 'data-key': `scenario:${sc.id}` }, h('summary', null, scenarioWord(sc)), form);
    });
  return h('div', { class: 'stack' }, gray('Насколько хуже или лучше плана считаются сценарии: каждый вид дохода, траты, внезапная трата.'), ...blocks);
}


