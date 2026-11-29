/**
 * Запись бэкапа MoneyManager (.mmbackup) из описания данных. Используется генератором фикстур
 * (scripts/make-fixtures.ts) и генератором бэкапов для прогонов (scripts/fuzz-backups.ts):
 * настоящий SQLite через bun:sqlite — так движок проверяется против независимой реализации,
 * а не против собственного кода чтения.
 *
 * Реальные данные человека сюда не попадают никогда: всё строится из профилей в коде.
 */
// @ts-nocheck — служебный модуль для Bun, типы bun:sqlite в проекте не подключены
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { concat, writeZip } from './zip-writer';

export interface MmAccount { uid: string; title: string; currencyCode: string; ignoreInBalance: number; isArchived: number; isRemoved: number }
export interface MmTx { uid: string; type: 'Income' | 'Expense'; amount: number; date: string; comment: string; isRemoved: number; account: string; category?: string; tags?: string[] }
export interface MmTr { uid: string; fromAmount: number; toAmount: number | null; date: string; comment: string; isRemoved: number; from: string; to: string }
/** [uid, название, тип, иконка] — как в таблице `category`; пустое название встречается у реальных людей. */
export type MmCat = [string, string, 'Income' | 'Expense', string];
export type MmTag = [string, string];
export interface MmData { accounts: MmAccount[]; cats: MmCat[]; tags: MmTag[]; tx: MmTx[]; tr: MmTr[] }

/** Детерминированный ПСЧ: один и тот же seed — один и тот же бэкап, иначе находки не воспроизводятся. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function freshDb(path: string): Database {
  if (existsSync(path)) rmSync(path);
  return new Database(path, { create: true });
}

/**
 * Пишет базу MoneyManager и возвращает эталонные остатки счетов, посчитанные средствами SQL.
 * `breakBalance` — на сколько тиынов разойдётся заявленный остаток первого счёта (проверка сверки).
 */
