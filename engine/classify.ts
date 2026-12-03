/**
 * Классификация операций: каждая операция получает ровно один класс.
 * Правила — редактируемая таблица «категория → класс» с уточнениями по тегам и комментарию.
 */
import { add, ZERO, type Money } from './money';
import type { IsoDate } from './date';
import type { Category, ImportedData, Operation } from './types';
import { categoryName } from './import/mmbackup';

export const INCOME_CLASSES = ['I_work', 'I_benefit', 'I_stipend', 'I_gift', 'I_interest', 'I_cashback', 'I_other'] as const;
export const EXPENSE_CLASSES = ['E_base', 'E_fun', 'E_family', 'E_health', 'E_edu', 'E_installment_own', 'E_installment_family', 'E_other'] as const;
export const FINANCING_CLASSES = ['F_lent', 'F_lent_back', 'F_borrowed', 'F_borrowed_back'] as const;
export const TECH_CLASSES = ['T_transfer', 'T_savings_out', 'T_savings_in', 'T_correction'] as const;

/** Категории, которые приложение не узнало (D104): свой тип «Не проверено», в прогнозе — по среднему, не как регулярные. */
export const UNCHECKED_CLASS_ID = 'U_E_check' as OpClass;

export type IncomeClass = (typeof INCOME_CLASSES)[number];
export type ExpenseClass = (typeof EXPENSE_CLASSES)[number];
export type BuiltinClass = IncomeClass | ExpenseClass | (typeof FINANCING_CLASSES)[number] | (typeof TECH_CLASSES)[number] | 'UNCLASSIFIED';
/** Свои классы пользователя: U_E_… — расход, U_I_… — доход (engine/classes.ts). */
export type CustomClassId = `U_E_${string}` | `U_I_${string}`;
export type OpClass = BuiltinClass | CustomClassId;

export const ALL_CLASSES: readonly BuiltinClass[] = [...INCOME_CLASSES, ...EXPENSE_CLASSES, ...FINANCING_CLASSES, ...TECH_CLASSES, 'UNCLASSIFIED'];

export const CLASS_LABELS: Record<BuiltinClass, string> = {
  I_work: 'Доход: работа',
  I_benefit: 'Доход: пособие',
  I_stipend: 'Доход: стипендия',
  I_gift: 'Доход: подарок',
  I_interest: 'Доход: проценты',
  I_cashback: 'Доход: кэшбэк, бонусы',
  I_other: 'Доход: прочее',
  E_base: 'Расход: базовый',
  E_fun: 'Расход: развлечения',
  E_family: 'Расход: семья',
  E_health: 'Расход: здоровье',
  E_edu: 'Расход: учёба',
  E_installment_own: 'Расход: своя рассрочка',
  E_installment_family: 'Расход: семейная рассрочка',
  E_other: 'Расход: прочее',
  F_lent: 'Выдал в долг',
  F_lent_back: 'Мне вернули долг',
  F_borrowed: 'Взял в долг',
  F_borrowed_back: 'Вернул долг',
  T_transfer: 'Перевод между счетами',
  T_savings_out: 'Перевод на сбережения вне приложения',
  T_savings_in: 'Возврат со сбережений вне приложения',
  T_correction: 'Корректировка / начальный остаток',
  UNCLASSIFIED: 'Не размечено',
};

export type ClassGroup = 'income' | 'expense' | 'financing' | 'technical' | 'unclassified';

export function classGroup(c: OpClass): ClassGroup {
  if (c === 'UNCLASSIFIED') return 'unclassified';
  if (c.startsWith('I_') || c.startsWith('U_I_')) return 'income';
  if (c.startsWith('E_') || c.startsWith('U_E_')) return 'expense';
  if (c.startsWith('F_')) return 'financing';
  return 'technical';
}

