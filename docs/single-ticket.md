# Run one approved ticket

## Launch in OpenCode Desktop or Web

Start the [project server](opencode-server.md) from the target repository root.
Before launching the server, export these settings in its environment, in
addition to the shared profile and password. Replace the example validation
command with the project's checks.

```bash
export CODE_FOUNDRY_ROOT=/absolute/path/to/code-foundry
export CODE_FOUNDRY_SERVER=http://127.0.0.1:4096
export CODE_FOUNDRY_VALIDATION='node --test'
```

Open a fresh session in the approved checkout and use the native commands.

```text
/foundry-implement owner/repo#123
/foundry-plan owner/repo#123
/foundry-review owner/repo#123
/foundry-review
```

`foundry-dispatch` is a coordinator with default-deny tools. Enable only the
launcher command forms appropriate for the project using agent-specific
`shell` rules. See the [disposable permissions](../examples/ticket/opencode.jsonc)
for literal fixture rules. The command carries only the chosen issue reference.
Project validation comes from the operator's server environment, or from the
explicit headless argument. The launcher fetches issue metadata only after
dispatch and passes it to workers as task data.

The launcher attaches every worker to the same server. Plan, Build and each
review are named top-level sessions. Corrections reuse the Build session ID.
Open these sessions from the project session list. The dispatch session returns
the report. Its shell call can move to the background if it exceeds OpenCode's
foreground timeout. Check the report before treating the work as complete.
Full remote cancellation and reconnect behavior belong to #20.

## Headless

From the target repository, call Code Foundry's launcher using its absolute path.
Passing `implement` is the operator's approval to work on that ticket and create
one local commit. Start from the intended base branch with a clean checkout and
a Git identity configured. Use an approved repository and trusted project
configuration, code and validation commands.

```bash
node /path/to/code-foundry/scripts/ticket.mjs plan 'owner/repo#123'
node /path/to/code-foundry/scripts/ticket.mjs implement 'owner/repo#123' \
  'npm test && npm run lint && npm run build'
node /path/to/code-foundry/scripts/ticket.mjs review 'owner/repo#123'
CODE_FOUNDRY_REVIEW_BASE=main node /path/to/code-foundry/scripts/ticket.mjs review
```

To use the existing server, export `CODE_FOUNDRY_SERVER` and the matching
`OPENCODE_PASSWORD` in the headless shell. Omit the server variable to use
the standalone fallback. Progress goes to stderr and
the report goes to stdout. The validation command is project-owned. Supply the
complete set of required checks, including tests, lint, type checks and build
where applicable. It runs with Bash and must exit nonzero when a required check
fails. Configure tool permissions in the project's `opencode.jsonc`. Keep model
shell permissions scoped to the project's local development commands.

The launcher installs no runtime dependencies beyond the [shared
environment](../opencode/README.md). It loads the shared profile from the Code
Foundry checkout in standalone mode. In server mode it checks the server
launch location against the current checkout and uses the server profile.
GitHub metadata is fetched with authenticated `gh` outside the model session.
The standalone model and validation processes get a fresh home and a minimal
environment. Server-side agents use the persistent server's environment and
project permissions.
Supply credentials for `gh` in the operator shell. Never put them in the issue
or validation command.

## Execution

1. Retrieve the specified issue, paginated comments, native blockers and GitHub
   issue references under `## Blocked by`. Closed blockers with a
   `not_planned` reason, open blockers and unrecognized free-form blocker
   sections stop execution. The planner assesses ambiguity and other
   dependencies described in issue content.
2. Run native Plan against the checkout and its project instructions. Stop when
   it reports ambiguity or fails to deliver a plan. Create `ticket/<number>`
   from the initial commit once planning succeeds.
3. Run native Build to make the changes and tests. The pinned [TDD
   skill](../opencode/skills/tdd/SKILL.md) provides the test-first method.
4. Save the candidate tree, run project validation directly, then submit the
   actual diff against the initial commit and the validation excerpt to a fresh
   `foundry-review` session. Its tools allow reading and searching only.
5. Send failed validation output or actionable review findings back to the
   original Build session. Apply one shared correction budget, then validate
   and review the new candidate. An invalid or missing verdict blocks the run.
6. Commit only after validation passes, review explicitly approves and the
   candidate tree still matches. Check the resulting commit and clean checkout.
   The report includes the Git base, branch, commit, implementation summaries,
   validation results, review findings and remaining limitations.

`review` checks the current working tree against HEAD by default. Set
`CODE_FOUNDRY_REVIEW_BASE` to a trusted base revision to include branch commits.
Stage new files first so they appear in the diff. This command reports findings
without running project validation or creating a commit.

For exploratory interactive work, open `foundry_opencode mini --agent plan`
with the ticket and project context. For manual independent review, start a
fresh `foundry_opencode mini --agent foundry-review` and provide the issue, diff
and validation evidence. Use the launcher to enforce the validation and commit
gates.

