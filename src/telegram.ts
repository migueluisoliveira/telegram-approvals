/** Calls one method of the Bot API and gives back its result. */
export type Call = (method: string, params?: Record<string, unknown>) => Promise<any>;

/** `code` is Telegram's, or 0 if there was no readable answer. Then nobody knows if it happened. */
export class TelegramError extends Error {
  code: number;
  retryAfter: number | undefined;
  constructor(method: string, code: number, why: string, retryAfter?: number) {
    super(`${method}: ${why}`);
    this.code = code;
    this.retryAfter = retryAfter;
  }
  /** Telegram answered, and didn't like this one message. Anything else is about the connection or the bot. */
  get refused(): boolean { return this.code === 400; }
}

export function connect(token: string, o: { base?: string; timeoutMs?: number } = {}): Call {
  return async (method, params = {}) => {
    const wait = (o.timeoutMs ?? 10_000) + (typeof params.timeout === 'number' ? params.timeout * 1000 : 0);
    let body: any;
    try {
      const answer = await fetch(`${o.base ?? 'https://api.telegram.org'}/bot${token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(wait),
      });
      body = await answer.json();
    } catch {
      // The original error isn't passed on: it can contain the address, and the token is in it.
      throw new TelegramError(method, 0, 'no readable answer from Telegram');
    }
    if (body?.ok !== true) throw new TelegramError(method, Number(body?.error_code) || 0, String(body?.description ?? 'refused without a reason'), body?.parameters?.retry_after);
    return body.result;
  };
}
