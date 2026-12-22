import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { State } from './states.ts';

export interface Item {
  id: number; version: number; state: State; text: string;
  /** When it goes out, or went out. */
  slot: number | null;
  /** The change somebody asked for, while it's being made. */
  wish: string | null;
  topic: number | null;
  /** The newest log entry about it. */
  last: number;
}
export interface LogEntry { id: number; item: number; version: number; at: number; step: string; by: string; note: string | null }
/** A message in the chat that belongs to one version. "old" ones are finished with, but a reply to them still gets an answer. */
export interface Message { id: number; item: number; version: number; kind: 'card' | 'question' | 'old' }

const OURS = 0x7e1a;
const TABLES = `
  CREATE TABLE items    (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, state TEXT NOT NULL, slot INTEGER UNIQUE, wish TEXT, topic INTEGER, shown INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE TABLE texts    (item INTEGER NOT NULL, version INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (item, version)) STRICT;
  CREATE TABLE log      (id INTEGER PRIMARY KEY, item INTEGER NOT NULL, version INTEGER NOT NULL, at INTEGER NOT NULL, step TEXT NOT NULL, by TEXT NOT NULL, note TEXT) STRICT;
  CREATE INDEX log_by_item ON log (item);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, item INTEGER NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL) STRICT;
  CREATE TABLE updates  (id INTEGER PRIMARY KEY) STRICT;
  PRAGMA application_id = ${OURS};`;
const ITEM = `SELECT id, version, state, text, slot, wish, topic, last FROM (
  SELECT items.*, texts.text, (SELECT max(log.id) FROM log WHERE log.item = items.id) AS last FROM items JOIN texts ON texts.item = items.id AND texts.version = items.version)`;

export class Store {
  #db: DatabaseSync;
  #depth = 0;

  private constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec('PRAGMA busy_timeout = 5000');
  }

  static create(file: string): Store {
    if (existsSync(file)) throw new Error(`${file} already exists`);
    const store = new Store(new DatabaseSync(file));
    store.transaction(() => store.#db.exec(TABLES));
    return store;
  }

  static open(file: string): Store {
    if (!existsSync(file)) throw new Error(`${file} doesn't exist. "init" creates a new one`);
    const store = new Store(new DatabaseSync(file));
    const { application_id } = store.#db.prepare('PRAGMA application_id').get() as { application_id: number };
    if (application_id !== OURS) throw new Error(`${file} isn't a file of this program`);
    return store;
  }

  close(): void { this.#db.close(); }

  /** IMMEDIATE takes the write lock before the first read, so nobody else can check at the same time (ADR 003). Inside another one, it can fail on its own. */
  transaction<T>(work: () => T): T {
    const outer = this.#depth === 0, name = `level${this.#depth}`;
    this.#db.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
    this.#depth++;
    try {
      const result = work();
      this.#db.exec(outer ? 'COMMIT' : `RELEASE ${name}`);
      return result;
    } catch (e) {
      if (this.#db.isTransaction) this.#db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
      throw e;
    } finally {
      this.#depth--;
    }
  }

  /** Does the work and remembers the update, both or neither. Undefined if this update was already handled (ADR 006). */
  once<T>(update: number, work: () => T): T | undefined {
    return this.transaction(() => this.#db.prepare('INSERT OR IGNORE INTO updates VALUES (?)').run(update).changes === 1 ? work() : undefined);
  }

  add(text: string, topic: number | null): number {
    const id = Number(this.#db.prepare(`INSERT INTO items (version, state, topic) VALUES (1, 'waiting', ?)`).run(topic).lastInsertRowid);
    this.setText(id, 1, text);
    return id;
  }
  set(id: number, to: Pick<Item, 'version' | 'state' | 'slot' | 'wish'>): void {
    this.#db.prepare('UPDATE items SET version = ?, state = ?, slot = ?, wish = ? WHERE id = ?').run(to.version, to.state, to.slot, to.wish, id);
  }
  setText(id: number, version: number, text: string): void { this.#db.prepare('INSERT OR REPLACE INTO texts VALUES (?, ?, ?)').run(id, version, text); }

  item(id: number): Item | undefined { return this.#db.prepare(`${ITEM} WHERE id = ?`).get(id) as Item | undefined; }
  inState(...states: State[]): Item[] {
    return this.#db.prepare(`${ITEM} WHERE state IN (${states.map(() => '?').join()}) ORDER BY slot, id`).all(...states) as unknown as Item[];
  }
  isTaken(slot: number): boolean { return this.#db.prepare('SELECT 1 FROM items WHERE slot = ?').get(slot) !== undefined; }

  log(entry: Omit<LogEntry, 'id'>): void {
    this.#db.prepare('INSERT INTO log (item, version, at, step, by, note) VALUES (?, ?, ?, ?, ?, ?)').run(entry.item, entry.version, entry.at, entry.step, entry.by, entry.note);
  }
  history(item?: number): LogEntry[] {
    return this.#db.prepare('SELECT * FROM log WHERE ?1 IS NULL OR item = ?1 ORDER BY id').all(item ?? null) as unknown as LogEntry[];
  }

  /** Items whose card doesn't show the newest log entry yet. */
  notShown(): Item[] { return this.#db.prepare(`${ITEM} WHERE last > (SELECT shown FROM items i WHERE i.id = id) ORDER BY id`).all() as unknown as Item[]; }
  setShown(id: number, last: number): void { this.#db.prepare('UPDATE items SET shown = ? WHERE id = ?').run(last, id); }

  addMessage(m: Message): void { this.#db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?)').run(m.id, m.item, m.version, m.kind); }
  message(id: number): Message | undefined { return this.#db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Message | undefined; }
  /** The cards that may still have buttons, newest first. */
  cards(item: number): Message[] { return this.#db.prepare(`SELECT * FROM messages WHERE item = ? AND kind = 'card' ORDER BY id DESC`).all(item) as unknown as Message[]; }
  retire(message: number): void { this.#db.prepare(`UPDATE messages SET kind = 'old' WHERE id = ?`).run(message); }
}
