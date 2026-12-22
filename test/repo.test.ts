import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bakeryBot, tempFile } from './help.ts';
import { Store } from '../src/store.ts';

const HOSTS = ['github.com', 'core.telegram.org', 'api.telegram.org', '127.0.0.1'];
// This checks what is allowed, not what is forbidden: a public list of names to hide would give them away.
function strangers(text: string): string[] {
  const out: string[] = [];
  for (const [whole, host] of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) if (!HOSTS.includes(host!.toLowerCase())) out.push(whole);
  for (const [email] of text.matchAll(/[\w.+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/gi)) out.push(email);
  // Telegram ids and tokens are long numbers.
  for (const [id] of text.matchAll(/\b\d{8,}\b/g)) out.push(id);
  return out;
}
const cli = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.ts', ...args], { encoding: 'utf8', env: { ...process.env, TELEGRAM_TOKEN: '' } });

test('the check itself notices a link, an email and a Telegram id', () => {
  for (const f of ['https:' + '//shop.example/x', 'ana@shop.' + 'example', '-100' + '12345' + '67890', '12345' + '678:AAE']) assert.equal(strangers(`see ${f} here`).length, 1, f);
});
test('there are no ids, emails or unknown links in this repo', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).trim().split('\n').filter(f => f !== 'package-lock.json' && !f.startsWith('.github/'));
  assert.ok(files.length > 25);
  for (const f of files) assert.deepEqual(strangers(readFileSync(f, 'utf8')), [], f);
});

test('the invented day in the README is what the program prints', () => {
  const [, command, shown] = /```\n\$ telegram-approvals (.*)\n([\s\S]*?)\n```/.exec(readFileSync('README.md', 'utf8'))!;
  const out = cli(...command!.split(' '));
  assert.equal(out.stdout.trimEnd(), shown);
  assert.equal(out.status, 0);
});

test('the command line refuses to guess', t => {
  const db = tempFile(t), s = 'examples/settings.json';
  for (const [args, says] of [[[], /<command>/], [['rum'], /<command>/], [['init'], /<command>/], [['init', 'x', '--db', db], /<command>/], [['run', '--db', db, '--settings', s], /<command>/], [['run', '--db', db, '--settings', s, '--out', 'x'], /TELEGRAM_TOKEN is missing/], [['history', '--db', db], /doesn't exist/], [['demo', '--settings', 'nope.json'], /can't read nope.json/]] as [string[], RegExp][]) {
    const out = cli(...args);
    assert.equal(out.status, 1, args.join(' '));
    assert.match(out.stderr, says);
  }
  assert.equal(cli('init', '--db', db).stdout, `created ${db}\n`);
  assert.match(cli('init', '--db', db).stderr, /already exists/);
});
test('the history shows every step', async t => {
  const db = tempFile(t), b = bakeryBot({ store: Store.create(db) });
  await b.say('/notice Closed on Monday');
  await b.tap('approve:1:1');
  b.store.close();
  assert.match(cli('history', '--db', db).stdout, /^2027-01-12T09:00:00.000Z  #1 version 1  submit by Rita\n.*approve by Rita\n$/);
});
