import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { commandList, route, type Command, type Update } from '../src/route.ts';
import { parseSettings } from '../src/settings.ts';
import { slotsAfter } from '../src/slots.ts';
import { BUTTONS, next, STEPS, type State, type Step } from '../src/states.ts';
import { Store } from '../src/store.ts';
import { TelegramError } from '../src/telegram.ts';
import { AT_15, bakeryBot, NEXT_08, RITA, settings, slowWriter, tempFile } from './help.ts';

const STATES: State[] = ['waiting', 'changing', 'scheduled', 'publishing', 'published', 'rejected'];

test('the whole table: every step from every state', () => {
  // Written out on purpose. A new way to get published has to be added here too.
  const allowed = ['approve waiting scheduled', 'change waiting changing', 'changed changing waiting', 'failed changing waiting', 'notOut publishing waiting', 'out publishing published',
    'publish scheduled publishing', 'reject waiting rejected', 'undo rejected waiting', 'undo scheduled waiting'];
  const found = (Object.keys(STEPS) as Step[]).flatMap(s => STATES.flatMap(from => { const to = next(s, from); return to ? [`${s} ${from} ${to}`] : []; }));
  assert.deepEqual(found.sort(), allowed);
});
test('a card only offers what is allowed', () => {
  for (const state of STATES) for (const b of Object.keys(BUTTONS[state])) assert.ok(next(b === 'edit' ? 'change' : b as Step, state), `${b} in ${state}`);
});

describe('publishing times', () => {
  const first = (at: string, zone: string, times: string[], n: number) => {
    const all = slotsAfter(Date.parse(at), zone, times);
    return Array.from({ length: n }, () => new Date(all.next().value).toISOString().slice(0, 16));
  };
  test('are local times, also when the clocks change', () => {
    assert.deepEqual(first('2027-03-27T10:00Z', 'Europe/Lisbon', ['08:00'], 2), ['2027-03-28T07:00', '2027-03-29T07:00']);
    assert.deepEqual(first('2027-10-30T10:00Z', 'Europe/Lisbon', ['08:00'], 1), ['2027-10-31T08:00']);
    assert.deepEqual(first('2027-01-12T09:00Z', 'Asia/Kolkata', ['08:00'], 1), ['2027-01-13T02:30']);
    // The first guess is wrong here: at 03:30 UTC New York hasn't changed its clocks yet. At 03:30 local time, it has.
    assert.deepEqual(first('2027-03-14T05:30Z', 'America/New_York', ['03:30'], 1), ['2027-03-14T07:30']);
    assert.deepEqual(first('2027-01-12T03:00Z', 'America/New_York', ['23:00'], 1), ['2027-01-12T04:00']);
  });
  test('a time the clocks skip is left out that day, and one that comes twice is used once', () => {
    assert.deepEqual(first('2027-03-27T12:00Z', 'Europe/Lisbon', ['01:30'], 1), ['2027-03-29T00:30']);
    assert.equal(first('2027-10-30T12:00Z', 'Europe/Lisbon', ['01:30'], 5).filter(t => t.startsWith('2027-10-31')).length, 1);
  });
  test('are in order whatever the settings say, and never the present moment', () => {
    assert.deepEqual(first('2027-01-12T08:00Z', 'Europe/Lisbon', ['15:00', '08:00'], 2), ['2027-01-12T15:00', '2027-01-13T08:00']);
  });
});

