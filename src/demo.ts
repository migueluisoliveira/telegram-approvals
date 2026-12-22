import { bakery } from './bakery.ts';
import { Bot } from './bot.ts';
import { Desk } from './desk.ts';
import { FakeTelegram } from './fake-telegram.ts';
import { commandList } from './route.ts';
import type { Settings } from './settings.ts';
import { show } from './slots.ts';
import { Store } from './store.ts';

/** An invented day at the bakery. Nothing leaves this computer. */
export async function demo(settings: Settings): Promise<string[]> {
  const lines: string[] = [], chat = new FakeTelegram(settings.chat), store = Store.create(':memory:');
  let now = Date.parse('2027-01-12T09:00:00Z'), finish: ((text: string) => void) | undefined;
  const desk = new Desk({ store, ...settings, now: () => now });
  const time = () => show(now, settings.timeZone).slice(-5);
  const line = (who: string, what: string) => lines.push(`${time()}  ${who.padEnd(5)} ${what}`);
  const bot = new Bot({
    store, desk, settings, telegram: chat.call, commands: commandList(bakery(settings), settings.topics), log: () => {},
    publish: async item => { line('OUT', item.text); },
    write: () => new Promise(done => { finish = done; }),
  });
  const rita = { id: 7, first_name: 'Rita' }, seen = new Map<number, string>();
  const go = async (minute: string, what: string, update: Parameters<Bot['handle']>[0]) => {
    now = Date.parse(`2027-01-12T${minute}:00Z`);
    line('Rita', what);
    const answered = chat.answers.length;
    await bot.handle(update);
    await bot.tick();
    report(chat.answers.slice(answered));
  };
  const report = (answers: string[] = []) => {
    for (const a of answers) if (a) line('bot', a);
    for (const m of chat.messages.values()) {
      const text = [m.text.replace(/\n+/g, ' | '), ...m.buttons.map(b => `[${b.text}]`)].join(' ');
      if (seen.get(m.id) !== text) line(seen.has(m.id) ? 'card*' : 'card', text);
      seen.set(m.id, text);
    }
  };

  await go('09:00', '/notice Closed on Monday', chat.say('/notice Closed on Monday', rita));
  const first = chat.last.id;
  await go('09:05', 'replies to the card: "Tuesday, not Monday"', chat.say('Tuesday, not Monday', rita, { replyTo: first }));
  await go('09:06', 'taps Approve on the old card', chat.tap('approve:1:1', rita));
  now = Date.parse('2027-01-12T09:07:00Z');
  finish!('Closed on Tuesday');
  await bot.idle();
  report();
  await go('09:08', 'taps Approve on the old card again', chat.tap('approve:1:1', rita));
  await go('09:10', 'taps Approve on the new card', chat.tap('approve:1:2', rita));
  await go('09:12', 'types "Buy more flour"', chat.say('Buy more flour', rita));
  now = Date.parse('2027-01-12T15:00:00Z');
  await bot.tick();
  report();
  await go('15:01', 'taps Reject on the old card', chat.tap('reject:1:2', rita));
  store.close();
  return lines;
}
