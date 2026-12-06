# Historical OpenCode V1 experiments

The November 2026 trials used OpenCode 1.19.5, host Ollama 0.40.14 and `gpt-oss:20b`. This evidence describes the legacy configuration. The active devcontainer uses OpenCode V2.

- The synthetic clamp task began with three failing tests and ended with five passing tests and byte-identical tests. The model tried an unavailable patch tool and introduced literal patch prefixes before repairing its edits. [Results](a1/results.json) · [Diff](a1/scratch.diff)
- A second run in a disposable worktree actually invoked the project skill. Independent checks covered 7,161 finite combinations and 11 invalid ranges. [Results](a1/worktree-results.json) · [Diff](a1/worktree-trial.diff)
- Continuation by explicit session ID preserved context, but the first continuation recalled previous test results without running tests. A follow-up prompt produced a fresh tool event. The missing-model probe returned HTTP 404 and exit 1. Event logs captured details the final summaries omitted.
- With the V1 server, a client timeout left a session running. Explicit abort restored a warmed session to idle. In a separate cold-start case, provider discovery returned 503 and prompting returned 500 after abort until the server restarted. The V2 CLI and service need their own interruption tests.
- The legacy integration fixtures also exercised recovery and review with scripted responses. Those fixtures establish controller behavior under their inputs. The local-model trials establish a narrow tool-use and coding baseline.

The [exact V1 profile](a1/opencode.example.json) is retained for comparison. The full procedures and legacy integration evidence are available at [legacy commit 958dbe1](https://github.com/aarondewindt/code-foundry/tree/958dbe1f141ab320212051906de10fbf2d1/docs).
