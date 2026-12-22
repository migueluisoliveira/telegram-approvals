import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { bakery } from '../src/bakery.ts';
import { Bot, type BotOptions } from '../src/bot.ts';
import { Desk } from '../src/desk.ts';
import { FakeTelegram } from '../src/fake-telegram.ts';
import { commandList, type Command, type Update } from '../src/route.ts';
import { loadSettings } from '../src/settings.ts';
import { Store, type Item } from '../src/store.ts';

export const RITA = { id: 7, first_name: 'Rita' }, STRANGER = { id: 8, first_name: 'Rita' };
export const settings = () => loadSettings('examples/settings.json');
/** A Tuesday, 09:00 in Lisbon. The next times are 15:00 today, and 08:00 tomorrow. */
export const TUESDAY = Date.parse('2027-01-12T09:00:00Z'), HOUR = 3_600_000;
export const AT_15 = TUESDAY + 6 * HOUR, NEXT_08 = TUESDAY + 23 * HOUR;

export function tempFile(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'approvals-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'desk.db');
}

export function bakeryBot(o: Partial<BotOptions> & { more?: Command[] } = {}) {
  const s = settings(), clock = { now: TUESDAY }, out: string[] = [], log: string[] = [];
  const store = o.store ?? Store.create(':memory:'), desk = new Desk({ store, ...s, now: () => clock.now });
  const chat = new FakeTelegram(s.chat);
  const bot = new Bot({ store, desk, settings: s, commands: commandList([...bakery(s), ...(o.more ?? [])], s.topics), telegram: chat.call, publish: async (i: Item) => { out.push(i.text); }, log: l => log.push(l), pauseMs: 1, ...o });
  const send = async (u: Update) => { await bot.handle(u); await bot.tick(); };
  return {
    clock, out, log, store, desk, chat, bot, send,
    say: (text: string, more = {}) => send(chat.say(text, RITA, more)),
    tap: (data: string) => send(chat.tap(data, RITA)),
    at: async (time: number) => { clock.now = time; await bot.tick(); },
    state: (id = 1) => { const i = store.item(id)!; return [i.state, i.version, i.text]; },
    /** The newest message with this item's text in it. */
    card: (id = 1) => [...chat.messages.values()].findLast(m => m.text.startsWith(`#${id}`) && !m.text.includes('newer card'))!,
    steps: () => store.history().map(e => e.step),
  };
}
/** A writer that finishes when the test says so. */
export function slowWriter() {
  const jobs: { text: string; wish: string; done(text: string): void; fail(e: Error): void }[] = [];
  return { jobs, write: (text: string, wish: string) => new Promise<string>((done, fail) => { jobs.push({ text, wish, done, fail }); }) };
}
