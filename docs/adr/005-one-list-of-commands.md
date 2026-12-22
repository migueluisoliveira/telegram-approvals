# 005. One list of commands

**Status:** accepted

## Context
In the original, a command was in three places: the route, the help and the menu. The route was a chain of about 150 "else if".

## Decision
A command is one entry with a name, a help text, an action and maybe a topic. The routing, `/help` and Telegram's own menu are made from that list. Two entries with one name, a missing help text or an unknown topic stop the program when it starts.

## Consequences
A command can't exist without its help text. An action runs inside the transaction and can't wait for anything, so slow work needs a state of its own, like `changing`.
