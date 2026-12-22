# 003. Check and change in one transaction

**Status:** accepted

## Context
The original read the state, decided, and then wrote. Two taps at once both passed the check. Two items approved at the same moment were given the same time.

## Decision
Each step is one SQLite transaction that takes the write lock before it reads. The publishing time is unique in the database too, so if the code were wrong, the second write would fail.

Publishing is written down before it happens. If the publishing breaks, takes too long, or the program dies, the item stays in `publishing` and the card asks a person to look. It's never tried again by itself, because for a notice twice is worse than late.

## Consequences
A process that dies between writing and publishing leaves an item that didn't go out until somebody answers the card. The other order would sometimes publish twice, and nobody would know.