const ALLOWED: Record<Operation['kind'], ReadonlySet<OpClass>> = {
  income: new Set<OpClass>([...INCOME_CLASSES, 'F_lent_back', 'F_borrowed', 'T_savings_in', 'T_correction']),
  expense: new Set<OpClass>([...EXPENSE_CLASSES, 'F_lent', 'F_borrowed_back', 'T_savings_out', 'T_correction']),
  transfer: new Set<OpClass>(['T_transfer']),
};

/** Может ли операция такого вида получить такой класс (доходный класс у расхода — нет). */
export function isAllowedClass(kind: Operation['kind'], c: OpClass): boolean {
  if (c.startsWith('U_E_')) return kind === 'expense';
  if (c.startsWith('U_I_')) return kind === 'income';
  return ALLOWED[kind].has(c);
}

export interface Refinement {
  /** Любой из тегов (по названию, без учёта регистра). */
  tags?: string[];
  /** Группа тегов из настроек. */
  tagGroup?: 'family';
  /** Подстрока комментария, без учёта регистра. */
  commentContains?: string;
  class: OpClass;
}

export interface CategoryRule {
  categoryId?: string;
  categoryTitle?: string;
  opKind?: 'income' | 'expense';
  class: OpClass;
  refine?: Refinement[];
  /** Поставлено автоматически по названию категории при импорте (D96) — человек может поправить. */
  auto?: true;
}

export interface ClassificationSettings {
  rules: CategoryRule[];
  /** Теги, которые делают рассрочку «семейной». */
  familyTags: string[];
  /**
   * Ответ человека про траты без категории (D237): `correction` — это правки баланса, в траты не идут
   * (так было всегда); `spending` — обычные траты, идут в «Нужно проверить». Не задано — вопрос ещё не задавали.
   */
  uncategorized?: 'correction' | 'spending';
  /**
   * Ответ по отдельной операции без категории (D256), ключ — id операции. Один ответ на все такие операции
   * неверен: у владельца их 27 на 244 523 ₸, и среди них и правки по 1 ₸, и записи по 10 000 ₸ — одной
   * кнопкой на всю пачку честно ответить нельзя. Этот ответ сильнее общего `uncategorized`.
   */
  uncategorizedBy?: Record<string, 'correction' | 'spending'>;
}

/**
 * Правила по умолчанию — из инструкции §3.2 (D13): частые русские названия категорий. На них держится
 * автопоиск рассрочек и переводов в накопления у нового пользователя. Заменить общими шаблонами — в переделке (D95).
 */
export const DEFAULT_CLASSIFICATION: ClassificationSettings = {
  familyTags: [],
  rules: [
    { categoryTitle: 'Накопительный счёт', opKind: 'expense', class: 'T_savings_out' },
    { categoryTitle: 'Накопление', opKind: 'income', class: 'T_savings_in' },
    { categoryTitle: 'Долг', class: 'F_lent' },
    { categoryTitle: 'Возвращают долг', class: 'F_lent_back' },
    { categoryTitle: 'Беру в долг', class: 'F_borrowed' },
    { categoryTitle: 'Возвращаю долг', class: 'F_borrowed_back' },
    { categoryTitle: 'Бонус', class: 'I_cashback' },
    { categoryTitle: 'Размен', class: 'T_correction' },
    { categoryTitle: 'Рассрочка', class: 'E_installment_own', refine: [{ tagGroup: 'family', class: 'E_installment_family' }] },
  ],
};

const norm = (s: string) => s.trim().toLowerCase().replace(/ё/g, 'е');

/**
 * Подсказка класса по названию категории (D72): частые слова, а не названия категорий одного человека.
 * Только подсказка — класс назначает пользователь. Порядок важен: первое совпадение.
 */
