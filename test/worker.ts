// Runs as its own process in processes.test.ts.
import { appendFileSync } from 'node:fs';
import { bakeryBot, AT_15, TUESDAY } from './help.ts';
import { Store } from '../src/store.ts';

const [mode, db, startAt, out, ...ids] = process.argv.slice(2) as [string, string, string, string, ...string[]];
const b = bakeryBot({ store: Store.open(db), publish: async i => {
  if (mode === 'die') process.kill(process.pid, 'SIGKILL');
  appendFileSync(out, `${i.text}\n`);
} });
for (const [n, id] of ids.entries()) {
  // A new start for every item. With only one, a process that gets ahead stays ahead and nothing collides.
  while (Date.now() < Number(startAt) + n * 20);
  if (mode === 'approve') process.stdout.write(`${b.desk.step('approve', Number(id), 1, 'Rita').ok}\n`);
  else {
    // Everything that is due up to this item's time.
    b.clock.now = Math.max(TUESDAY, AT_15, b.store.item(Number(id))!.slot ?? 0);
    await b.bot.tick();
  }
}
