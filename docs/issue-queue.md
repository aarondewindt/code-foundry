# Run the approved issue queue

Use one queue per approved checkout on the [persistent OpenCode
server](opencode-server.md). The queue calls the [single-ticket
workflow](single-ticket.md) for each issue. OpenCode owns the automation trigger
and session history. The queue applies approval, dependency, Git and stop
checks before launching another ticket.

## Configure and launch

Start the server from the target checkout on its clean integration branch.
Set these in the server's environment before startup. The approval label names
an existing GitHub label applied by the operator to individual issues.

```bash
export CODE_FOUNDRY_ROOT=/absolute/path/to/code-foundry
export CODE_FOUNDRY_SERVER=http://127.0.0.1:4096
export CODE_FOUNDRY_QUEUE_REPO=owner/repo
export CODE_FOUNDRY_APPROVAL_LABEL=approved
export CODE_FOUNDRY_VALIDATION='node --test'
```

Set `OPENCODE_PASSWORD` as in the server guide. Authenticate `gh` inside the
devcontainer so the queue can read the specified repository. The launcher
accepts one GitHub project per checkout because ticket branch names use issue
numbers. Set `CODE_FOUNDRY_QUEUE_BASE` to enforce the expected integration branch.
Without it, the current clean branch is used. Change the target or validation
command only in the trusted server environment.

Use `/foundry-queue`, `/foundry-queue-stop` and `/foundry-queue-resume` in
Desktop or Web. Configure the project's `foundry-queue` agent to allow these
exact shell resources. Shell variable names in the permission values are
literal.

```json
{
  "agents": {
    "foundry-queue": {
      "permissions": [
        { "action": "shell", "resource": "node \"$CODE_FOUNDRY_ROOT/scripts/queue.mjs\" run \"$CODE_FOUNDRY_QUEUE_REPO\"", "effect": "allow" },
        { "action": "shell", "resource": "node \"$CODE_FOUNDRY_ROOT/scripts/queue.mjs\" stop", "effect": "allow" },
        { "action": "shell", "resource": "node \"$CODE_FOUNDRY_ROOT/scripts/queue.mjs\" resume", "effect": "allow" }
      ]
    }
  }
}
```

Merge these settings into the existing project file. For headless operation,
use the same environment from the project directory on the server:

```bash
node "$CODE_FOUNDRY_ROOT/scripts/queue.mjs" run "$CODE_FOUNDRY_QUEUE_REPO"
node "$CODE_FOUNDRY_ROOT/scripts/queue.mjs" stop
node "$CODE_FOUNDRY_ROOT/scripts/queue.mjs" resume
```

`stop` pauses intake and lets the active ticket finish. `resume` clears the
pause. It starts no work by itself. For immediate interruption, issue the
queue stop command first, then use the native Stop control on the active
dispatcher or worker and check the queue record, worker sessions and Git
state before resuming. Use a separate session for pause controls.

## Selection, results and recovery

- Each invocation snapshots open issues with the configured approval label.
  It sorts by `CODE_FOUNDRY_PRIORITY_LABELS` in order, then by ascending issue
  number. Defaults are `priority:high,priority:medium,priority:low`.
  `CODE_FOUNDRY_EXCLUDE_LABELS` defaults to `legacy,blocked`.
- Issue, label and dependency state are read again before dispatch. The ticket
  workflow rechecks approval and exclusion at intake. Open or unresolved
  blockers postpone work. If the checkout has a local prerequisite branch,
  its commit must also be an ancestor of the queue base. A squash merge may
  require the operator to reconcile the old local branch before it unblocks.
- The queue runs one ticket at a time from the same base commit. After a
  successful validated and reviewed local commit, it returns to the base
  branch without integrating the ticket. An explicit clean planning blocker is
  recorded and the runner goes on. Other failures stop for inspection. Ticket
  branches, attempted issue records and remote issue status prevent duplicate
  processing. The runner creates no GitHub labels, comments, commits or merges
  remotely.
- The queue lock and records live under `code-foundry-queue/` in Git's common
  directory. Each attempt saves a report and a launcher log. A durable
  `active.json` guard blocks later runs after an interruption or ambiguous
  failure. After verifying the launcher and server workers have stopped,
  examine the branch, preserve candidate changes and logs, and remove that
  guard only when safe to continue. A hard kill can also leave a lock. Check
  its PID and server work before removing it. Leave the per-issue record in
  place to skip a failed issue on later runs. An explicit retry requires
  reconciling its branch and archiving the prior record.
