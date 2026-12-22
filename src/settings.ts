import { readFileSync } from 'node:fs';

export interface Settings { chat: number; users: number[]; topics: Record<string, number>; timeZone: string; slots: string[] }

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is number => Number.isSafeInteger(x) && x !== 0;
function isTimeZone(x: unknown): boolean {
  if (typeof x !== 'string') return false;
  try { return Boolean(new Intl.DateTimeFormat('en', { timeZone: x })); } catch { return false; }
}

/** Nothing has a default. An empty list of users stops the program, and doesn't mean "everybody". */
export function parseSettings(raw: unknown): Settings {
  const need = (ok: boolean, what: string) => { if (!ok) throw new Error(`settings: ${what}`); };
  need(isObject(raw), 'not an object');
  const { chat, users, topics, timeZone, slots } = raw as Record<string, unknown>;
  need(isId(chat), 'chat has to be the id of one chat');
  need(Array.isArray(users) && users.length > 0 && users.every(u => isId(u) && u > 0), 'users has to be a list of user ids, with at least one');
  need(isObject(topics) && Object.values(topics).every(t => isId(t) && t > 0), 'topics has to be names with a topic id, or {}');
  need(isTimeZone(timeZone), 'timeZone is missing or unknown');
  need(Array.isArray(slots) && slots.length > 0 && slots.every(s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)), 'slots has to be a list of times like "08:00"');
  need(new Set(slots as string[]).size === (slots as string[]).length, 'slots has the same time twice');
  return raw as unknown as Settings;
}

export function loadSettings(file: string): Settings {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`settings: can't read ${file} (${(e as Error).message})`); }
  return parseSettings(raw);
}
