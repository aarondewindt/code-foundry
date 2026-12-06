---
description: Pause the queue before it starts another ticket
agent: foundry-queue
---

Run exactly this command once with the shell tool and its default working directory.

`node "$CODE_FOUNDRY_ROOT/scripts/queue.mjs" stop`

Report that the pause takes effect before the next ticket. An active ticket
can finish unless it is separately interrupted.
