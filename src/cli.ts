#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { bakery } from './bakery.ts';
import { Bot } from './bot.ts';
import { demo } from './demo.ts';
import { Desk } from './desk.ts';
import { commandList } from './route.ts';
import { loadSettings } from './settings.ts';
import { Store } from './store.ts';
import { connect } from './telegram.ts';

const USAGE = `telegram-approvals <command>

  demo    --settings <file>                            an invented day with a fake Telegram, no token needed
  init    --db <file>                                  create the file for the items and decisions
  run     --db <file> --settings <file> --out <file>   the example bot. What goes out is added to --out
  history --db <file>                                  every step that was written down

"run" reads the bot's token from TELEGRAM_TOKEN.`;

async function main(): Promise<void> {
  const { values: v, positionals: [command, ...rest] } = parseArgs({
    allowPositionals: true,
    options: { db: { type: 'string' }, settings: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (v.help) return console.log(USAGE);
  if (rest.length) throw new Error(USAGE);
  if (command === 'demo' && v.settings) return console.log((await demo(loadSettings(v.settings))).join('\n'));
  if (command === 'init' && v.db) return Store.create(v.db).close(), console.log(`created ${v.db}`);
  if (command === 'history' && v.db) {
    for (const e of Store.open(v.db).history()) console.log(`${new Date(e.at).toISOString()}  #${e.item} version ${e.version}  ${e.step} by ${e.by}${e.note ? `  (${e.note})` : ''}`);
    return;
  }
  if (command !== 'run' || !v.db || !v.settings || !v.out) throw new Error(USAGE);
  const token = process.env.TELEGRAM_TOKEN, settings = loadSettings(v.settings), out = v.out;
  if (!token) throw new Error('TELEGRAM_TOKEN is missing');
  const commands = commandList(bakery(settings), settings.topics), store = Store.open(v.db);
  const publish = async ({ text }: { text: string }) => appendFileSync(out, `${text}\n`);
  await new Bot({ store, desk: new Desk({ store, ...settings }), settings, commands, telegram: connect(token), publish }).run();
}

main().catch(e => { console.error((e as Error).message); process.exitCode = 1; });
