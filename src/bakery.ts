import { show } from './slots.ts';
import type { Command } from './route.ts';
import type { Settings } from './settings.ts';

/** The example: an invented bakery that approves its own notices. */
export const bakery = (s: Settings): Command[] => [
  { name: 'notice', topic: 'notices', help: 'write a notice, for example /notice Closed on Monday', run: (args, { desk, by, topic }) => { desk.submit(args, by, topic); } },
  { name: 'list', help: 'the notices that are still open', run: (_, { desk }) =>
    desk.open().map(i => `#${i.id} ${i.state}${i.slot ? ` for ${show(i.slot, s.timeZone)}` : ''}: ${i.text.slice(0, 60)}`).join('\n') || 'Nothing is open.' },
  { name: 'hours', help: 'when notices go out', run: () => `Notices go out at ${s.slots.join(' and ')} (${s.timeZone}).` },
];
