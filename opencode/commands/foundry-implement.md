---
description: Implement one explicitly approved GitHub issue through Code Foundry
agent: foundry-dispatch
---

The operator approves implementation of this issue reference: $ARGUMENTS

Validate the single reference according to your system instructions. Run this
shell command with the validated reference as the final single-quoted argument,
leaving the literal environment reference intact:

`node "$CODE_FOUNDRY_ROOT/scripts/ticket.mjs" implement '<reference>'`

The launcher gets its validation command and server URL from the server
environment. Use a foreground shell call, then relay the launcher's report.
