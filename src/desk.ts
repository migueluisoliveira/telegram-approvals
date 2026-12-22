import { slotsAfter } from './slots.ts';
import { IS, next, type Step } from './states.ts';
import type { Item, Store } from './store.ts';

/** A card is one Telegram message of at most 4096 characters, and the first lines are ours. */
export const MAX_TEXT = 3500;

export function readText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new Error("there's no text in it");
  if (text.length > MAX_TEXT) throw new Error(`it has ${text.length} characters, and ${MAX_TEXT} is the limit`);
  return text;
}

export type Result = { ok: true; item: Item } | { ok: false; why: string };

export class Desk {
  #store: Store;
  #timeZone: string;
  #times: string[];
  #now: () => number;

  constructor(o: { store: Store; timeZone: string; slots: string[]; now?: () => number }) {
    this.#store = o.store;
    this.#timeZone = o.timeZone;
    this.#times = o.slots;
    this.#now = o.now ?? Date.now;
  }

  submit(raw: string, by: string, topic: number | null = null): Item {
    const text = readText(raw);
    return this.#store.transaction(() => {
      const id = this.#store.add(text, topic);
      this.#store.log({ item: id, version: 1, at: this.#now(), step: 'submit', by, note: null });
      return this.#store.item(id)!;
    });
  }

  /** Would this step be allowed? Changes nothing. */
  check(step: Step, id: number, version: number): Result {
    const item = this.#store.item(id);
    const no = (why: string): Result => ({ ok: false, why: `${why}. Nothing was changed` });
    if (!item) return no(`#${id} doesn't exist`);
    if (item.version !== version) return no(item.state === 'changing' ? `#${id} ${IS.changing}` : `There's a newer version of #${id}`);
    if (!next(step, item.state)) return no(`#${id} ${IS[item.state]}`);
    return { ok: true, item };
  }

  /** The only way an item changes. `version` is the one the person was looking at (ADR 001). */
  step(step: Step, id: number, version: number, by: string, o: { wish?: string; text?: string; note?: string } = {}): Result {
    return this.#store.transaction(() => {
      const checked = this.check(step, id, version);
      if (!checked.ok) return checked;
      const { item } = checked, state = next(step, item.state)!;
      let slot = state === 'waiting' ? null : item.slot;
      if (step === 'approve') {
        slot = this.#freeSlot();
        if (slot === null) return { ok: false, why: "There's no free time within a year. Nothing was changed" };
      }
      // Asking for a change already makes a new version, so from here on the old card can't approve anything.
      if (step === 'change') this.#store.setText(id, ++version, item.text);
      if (step === 'changed') this.#store.setText(id, version, readText(o.text));
      this.#store.set(id, { version, state, slot, wish: step === 'change' ? readText(o.wish) : null });
      this.#store.log({ item: id, version, at: this.#now(), step, by, note: o.note ?? o.wish ?? null });
      return { ok: true, item: this.#store.item(id)! };
    });
  }

  /** Writes something down about an item without moving it. */
  note(item: Item, step: string, note: string): void {
    this.#store.log({ item: item.id, version: item.version, at: this.#now(), step, by: 'the program', note });
  }

  due(): Item[] { return this.#store.inState('scheduled').filter(i => i.slot! <= this.#now()); }
  open(): Item[] { return this.#store.inState('waiting', 'changing', 'scheduled', 'publishing'); }

  #freeSlot(): number | null {
    for (const slot of slotsAfter(this.#now(), this.#timeZone, this.#times)) if (!this.#store.isTaken(slot)) return slot;
    return null;
  }
}