- Each invocation attempts up to `CODE_FOUNDRY_QUEUE_LIMIT` tickets (default
  10). `CODE_FOUNDRY_TICKET_SECONDS` bounds each ticket launcher (default
  1200 seconds). Native worker sessions are separate server tasks. If the
  launcher times out, the guard stays in place. Inspect and interrupt any
  remaining worker sessions before clearing it. The single-ticket correction
  limit still applies. The queue does not retry failed tickets automatically.

Use the checkout exclusively while the queue runs. The lock coordinates queue
invocations in the same Git repository. Keep independently launched ticket
workflows and manual edits out of that checkout until the queue stops.

## Native scheduling

Prefer a native OpenCode shell automation scoped to the project's session.
It runs the same fixed queue command while the server is up. To set one up
through the experimental v2.4.5 API, run this inside the devcontainer with the
server environment. Replace the time with an appropriate one-shot or cron
trigger. The saved command uses the environment of the server that runs it.

```bash
session=$(curl -fsSu "opencode:$OPENCODE_PASSWORD" \
  -H 'Content-Type: application/json' -d '{"title":"Approved issue queue"}' \
  "$CODE_FOUNDRY_SERVER/api/session" |
  node -p 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).data.id')
test -n "$session" && node -e '
  console.log(JSON.stringify({
    name: "Approved issue queue", sessionID: process.argv[1],
    trigger: {type: "at", at: "in 2 minutes"},
    action: {type: "shell", command: "node \"$CODE_FOUNDRY_ROOT/scripts/queue.mjs\" run \"$CODE_FOUNDRY_QUEUE_REPO\""}
  }))
' "$session" | curl -fsSu "opencode:$OPENCODE_PASSWORD" \
  -H 'Content-Type: application/json' -d @- "$CODE_FOUNDRY_SERVER/api/experimental/automation"
```

Use the native Automations view to pause future triggers and the queue's stop
command to pause intake during a run. Native sessions for planning, Build and
review appear in the project's session history. The automation is a trigger
and does not replace the per-checkout lock or interruption guard. Leave
recurring automation disabled until missed triggers and restarts are tested
for the target checkout. The headless command is also suitable for a local
user service or timer if native scheduling cannot meet the project's needs.

## Disposable reproduction

Copy `examples/ticket/` to a new disposable checkout and overlay
`examples/queue/`. Commit the synthetic baseline locally before launching the
server in that checkout. Set `CODE_FOUNDRY_QUEUE_REPO=file:queue.json` and
`CODE_FOUNDRY_APPROVAL_LABEL=approved` in the fixture server. The manifest is
for local synthetic testing and does not query GitHub. It includes two
approved tickets, one dependent on a locally unmerged prerequisite, one
unapproved issue and one legacy issue.

## Observed verification

OpenCode 2.4.5 on the disposable project used host Ollama 0.40.14 and
`ollama/gpt-oss:20b`. A native one-shot shell automation fired with no client
connected. It processed ticket 1 before ticket 2 and created separate local
commits `e3b0db8` and `d0eab43` from the same base. Direct validation and
independent review passed for both. The base checkout stayed clean. Native Web
listed the automation session and all six worker sessions, and displayed the
second ticket's approval. Repeat intake started no tickets and excluded the
unapproved and legacy fixtures, both completed tickets and the dependent ticket
with a locally unmerged prerequisite.

A second native command started a queue with two further disposable tickets.
An overlapping launcher failed to acquire the lock. A pause requested during
the first active ticket let it finish and kept the next ticket unstarted.
The native pause command also wrote the stop marker. Resuming by itself
started no work. A separate one-second launcher timeout left an attempt record
and active guard. Another launch refused to proceed, and the timed-out ticket
had no new branch or commit.

The live model checks used local issue fixtures. A separate authenticated,
read-only GitHub check used the same intake functions. The existing
`area:environment` label returned open issues #18 and #19, and a nonexistent
label returned no issues. The dependency check identified #17 as an open
blocker for #18 and found that #17's blockers, #16 and #20, were completed.
The test label was used only as a read filter. No GitHub tickets were
dispatched or changed.

Recurring triggers and missed-run recovery were not exercised. Test those on
the target server before leaving recurring automation enabled.