describe('commands', () => {
  const c = (o: Partial<Command>): Command => ({ name: 'a', help: 'x', run: () => {}, ...o });
  test('two with one name, a missing help text, a bad name or an unknown topic stop the program at the start', () => {
    for (const [list, says] of [[[c({}), c({})], /twice/], [[c({ name: 'help' })], /twice/], [[c({ help: ' ' })], /help text/], [[c({ help: 'x'.repeat(257) })], /help text/], [[c({ name: 'No Way' })], /small letters/], [[c({ topic: 'x' })], /topic "x"/]] as [Command[], RegExp][]) {
      assert.throws(() => commandList(list, { notices: 12 }), says);
    }
  });
  test('one that breaks is answered, leaves nothing behind, and the next one works', async () => {
    const b = bakeryBot({ more: [c({ name: 'broken', run: (_, { desk, by }) => { desk.submit('half', by); throw new Error('no flour'); } })] });
    await b.say('/broken');
    assert.equal(b.chat.last.text, "That didn't work: no flour. Nothing was changed");
    assert.equal(b.store.item(1), undefined);
    await b.say('/notice Closed on Monday');
    assert.equal(b.state()[2], 'Closed on Monday');
  });
  test('a text that is empty or too long is refused at the start', async () => {
    const b = bakeryBot();
    await b.say('/notice');
    assert.match(b.chat.last.text, /no text in it/);
    await b.say(`/notice ${'x'.repeat(3501)}`);
    assert.match(b.chat.last.text, /3501 characters/);
    assert.equal(b.store.item(1), undefined);
    await b.say(`/notice ${'x'.repeat(3500)}`);
    assert.equal(b.state()[0], 'waiting');
  });
  test('an answer that is too long for Telegram is cut, not lost', async () => {
    const b = bakeryBot();
    for (let i = 0; i < 60; i++) b.desk.submit('x'.repeat(100), 'Rita');
    await b.say('/list');
    assert.equal(b.chat.last.text.length, 4096);
  });
  test('cards go to the topic of the command, answers to where it was typed', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday', { topic: 30 });
    assert.equal(b.card().topic, 12);
    await b.say('/hours', { topic: 30 });
    assert.equal(b.chat.last.topic, 30);
    await b.tap('edit:1:1');
    assert.equal(b.chat.last.topic, 12);
  });
  test('the thread id of an ordinary reply is not taken for a topic', async () => {
    const b = bakeryBot(), u = b.chat.say('/hours', RITA);
    u.message!.message_thread_id = 55;
    await b.send(u);
    assert.equal(b.chat.last.topic, undefined);
  });
});

