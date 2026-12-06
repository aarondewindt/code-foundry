# Test repository verification

Evidence from December 6, 2026 for [issue #18](https://github.com/aarondewindt/code-foundry/issues/18).

Both runs used OpenCode 2.4.5, host Ollama 0.40.14 with
`ollama/gpt-oss:20b`, Node.js 26.13.0, and the shared profile from Code
Foundry commit `b09b8a6`. The two disposable repositories copied the approved
`examples/ticket/` and `examples/queue/` fixtures and had no Git remotes.
Each used a separate XDG profile and an authenticated loopback server.

| Check | Observed outcome |
| --- | --- |
| Native one-shot automation | The automation used the [queue guide's API procedure](issue-queue.md#native-scheduling) to run `node "$CODE_FOUNDRY_ROOT/scripts/queue.mjs" run file:queue.json`. It completed without a connected UI client. Issue 1 finished before issue 2. Both used base `30d771a` and the queue returned to the clean base branch. |
| Issue 1 | Separate Plan, Build and read-only review sessions ran. Independent `node --test` passed 3 tests and review approved the candidate. Local commit `eab6270`. |
| Issue 2 | Separate Plan, Build and read-only review sessions ran. Independent `node --test` passed 2 tests and review approved the candidate. Local commit `f74a004`. |
| Intake exclusions and duplicates | Issue 3 waited for its locally unintegrated prerequisite. Issues 4 and 5 were excluded by approval and legacy policy. A repeat invocation attempted zero tickets and identified issues 1 and 2 as already completed locally. |
| Stop and resume while idle | The queue's `stop` command caused the next run to return `stopped` with zero attempts. The `resume` command returned `ready` with zero attempts. |
| Session persistence | After a SIGTERM and startup with the same profile and project path, the authenticated session API listed the same automation session and six worker session IDs. The server was idle when stopped. |
| Failed independent validation | In a fresh checkout, `CODE_FOUNDRY_CORRECTIONS=0 node "$CODE_FOUNDRY_ROOT/scripts/ticket.mjs" implement file:queue-issues/1.json 'node --test && exit 42'` reached Build and passed 3 tests before the forced exit 42. The launcher exited 1, reported `blocked`, and left the staged candidate on `ticket/1` at baseline `0a88a81`, with no review or commit. |

The two successful queue reviews approved on the first attempt. In a separate
standalone review, a deliberately seeded regression returned
`Hello, stranger!` for all non-string inputs, contrary to ticket 1. The three
public tests still passed, and the first reviewer (`ollama/gpt-oss:20b`)
approved the flawed candidate. That approval exposed a review miss.

A second standalone review used
`CODE_FOUNDRY_REVIEW_MODEL=ollama/qwen3:14b` with
`node scripts/ticket.mjs review file:queue-issues/1.json` from the fixture
(using the absolute path to the launcher). Session
`ses_db376a8ceffezXoUMA7fd42b1u` requested changes and identified the
non-string regression and the required behavior.

The finding was passed to a native Build session using `ollama/gpt-oss:20b`
(`ses_db3760bd6ffeOMFouJ3NhkCrIK`). After Build corrected the candidate,
`node --test` passed three tests and direct assertions for numeric and
undefined inputs passed. A fresh standalone Qwen review
(`ses_db375a1d6ffeqeRoY01oBLbR8u`) approved. This was a supervised
review-correction cycle using the normal server agents.

A follow-up one-shot automation on the operator's server used a fresh fixture
and an exact project shell permission for the queue command. It exited 0 and
created local commits `d611980` and `0dd0230`. The operator opened the
automatically created issue 2 review session
`ses_db38ab858ffegBNQOePf69f3lV` in Desktop and shared its transcript. It
showed two passing tests, the candidate diff and an approval with no findings.
The automation's shell output was recorded separately from the worker chat.

In a separate fresh run, the operator reported disconnecting and reconnecting
the SSH tunnel without affecting the active Plan session
`ses_db37c6ed1ffeHHDZv1NXDE9jS4`. Server evidence shows that session returned
a plan after emitting prose. The launcher expected a JSON-only response and
stopped at parsing. Build did not start, ticket 2 did not run, and the base
branch remained clean with no ticket commit. An earlier attempt ended with
no final Plan text and also stopped before Build.

A later Chromium run used the existing local browser libraries. After
pairing, Web listed the automation and all six worker sessions. Opening the
issue 2 review displayed the approval.

For active interruption, a separate authenticated server on loopback port
43990 ran the queue with `sleep 45 && node --test` as independent validation.
The queue's `stop` command wrote the stop marker. After validation passed,
`POST /api/session/ses_db3772287ffe62eXznG4hMZ4qU/interrupt` returned
`interrupted: true` for the active review. The queue reported `stopped` with
ticket 1 requiring inspection. Ticket 1 had staged changes and no commit.
Ticket 2 had no attempt record or branch. After SIGTERM and startup on the
same profile, the same Plan, Build and review session IDs were available.
The `resume` command refused to proceed while `active.json` remained.
The interrupted candidate and guard were preserved.

Disconnect and reconnect were observed at Plan, with no successful
end-to-end ticket outcome in that run. The server restart followed the
explicit interruption and queue exit.

The test used local manifests and made no remote pushes, merges, deployments
or changes to Vela. Keep the workflow on synthetic fixtures for now. The observed Plan
response-format failures and missed seeded regression make unattended use
against Vela premature.
