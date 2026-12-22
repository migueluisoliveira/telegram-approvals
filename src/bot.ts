import { card } from './card.ts';
import { readText, type Desk } from './desk.ts';
import { route, topicOf, type Commands, type Route, type Update } from './route.ts';
import type { Settings } from './settings.ts';
import type { Item, Store } from './store.ts';
import { TelegramError, type Call } from './telegram.ts';

export interface BotOptions {
  store: Store;
  desk: Desk;
  settings: Settings;
  commands: Commands;
  telegram: Call;
  /** Puts it out. If it throws or takes too long, nobody knows if it's out, so it's never tried again by itself. */
  publish(item: Item): Promise<unknown>;
  /** Makes the new text. Without one, the reply is the new text. */
  write?(text: string, wish: string): Promise<string>;
  log?(line: string): void;
  publishTimeoutMs?: number;
  writeTimeoutMs?: number;
  /** The pause after a failed call. */
  pauseMs?: number;
}
type Answer = { says?: string; ask?: { item: number; version: number }; alert?: boolean };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** The timer doesn't keep a program open that wants to stop. */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`no answer within ${ms / 1000} seconds`)), ms).unref(); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class Bot {
  #o: BotOptions;
  #name = '';
  #writing = new Map<string, Promise<void>>();
  #cards: Promise<void> = Promise.resolve();

  constructor(o: BotOptions) { this.#o = o; }

  /** Runs until Telegram says this bot can't go on (wrong token, or a second copy is running). */
  async run(): Promise<never> {
    const { telegram, commands, settings } = this.#o;
    let offset: number | undefined;
    while (true) {
      let updates: Update[] = [];
      try {
        if (!this.#name) {
          this.#name = (await telegram('getMe')).username;
          await telegram('setMyCommands', { commands: [...commands.values()].map(c => ({ command: c.name, description: c.help })), scope: { type: 'chat', chat_id: settings.chat } });
        }
        updates = await telegram('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
      } catch (e) {
        if (!(e instanceof TelegramError) || [401, 404, 409].includes(e.code)) throw e;
        this.#log(e.message);
        await sleep(e.retryAfter ? e.retryAfter * 1000 : this.#o.pauseMs ?? 5000);
      }
      for (const u of updates) {
        await this.handle(u);
        offset = u.update_id + 1;
      }
      await this.tick();
    }
  }

  /** Decide and save first, tell Telegram second (ADR 006). */
  async handle(u: Update): Promise<void> {
    const { store, commands, settings } = this.#o;
    const r = route(u, { commands, bot: this.#name, chat: settings.chat, users: settings.users });
    if (r.to === 'nobody') return;
    const by = (u.message?.from ?? u.callback_query!.from).first_name;
    const answer = store.once(u.update_id, () => this.#decide(r, by, topicOf(u) ?? null)) ?? {};
    await this.#cardsUpToDate();
    await this.#answer(u, answer);
  }

  #decide(r: Exclude<Route, { to: 'nobody' }>, by: string, topic: number | null): Answer {
    const { store, desk, settings } = this.#o;
    if (r.to === 'answer') return { says: r.says, alert: true };
    try {
      // A transaction of its own: if the command breaks, its changes go, and the update still counts as handled.
      return store.transaction((): Answer => {
        if (r.to === 'command') {
          const to = r.command.topic === undefined ? topic : settings.topics[r.command.topic]!;
          return { says: r.command.run(r.args, { desk, by, topic: to }) ?? undefined };
        }
        if (r.to === 'button') {
          const result = r.button === 'edit' ? desk.check('change', r.item, r.version) : desk.step(r.button, r.item, r.version, by);
          if (!result.ok) return { says: result.why, alert: true };
          return r.button === 'edit' ? { ask: { item: r.item, version: r.version } } : {};
        }
        const message = store.message(r.message);
        if (!message) return {};
        const result = desk.step('change', message.item, message.version, by, { wish: readText(r.text) });
        return result.ok ? {} : { says: result.why };
      });
    } catch (e) {
      return { says: `That didn't work: ${whyOf(e)}. Nothing was changed`, alert: true };
    }
  }

  /** If this fails, the answer is lost and the decision isn't. The card shows it later. */
  async #answer(u: Update, { says, ask, alert }: Answer): Promise<void> {
    const { telegram, settings, store } = this.#o, tap = u.callback_query;
    try {
      // Always, also without a text: until then the button keeps spinning.
      if (tap) await telegram('answerCallbackQuery', { callback_query_id: tap.id, text: says?.slice(0, 200), show_alert: alert === true });
      else if (says) await telegram('sendMessage', { chat_id: settings.chat, message_thread_id: topicOf(u), text: says.slice(0, 4096) });
      if (ask) {
        const topic = store.item(ask.item)!.topic ?? undefined;
        const { message_id } = await telegram('sendMessage', {
          chat_id: settings.chat, message_thread_id: topic, reply_markup: { force_reply: true },
          text: `Reply to this message to change #${ask.item}, version ${ask.version}.`,
        });
        store.addMessage({ id: message_id, item: ask.item, version: ask.version, kind: 'question' });
      }
    } catch (e) {
      this.#failed(e);
    }
  }

  /** Everything that doesn't start with a message: changes to write, things to publish, cards that are behind. */
  async tick(): Promise<void> {
    for (const item of this.#o.store.inState('changing')) this.#startWriting(item);
    for (const item of this.#o.desk.due()) await this.#publish(item);
    await this.#cardsUpToDate();
  }

  /** Waits for the changes that are being written. */
  async idle(): Promise<void> { await Promise.all(this.#writing.values()); }

  async #publish(item: Item): Promise<void> {
    const { desk, publish, publishTimeoutMs } = this.#o;
    // Written down first, so two programs or a restart can't publish it twice (ADR 003).
    if (!desk.step('publish', item.id, item.version, 'the clock').ok) return;
    try {
      await within(publish(item), publishTimeoutMs ?? 60_000);
    } catch (e) {
      return desk.note(item, 'unsure', whyOf(e));
    }
    desk.step('out', item.id, item.version, 'the program');
  }

  #startWriting(item: Item): void {
    const { desk, write = async (_: string, wish: string) => wish, writeTimeoutMs } = this.#o, key = `${item.id}:${item.version}`;
    if (this.#writing.has(key)) return;
    const work = async () => {
      let text: string;
      try {
        text = readText(await within(write(item.text, item.wish!), writeTimeoutMs ?? 300_000));
      } catch (e) {
        desk.step('failed', item.id, item.version, 'the program', { note: whyOf(e) });
        return;
      }
      desk.step('changed', item.id, item.version, 'the program', { text });
    };
    this.#writing.set(key, work().finally(() => this.#writing.delete(key)).then(() => this.#cardsUpToDate()));
  }

  /** One at a time, or two of them could send the same card. */
  #cardsUpToDate(): Promise<void> {
    return this.#cards = this.#cards.then(async () => {
      for (const item of this.#o.store.notShown()) {
        try {
          await this.#show(item);
        } catch (e) {
          this.#failed(e);
          if (!(e as TelegramError).refused) return;   // no connection, so the others would fail too
        }
      }
    });
  }

  async #show(item: Item): Promise<void> {
    const { store, telegram, settings } = this.#o, chat_id = settings.chat;
    const content = card(item, store.history(item.id), settings.timeZone), cards = store.cards(item.id);
    // While a change is being made, the card with the old text says so. The new text gets a new card, because an edited one makes no sound.
    const current = item.state === 'changing' ? cards[0] : cards.find(c => c.version === item.version);
    const shown = current !== undefined && await this.#edit(current.id, content);
    if (!shown) {
      const { message_id } = await telegram('sendMessage', { chat_id, message_thread_id: item.topic ?? undefined, ...content });
      store.addMessage({ id: message_id, item: item.id, version: item.version, kind: 'card' });
    }
    for (const old of cards) {
      if (old === current && shown) continue;
      await this.#edit(old.id, { text: `#${item.id}, version ${old.version}. There's a newer card below.`, reply_markup: { inline_keyboard: [] } });
      store.retire(old.id);
    }
    store.setShown(item.id, item.last);
  }

  /** False if the message is gone. */
  async #edit(message_id: number, content: object): Promise<boolean> {
    try {
      await this.#o.telegram('editMessageText', { chat_id: this.#o.settings.chat, message_id, ...content });
      return true;
    } catch (e) {
      if (!(e instanceof TelegramError) || !e.refused) throw e;
      return e.message.includes('message is not modified');
    }
  }

  /** A failed call to Telegram is written to the log. Any other error stops the program. */
  #failed(e: unknown): void {
    if (!(e instanceof TelegramError)) throw e;
    this.#log(e.message);
  }
  #log(line: string): void { (this.#o.log ?? console.error)(line); }
}
