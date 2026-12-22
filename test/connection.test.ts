import assert from 'node:assert/strict';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { connect, TelegramError } from '../src/telegram.ts';
import { bakeryBot, RITA } from './help.ts';

const TOKEN = 'invented-token';
async function server(t: TestContext, listener: RequestListener): Promise<string> {
  const s = createServer(listener).listen(0, '127.0.0.1');
  await new Promise(r => s.once('listening', r));
  t.after(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
/** The fake Telegram behind real HTTP. `before` can answer first, as [status, body]. */
const overHttp = (t: TestContext, call: ReturnType<typeof connect>, before: (method: string, params: any) => [number, unknown] | undefined) => server(t, async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const [, bot, method] = req.url!.split('/') as [string, string, string], params = JSON.parse(body);
  const send = (status: number, x: unknown) => { res.writeHead(status).end(typeof x === 'string' ? x : JSON.stringify(x)); };
  if (bot !== `bot${TOKEN}`) return send(401, { ok: false, error_code: 401, description: 'Unauthorized' });
  const first = before(method, params);
  if (first) return send(...first);
  try { send(200, { ok: true, result: await call(method, params) }); } catch (e) { send(400, { ok: false, error_code: 400, description: (e as Error).message }); }
});
const failure = (work: Promise<unknown>) => work.then(() => assert.fail('it worked'), e => e as TelegramError);

test('the whole way over HTTP: a command, a tap, a server that breaks and a "slow down" in between', async t => {
  let polls = 0;
  const asked: any[] = [], times: number[] = [], b = bakeryBot();
  b.chat.queue = [b.chat.say('/notice Closed on Monday', RITA), b.chat.tap('approve:1:1', RITA)];
  const base = await overHttp(t, b.chat.call, (method, params) => {
    if (method !== 'getUpdates') return undefined;
    asked.push(params.offset);
    times.push(performance.now());
    polls++;
    if (polls === 1) return [502, '<html>Bad Gateway</html>'];
    if (polls === 2) return [429, { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 0.1 } }];
    if (polls === 5) return [409, { ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request' }];
    return undefined;
  });
  const bot = bakeryBot({ store: b.store, telegram: connect(TOKEN, { base }) });
  const end = await failure(bot.bot.run());
  assert.equal(end.code, 409);
  assert.equal(b.state()[0], 'scheduled');
  assert.match(b.card().text, /Approved by Rita/);
  assert.deepEqual(bot.log, ['getUpdates: no readable answer from Telegram', 'getUpdates: Too Many Requests']);
  // The next question confirms what was handled, and not before.
  assert.deepEqual(asked, [undefined, undefined, undefined, 1003, 1003]);
  assert.ok(times[2]! - times[1]! >= 95, 'it waits as long as Telegram asked');
  assert.equal(b.chat.calls.filter(c => c === 'setMyCommands').length, 1);
});

test('a long poll may take longer than other calls', async t => {
  const base = await server(t, (_, res) => { setTimeout(() => res.end('{"ok":true,"result":[]}'), 150); }), call = connect(TOKEN, { base, timeoutMs: 50 });
  assert.deepEqual(await call('getUpdates', { timeout: 1 }), []);
  assert.equal((await failure(call('getMe'))).code, 0);
});

test('a wrong token stops the program instead of trying for ever', async t => {
  const b = bakeryBot(), base = await overHttp(t, b.chat.call, () => undefined);
  assert.equal((await failure(bakeryBot({ telegram: connect('wrong', { base }) }).bot.run())).code, 401);
});

test('the token is in no error, whatever goes wrong', async t => {
  const silent = await server(t, () => {}), closed = 'http://127.0.0.1:1';
  for (const base of [silent, closed, 'not an address']) {
    const e = await failure(connect(TOKEN, { base, timeoutMs: 30 })('getMe'));
    assert.deepEqual([e.code, e instanceof TelegramError], [0, true]);
    assert.ok(!`${e.stack}${JSON.stringify(e)}${String(e.cause)}`.includes(TOKEN), base);
  }
});
