/**
 * Профили бэкапов MoneyManager: способы, которыми люди на самом деле ведут (и не ведут) учёт.
 * Каждый профиль — описание данных, из которого собирается настоящий .mmbackup (tests/support/mmbackup-writer.ts).
 *
 * Зачем. Три реальных бэкапа (мамы, друга, владельца) дали три разных класса находок: пустая история молча
 * давала нули (D104/«Точность»), рваный учёт превращал месяцы с записями во всплеск на фоне нулей (D234),
 * ипотека регулярным платежом исчезала из долгов (D235). Значит, дело не в конкретных людях, а в том, что
 * приложение проверялось на аккуратных данных. Эти профили — попытка перебрать неаккуратность заранее.
 *
 * Все данные выдуманы. Суммы в тиынах (копейках), как в MoneyManager.
 */
import { prng, type MmCat, type MmData, type MmTag, type MmTr, type MmTx } from './mmbackup-writer';

/** Дата, относительно которой строятся все профили. */
export const FUZZ_TODAY = '2026-11-21';

const ACC = {
  kaspi: { uid: 'acc-kaspi', title: 'Kaspi Gold', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
  cash: { uid: 'acc-cash', title: 'Наличные', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
  halyk: { uid: 'acc-halyk', title: 'Halyk', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
  depo: { uid: 'acc-depo', title: 'Депозит', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
  flat: { uid: 'acc-flat', title: 'Квартира', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
  car: { uid: 'acc-car', title: 'Машина', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
  tech: { uid: 'acc-tech', title: 'Технический', currencyCode: 'KZT', ignoreInBalance: 1, isArchived: 0, isRemoved: 0 },
  arch: { uid: 'acc-arch', title: 'Старая карта', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 1, isRemoved: 0 },
  credit: { uid: 'acc-credit', title: 'Кредитная карта', currencyCode: 'KZT', ignoreInBalance: 0, isArchived: 0, isRemoved: 0 },
} as const;

const CATS: MmCat[] = [
  ['cat-food', 'Продукты', 'Expense', 'ic_food'],
  ['cat-transport', 'Транспорт', 'Expense', 'ic_bus'],
  ['cat-phone', 'Связь', 'Expense', 'ic_phone'],
  ['cat-fun', 'Развлечения', 'Expense', 'ic_fun'],
  ['cat-family', 'Семья', 'Expense', 'ic_family'],
  ['cat-rent', 'Аренда', 'Expense', 'ic_home'],
  ['cat-med', 'Лекарства', 'Expense', 'ic_med'],
  ['cat-gift', 'Подарки', 'Expense', 'ic_gift'],
  ['cat-inst', 'Рассрочка', 'Expense', 'ic_card'],
  ['cat-lent', 'Дал в долг', 'Expense', 'ic_debt'],
  ['cat-repay', 'Возвращаю долг', 'Expense', 'ic_debt'],
  ['cat-save-out', 'Накопительный счёт', 'Expense', 'ic_piggy'],
  ['cat-salary', 'Зарплата', 'Income', 'ic_salary'],
  ['cat-stipend', 'Стипендия', 'Income', 'ic_edu'],
  ['cat-pension', 'Пенсия', 'Income', 'ic_old'],
  ['cat-rent-in', 'Сдаю квартиру', 'Income', 'ic_home'],
  ['cat-lent-back', 'Возвращают долг', 'Income', 'ic_debt'],
  ['cat-borrow', 'Беру в долг', 'Income', 'ic_debt'],
  ['cat-save-in', 'Накопление', 'Income', 'ic_piggy'],
  ['cat-weird', '???', 'Expense', 'ic_q'],
  ['cat-empty', '', 'Expense', 'ic_none'],
];
const TAGS: MmTag[] = [
  ['tag-phone', 'телефон'],
  ['tag-mom', 'родные'],
  ['tag-friend', 'друг'],
];

/** Сборщик: add() — операция, move() — перевод. Идентификаторы по порядку, поэтому бэкап воспроизводим. */
class Build {
  tx: MmTx[] = [];
  tr: MmTr[] = [];
  private n = 0;
  constructor(public accounts: MmData['accounts'], public r: () => number) {}
  add(t: { type: 'Income' | 'Expense'; amount: number; date: string; account: string; category?: string; tags?: string[]; comment?: string; isRemoved?: number }): void {
    this.tx.push({ uid: `tx-${String(++this.n).padStart(4, '0')}`, comment: '', isRemoved: 0, ...t });
  }
  move(t: { fromAmount: number; toAmount?: number | null; date: string; from: string; to: string; comment?: string; isRemoved?: number }): void {
    this.tr.push({ uid: `tr-${String(++this.n).padStart(4, '0')}`, comment: '', isRemoved: 0, toAmount: t.toAmount ?? t.fromAmount, ...t });
  }
  /** Случайная сумма в тиынах по границам в тенге. */
  money(minT: number, maxT: number): number {
    return Math.round((minT + this.r() * (maxT - minT)) * 100);
  }
  data(cats: MmCat[] = CATS, tags: MmTag[] = TAGS): MmData {
    return { accounts: this.accounts, cats, tags, tx: this.tx, tr: this.tr };
  }
}

/** Полные месяцы от `from` до `to` включительно, в виде `YYYY-MM`. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  for (;;) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > to) return out;
    out.push(k);
    m === 12 ? ((y += 1), (m = 1)) : (m += 1);
  }
}
const d = (m: string, day: number) => `${m}-${String(Math.min(day, 28)).padStart(2, '0')}`;

/** Обычная жизнь в месяце: еда, транспорт, связь. Основа большинства профилей. */
function ordinaryMonth(b: Build, m: string, acc = 'acc-kaspi', scale = 1): void {
  for (let day = 2; day <= 27; day += 2 + Math.floor(b.r() * 3)) b.add({ type: 'Expense', amount: Math.round(b.money(1500, 12000) * scale), date: d(m, day), account: b.r() < 0.85 ? acc : 'acc-cash', category: 'cat-food' });
  b.add({ type: 'Expense', amount: Math.round(b.money(3000, 9000) * scale), date: d(m, 3), account: acc, category: 'cat-transport' });
  b.add({ type: 'Expense', amount: 399000, date: d(m, 7), account: acc, category: 'cat-phone' });
  if (b.r() < 0.6) b.add({ type: 'Expense', amount: Math.round(b.money(2000, 15000) * scale), date: d(m, 25), account: 'acc-cash', category: 'cat-fun' });
}

export interface Profile {
  id: string;
  /** Чем этот бэкап опасен для приложения — читается в отчёте прогона. */
  what: string;
  /** Насколько заявленные остатки расходятся с операциями, в тиынах (проверка сверки). */
  breakBalance?: number;
  /** Нет таблицы заявленных остатков — сверять не с чем. */
  noReportedBalances?: boolean;
  build: () => MmData;
}

const start = (accs: (keyof typeof ACC)[], seed: number) => new Build(accs.map((k) => ({ ...ACC[k] })), prng(seed));
const opening = (b: Build, acc: string, amountT: number, date = '2025-01-01') => b.add({ type: 'Income', amount: amountT * 100, date, account: acc, comment: 'Начальный остаток' });

export const PROFILES: Profile[] = [
  {
    id: 'dense-year',
    what: 'аккуратный учёт 12 месяцев — опора: на нём ничего не должно меняться',
    build: () => {
      const b = start(['kaspi', 'cash'], 1);
      opening(b, 'acc-kaspi', 150_000);
      for (const m of monthsBetween('2025-11', '2026-11')) {
        b.add({ type: 'Income', amount: b.money(170_000, 190_000), date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'ragged',
    what: 'вёл два месяца, забросил на девять, снова начал (бэкап друга владельца)',
    build: () => {
      const b = start(['kaspi', 'cash'], 2);
      opening(b, 'acc-kaspi', 60_000);
      for (const m of ['2025-11', '2025-12', '2026-11']) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'one-month',
    what: 'начал вести вчера: только текущий неполный месяц',
    build: () => {
      const b = start(['kaspi'], 3);
      opening(b, 'acc-kaspi', 90_000, '2026-11-14');
      for (let day = 15; day <= 20; day++) b.add({ type: 'Expense', amount: b.money(1000, 8000), date: `2026-11-${day}`, account: 'acc-kaspi', category: 'cat-food' });
      return b.data();
    },
  },
  {
    id: 'single-op',
    what: 'одна операция за всю историю',
    build: () => {
      const b = start(['cash'], 4);
      b.add({ type: 'Income', amount: 5_000_00, date: '2026-11-20', account: 'acc-cash', category: 'cat-salary' });
      return b.data();
    },
  },
  {
    id: 'income-only',
    what: 'записывает только доходы: трат нет вообще',
    build: () => {
      const b = start(['kaspi'], 5);
      for (const m of monthsBetween('2026-03', '2026-11')) b.add({ type: 'Income', amount: 200_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
      return b.data();
    },
  },
  {
    id: 'expense-only',
    what: 'записывает только траты: дохода в данных нет, счёт уходит в минус',
    build: () => {
      const b = start(['kaspi'], 6);
      for (const m of monthsBetween('2026-05', '2026-11')) ordinaryMonth(b, m);
      return b.data();
    },
  },
  {
    id: 'transfers-only',
    what: 'только переводы между своими счетами: ни дохода, ни трат',
    build: () => {
      const b = start(['kaspi', 'cash', 'depo'], 7);
      opening(b, 'acc-kaspi', 500_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.move({ fromAmount: 50_000_00, date: d(m, 10), from: 'acc-kaspi', to: 'acc-depo' });
        b.move({ fromAmount: 20_000_00, toAmount: null, date: d(m, 11), from: 'acc-kaspi', to: 'acc-cash', comment: 'Снятие' });
      }
      return b.data();
    },
  },
  {
    id: 'no-categories',
    what: 'ни одной категории: всё без разметки',
    build: () => {
      const b = start(['kaspi'], 8);
      opening(b, 'acc-kaspi', 120_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi' });
        for (let day = 3; day <= 27; day += 4) b.add({ type: 'Expense', amount: b.money(2000, 9000), date: d(m, day), account: 'acc-kaspi' });
      }
      return b.data();
    },
  },
  {
    // D257: длинный хвост — траты размазаны по десятку категорий, ни одна не главная. На такой форме
    // «Раскладка трат» сливала хвост в «остальное», и оно становилось самым большим куском диаграммы.
    id: 'long-tail',
    what: 'долгий плотный учёт: 30 своих категорий за два года, ~70 операций в месяц, ни одна не главная',
    build: () => {
      const b = start(['kaspi', 'cash'], 41);
      opening(b, 'acc-kaspi', 200_000);
      // 30 своих категорий — столько заводит человек, ведущий учёт годами; в прежних профилях их было четыре
      const own: MmCat[] = Array.from({ length: 30 }, (_, i) => [`cat-own-${i}`, `Своя ${i + 1}`, 'Expense', 'ic_other']);
      for (const m of monthsBetween('2024-11', '2026-11')) {
        b.add({ type: 'Income', amount: 300_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        // плотность как у человека, который записывает каждую покупку: около сотни операций в месяц
        own.forEach((c, i) => {
          for (let k = 0; k < 3; k++) if (b.r() < 0.8) b.add({ type: 'Expense', amount: b.money(500, 14000), date: d(m, 1 + ((i * 3 + k * 7) % 27)), account: b.r() < 0.8 ? 'acc-kaspi' : 'acc-cash', category: c[0] });
        });
      }
      return b.data([...CATS, ...own]);
    },
  },
  {
    // D257: в идущем месяце одна операция, настоящая история — в прошлом. На такой форме «Портрет»
    // показывал месяц, в котором ещё ничего не было.
    id: 'thin-current',
    what: 'в идущем месяце одна операция, история — в прошлых',
    build: () => {
      const b = start(['kaspi'], 42);
      opening(b, 'acc-kaspi', 120_000);
      for (const m of monthsBetween('2026-06', '2026-10')) {
        b.add({ type: 'Income', amount: 250_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      b.add({ type: 'Income', amount: 351_00, date: '2026-11-02', account: 'acc-kaspi', category: 'cat-salary' });
      return b.data();
    },
  },
  {
    id: 'weird-titles',
    what: 'категории «???», пустое название, эмодзи и очень длинные имена',
    build: () => {
      const b = start(['kaspi'], 9);
      const cats: MmCat[] = [
        ...CATS,
        ['cat-emoji', '🍔🍟', 'Expense', 'ic_food'],
        ['cat-long', 'Очень длинное название категории, которое человек зачем-то вписал целиком и оно никогда не кончается'.repeat(3), 'Expense', 'ic_x'],
        ['cat-dot', '.', 'Expense', 'ic_x'],
        ['cat-num', '1', 'Expense', 'ic_x'],
      ];
      opening(b, 'acc-kaspi', 100_000);
      for (const m of monthsBetween('2026-07', '2026-11')) {
        b.add({ type: 'Income', amount: 170_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        for (const c of ['cat-weird', 'cat-empty', 'cat-emoji', 'cat-long', 'cat-dot', 'cat-num']) b.add({ type: 'Expense', amount: b.money(1000, 20_000), date: d(m, 9), account: 'acc-kaspi', category: c });
        ordinaryMonth(b, m);
      }
      return b.data(cats);
    },
  },
  {
    id: 'three-years',
    what: 'три года подряд: много данных, старые месяцы не должны ломать окна',
    build: () => {
      const b = start(['kaspi', 'cash'], 10);
      opening(b, 'acc-kaspi', 200_000, '2023-11-01');
      for (const m of monthsBetween('2023-11', '2026-11')) {
        b.add({ type: 'Income', amount: b.money(150_000, 200_000), date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'millions',
    what: 'суммы в десятки миллионов: депозит, квартира, большая зарплата',
    build: () => {
      const b = start(['kaspi', 'depo', 'flat'], 11);
      opening(b, 'acc-kaspi', 4_000_000);
      opening(b, 'acc-depo', 85_000_000);
      opening(b, 'acc-flat', 42_000_000);
      for (const m of monthsBetween('2026-01', '2026-11')) {
        b.add({ type: 'Income', amount: 2_500_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Income', amount: 450_000_00, date: d(m, 1), account: 'acc-depo', category: 'cat-save-in', comment: 'Проценты' });
        ordinaryMonth(b, m, 'acc-kaspi', 6);
      }
      return b.data();
    },
  },
  {
    id: 'tiyn',
    what: 'суммы по копейкам: 1–50 тиын, округления видны сразу',
    build: () => {
      const b = start(['cash'], 12);
      b.add({ type: 'Income', amount: 137, date: '2026-09-01', account: 'acc-cash', comment: 'Начальный остаток' });
      for (const m of monthsBetween('2026-09', '2026-11')) for (let day = 1; day <= 25; day += 3) b.add({ type: 'Expense', amount: 1 + Math.floor(b.r() * 50), date: d(m, day), account: 'acc-cash', category: 'cat-food' });
      return b.data();
    },
  },
  {
    id: 'cash-only',
    what: 'один счёт, только наличные, без банка',
    build: () => {
      const b = start(['cash'], 13);
      opening(b, 'acc-cash', 80_000);
      for (const m of monthsBetween('2026-05', '2026-11')) {
        b.add({ type: 'Income', amount: 120_000_00, date: d(m, 7), account: 'acc-cash', category: 'cat-salary' });
        ordinaryMonth(b, m, 'acc-cash');
      }
      return b.data();
    },
  },
  {
    id: 'many-accounts',
    what: 'девять счётов, большинство с нулём, один технический и один архивный',
    build: () => {
      const b = start(['kaspi', 'cash', 'halyk', 'depo', 'flat', 'car', 'tech', 'arch', 'credit'], 14);
      opening(b, 'acc-kaspi', 95_000);
      opening(b, 'acc-tech', 7_777);
      opening(b, 'acc-flat', 25_000_000);
      opening(b, 'acc-car', 6_500_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 190_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'credit-card-negative',
    what: 'кредитка в минусе: счёт с отрицательным остатком',
    build: () => {
      const b = start(['kaspi', 'credit'], 15);
      opening(b, 'acc-kaspi', 40_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 150_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m, 'acc-credit');
        b.add({ type: 'Expense', amount: 60_000_00, date: d(m, 26), account: 'acc-credit', category: 'cat-fun' });
      }
      return b.data();
    },
  },
  {
    id: 'future-ops',
    what: 'операции с датами в будущем: человек записал платежи вперёд',
    build: () => {
      const b = start(['kaspi'], 16);
      opening(b, 'acc-kaspi', 100_000);
      for (const m of monthsBetween('2026-07', '2027-04')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'ancient',
    what: 'данные начинаются в 2015 году и обрываются в 2019',
    build: () => {
      const b = start(['cash'], 17);
      opening(b, 'acc-cash', 30_000, '2015-02-01');
      for (const m of monthsBetween('2015-02', '2019-06')) {
        if (b.r() < 0.4) continue;
        b.add({ type: 'Income', amount: 60_000_00, date: d(m, 5), account: 'acc-cash', category: 'cat-salary' });
        ordinaryMonth(b, m, 'acc-cash');
      }
      return b.data();
    },
  },
  {
    id: 'duplicates',
    what: 'каждая операция записана по пять раз: импорт дважды или привычка дублировать',
    build: () => {
      const b = start(['kaspi'], 18);
      opening(b, 'acc-kaspi', 100_000);
      for (const m of monthsBetween('2026-08', '2026-11')) {
        for (let k = 0; k < 5; k++) b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        for (let k = 0; k < 5; k++) b.add({ type: 'Expense', amount: 7_000_00, date: d(m, 9), account: 'acc-kaspi', category: 'cat-food' });
      }
      return b.data();
    },
  },
  {
    id: 'one-day-burst',
    what: 'сто операций одним днём: разнёс чеки за месяц разом',
    build: () => {
      const b = start(['kaspi'], 19);
      opening(b, 'acc-kaspi', 300_000);
      for (const m of monthsBetween('2026-08', '2026-11')) {
        b.add({ type: 'Income', amount: 200_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        for (let k = 0; k < 100; k++) b.add({ type: 'Expense', amount: b.money(300, 4000), date: d(m, 28), account: 'acc-kaspi', category: 'cat-food' });
      }
      return b.data();
    },
  },
  {
    id: 'lent-asymmetric',
    what: 'вернули больше, чем давал: долг возник до начала учёта (как у друга)',
    build: () => {
      const b = start(['kaspi'], 20);
      opening(b, 'acc-kaspi', 50_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 150_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Income', amount: 40_000_00, date: d(m, 12), account: 'acc-kaspi', category: 'cat-lent-back', tags: ['tag-friend'] });
        ordinaryMonth(b, m);
      }
      b.add({ type: 'Expense', amount: 10_000_00, date: '2026-07-02', account: 'acc-kaspi', category: 'cat-lent', tags: ['tag-friend'] });
      return b.data();
    },
  },
  {
    id: 'borrow-never-repay',
    what: 'берёт в долг каждый месяц и не возвращает',
    build: () => {
      const b = start(['kaspi', 'cash'], 21);
      for (const m of monthsBetween('2026-05', '2026-11')) {
        b.add({ type: 'Income', amount: 80_000_00, date: d(m, 3), account: 'acc-cash', category: 'cat-borrow', comment: 'Занял' });
        b.add({ type: 'Income', amount: 90_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'installments',
    what: 'три рассрочки подряд с тегами: приложение должно их найти само',
    build: () => {
      const b = start(['kaspi'], 22);
      opening(b, 'acc-kaspi', 150_000);
      for (const m of monthsBetween('2026-02', '2026-11')) {
        b.add({ type: 'Income', amount: 220_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Expense', amount: 30_285_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-inst', tags: ['tag-phone'], comment: 'Рассрочка телефон' });
        b.add({ type: 'Expense', amount: 15_000_00, date: d(m, 15), account: 'acc-kaspi', category: 'cat-inst', tags: ['tag-mom'], comment: 'Рассрочка за родных' });
        b.add({ type: 'Expense', amount: 70_000_00, date: d(m, 20), account: 'acc-kaspi', category: 'cat-inst', comment: 'Ипотека' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'job-loss',
    what: 'доход прекратился четыре месяца назад, траты остались',
    build: () => {
      const b = start(['kaspi', 'depo'], 23);
      opening(b, 'acc-kaspi', 120_000);
      opening(b, 'acc-depo', 900_000);
      for (const m of monthsBetween('2025-12', '2026-11')) {
        if (m <= '2026-07') b.add({ type: 'Income', amount: 210_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
        if (m > '2026-07') b.move({ fromAmount: 120_000_00, date: d(m, 2), from: 'acc-depo', to: 'acc-kaspi', comment: 'Снял с депозита' });
      }
      return b.data();
    },
  },
  {
    id: 'new-job',
    what: 'первая зарплата пришла в этом месяце, до этого только стипендия',
    build: () => {
      const b = start(['kaspi'], 24);
      opening(b, 'acc-kaspi', 15_000);
      for (const m of monthsBetween('2026-03', '2026-11')) {
        b.add({ type: 'Income', amount: 38_000_00, date: d(m, 10), account: 'acc-kaspi', category: 'cat-stipend' });
        ordinaryMonth(b, m, 'acc-kaspi', 0.4);
      }
      b.add({ type: 'Income', amount: 260_000_00, date: '2026-11-05', account: 'acc-kaspi', category: 'cat-salary' });
      return b.data();
    },
  },
  {
    id: 'pension-rent',
    what: 'пенсия и сдача квартиры: дохода от работы нет совсем',
    build: () => {
      const b = start(['kaspi', 'cash', 'flat'], 25);
      opening(b, 'acc-kaspi', 70_000);
      opening(b, 'acc-flat', 18_000_000);
      for (const m of monthsBetween('2025-12', '2026-11')) {
        b.add({ type: 'Income', amount: 85_000_00, date: d(m, 10), account: 'acc-kaspi', category: 'cat-pension' });
        b.add({ type: 'Income', amount: 150_000_00, date: d(m, 1), account: 'acc-cash', category: 'cat-rent-in' });
        b.add({ type: 'Expense', amount: 25_000_00, date: d(m, 12), account: 'acc-kaspi', category: 'cat-med' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'seasonal',
    what: 'декабрь втрое дороже остальных месяцев: подарки и праздники',
    build: () => {
      const b = start(['kaspi'], 26);
      opening(b, 'acc-kaspi', 100_000);
      for (const m of monthsBetween('2025-11', '2026-11')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m, 'acc-kaspi', m.endsWith('-12') ? 3 : 1);
        if (m.endsWith('-12')) b.add({ type: 'Expense', amount: 150_000_00, date: d(m, 20), account: 'acc-kaspi', category: 'cat-gift' });
      }
      return b.data();
    },
  },
  {
    id: 'weekend-only',
    what: 'записывает только по выходным: внутри месяцев дыры',
    build: () => {
      const b = start(['kaspi'], 27);
      opening(b, 'acc-kaspi', 90_000);
      for (const m of monthsBetween('2026-04', '2026-11')) {
        b.add({ type: 'Income', amount: 170_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        for (const day of [6, 7, 13, 14, 20, 21, 27, 28]) b.add({ type: 'Expense', amount: b.money(3000, 25_000), date: d(m, day), account: 'acc-kaspi', category: 'cat-food' });
      }
      return b.data();
    },
  },
  {
    id: 'all-removed',
    what: 'все операции помечены удалёнными: данные есть, а считать нечего',
    build: () => {
      const b = start(['kaspi'], 28);
      for (const m of monthsBetween('2026-07', '2026-11')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary', isRemoved: 1 });
        b.add({ type: 'Expense', amount: 50_000_00, date: d(m, 9), account: 'acc-kaspi', category: 'cat-food', isRemoved: 1 });
      }
      return b.data();
    },
  },
  {
    id: 'zero-balances',
    what: 'счета есть, на всех ноль: завёл приложение и бросил',
    build: () => {
      const b = start(['kaspi', 'cash', 'halyk'], 29);
      return b.data();
    },
  },
  {
    // D259: на руках мало, но не ноль — полтора процента от всех денег. Именно на этой форме подпись
    // маленького сегмента в «Всего на счетах» вылезала за край и перекрывалась соседней.
    id: 'savings-almost-all',
    what: 'почти всё в копилке, на руках полтора процента — но не ноль',
    build: () => {
      const b = start(['kaspi', 'depo'], 51);
      opening(b, 'acc-kaspi', 13_000);
      opening(b, 'acc-depo', 849_000);
      for (const m of monthsBetween('2026-03', '2026-11')) {
        b.add({ type: 'Income', amount: 150_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
        b.move({ fromAmount: 60_000_00, date: d(m, 25), from: 'acc-kaspi', to: 'acc-depo', comment: 'В копилку' });
      }
      return b.data();
    },
  },
  {
    id: 'savings-heavy',
    what: 'почти всё на депозите, на руках мелочь',
    build: () => {
      const b = start(['kaspi', 'depo'], 30);
      opening(b, 'acc-kaspi', 12_000);
      opening(b, 'acc-depo', 7_500_000);
      for (const m of monthsBetween('2026-02', '2026-11')) {
        b.add({ type: 'Income', amount: 160_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Expense', amount: 100_000_00, date: d(m, 6), account: 'acc-kaspi', category: 'cat-save-out', comment: 'На депозит' });
        b.move({ fromAmount: 100_000_00, date: d(m, 6), from: 'acc-kaspi', to: 'acc-depo' });
        ordinaryMonth(b, m, 'acc-kaspi', 0.3);
      }
      return b.data();
    },
  },
  {
    id: 'one-category',
    what: 'всё в одной категории «Продукты», включая аренду и зарплату',
    build: () => {
      const b = start(['kaspi'], 31);
      opening(b, 'acc-kaspi', 100_000);
      for (const m of monthsBetween('2026-05', '2026-11')) {
        b.add({ type: 'Income', amount: 200_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Expense', amount: 90_000_00, date: d(m, 1), account: 'acc-kaspi', category: 'cat-food', comment: 'Аренда' });
        for (let day = 3; day <= 27; day += 3) b.add({ type: 'Expense', amount: b.money(2000, 9000), date: d(m, day), account: 'acc-kaspi', category: 'cat-food' });
      }
      return b.data();
    },
  },
  {
    id: 'spend-over-income',
    what: 'тратит больше, чем зарабатывает, каждый месяц',
    build: () => {
      const b = start(['kaspi', 'cash'], 32);
      opening(b, 'acc-kaspi', 600_000);
      for (const m of monthsBetween('2026-03', '2026-11')) {
        b.add({ type: 'Income', amount: 150_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Expense', amount: 120_000_00, date: d(m, 1), account: 'acc-kaspi', category: 'cat-rent' });
        ordinaryMonth(b, m, 'acc-kaspi', 2);
      }
      return b.data();
    },
  },
  {
    id: 'property-only',
    what: 'весь «капитал» — квартира и машина, денег почти нет',
    build: () => {
      const b = start(['cash', 'flat', 'car'], 33);
      opening(b, 'acc-cash', 25_000);
      opening(b, 'acc-flat', 32_000_000);
      opening(b, 'acc-car', 8_000_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 130_000_00, date: d(m, 5), account: 'acc-cash', category: 'cat-salary' });
        ordinaryMonth(b, m, 'acc-cash');
      }
      return b.data();
    },
  },
  {
    id: 'balances-off',
    what: 'заявленные остатки расходятся с операциями на 1 ₸ — сверка должна падать',
    breakBalance: 100,
    build: () => {
      const b = start(['kaspi', 'cash'], 34);
      opening(b, 'acc-kaspi', 120_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'balances-off-huge',
    what: 'остатки расходятся на миллион: человек правил балансы руками',
    breakBalance: 100_000_000,
    build: () => {
      const b = start(['kaspi', 'cash'], 35);
      opening(b, 'acc-kaspi', 120_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'no-reported-balances',
    what: 'в бэкапе нет заявленных остатков: сверять не с чем',
    noReportedBalances: true,
    build: () => {
      const b = start(['kaspi'], 36);
      opening(b, 'acc-kaspi', 120_000);
      for (const m of monthsBetween('2026-06', '2026-11')) {
        b.add({ type: 'Income', amount: 180_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'income-shrinking',
    what: 'доход падает каждый месяц: с 300 тысяч до 90',
    build: () => {
      const b = start(['kaspi'], 37);
      opening(b, 'acc-kaspi', 200_000);
      const ms = monthsBetween('2025-12', '2026-11');
      ms.forEach((m, i) => {
        b.add({ type: 'Income', amount: Math.round((300_000 - i * 19_000) * 100), date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      });
      return b.data();
    },
  },
  {
    id: 'irregular-income',
    what: 'доход в случайные дни случайными суммами: фриланс',
    build: () => {
      const b = start(['kaspi'], 38);
      opening(b, 'acc-kaspi', 80_000);
      for (const m of monthsBetween('2026-02', '2026-11')) {
        const times = 1 + Math.floor(b.r() * 4);
        for (let k = 0; k < times; k++) b.add({ type: 'Income', amount: b.money(20_000, 180_000), date: d(m, 2 + Math.floor(b.r() * 25)), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'family-provider',
    what: 'половина трат — на родных, с тегом «родные»',
    build: () => {
      const b = start(['kaspi', 'cash'], 39);
      opening(b, 'acc-kaspi', 100_000);
      for (const m of monthsBetween('2026-03', '2026-11')) {
        b.add({ type: 'Income', amount: 230_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        b.add({ type: 'Expense', amount: 80_000_00, date: d(m, 6), account: 'acc-kaspi', category: 'cat-family', tags: ['tag-mom'] });
        b.add({ type: 'Expense', amount: 30_000_00, date: d(m, 16), account: 'acc-kaspi', category: 'cat-family', tags: ['tag-mom'] });
        ordinaryMonth(b, m);
      }
      return b.data();
    },
  },
  {
    id: 'rare-big',
    what: 'редкие крупные траты: ремонт, лечение, свадьба — раз в несколько месяцев',
    build: () => {
      const b = start(['kaspi'], 40);
      opening(b, 'acc-kaspi', 1_500_000);
      for (const m of monthsBetween('2026-01', '2026-11')) {
        b.add({ type: 'Income', amount: 250_000_00, date: d(m, 5), account: 'acc-kaspi', category: 'cat-salary' });
        ordinaryMonth(b, m);
      }
      b.add({ type: 'Expense', amount: 700_000_00, date: '2026-04-11', account: 'acc-kaspi', category: 'cat-gift', comment: 'Свадьба' });
      b.add({ type: 'Expense', amount: 450_000_00, date: '2026-08-03', account: 'acc-kaspi', category: 'cat-med', comment: 'Лечение' });
      return b.data();
    },
  },
];
