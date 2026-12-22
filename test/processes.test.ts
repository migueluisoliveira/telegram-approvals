import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Store } from '../src/store.ts';
import { AT_15, bakeryBot, tempFile } from './help.ts';

const run = (...args: string[]) => new Promise<{ out: string; signal: string | null }>(resolve => {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'test/worker.ts', ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.on('close', (_, signal) => resolve({ out, signal }));
});
const IDS = Array.from({ length: 25 }, (_, i) => String(i + 1));

test('two processes approve the same 25 items, then publish them: one approval, one time and one publication each', async t => {
  const db = tempFile(t), out = `${db}.out`, b = bakeryBot({ store: Store.create(db) });
  for (const id of IDS) b.desk.submit(`notice ${id}`, 'Rita');
  const both = (mode: string) => { const at = String(Date.now() + 1000); return Promise.all([run(mode, db, at, out, ...IDS), run(mode, db, at, out, ...IDS)]); };

  const answers = (await both('approve')).flatMap(r => r.out.trim().split('\n'));
  assert.deepEqual([answers.length, answers.filter(a => a === 'true').length], [50, 25]);
  assert.equal(new Set(b.store.inState('scheduled').map(i => i.slot)).size, 25);

  await both('publish');
  assert.deepEqual(readFileSync(out, 'utf8').trim().split('\n').sort(), IDS.map(id => `notice ${id}`).sort());
  b.store.close();
});

test('two processes approve different items at the same moment: no two get the same time', async t => {
  const db = tempFile(t), b = bakeryBot({ store: Store.create(db) }), mine = IDS.map(id => String(Number(id) + 25));
  for (const id of [...IDS, ...mine]) b.desk.submit(`notice ${id}`, 'Rita');
  const at = String(Date.now() + 1000);
  const both = await Promise.all([run('approve', db, at, '-', ...IDS), run('approve', db, at, '-', ...mine)]);
  assert.equal(both.map(r => r.out).join(''), 'true\n'.repeat(50));
  assert.equal(new Set(b.store.inState('scheduled').map(i => i.slot)).size, 50);
  b.store.close();
});

test('the process dies while publishing: after a restart it asks, and never publishes again by itself', async t => {
  const db = tempFile(t), a = bakeryBot({ store: Store.create(db) });
  a.desk.submit('Closed on Monday', 'Rita');
  a.desk.step('approve', 1, 1, 'Rita');
  a.store.close();
  assert.equal((await run('die', db, '0', `${db}.out`, '1')).signal, 'SIGKILL');
  assert.equal(existsSync(`${db}.out`), false);

  const b = bakeryBot({ store: Store.open(db) });
  await b.at(AT_15 + 1);
  assert.deepEqual([b.state()[0], b.out], ['publishing', []]);
  assert.match(b.card().text, /isn't sure/);
  assert.deepEqual(b.card().buttons.map(x => x.text), ["It's out", "It isn't out"]);
  await b.tap('notOut:1:1');
  await b.tap('approve:1:1');
  await b.at(b.store.item(1)!.slot!);
  assert.deepEqual([b.state()[0], b.out], ['published', ['Closed on Monday']]);
  b.store.close();
});
