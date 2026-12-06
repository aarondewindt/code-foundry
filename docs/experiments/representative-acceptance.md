# Representative acceptance

This report records local evidence for [Code Foundry issue #10](https://github.com/aarondewindt/code-foundry/issues/10).
The fixture exercises a small JavaScript change with deterministic tests, a
disposable Git worktree, and an isolated synthetic PostgreSQL 18/pgvector
environment. Its review criterion deliberately requires a source comment that
the automated tests do not check.

```sh
yarn install --immutable
yarn check
CF_INTEGRATION_IMAGES=/absolute/path/reviewed-images.tar yarn test:integration --review
```

The VM uses the approved worker and database images, the pinned OpenCode
binary, a read-only GitHub transport stub and scripted model responses. The
first issue intake is blocked until the fixture closes its dependency. The VM
also prepares a second task for comparison during cleanup. The first cluster's
synthetic source is created inside its disposable task volume. The other
cluster, shared attachment, Git source checkout, and upstream service are
protected during task cleanup.

## Verification

Local checks passed with Node.js 26 and Yarn 4.18.1. The repository suite passed
68 tests, and the VM harness passed 17 Python tests. The cleanup regression
test verifies active and unreviewed refusals, protection against an index flag
concealing a manual edit, a partial runtime deletion, SQLite reopen and retry,
and retention of the source work and review snapshot.

The first VM run passed the runtime smoke checks, admitted the fixture through
the CLI after the dependency closed, reopened SQLite following supervisor
interruption, refused duplicate execution, and resumed after takeover and a
manual edit. The initial candidate passed deterministic validation after its
repair round. The review package showed the correct ordered-bound clamp formula
and the missing bounds comment. The correction reached validation before the
guest fixture deadline expired. The capability limits of individual workers stayed fixed
when the review fixture's overall VM and test budgets were increased.

The first run report and initial package are retained in
`scratch/integration-mz0m3f4u/`. The report records the overall timeout and
guest teardown outcome.

The second VM run completed the correction and produced a validated candidate.
The review fixture's history assertion stopped that run before cleanup. It
expected only the candidate and correction, even though the exported history
correctly retained both prior paused attempts. The assertion now checks the
entire previous history and the new correction. The second run's diagnostics
are retained in `scratch/integration-yw4vu4mw/`.

The third VM run completed accepted re-review. Cleanup stopped when it
encountered stopped execution containers left by earlier attempts. Cleanup now
checks each retained execution container against the attempt's recorded ID and
daemon identity, the task owner, the reviewed image, and stopped state. The
regression test covers refusal of a running or unrecorded container. The third
run's diagnostic is retained in `scratch/integration-cs0upy27/`.

The fourth full run reached post-takeover validation. A guest kernel panic
interrupted it and the launcher verified VM shutdown and disk removal. The
guest serial log and failure report are retained in
`scratch/integration-76qem9cg/`.

A focused `--cleanup` trial passed the guest smoke checks, then its first
environment stopped at worker readiness before review or deletion. The
readiness container exited with code 1 and Docker reported no out-of-memory
kill. The diagnostics did not identify the underlying readiness check.
Its report is retained in `scratch/integration-okfrsl29/`.

The December 5 focused `--cleanup` rerun passed in 1,840.04 seconds. Both
restricted environments became ready after the fixture checked the open blocker.
The pinned OpenCode binary produced and corrected a validated candidate with
scripted model responses. Cleanup refused the unreviewed candidate, a dirty
worktree, and a manual edit hidden by an index flag. After an injected partial
failure, the CLI retried successfully and a second invocation succeeded. The
task's worktree, recorded containers, and volume were removed. The other
environment, source checkout, shared attachment, and review artifacts were
preserved. The VM stopped and its disk was removed. Evidence is retained in
`scratch/integration-_l1v062h/`.

A separate check of both exported candidates reproduced the fixture test and
52,521 ordered-bound clamp cases per candidate. The first implementation lacked
the required comment. The corrected patch added it and left the other patch
files unchanged. This check took place after the fixture-authored review cycle.

The fixture now records the readiness probe's failing check or Python source
line when Docker logs are available. It also exports the accepted review
packages before attempting cleanup, so a deletion failure can be investigated
with the candidate and review history intact.

## Acceptance scope

The representative workflow applies to local code changes with deterministic
validation and synthetic PostgreSQL/attachment inputs. The fixture runs OpenCode
with scripted model responses and fixture-authored review decisions. The focused
trial verified live deletion, retry, and idempotency. The full fixture combining
interruption and cleanup still needs a successful run. A host trial combining
real Ollama implementation, independent review and correction, VS Code
inspection, and a development container restart also remains pending for #10.
Vela compatibility has its own
acceptance gate. [Issue #8](https://github.com/aarondewindt/code-foundry/issues/8)

The [B3 host trial](b3/host-2026-11-24.json) records real Ollama implementation,
deterministic validation and independent review of a representative candidate.
The trial predated the #10 correction and cleanup workflow.

## Operator handoff for the real-model trial

Use the verified non-root Ubuntu supervisor with access to the existing Docker
daemon, reviewed images and loopback Ollama. Run the commands from the host
Code Foundry checkout with dependencies installed by `yarn install --immutable`.
The supervisor requires Node 26. To avoid a system installation on an x86-64
host, extract the checksum-pinned Node archive already used by the VM harness.

```sh
cf_node_hash=d28a96af6c38596f6d9d97c0ee531c13d238d757742387d1928de822d959e997
cf_node_archive="$PWD/scratch/integration-cache/$cf_node_hash"
printf '%s  %s\n' "$cf_node_hash" "$cf_node_archive" | sha256sum --check &&
  mkdir -p scratch/host-node scratch/host-trials &&
  tar -xJf "$cf_node_archive" --strip-components=1 -C scratch/host-node
export PATH="$PWD/scratch/host-node/bin:$PATH"
export TMPDIR="$PWD/scratch/host-trials"
export CF_HOST_VERIFY=disposable-synthetic-opencode-only
node --version
node --import tsx test/acceptance-host.ts start
```

1. Wait for the command to finish successfully. It prints a synthetic worktree,
   a fixture root and a paused attempt. The helper requests takeover during coding
   and verifies the recorded execution containers are stopped before reporting
   the checkpoint.
2. Open the printed worktree in Ubuntu VS Code. Create `manual-takeover.txt`
   containing `Code Foundry #10 host restart check`. Save it and check that it
   appears in Source Control.
3. Stop and reopen the Code Foundry devcontainer. Reopen the same host worktree
   and confirm the file and diff persist. Record the observed path and result.
4. Back in the host terminal, set `cf_fixture_root` to the printed fixture
   root. Reapply the exports above if the terminal was closed. Run:

   ```sh
   node --import tsx test/acceptance-host.ts resume "$cf_fixture_root"
   ```

   The helper reopens SQLite, resumes the paused attempt and checks that the
   handoff includes the manual edit. It writes `first-review.json` in the
   fixture root.

5. Give that package to the independent reviewer. Run the next command with
   their structured findings and your explicit approval. Give the resulting
   `second-review.json` to the reviewer for re-review. Record their acceptance
   using the final command after they supply the acceptance JSON.

   ```sh
   node --import tsx test/acceptance-host.ts correct "$cf_fixture_root" findings.json "Operator approval for #10 correction"
   node --import tsx test/acceptance-host.ts accept "$cf_fixture_root" acceptance.json
   ```

The helper leaves the synthetic resources available for evidence collection.
Share the review packages and the restart observation. Keep raw session data
and generated database credentials private. See the [review guide](../review.md)
for the findings format.
