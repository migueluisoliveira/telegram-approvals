import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AT_15, bakeryBot, HOUR, NEXT_08, RITA, slowWriter, STRANGER, tempFile } from './help.ts';
import { Store } from '../src/store.ts';

describe('1. an old card approved a text nobody had read', () => {
  test('the button of an older version changes nothing, and says there is a newer one', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    const old = b.card().buttons.map(x => x.callback_data);
    await b.say('Closed on Tuesday', { replyTo: b.card().id });
    await b.bot.idle();
    for (const data of old) await b.tap(data);
    assert.deepEqual(b.state(), ['waiting', 2, 'Closed on Tuesday']);
    assert.equal(b.chat.answers.length, 3);
    for (const a of b.chat.answers) assert.match(a, /newer version of #1/);
  });
  test('the old card loses its buttons, and the new text comes as a new message', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    const first = b.card().id;
    await b.say('Closed on Tuesday', { replyTo: first });
    await b.bot.idle();
    assert.deepEqual(b.chat.messages.get(first)!.buttons, []);
    assert.match(b.chat.messages.get(first)!.text, /newer card/);
    assert.notEqual(b.card().id, first);
    assert.deepEqual(b.card().buttons.map(x => x.callback_data), ['approve:1:2', 'edit:1:2', 'reject:1:2']);
  });
  test('what goes out is the text that was on the approved card', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    const shown = b.card().text.split('\n\n')[1];
    await b.tap('approve:1:1');
    await b.at(AT_15);
    assert.deepEqual(b.out, [shown]);
  });
  test('a reply to an old card, or to an old question, changes nothing either', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    const card = b.card().id;
    await b.tap('edit:1:1');
    const question = b.chat.last;
    assert.equal(question.question, true);
    await b.say('Closed on Tuesday', { replyTo: question.id });
    await b.bot.idle();
    for (const replyTo of [card, question.id]) {
      await b.say('Closed on Friday', { replyTo });
      assert.match(b.chat.last.text, /newer version of #1/);
    }
    assert.deepEqual(b.state(), ['waiting', 2, 'Closed on Tuesday']);
  });
});

describe('2. an approval disappeared because a change was still being written', () => {
  test('during a change nothing can be approved, with the reason, and the new text waits', async () => {
    const w = slowWriter(), b = bakeryBot({ write: w.write });
    await b.say('/notice Closed on Monday');
    await b.say('Tuesday', { replyTo: b.card().id });
    assert.deepEqual([b.card().buttons, w.jobs.map(j => [j.text, j.wish])], [[], [['Closed on Monday', 'Tuesday']]]);
    for (const data of ['approve:1:1', 'approve:1:2', 'reject:1:1']) await b.tap(data);
    assert.deepEqual(b.chat.answers, Array(3).fill('#1 is being changed right now. Nothing was changed'));
    w.jobs[0]!.done('Closed on Tuesday');
    await b.bot.idle();
    assert.deepEqual([...b.state(), b.store.item(1)!.wish], ['waiting', 2, 'Closed on Tuesday', null]);
  });
  for (const [name, end] of [['breaks', (j: any) => j.fail(new Error('the writer is out'))], ['gives nothing back', (j: any) => j.done('  ')], ['writes too much', (j: any) => j.done('x'.repeat(3501))]] as const) {
    test(`a writer that ${name} leaves the old text, says so, and can be asked again`, async () => {
      const w = slowWriter(), b = bakeryBot({ write: w.write });
      await b.say('/notice Closed on Monday');
      await b.say('Tuesday', { replyTo: b.card().id });
      end(w.jobs[0]);
      await b.bot.idle();
      assert.deepEqual(b.state(), ['waiting', 2, 'Closed on Monday']);
      assert.match(b.card().text, /the change didn't work: (the writer is out|there's no text|it has 3501 characters)/);
      await b.say('Tuesday', { replyTo: b.card().id });
      assert.equal(w.jobs.length, 2);
    });
  }
  test('a writer that never ends is given up, and what it brings later is ignored', async () => {
    const w = slowWriter(), b = bakeryBot({ write: w.write, writeTimeoutMs: 10 });
    await b.say('/notice Closed on Monday');
    await b.say('Tuesday', { replyTo: b.card().id });
    await Promise.all([b.bot.idle(), new Promise(r => setTimeout(r, 30))]);
    assert.deepEqual(b.state(), ['waiting', 2, 'Closed on Monday']);
    await b.tap('approve:1:2');
    w.jobs[0]!.done('Closed on Tuesday');
    await new Promise(r => setTimeout(r, 5));
    assert.deepEqual(b.state(), ['scheduled', 2, 'Closed on Monday']);
  });
  test('a change that was cut off by a restart is started again, once', async t => {
    const db = tempFile(t), w = slowWriter(), a = bakeryBot({ store: Store.create(db), write: w.write });
    await a.say('/notice Closed on Monday');
    await a.say('Tuesday', { replyTo: a.card().id });
    a.store.close();
    const w2 = slowWriter(), b = bakeryBot({ store: Store.open(db), write: w2.write });
    await b.bot.tick();
    await b.bot.tick();
    assert.deepEqual(w2.jobs.map(j => j.wish), ['Tuesday']);
    w2.jobs[0]!.done('Closed on Tuesday');
    await b.bot.idle();
    assert.deepEqual(b.state(), ['waiting', 2, 'Closed on Tuesday']);
    b.store.close();
  });
});

