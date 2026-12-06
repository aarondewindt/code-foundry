---
description: Independently review the checkout against an optional GitHub issue
agent: foundry-dispatch
---

The operator requests review. Optional issue reference: $ARGUMENTS

If present, validate the single reference according to your system instructions.
Run `node "$CODE_FOUNDRY_ROOT/scripts/ticket.mjs" review '<reference>'` with that
reference in single quotes. Omit the argument when no reference was supplied.
Leave the literal environment reference intact and relay the launcher report.