const HINTS: { kind: 'income' | 'expense'; re: RegExp; cls: OpClass }[] = [
  { kind: 'expense', re: /дал в долг|одолжил|выдал/, cls: 'F_lent' },
  { kind: 'expense', re: /вернул долг|возвращаю долг|отдал долг|погасил долг/, cls: 'F_borrowed_back' },
  { kind: 'income', re: /вернули долг|возвращают долг|вернул(и)? мне/, cls: 'F_lent_back' },
  { kind: 'income', re: /занял|беру в долг|взял в долг|займ/, cls: 'F_borrowed' },
  { kind: 'expense', re: /накоп|сбереж|копилк|депозит|вклад|отложил/, cls: 'T_savings_out' },
  { kind: 'income', re: /накоп|сбереж|копилк|депозит|вклад/, cls: 'T_savings_in' },
  { kind: 'expense', re: /рассроч|кредит|ипотек|0-0-/, cls: 'E_installment_own' },
  { kind: 'income', re: /зарплат|аванс|оклад|подработ|премия|\bsalary|\bwage|\bpaycheck|\bpayroll|жалақы|айлық|еңбекақы/, cls: 'I_work' },
  { kind: 'income', re: /стипенд|\bscholarship|\bstipend|шәкіртақы/, cls: 'I_stipend' },
  { kind: 'income', re: /кэшб|кешб|cashback|бонус|\bbonus|қайтарым/, cls: 'I_cashback' },
  { kind: 'income', re: /процент|вознагражд|\binterest|\bdividend|дивиденд|пайыз/, cls: 'I_interest' },
  { kind: 'income', re: /пособи|пенси|\bpension|\bbenefit|жәрдемақы|зейнетақы/, cls: 'I_benefit' },
  { kind: 'income', re: /подар|\bgift|\ballowance|карманн|сыйлық/, cls: 'I_gift' },
  { kind: 'expense', re: /размен|корректир|поправк/, cls: 'T_correction' },
  { kind: 'income', re: /размен|корректир|поправк/, cls: 'T_correction' },
  { kind: 'expense', re: /продукт|супермаркет|аренд|квартплат|коммунал|связь|интернет|мобильн|проезд|транспорт|гигиен|бытов|^дом$|для дома|^еда$|питани|такси|бензин|топлив|заправк|\bfood|\bgrocer|\btransport|\bhousehold|\brent\b|\butilit|\binternet|\bphone|\btaxi|\bfuel|азық|көлік|жол ақы|пәтер|коммуналдық|байланыс|тұрмыс/, cls: 'E_base' },
  { kind: 'expense', re: /аптек|лекарств|врач|медиц|здоров|стоматол|клиник|\bhealth|\bmedic|\bpharmac|\bdoctor|\bdental|денсаулық|дәрі|дәрігер|емхана|тіс/, cls: 'E_health' },
  { kind: 'expense', re: /курс|учеб|образован|репетит|книг|\beducat|\bschool|\btuition|\bcourse|\bbook|білім|оқу|кітап|мектеп/, cls: 'E_edu' },
  { kind: 'expense', re: /кафе|ресторан|кино|развлеч|игр|доставк|досуг|еда вне дома|сладк|красот|парикмах|барбер|\bsocial|\bentertain|\bculture|\brestaurant|\bcafe|\bgame|\bbeauty|\bhobby|ойын|көңіл|мейрамхана|сұлулық/, cls: 'E_fun' },
  { kind: 'expense', re: /одежд|обув|подписк|налог|штраф|страхов|животн|питомц|\bapparel|\bcloth|\bsubscription|\btax\b|\bfine\b|\binsurance|\bpets?\b|\bgift|киім|салық|айыппұл|сақтандыру|сыйлық/, cls: 'E_other' },
  { kind: 'expense', re: /семь|родител|мам|пап|дети|ребен|ребён|детск|садик|\bfamily|\bchild|\bkids|\bparents?\b|отбасы|бала|ата-ана/, cls: 'E_family' },
];

export function suggestClassForCategory(label: string, kind: 'income' | 'expense'): OpClass | null {
  const t = norm(label);
  if (!t) return null;
  return HINTS.find((x) => x.kind === kind && x.re.test(t))?.cls ?? null;
}

export interface ClassifiedOp {
  op: Operation;
  cls: OpClass;
  /** Человекочитаемое объяснение, откуда класс. */
  reason: string;
  ruleIndex: number | null;
}