describe('3. Reject on an old card marked something published as rejected', () => {
  test('nothing moves an item that is out', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    await b.at(AT_15);
    for (const button of ['approve', 'edit', 'reject', 'undo', 'out', 'notOut']) await b.tap(`${button}:1:1`);
    assert.equal(b.state()[0], 'published');
    assert.deepEqual(b.chat.answers.slice(1), Array(6).fill('#1 is already published. Nothing was changed'));
  });
  test('something approved has to be undone before it can be rejected', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    await b.tap('reject:1:1');
    assert.equal(b.state()[0], 'scheduled');
    await b.tap('undo:1:1');
    await b.tap('reject:1:1');
    assert.equal(b.state()[0], 'rejected');
    await b.at(AT_15);
    assert.deepEqual(b.out, []);
  });
});

describe('4. two items got the same time', () => {
  test('each approval takes the next free time, and undo gives it back', async () => {
    const b = bakeryBot();
    for (const day of ['Monday', 'Tuesday', 'Friday']) await b.say(`/notice Closed on ${day}`);
    for (const id of [1, 2]) await b.tap(`approve:${id}:1`);
    assert.deepEqual([1, 2].map(id => b.store.item(id)!.slot), [AT_15, NEXT_08]);
    await b.tap('undo:1:1');
    await b.tap('approve:3:1');
    assert.equal(b.store.item(3)!.slot, AT_15);
  });
  test('the database itself refuses a time that is taken', () => {
    const b = bakeryBot();
    b.desk.submit('one', 'Rita');
    b.desk.submit('two', 'Rita');
    b.store.set(1, { version: 1, state: 'scheduled', slot: AT_15, wish: null });
    assert.throws(() => b.store.set(2, { version: 1, state: 'scheduled', slot: AT_15, wish: null }), /UNIQUE/);
  });
  test('without a free time in a year it stays waiting', async () => {
    const b = bakeryBot();
    b.store.isTaken = () => true;
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    assert.equal(b.state()[0], 'waiting');
    assert.match(b.chat.answers[0]!, /no free time/);
  });
});

describe('5. two taps on Approve published twice', () => {
  test('the second tap is told, and it goes out once', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    await Promise.all([b.bot.handle(b.chat.tap('approve:1:1', RITA)), b.bot.handle(b.chat.tap('approve:1:1', RITA))]);
    assert.deepEqual(b.chat.answers, ['', '#1 is already approved. Nothing was changed']);
    await b.at(AT_15);
    await b.at(AT_15 + 1);
    await b.at(NEXT_08);
    assert.deepEqual(b.out, ['Closed on Monday']);
  });
  test('the same update from Telegram twice counts once, also after an undo', async () => {
    const b = bakeryBot(), submit = b.chat.say('/notice Closed on Monday', RITA), approve = b.chat.tap('approve:1:1', RITA);
    await b.send(submit);
    await b.send(submit);
    assert.equal(b.store.item(2), undefined);
    await b.send(approve);
    await b.tap('undo:1:1');
    await b.send(approve);
    assert.equal(b.state()[0], 'waiting');
  });
});

