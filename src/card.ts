import { show } from './slots.ts';
import { BUTTONS } from './states.ts';
import type { Item, LogEntry } from './store.ts';

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** What the chat should show for an item right now: the exact text, and what was decided about it. */
export function card(item: Item, history: LogEntry[], timeZone: string): { text: string; reply_markup: object } {
  const last = history.at(-1)!, who = (step: string) => cut(history.findLast(e => e.step === step)?.by ?? '?', 64);
  const when = item.slot === null ? '' : show(item.slot, timeZone), note = last.note ? ` ${cut(last.note, 150)}.` : '';
  const line = {
    waiting: last.step === 'failed' ? `Still the old text, the change didn't work:${note}` : last.step === 'notOut' ? `It didn't go out, says ${cut(last.by, 64)}.` : 'Waiting for a decision.',
    changing: `A change is being made, asked by ${who('change')}.`,
    scheduled: `Approved by ${who('approve')}. Goes out ${when}.`,
    publishing: `Approved by ${who('approve')}. It should be out, but that isn't sure.${note} Look first, then tap.`,
    published: `Approved by ${who('approve')}. Went out, planned for ${when}.`,
    rejected: `Rejected by ${who('reject')}.`,
  }[item.state];
  const buttons = Object.entries(BUTTONS[item.state]).map(([name, text]) => ({ text, callback_data: `${name}:${item.id}:${item.version}` }));
  // During a change the text is still the old one, so it doesn't get the new number.
  const title = item.state === 'changing' ? `#${item.id}` : `#${item.id}, version ${item.version}`;
  return { text: `${title}. ${line}\n\n${item.text}`, reply_markup: { inline_keyboard: buttons.length ? [buttons] : [] } };
}