export interface UnclassifiedGroup {
  categoryId: string | null;
  label: string;
  opKind: 'income' | 'expense';
  count: number;
  total: Money;
  reason: 'no_rule' | 'conflict';
}

export interface ClassificationReport {
  ops: ClassifiedOp[];
  complete: boolean;
  unclassified: UnclassifiedGroup[];
  /** Только классы, которые встретились, плюс все встроенные (с нулями). */
  byClass: Record<OpClass, { count: number; total: Money }>;
}

interface Ctx {
  categories: Map<string, Category>;
  tagNames: Map<string, string>;
  settings: ClassificationSettings;
}

function findRule(op: Operation & { kind: 'income' | 'expense' }, cat: Category, s: ClassificationSettings): number {
  const kindOk = (r: CategoryRule) => !r.opKind || r.opKind === op.kind;
  const byId = s.rules.findIndex((r) => r.categoryId === cat.id && kindOk(r));
  if (byId >= 0) return byId;
  const t = norm(cat.title);
  if (!t) return -1;
  return s.rules.findIndex((r) => !r.categoryId && r.categoryTitle !== undefined && norm(r.categoryTitle) === t && kindOk(r));
}

function refinementMatches(ref: Refinement, op: Operation & { kind: 'income' | 'expense' }, ctx: Ctx): boolean {
  const opTags = op.tagIds.map((id) => norm(ctx.tagNames.get(id) ?? ''));
  if (ref.tags && !ref.tags.some((t) => opTags.includes(norm(t)))) return false;
  if (ref.tagGroup === 'family' && !ctx.settings.familyTags.some((t) => opTags.includes(norm(t)))) return false;
  if (ref.commentContains !== undefined && !norm(op.comment).includes(norm(ref.commentContains))) return false;
  return ref.tags !== undefined || ref.tagGroup !== undefined || ref.commentContains !== undefined;
}

/**
 * Комментарии, по которым видно именно правку баланса, а не обычную трату: по ним операция без категории
 * остаётся корректировкой, что бы человек ни ответил про остальные (D237).
 */
export const CORRECTION_COMMENT_RE = /размен|корректир|поправк|начальн|нач\.?\s*остат|остаток на|тех\.?\s*остат|сверк|пересчёт|пересчет/i;

/** Операция без категории, которая по комментарию не похожа на правку баланса, — кандидат в обычные траты (D237). */
export function isUncategorizedSpending(op: Operation): boolean {
  return op.kind !== 'transfer' && op.categoryId === null && !CORRECTION_COMMENT_RE.test(op.comment);
}

function classifyOne(op: Operation, ctx: Ctx): ClassifiedOp {
  if (op.kind === 'transfer') return { op, cls: 'T_transfer', reason: 'перевод между своими счетами', ruleIndex: null };
  if (op.categoryId === null) {
    // D237: раньше любая операция без категории считалась корректировкой баланса и выпадала из всех чисел.
    // Это верно для одной-двух правок с понятным комментарием и неверно для человека, который просто не
    // пользуется категориями: у него все траты превращались в «корректировки», и приложение показывало ноль.
    if (!isUncategorizedSpending(op)) return { op, cls: 'T_correction', reason: 'без категории, по комментарию — правка баланса', ruleIndex: null };
    const one = ctx.settings.uncategorizedBy?.[op.id];
    if (one === 'spending') return { op, cls: UNCHECKED_CLASS_ID, reason: 'без категории, по ответу человека об этой операции — обычная трата', ruleIndex: null };
    if (one === 'correction') return { op, cls: 'T_correction', reason: 'без категории, по ответу человека об этой операции — правка баланса', ruleIndex: null };
    if (ctx.settings.uncategorized === 'spending') return { op, cls: UNCHECKED_CLASS_ID, reason: 'без категории, по ответу человека — обычная трата', ruleIndex: null };
    return { op, cls: 'T_correction', reason: 'без категории — пока считается правкой баланса, приложение спросит', ruleIndex: null };
  }
  const cat = ctx.categories.get(op.categoryId);
  if (!cat) return { op, cls: 'UNCLASSIFIED', reason: 'категория не найдена', ruleIndex: null };
  const ri = findRule(op, cat, ctx.settings);
  if (ri < 0) return { op, cls: 'UNCLASSIFIED', reason: `нет правила для категории «${cat.label}»`, ruleIndex: null };
  const rule = ctx.settings.rules[ri]!;
  let cls = rule.class;
  let reason = `правило: «${cat.label}» → ${cls}`;
  for (const ref of rule.refine ?? []) {
    if (refinementMatches(ref, op, ctx)) {
      cls = ref.class;
      reason += `, уточнено → ${cls}`;
      break;
    }
  }
  if (!isAllowedClass(op.kind, cls)) {
    return { op, cls: 'UNCLASSIFIED', reason: `конфликт правила: класс ${cls} недопустим для ${op.kind === 'income' ? 'дохода' : 'расхода'}`, ruleIndex: ri };
  }
  return { op, cls, reason, ruleIndex: ri };
}

