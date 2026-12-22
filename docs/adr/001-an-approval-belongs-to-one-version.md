# 001. An approval belongs to one version

**Status:** accepted

## Context
In the original, the Approve button carried the draft and not its version. The card of an older version stayed in the chat with working buttons, and a tap on it approved whatever the draft said by then.

## Decision
Every button carries the item and the version that was on the card. Every step compares it with the current version inside the transaction. If they differ, nothing changes and the answer says there's a newer one.

Asking for a change already makes the new version, before its text exists. From that moment on, no older card can approve anything.

## Consequences
The old card also loses its buttons, but nothing depends on that: a phone that is behind can still send the old tap. If a change fails, the old text comes back under a new number, and it needs a new look.
