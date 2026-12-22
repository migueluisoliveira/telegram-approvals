import type { Desk } from './desk.ts';
import { isButton, type Button } from './states.ts';

/** Only the parts of a Telegram update that are used here. */
export interface User { id: number; first_name: string }
export interface Update {
  update_id: number;
  message?: { message_id: number; from?: User; chat: { id: number }; message_thread_id?: number; is_topic_message?: boolean; text?: string; reply_to_message?: { message_id: number } };
  callback_query?: { id: string; from: User; data?: string; message?: { message_id: number; chat: { id: number } } };
}

/** The thread id alone isn't enough: outside topics, Telegram also sets it on ordinary replies. */
export const topicOf = (u: Update): number | undefined => (u.message?.is_topic_message ? u.message.message_thread_id : undefined);

export interface Command {
  name: string;
  help: string;
  /** The topic its cards go to. Without one, they stay where the command was typed. */
  topic?: string;
  /** What it returns is the answer. It runs inside the transaction, so it can't wait for anything. */
  run(args: string, context: { desk: Desk; by: string; topic: number | null }): string | void;
}
export type Commands = ReadonlyMap<string, Command>;

/** The one list that the routing, the help and Telegram's own menu are made from (ADR 005). */
export function commandList(list: Command[], topics: Record<string, number>): Commands {
  const all = new Map<string, Command>();
  const help: Command = { name: 'help', help: 'this list', run: () => [...all.values()].map(c => `/${c.name}: ${c.help}`).join('\n') };
  for (const c of [...list, help]) {
    if (!/^[a-z0-9_]{1,32}$/.test(c.name)) throw new Error(`/${c.name}: a command is 1 to 32 small letters, digits or _`);
    if (all.has(c.name)) throw new Error(`/${c.name} is there twice`);
    if (!c.help.trim() || c.help.length > 256) throw new Error(`/${c.name} needs a help text of at most 256 characters`);
    if (c.topic !== undefined && !Object.hasOwn(topics, c.topic)) throw new Error(`/${c.name}: the settings don't have a topic "${c.topic}"`);
    all.set(c.name, c);
  }
  return all;
}

export type Route =
  | { to: 'nobody'; why: string }
  | { to: 'answer'; says: string }
  | { to: 'command'; command: Command; args: string }
  | { to: 'button'; button: Button; item: number; version: number }
  | { to: 'reply'; message: number; text: string };

/** Decides where an update goes, and touches nothing. */
export function route(u: Update, o: { commands: Commands; bot: string; chat: number; users: number[] }): Route {
  const nobody = (why: string): Route => ({ to: 'nobody', why });
  const from = u.message?.from ?? u.callback_query?.from, chat = (u.message ?? u.callback_query?.message)?.chat.id;
  // The person and the chat. A known person in another group is a stranger too.
  if (!from || !o.users.includes(from.id)) return nobody('not a known user');
  if (chat !== o.chat) return nobody('not the right chat');

  if (u.callback_query) {
    const [, button, item, version] = /^(\w+):(\d+):(\d+)$/.exec(u.callback_query.data ?? '') ?? [];
    if (!button || !isButton(button)) return { to: 'answer', says: "This button isn't known here. Nothing was changed" };
    return { to: 'button', button, item: Number(item), version: Number(version) };
  }

  const text = u.message!.text ?? '';
  const [, name, bot, args = ''] = /^\/([a-z0-9_]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/i.exec(text) ?? [];
  if (name) {
    if (bot && bot.toLowerCase() !== o.bot.toLowerCase()) return nobody('a command for another bot');
    const command = o.commands.get(name.toLowerCase());
    return command ? { to: 'command', command, args } : { to: 'answer', says: `/${name} isn't a command. /help shows the list` };
  }
  // In a topic every message is a "reply" to the topic's first message. The bot looks up whether it's one of its cards.
  if (u.message!.reply_to_message) return { to: 'reply', message: u.message!.reply_to_message.message_id, text };
  return nobody('a loose message');
}