const opAbs = (op: Operation): Money => (op.kind === 'transfer' ? op.fromAmount : op.amount);

export function classifyAll(data: Pick<ImportedData, 'operations' | 'categories' | 'tags'>, settings: ClassificationSettings): ClassificationReport {
  const ctx: Ctx = {
    categories: new Map(data.categories.map((c) => [c.id, c])),
    tagNames: new Map(data.tags.map((t) => [t.id, t.name])),
    settings,
  };
  const ops = data.operations.map((op) => classifyOne(op, ctx));
  const byClass = Object.fromEntries(ALL_CLASSES.map((c) => [c, { count: 0, total: ZERO }])) as ClassificationReport['byClass'];
  const groups = new Map<string, UnclassifiedGroup>();
  for (const c of ops) {
    const b = (byClass[c.cls] ??= { count: 0, total: ZERO });
    b.count++;
    b.total = add(b.total, opAbs(c.op));
    if (c.cls === 'UNCLASSIFIED' && c.op.kind !== 'transfer') {
      const key = `${c.op.categoryId}|${c.op.kind}`;
      let g = groups.get(key);
      if (!g) {
        const cat = c.op.categoryId ? ctx.categories.get(c.op.categoryId) : undefined;
        g = {
          categoryId: c.op.categoryId,
          label: cat ? categoryName(cat) : '(нет категории)',
          opKind: c.op.kind,
          count: 0,
          total: ZERO,
          reason: c.reason.startsWith('конфликт') ? 'conflict' : 'no_rule',
        };
        groups.set(key, g);
      }
      g.count++;
      g.total = add(g.total, c.op.amount);
    }
  }
  const unclassified = [...groups.values()].sort((a, b) => b.total - a.total || (a.label < b.label ? -1 : 1));
  return { ops, complete: unclassified.length === 0, unclassified, byClass };
}

/**
 * Разметка категории из UI: заменяет правило для этой категории (по uid) или добавляет новое.
 * Возвращает новые настройки, исходные не меняются.
 */
export function setCategoryClass(settings: ClassificationSettings, category: Category, cls: OpClass, opKind?: 'income' | 'expense'): ClassificationSettings {
  const rules = settings.rules.filter((r) => !(r.categoryId === category.id && (r.opKind ?? null) === (opKind ?? null)));
  rules.push({ categoryId: category.id, categoryTitle: category.label, class: cls, ...(opKind ? { opKind } : {}) });
  return { ...settings, rules };
}

export type ValidationResult<T> = { ok: true; value: T; errors: [] } | { ok: false; errors: string[] };

