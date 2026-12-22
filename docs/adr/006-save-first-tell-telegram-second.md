# 006. Save first, tell Telegram second

**Status:** accepted

## Context
A decision and its message can't be one transaction. One of them comes first, and the program can stop in between. Telegram also sends an update again if it wasn't confirmed.

## Decision
The decision is saved together with the id of the update, so the same update twice counts once. After that comes the message.

There's no queue of messages to send. Each item remembers the last step its card shows. If there's a newer step, the card is behind, and it's brought up to date now or on the next round. However many steps were missed, that's one edit.

Ids are compared one by one, not as "higher than the last", because Telegram [may start again at a random number](https://core.telegram.org/bots/api#update) after a quiet week.

## Consequences
If Telegram is down, a decision stands and the card is late. The short answer to a tap or a command is only tried once, and can be lost. If Telegram takes a new card but its answer gets lost, the card is sent twice. Both carry the same version, so that's untidy and not dangerous.
