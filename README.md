# telegram-approvals

Approve things from a Telegram group. An approval is for the exact text that was on the card, and it counts once. Plain code, no model, no dependencies.

A bot with an Approve button is quickly made. It gets hard when the text changes after the card was sent, when somebody taps twice, or when a tap comes from a card that is two versions old. Then something can go out that nobody read.

It started as the Telegram part of my own automation system, where posts and emails wait for my tap. When I went through it afterwards I found eight problems like that. This is a rewrite that closes them. **The bakery, the people and the notices here are invented**, and Telegram is a fake one.

## An invented day

```
$ telegram-approvals demo --settings examples/settings.json
09:00  Rita  /notice Closed on Monday
09:00  card  #1, version 1. Waiting for a decision. | Closed on Monday [Approve] [Edit] [Reject]
09:05  Rita  replies to the card: "Tuesday, not Monday"
09:05  card* #1. A change is being made, asked by Rita. | Closed on Monday
09:06  Rita  taps Approve on the old card
09:06  bot   #1 is being changed right now. Nothing was changed
09:07  card* #1, version 1. There's a newer card below.
09:07  card  #1, version 2. Waiting for a decision. | Closed on Tuesday [Approve] [Edit] [Reject]
09:08  Rita  taps Approve on the old card again
09:08  bot   There's a newer version of #1. Nothing was changed
09:10  Rita  taps Approve on the new card
09:10  card* #1, version 2. Approved by Rita. Goes out Tue 12 Jan, 15:00. | Closed on Tuesday [Undo]
09:12  Rita  types "Buy more flour"
15:00  OUT   Closed on Tuesday
15:00  card* #1, version 2. Approved by Rita. Went out, planned for Tue 12 Jan, 15:00. | Closed on Tuesday
15:01  Rita  taps Reject on the old card
15:01  bot   #1 is already published. Nothing was changed
```

`card*` is a card that was edited in place. In the demo, a stand-in for a slow writer needs two minutes for the change. "Buy more flour" does nothing, because it isn't a reply to a card.

## How it works

```mermaid
stateDiagram-v2
    [*] --> waiting
    waiting --> changing: a reply to the card
    changing --> waiting: new version, new card
    waiting --> scheduled: Approve
    waiting --> rejected: Reject
    scheduled --> waiting: Undo
    rejected --> waiting: Undo
    scheduled --> publishing: its time has come
    publishing --> published: it worked
    publishing --> waiting: a person says it isn't out
```

| What went wrong in the original | What happens here |
|---|---|
| An old card approved whatever the text said by then | An approval belongs to one version ([ADR 001](docs/adr/001-an-approval-belongs-to-one-version.md)) |
| An approval during a change disappeared, without a word | Refused while the change is being made, with the reason |
| Reject on an old card marked a published post as rejected | One table says what is allowed ([ADR 002](docs/adr/002-one-table-of-steps.md)) |
| Two approvals at the same moment got the same time | Check and change are one transaction ([ADR 003](docs/adr/003-check-and-change-in-one-transaction.md)) |
| Two taps at once both passed the check | Same |
| After Edit, an unrelated message hours later became the change | A change is a reply ([ADR 004](docs/adr/004-a-change-is-a-reply.md)) |
| The buttons stayed, and the card never showed what was decided | The card shows who decided and when it goes out ([ADR 006](docs/adr/006-save-first-tell-telegram-second.md)) |
| Commands, help and routes were kept in three places | One list ([ADR 005](docs/adr/005-one-list-of-commands.md)) |

Four of these were shown, at least in part, by running the original's own code on invented data. The others were only read in it. None is known to have happened for real.

## Use

Try the example bot with your own Telegram bot. Put your chat id, your user id and your topics in a copy of `examples/settings.json`. Then:

```
telegram-approvals init --db desk.db
TELEGRAM_TOKEN=... telegram-approvals run --db desk.db --settings settings.json --out published.txt
telegram-approvals history --db desk.db
```

It asks Telegram for news, so it needs no public address and runs from a laptop. For your own bot, write the commands and say what publishing means:

```ts
const commands = commandList([
  { name: 'notice', topic: 'notices', help: 'write a notice', run: (args, { desk, by, topic }) => { desk.submit(args, by, topic); } },
], settings.topics);

const store = Store.open('desk.db'), desk = new Desk({ store, ...settings });
await new Bot({
  store, desk, settings, commands, telegram: connect(token),
  publish: item => putItOnTheDoor(item.text),   // if this throws, the card asks you to look
  write: (text, wish) => rewrite(text, wish),   // optional. Without it, your reply is the new text
}).run();
```

`run()` ends with an error if the token is wrong or a second copy is running. Start it with something that restarts it, but not in a tight loop.

Node ≥ 22.18 runs the TypeScript directly, so there's no build step. The database is the one that comes with Node. Node 22 prints a warning that it's experimental.

## Limits

- **It hasn't run against the real Telegram.** The tests use a fake one, built from the [documentation](https://core.telegram.org/bots/api). The connection itself is tested over HTTP with a local server.
- If the program was off when something was due, it goes out at the next start, however late that is.
- Telegram keeps updates for 24 hours. If the program is off longer, taps and commands from before that are lost.
- Everybody on the list of users may do everything. There are no roles, and nobody is stopped from approving their own text.
- Text only, up to 3500 characters. Editing your own message in Telegram afterwards changes nothing.
- One chat, and one running copy for each bot.
- Nothing is ever deleted from the database, rejected texts included.

## Tests

```
npm test   # 69 tests
```

- **One or more for each of the eight problems**, named after what went wrong.
- **Two real processes** approve the same 25 items at the same moment, and then publish them. Each is approved once and goes out once. With 50 different items, no two get the same time.
- **A process is killed** while publishing. After the restart it asks, and doesn't publish again.
- **Telegram is down** during a decision. The decision stands, and the card catches up.
- **The invented day above** is compared with what the program prints.

To check that the tests guard real behaviour, I took 96 rules and checks out, one at a time. In the first round 18 changes went unnoticed. One of them would have sent the same card twice. Another ignored Telegram's "slow down". Two were code that did nothing useful, and it's gone. The rest have tests now, and the second round caught all 96.

## Non-goals

Voice notes, files, roles, a web page, webhooks, and publishing anywhere in particular.

## How this was built

I built the original, and this repo is a clean-room rewrite of one part of it: no code, commands, texts or data were copied. I used Claude Code as a pair programmer.

## License

MIT
