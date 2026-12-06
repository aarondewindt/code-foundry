---
description: Run the configured approved-ticket queue
agent: foundry-queue
---

Run exactly this command once with the shell tool and its default working directory.
Use a foreground call, then relay the result.

`node "$CODE_FOUNDRY_ROOT/scripts/queue.mjs" run "$CODE_FOUNDRY_QUEUE_REPO"`