describe('the router', () => {
  const s = settings(), o = { commands: commandList([{ name: 'list', help: 'x', run: () => {} }], {}), bot: 'bakery_bot', chat: s.chat, users: s.users };
  const say = (text: string | undefined, more = {}) => route({ update_id: 1, message: { message_id: 1, from: RITA, chat: { id: s.chat }, text, ...more } } as Update, o);
  const tap = (data?: string) => route({ update_id: 1, callback_query: { id: '1', from: RITA, data, message: { message_id: 1, chat: { id: s.chat } } } }, o);
  test('reads commands the way Telegram sends them', () => {
    for (const [text, to] of [['/list', 'command'], ['/LIST', 'command'], ['/list@Bakery_Bot now', 'command'], ['/list@other_bot', 'nobody'], ['/lisst', 'answer'], ['list', 'nobody'], ['/ list', 'nobody'], ['see /list', 'nobody'], [undefined, 'nobody']] as const) assert.equal(say(text).to, to, text);
    assert.equal((say('/list@bakery_bot two\nlines') as { args: string }).args, 'two\nlines');
    assert.equal(say('/list', { reply_to_message: { message_id: 5 } }).to, 'command');
  });
  test('only lets known buttons through. The steps of the program itself are not buttons', () => {
    assert.deepEqual(tap('approve:3:2'), { to: 'button', button: 'approve', item: 3, version: 2 });
    for (const data of ['publish:3:2', 'changed:3:2', 'constructor:3:2', 'approve:3', 'approve:3:2:1', 'approve:-3:2', 'approve', '', undefined]) assert.equal(tap(data).to, 'answer', data);
  });
  test('an update without a sender or a chat goes nowhere', () => {
    assert.equal(say('/list', { from: undefined }).to, 'nobody');
    assert.equal(route({ update_id: 1, callback_query: { id: '1', from: RITA, data: 'approve:3:2' } }, o).to, 'nobody');
    assert.equal(route({ update_id: 1 }, o).to, 'nobody');
  });
  test('an unknown command or button gets an answer', async () => {
    const b = bakeryBot();
    await b.say('/notise x');
    assert.match(b.chat.last.text, /isn't a command. \/help/);
    await b.tap('nope:1:1');
    await b.tap('approve:9:1');
    assert.match(b.chat.answers[0]!, /isn't known here/);
    assert.match(b.chat.answers[1]!, /#9 doesn't exist/);
  });
});

describe('publishing', () => {
  for (const [name, publish] of [['breaks', async () => { throw new Error('no connection'); }], ['never answers', () => new Promise(() => {})]] as const) {
    test(`if it ${name}, nobody knows if it's out: it asks, and doesn't try again`, async () => {
      let tries = 0;
      const b = bakeryBot({ publish: () => { tries++; return publish(); }, publishTimeoutMs: 5 });
      await b.say('/notice Closed on Monday');
      await b.tap('approve:1:1');
      await Promise.all([b.at(AT_15), new Promise(r => setTimeout(r, 20))]);
      await b.at(NEXT_08);
      assert.deepEqual([tries, b.state()[0]], [1, 'publishing']);
      assert.match(b.card().text, /isn't sure. no (connection|answer within 0.005 seconds)\. Look first/);
      await b.tap('out:1:1');
      assert.equal(b.state()[0], 'published');
    });
  }
  test("\"it isn't out\" puts it back, for a new approval and a new time", async () => {
    const b = bakeryBot({ publish: async () => { throw new Error('x'); } });
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    await b.at(AT_15);
    await b.tap('notOut:1:1');
    assert.match(b.card().text, /didn't go out, says Rita/);
    await b.tap('approve:1:1');
    assert.equal(b.store.item(1)!.slot, NEXT_08);
  });
  test('nothing goes out before its time', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    await b.at(AT_15 - 1);
    assert.deepEqual(b.out, []);
  });
});

describe('cards', () => {
  test('one that was deleted in the chat comes back as a new message', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    b.chat.messages.delete(b.card().id);
    await b.tap('approve:1:1');
    assert.match(b.card().text, /Approved by Rita/);
  });
  test('one that Telegram refuses does not hold up the others', async () => {
    const b = bakeryBot();
    b.desk.submit('one', 'Rita');
    b.desk.submit('two', 'Rita');
    const real = b.chat.messages.set.bind(b.chat.messages);
    b.chat.messages.set = (id, m) => { if (m.text.endsWith('one')) throw new TelegramError('sendMessage', 400, 'topic closed'); return real(id, m); };
    await b.bot.tick();
    assert.match(b.card(2).text, /two$/);
    assert.match(b.log[0]!, /topic closed/);
  });
  test('during a change the same card says so, and no new one is sent', async () => {
    const w = slowWriter(), b = bakeryBot({ write: w.write });
    await b.say('/notice Closed on Monday');
    const { id } = b.card();
    await b.say('Tuesday', { replyTo: id });
    assert.deepEqual([b.chat.messages.size, b.card().id], [1, id]);
    assert.match(b.card().text, /^#1\. A change is being made, asked by Rita\.\n\nClosed on Monday$/);
  });
  test('two rounds at the same moment send a card once', async () => {
    const b = bakeryBot();
    b.desk.submit('Closed on Monday', 'Rita');
    await Promise.all([b.bot.tick(), b.bot.tick()]);
    assert.equal(b.chat.messages.size, 1);
  });
  test('an edit that did arrive, but whose answer was lost, is not sent as a new card', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    b.store.setShown(1, 0);
    await b.bot.tick();
    assert.deepEqual([b.chat.messages.size, b.store.notShown()], [1, []]);
  });
  test('the connection breaks between the new card and the old one: later the old one is closed, the newest one goes on', async () => {
    const b = bakeryBot();
    await b.say('/notice one');
    const old = b.card().id, set = b.chat.messages.set.bind(b.chat.messages);
    b.chat.messages.set = (id, m) => { b.chat.down = true; return set(id, m); };
    await b.say('two', { replyTo: old });
    await b.bot.idle();
    const fresh = b.chat.last.id;
    assert.deepEqual(b.store.cards(1).map(m => m.id), [fresh, old]);
    b.chat.messages.set = set;
    b.chat.down = false;
    await b.bot.tick();
    assert.deepEqual([b.store.cards(1).map(m => m.id), b.chat.messages.get(old)!.buttons, b.chat.messages.size], [[fresh], [], 2]);
    const calls = b.chat.calls.length;
    await b.tap('approve:1:2');
    assert.deepEqual(b.chat.calls.slice(calls), ['editMessageText', 'answerCallbackQuery']);
  });
  test('without a connection, one failed call is enough for a round', async () => {
    const b = bakeryBot();
    for (const text of ['one', 'two', 'three']) b.desk.submit(text, 'Rita');
    b.chat.down = true;
    await b.bot.tick();
    assert.equal(b.chat.calls.length, 1);
  });
  test('an error that is not from Telegram stops the program', async () => {
    const b = bakeryBot({ telegram: async () => { throw new TypeError('a bug'); } });
    b.desk.submit('one', 'Rita');
    await assert.rejects(b.bot.tick(), /a bug/);
    await assert.rejects(bakeryBot({ telegram: async () => { throw new TypeError('a bug'); } }).bot.handle(b.chat.say('/hours', RITA)), /a bug/);
  });
  test('after an undo, the card names the last person who approved', async () => {
    const b = bakeryBot({ settings: { ...settings(), users: [7, 9] } });
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    await b.tap('undo:1:1');
    await b.send(b.chat.tap('approve:1:1', { id: 9, first_name: 'Joana' }));
    assert.match(b.card().text, /Approved by Joana/);
  });
  test('without news, nothing is sent', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    const calls = b.chat.calls.length;
    await b.bot.tick();
    assert.equal(b.chat.calls.length, calls);
  });
  test('the longest text and the longest names still fit in one message', async () => {
    const b = bakeryBot({ publish: async () => { throw new Error('y'.repeat(5000)); } }), long = { id: 7, first_name: 'R'.repeat(300) };
    await b.send(b.chat.say(`/notice ${'x'.repeat(3500)}`, long));
    await b.send(b.chat.tap('approve:1:1', long));
    await b.at(AT_15);
    assert.match(b.card().text, /isn't sure/);
    assert.deepEqual(b.log, []);
  });
});

test('everything is written down: who, which version, which text', async () => {
  const b = bakeryBot();
  await b.say('/notice Closed on Monday');
  await b.say('Closed on Tuesday', { replyTo: b.card().id });
  await b.bot.idle();
  await b.tap('approve:1:2');
  await b.at(AT_15);
  assert.deepEqual(b.store.history(1).map(e => [e.step, e.version, e.by]), [['submit', 1, 'Rita'], ['change', 2, 'Rita'], ['changed', 2, 'the program'], ['approve', 2, 'Rita'], ['publish', 2, 'the clock'], ['out', 2, 'the program']]);
});

test('settings: nothing has a default, and no users does not mean everybody', () => {
  const good = settings();
  assert.ok(parseSettings(good));
  for (const bad of [{ users: [] }, { users: undefined }, { users: ['7'] }, { users: [-7] }, { chat: undefined }, { chat: 0 }, { chat: '-100' }, { topics: undefined }, { topics: { a: '1' } }, { timeZone: 'Europe/Bakery' }, { timeZone: undefined }, { slots: [] }, { slots: ['8:00'] }, { slots: ['24:00'] }, { slots: ['08:00', '08:00'] }]) assert.throws(() => parseSettings({ ...good, ...bad }), /settings: /, JSON.stringify(bad));
  assert.throws(() => parseSettings([]), /not an object/);
});

test('the file is never created or replaced by accident', t => {
  const db = tempFile(t);
  assert.throws(() => Store.open(db), /doesn't exist/);
  Store.create(db).close();
  assert.throws(() => Store.create(db), /already exists/);
  writeFileSync(`${db}2`, '');
  assert.throws(() => Store.open(`${db}2`), /isn't a file of this program/);
  assert.throws(() => Store.create(`${db}2`), /already exists/);
});
