# 004. A change is a reply

**Status:** accepted

## Context
In the original, tapping Edit made the bot wait for the next message, with no time limit. Hours later, an unrelated message in most other topics became a change to the draft.

## Decision
The bot never waits for "the next message". A change is a reply to the card, or to the question that Edit sends. That message belongs to one version, so the reply does too. Any other message is ignored.

Inside a topic, Telegram makes every message a reply to the topic's first one. So the bot looks up whether the message replied to is one of its own.

## Consequences
Two changes to two items can be open at the same time without mixing. The bot also works with Telegram's privacy mode on, where it only gets commands and replies and can't read the rest of the group.