export function writeMoneyManagerDb(path: string, data: MmData, breakBalance: number | boolean = 0, opts: { noReportedBalances?: boolean; removedCats?: string[] } = {}): Record<string, number> {
  const off = breakBalance === true ? 1 : breakBalance === false ? 0 : breakBalance;
  const removed = new Set(opts.removedCats ?? ['cat-old']);
  const db = freshDb(path);
  db.run(`CREATE TABLE account (uid TEXT PRIMARY KEY, title TEXT, currencyCode TEXT, ignoreInBalance INTEGER, isArchived INTEGER, isRemoved INTEGER, color INTEGER)`);
  db.run(`CREATE TABLE account_balance (uid TEXT PRIMARY KEY, value INTEGER)`);
  db.run(`CREATE TABLE category (uid TEXT PRIMARY KEY, title TEXT, type TEXT, icon TEXT, isRemoved INTEGER)`);
  db.run(`CREATE TABLE tag (uid TEXT PRIMARY KEY, name TEXT)`);
  db.run(`CREATE TABLE "transaction" (uid TEXT PRIMARY KEY, type TEXT, amount INTEGER, amountInDefaultCurrency INTEGER, date TEXT, comment TEXT, isRemoved INTEGER, createdAt INTEGER)`);
  db.run(`CREATE TABLE transfer (uid TEXT PRIMARY KEY, fromAmount INTEGER, toAmount INTEGER, date TEXT, comment TEXT, isRemoved INTEGER)`);
  db.run(`CREATE TABLE sync_link (id INTEGER PRIMARY KEY AUTOINCREMENT, entityType TEXT, entityUid TEXT, otherType TEXT, otherUid TEXT, isRemoved INTEGER)`);
  db.run(`CREATE TABLE android_metadata (locale TEXT)`);
  db.run(`INSERT INTO android_metadata VALUES ('ru_RU')`);
  db.transaction(() => {
    for (const a of data.accounts) db.run('INSERT INTO account VALUES (?,?,?,?,?,?,?)', [a.uid, a.title, a.currencyCode, a.ignoreInBalance, a.isArchived, a.isRemoved, 0]);
    for (const [uid, title, type, icon] of data.cats) db.run('INSERT INTO category VALUES (?,?,?,?,?)', [uid, title, type, icon, removed.has(uid) ? 1 : 0]);
    for (const [uid, name] of data.tags) db.run('INSERT INTO tag VALUES (?,?)', [uid, name]);
    const link = (et: string, eu: string, ot: string, ou: string, rm = 0) => db.run('INSERT INTO sync_link(entityType, entityUid, otherType, otherUid, isRemoved) VALUES (?,?,?,?,?)', [et, eu, ot, ou, rm]);
    for (const t of data.tx) {
      db.run('INSERT INTO "transaction" VALUES (?,?,?,?,?,?,?,?)', [t.uid, t.type, t.amount, t.amount, t.date, t.comment, t.isRemoved, 1700000000]);
      link('Transaction', t.uid, 'Account', t.account);
      if (t.category) link('Transaction', t.uid, 'Category', t.category);
      for (const tg of t.tags ?? []) link('Transaction', t.uid, 'Tag', tg);
    }
    for (const t of data.tr) {
      db.run('INSERT INTO transfer VALUES (?,?,?,?,?,?)', [t.uid, t.fromAmount, t.toAmount, t.date, t.comment, t.isRemoved]);
      link('Transfer', t.uid, 'FromAccount', t.from);
      link('Transfer', t.uid, 'ToAccount', t.to);
    }
  })();
  // Эталонные остатки: независимый расчёт средствами SQL, не кодом движка
  const balances = db
    .query(
      `SELECT a.uid AS uid,
        COALESCE((SELECT SUM(CASE t.type WHEN 'Income' THEN t.amountInDefaultCurrency ELSE -t.amountInDefaultCurrency END)
                  FROM "transaction" t JOIN sync_link l ON l.entityType='Transaction' AND l.entityUid=t.uid AND l.otherType='Account' AND l.isRemoved=0
                  WHERE l.otherUid=a.uid AND t.isRemoved=0), 0)
      - COALESCE((SELECT SUM(tr.fromAmount) FROM transfer tr JOIN sync_link l ON l.entityType='Transfer' AND l.entityUid=tr.uid AND l.otherType='FromAccount' AND l.isRemoved=0
                  WHERE l.otherUid=a.uid AND tr.isRemoved=0), 0)
      + COALESCE((SELECT SUM(COALESCE(tr.toAmount, tr.fromAmount)) FROM transfer tr JOIN sync_link l ON l.entityType='Transfer' AND l.entityUid=tr.uid AND l.otherType='ToAccount' AND l.isRemoved=0
                  WHERE l.otherUid=a.uid AND tr.isRemoved=0), 0) AS value
      FROM account a WHERE a.isRemoved = 0`,
    )
    .all() as { uid: string; value: number }[];
  const first = data.accounts.find((a) => !a.isRemoved)?.uid;
  const out: Record<string, number> = {};
  for (const b of balances) {
    const v = b.uid === first ? b.value + off : b.value;
    out[b.uid] = v;
    // бэкап без таблицы заявленных остатков: у реальных людей бывает, сверять не с чем
    if (!opts.noReportedBalances) db.run('INSERT INTO account_balance VALUES (?,?)', [b.uid, v]);
  }
  db.close();
  return out;
}

export function packMmbackup(dbPath: string, outPath: string): void {
  const prefix = new Uint8Array([0x4d, 0x4d, 0x42, 0x4b, 0x00, 0x02, 0x00, 0x01]); // 8 байт, как в реальном файле
  const zip = writeZip([
    { name: 'MyFinance.db', data: new Uint8Array(readFileSync(dbPath)) },
    { name: 'settings.json', data: new TextEncoder().encode('{"currency":"KZT"}'), method: 0 },
  ]);
  writeFileSync(outPath, concat(prefix, zip));
}
