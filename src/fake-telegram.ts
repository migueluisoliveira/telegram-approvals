import type { Update, User } from './route.ts';
import { TelegramError, type Call } from './telegram.ts';

interface Shown { id: number; text: string; topic: number | undefined; buttons: { text: string; callback_data: string }[]; question: boolean }

/** A chat in memory that refuses what the real one refuses, for the parts used here. */
export class FakeTelegram {
  messages = new Map<number, Shown>();
  /** What a tap got back, in order. */
  answers: string[] = [];
  /** Updates that weren't fetched yet. */
  queue: Update[] = [];
  calls: string[] = [];
  down = false;
  chat: number;
  #ids = 100;
  #updates = 1000;

  constructor(chat: number) { this.chat = chat; }

  call: Call = async (method, p = {}) => {
    this.calls.push(method);
    if (this.down) throw new TelegramError(method, 0, 'no readable answer from Telegram');
    const refuse = (why: string) => { throw new TelegramError(method, 400, `Bad Request: ${why}`); };
    if (method === 'getMe') return { username: 'bakery_bot' };
    if (method === 'setMyCommands') return true;
    if (method === 'getUpdates') return this.queue = this.queue.filter(u => u.update_id >= ((p.offset as number | undefined) ?? 0));
    if (method === 'answerCallbackQuery') {
      if (((p.text as string) ?? '').length > 200) refuse('MESSAGE_TOO_LONG');
      this.answers.push((p.text as string) ?? '');
      return true;
    }
    if (method !== 'sendMessage' && method !== 'editMessageText') return refuse(`the fake doesn't know ${method}`);

    const text = p.text as string, markup = (p.reply_markup ?? {}) as { inline_keyboard?: Shown['buttons'][]; force_reply?: boolean };
    const buttons = (markup.inline_keyboard ?? []).flat();
    if (p.chat_id !== this.chat) refuse('chat not found');
    if (!text) refuse('message text is empty');
    if (text.length > 4096) refuse('message is too long');
    if (buttons.some(b => !b.callback_data || Buffer.byteLength(b.callback_data) > 64)) refuse('BUTTON_DATA_INVALID');
    if (method === 'sendMessage') {
      const id = ++this.#ids;
      this.messages.set(id, { id, text, topic: p.message_thread_id as number | undefined, buttons, question: markup.force_reply === true });
      return { message_id: id };
    }
    const old = this.messages.get(p.message_id as number) ?? refuse('message to edit not found');
    if (old.text === text && JSON.stringify(old.buttons) === JSON.stringify(buttons)) refuse('message is not modified');
    Object.assign(old, { text, buttons });
    return { message_id: old.id };
  };

  /** Somebody types. In a topic, Telegram makes every message a reply to the topic's first one. */
  say(text: string, from: User, o: { topic?: number; replyTo?: number; chat?: number } = {}): Update {
    const reply = o.replyTo ?? o.topic;
    return { update_id: ++this.#updates, message: {
      message_id: ++this.#ids, from, chat: { id: o.chat ?? this.chat }, text,
      ...(o.topic && { message_thread_id: o.topic, is_topic_message: true }), ...(reply && { reply_to_message: { message_id: reply } }),
    } };
  }
  /** Somebody taps. The data can come from a card that has changed since, as on a phone that is behind. */
  tap(data: string, from: User, chat = this.chat): Update {
    return { update_id: ++this.#updates, callback_query: { id: String(this.#updates), from, data, message: { message_id: 1, chat: { id: chat } } } };
  }
  get last(): Shown { return [...this.messages.values()].at(-1)!; }
}
