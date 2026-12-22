# 002. One table says what is allowed

**Status:** accepted

## Context
The original checked the state in Approve and in Undo, but not in Reject. A tap on an old card could mark something that was already posted as rejected.

## Decision
`STEPS` in [states.ts](../../src/states.ts) lists every step, the states it's allowed from and where it leads. What isn't in it isn't allowed. `Desk.step` is the only function that moves an item, for people and for the program itself.

Beside the states a person thinks of, there's `publishing`. It's needed because putting something out can end without a clear yes or no.

## Consequences
A new button without a line in the table does nothing. A test holds a second copy of the table, so a new way to get published can't slip in with another change.