## Model and correction settings

All stages default to local `ollama/gpt-oss:20b`. Set `CODE_FOUNDRY_MODEL` for
a different default or set `CODE_FOUNDRY_PLAN_MODEL`,
`CODE_FOUNDRY_IMPLEMENT_MODEL` and `CODE_FOUNDRY_REVIEW_MODEL` separately.
The launcher uses explicit model flags so the stage selection is reproducible.
Project configuration still supplies local instructions and tool permissions.
Set `CODE_FOUNDRY_CORRECTIONS` from 0 to 3, with 1 as the default. Each model
call and validation command has a three-minute timeout.

The launcher disables local Git hooks for its commit. Include required hook
checks in the explicit validation command. Run with exclusive use of the
checkout. The launcher stops if the full model input exceeds 90 KB. Prepare
project dependencies before starting, since validation runs with the temporary
home. On failure it leaves the branch and changes available for repair and
returns a nonzero exit with a JSON report. Evidence and session files remain in
the reported temporary directory. They may contain issue and code data.
The checkout and subprocesses run with the development user's filesystem access.
A review verdict is a model judgment. Repository-wide concurrency, recovery
after interruption and multi-ticket selection are later work.

The TDD skill is from Matt Pocock's MIT-licensed collection at
[f72828b](https://github.com/mattpocock/skills/tree/f72828b1963140a33111a18bb3c4c64ebac305bc/skills/engineering/tdd).
The shared copy uses the approved ticket to determine test boundaries and flags
material ambiguity. It points refactoring to the independent review stage.

## Disposable verification

From Code Foundry's root, substitute a temporary checkout for a project and use
the local JSON fixture to exercise the exact same planning and commit gates.
The `file:` input is for synthetic issue data. It skips GitHub retrieval.

```bash
foundry=$PWD
scratch=$(mktemp -d)
cp -R examples/ticket "$scratch/project"
cd "$scratch/project"
git init -q
git config user.name 'Code Foundry Fixture'
git config user.email 'fixture@example.invalid'
git add -A
git commit -qm 'Synthetic greeting baseline'
node "$foundry/scripts/ticket.mjs" implement file:ticket.json 'node --test'
```

### Observed results for #16

- Authenticated `gh` read Code Foundry #16, its comment list and its native
  dependency list. The launcher resolved the body-declared blocker #15 as
  completed. Native Plan returned a plan in a disposable checkout. A separate
  synthetic ticket exercised implementation because the acceptance experiment
  used no GitHub writes and had no dedicated GitHub fixture issue.
- OpenCode 2.4.5 used `ollama/gpt-oss:20b` for Plan, Build and independent review
  against host Ollama 0.40.14. Build loaded the vendored TDD skill, implemented
  greeting normalization and added two public API tests. Some model-side edit
  attempts and shell calls failed. Direct `node --test` passed three tests,
  and the independent reviewer approved the candidate in a distinct session.
  The launcher committed it as `050c24b` on `ticket/1` and left a clean checkout.
- A separate run returned exit 23 from the project validation command with no
  corrections allowed. The launcher reported a blocker, skipped review and
  left HEAD at the baseline.
- A standalone real-model review identified missing blank-name behavior,
  broken non-string behavior and missing tests in an intentionally defective
  candidate. It reported `changes_requested` and produced no commit.
- In a throwaway project override, the reviewer was instructed to return a
  fixed finding for both reviews. Build resumed its original session and
  added a numeric-input regression test. Validation passed in both attempts.
  The two review session IDs differed. The second forced rejection exhausted
  the correction budget and left HEAD at the baseline.
- Standalone review against `HEAD^` approved the committed fixture diff and
  left the checkout clean.

For #17, use the JSON report and local Git commit as inputs to a sequential
launcher. Exercise overlap prevention and interrupted-run recovery before
scheduling jobs. Keep issue eligibility and remote dependency resolution
explicit.

### Persistent server verification

- Official OpenCode 2.4.5 on the disposable project registered all three
  commands. The native command API completed `/foundry-implement file:ticket.json`
  with local commit `304b2be`. A separate Chromium run entered the same slash
  command in the native Web composer and displayed local commit `d04b95d`.
  Its clean `ticket/1` checkout passed all three tests independently.
- The Web run produced named Plan, implementation and independent review
  sessions on the project server, alongside the dispatch transcript. An
  attached headless review of the first committed fixture also approved.
- A server-attached fault-injection run repeated an actionable review finding.
  Build added the requested numeric regression test in its existing session.
  Both validations passed, the two review IDs differed and HEAD stayed at the
  baseline after the correction limit.
- A fresh GitHub read after #15 was reopened returned #16 as blocked on #15.
  Synthetic tickets were used for implementation verification. Desktop pairing,
  reconnect and interruption are covered by #20.