/** Проверка правил, введённых вручную (JSON в настройках). */
export function validateClassification(raw: unknown, knownCustom: readonly string[] = []): ValidationResult<ClassificationSettings> {
  const known = (c: unknown) => typeof c === 'string' && (ALL_CLASSES.includes(c as BuiltinClass) || knownCustom.includes(c));
  const errors: string[] = [];
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(raw)) return { ok: false, errors: ['Ожидается объект { rules: [...], familyTags: [...] }'] };
  if (!Array.isArray(raw.familyTags) || raw.familyTags.some((t) => typeof t !== 'string')) errors.push('familyTags должен быть списком строк');
  if (!Array.isArray(raw.rules)) {
    errors.push('rules должен быть списком');
  } else {
    raw.rules.forEach((r, i) => {
      const n = `Правило ${i + 1}`;
      if (!isObj(r)) return errors.push(`${n}: ожидается объект`);
      if (!known(r.class)) errors.push(`${n}: неизвестный класс «${String(r.class)}»`);
      if (typeof r.categoryId !== 'string' && typeof r.categoryTitle !== 'string') errors.push(`${n}: нужна категория (categoryId или categoryTitle)`);
      if (r.opKind !== undefined && r.opKind !== 'income' && r.opKind !== 'expense') errors.push(`${n}: opKind — income или expense`);
      if (r.refine !== undefined) {
        if (!Array.isArray(r.refine)) errors.push(`${n}: refine должен быть списком`);
        else
          r.refine.forEach((f, j) => {
            if (!isObj(f) || !known(f.class)) errors.push(`${n}, уточнение ${j + 1}: неизвестный класс`);
            else if (f.tags === undefined && f.tagGroup === undefined && f.commentContains === undefined) errors.push(`${n}, уточнение ${j + 1}: нужно условие (tags, tagGroup или commentContains)`);
          });
      }
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: raw as unknown as ClassificationSettings, errors: [] };
}

// ───────────── траты без категории: спросить, а не решать за человека (D237) ─────────────

/** Сколько операций без категории нужно, чтобы это перестало быть похоже на разовую правку баланса. */
export const UNCATEGORIZED_ASK_MIN = 3;

export interface UncategorizedFact {
  /** Сколько трат без категории (и не похожих по комментарию на правку баланса). */
  count: number;
  total: Money;
  /** Доля в числе всех трат, 0–1: по ней видно, привычка это или случай. */
  share: number;
  /** Самая поздняя из них. */
  last: IsoDate;
  /** Как они считаются сейчас. */
  answer: 'correction' | 'spending' | null;
  /** Сколько из них ещё без ответа — общего или по самой операции (D256). */
  unanswered: number;
}

/**
 * Траты без категории — по ним приложение раньше молча решало, что это правки баланса (см. `classifyOne`).
 * Возвращает `null`, когда таких трат слишком мало, чтобы о чём-то спрашивать.
 */
export function uncategorizedFact(data: Pick<ImportedData, 'operations'>, settings: ClassificationSettings, today: IsoDate): UncategorizedFact | null {
  let count = 0;
  let total: Money = ZERO;
  let last = '';
  let expenses = 0;
  for (const op of data.operations) {
    if (op.kind !== 'expense' || op.date > today) continue;
    expenses++;
    if (!isUncategorizedSpending(op)) continue;
    count++;
    total = add(total, op.amount);
    if (op.date > last) last = op.date;
  }
  if (count < UNCATEGORIZED_ASK_MIN) return null;
  const open = unanswered(data, settings, today);
  return { count, total, share: expenses ? count / expenses : 0, last: last as IsoDate, answer: settings.uncategorized ?? null, unanswered: open };
}

/** Сколько операций без категории ещё без ответа — с учётом и общего ответа, и ответов по отдельным операциям. */
function unanswered(data: Pick<ImportedData, 'operations'>, settings: ClassificationSettings, today: IsoDate): number {
  if (settings.uncategorized) return 0;
  let n = 0;
  for (const op of data.operations) {
    if (op.kind !== 'expense' || op.date > today || !isUncategorizedSpending(op)) continue;
    if (!settings.uncategorizedBy?.[op.id]) n++;
  }
  return n;
}