describe('6. a loose message became a change to a draft', () => {
  test('after Edit, a message that is not a reply changes nothing, in any topic', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    await b.tap('edit:1:1');
    const before = b.chat.messages.size;
    await b.say('Buy more flour');
    await b.say('Buy more flour', { topic: 12 });
    await b.say('Buy more flour', { replyTo: 55 });
    await b.bot.idle();
    assert.deepEqual([b.state(), b.chat.messages.size], [['waiting', 1, 'Closed on Monday'], before]);
  });
  test('Edit on two items: each reply goes to the item it answers', async () => {
    const b = bakeryBot();
    await b.say('/notice one');
    await b.say('/notice two');
    await b.tap('edit:1:1');
    const first = b.chat.last.id;
    await b.tap('edit:2:1');
    await b.say('one, changed', { replyTo: first });
    await b.bot.idle();
    assert.deepEqual([b.state(1), b.state(2)], [['waiting', 2, 'one, changed'], ['waiting', 1, 'two']]);
  });
  test('a reply without text, such as a photo, is answered and changes nothing', async () => {
    const b = bakeryBot();
    await b.say('/notice Closed on Monday');
    await b.say('', { replyTo: b.card().id });
    assert.match(b.chat.last.text, /no text in it/);
    assert.deepEqual(b.state(), ['waiting', 1, 'Closed on Monday']);
  });
});

describe('7. the card never showed what was decided', () => {
  test('the same card shows who decided and when it goes out, with only the buttons that make sense', async () => {
    const b = bakeryBot(), look = () => [b.card().text.split('\n')[0], b.card().buttons.map(x => x.text)];
    await b.say('/notice Closed on Monday');
    const id = b.card().id;
    assert.deepEqual(look(), ['#1, version 1. Waiting for a decision.', ['Approve', 'Edit', 'Reject']]);
    await b.tap('reject:1:1');
    assert.deepEqual(look(), ['#1, version 1. Rejected by Rita.', ['Undo']]);
    await b.tap('undo:1:1');
    await b.tap('approve:1:1');
    assert.deepEqual(look(), ['#1, version 1. Approved by Rita. Goes out Tue 12 Jan, 15:00.', ['Undo']]);
    await b.at(AT_15);
    assert.deepEqual(look(), ['#1, version 1. Approved by Rita. Went out, planned for Tue 12 Jan, 15:00.', []]);
    assert.equal(b.card().id, id);
  });
});

describe('8. commands, help and routes were kept in three places', () => {
  test('every command is in the help and in the menu, and works', async () => {
    const b = bakeryBot();
    await b.say('/help');
    assert.deepEqual([...b.chat.last.text.matchAll(/^\/(\w+): \S/gm)].map(m => m[1]), ['notice', 'list', 'hours', 'help']);
    await b.say('/hours');
    assert.equal(b.chat.last.text, 'Notices go out at 08:00 and 15:00 (Europe/Lisbon).');
    await b.say('/list');
    assert.equal(b.chat.last.text, 'Nothing is open.');
    await b.say('/notice Closed on Monday');
    await b.tap('approve:1:1');
    await b.say('/list');
    assert.equal(b.chat.last.text, '#1 scheduled for Tue 12 Jan, 15:00: Closed on Monday');
  });
});

test('nobody else can use it: not a stranger with the same name, not a known person in another chat', async () => {
  const b = bakeryBot();
  await b.say('/notice Closed on Monday');
  const calls = b.chat.calls.length;
  for (const u of [b.chat.tap('approve:1:1', STRANGER), b.chat.say('/notice Free bread', STRANGER), b.chat.tap('approve:1:1', RITA, -200), b.chat.say('/notice Free bread', RITA, { chat: -200 }), b.chat.say('Free bread', STRANGER, { replyTo: b.card().id })]) await b.bot.handle(u);
  assert.deepEqual([b.state()[0], b.store.item(2), b.chat.calls.length], ['waiting', undefined, calls]);
});

test('Telegram is down during a decision: it stands, and the card catches up later', async () => {
  const b = bakeryBot();
  await b.say('/notice Closed on Monday');
  b.chat.down = true;
  await b.tap('approve:1:1');
  await b.at(AT_15);
  assert.deepEqual([b.state()[0], b.out], ['published', ['Closed on Monday']]);
  assert.match(b.card().text, /Waiting for a decision/);
  assert.ok(b.log.length > 0);
  b.chat.down = false;
  await b.at(AT_15 + HOUR);
  assert.match(b.card().text, /Went out/);
  assert.equal([...b.chat.messages.values()].filter(m => m.text.startsWith('#1')).length, 1);
});
