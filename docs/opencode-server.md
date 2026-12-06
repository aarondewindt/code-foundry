# Run OpenCode as a project server

Run one OpenCode server for each approved project environment. OpenCode owns its
Desktop and Web interfaces, model execution, session history and native
automation. Code Foundry supplies the shared profile and GitHub development
workflows. The checkout supplies project instructions, tools and validation.

## Start the server

Rebuild the Code Foundry devcontainer on Ubuntu to add the named
`code-foundry-opencode` volume and Docker's `127.0.0.1:4096:4096` port publication.
The OpenCode process listens on the container interface so Docker can forward to
it. The Docker host port is bound to loopback. Keep password authentication
enabled and use SSH for access from another machine.

In the container, from the Code Foundry root, set up the server profile once.
The server copies the shared settings into its writable profile and links the
shared assets. This keeps local server settings in the volume. Reapply shared
settings deliberately when Code Foundry changes, after comparing any local edits.
The existing standalone profile can still be used separately.

```bash
export CODE_FOUNDRY_PROFILE="$HOME/.code-foundry-server"
mkdir -p "$CODE_FOUNDRY_PROFILE/config"
mkdir "$CODE_FOUNDRY_PROFILE/config/opencode" &&
  cp opencode/opencode.jsonc "$CODE_FOUNDRY_PROFILE/config/opencode/" &&
  for assets in agents commands skills; do
    ln -sT "$(pwd -P)/opencode/$assets" "$CODE_FOUNDRY_PROFILE/config/opencode/$assets"
  done
(umask 077; set -o noclobber
 node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))' \
   > "$CODE_FOUNDRY_PROFILE/server-password")
```

Define `foundry_profile` using the [shared profile activation](../opencode/README.md#install-and-activate).
Change to the target checkout before starting so new sessions default to that
location. Keep the foreground terminal open, or use the detached command below
if the server must outlive the terminal itself.

```bash
export CODE_FOUNDRY_PROFILE="$HOME/.code-foundry-server"
export OPENCODE_PASSWORD="$(cat "$CODE_FOUNDRY_PROFILE/server-password")"
foundry_profile opencode serve --hostname 0.0.0.0 --port 4096
```

For a detached launch, use the same environment and run this in place of
`foundry_profile opencode serve`. The process stays inside the running
container. Stop it with `kill -TERM <pid>` using the printed PID.

```bash
foundry_profile bash -c '
  umask 077
  mkdir -p "$XDG_STATE_HOME" || exit
  nohup opencode serve --hostname 0.0.0.0 --port 4096 \
    >"$XDG_STATE_HOME/server.log" 2>&1 </dev/null &
  printf "OpenCode PID: %s\n" "$!"
'
```

When using the current container without a rebuild, use `--hostname 127.0.0.1`
and a profile in a writable location. This allows container-local verification.
The host publication and named volume require the rebuilt container.

The binary also supports `opencode service start/status/stop` for the managed
background service. Its own settings and startup environment are separate from
the foreground command. Use one mode per profile. Use a writable profile directory for the managed service because it writes `service.json` there. Stopping the foreground
process stops execution. Closing a client leaves the server running.
[OpenCode Web and server modes](https://opencode.ai/docs/cli/web)

## Connect from Desktop and Web

On the Ubuntu host, use `http://127.0.0.1:4096`. On the laptop, create a tunnel
and leave it running. Substitute your SSH host aliases.

```bash
ssh -N -o ExitOnForwardFailure=yes -J bastion \
  -L 127.0.0.1:14096:127.0.0.1:4096 ubuntu-desktop
```

Generate a fresh pairing link for each client. Run this on the Ubuntu host
after port 4096 is published, or inside the devcontainer. The command uses
curl and standard Ubuntu shell tools. If `OPENCODE_PASSWORD` is unset, enter
the server password when prompted. Set `client_url` to
`http://127.0.0.1:14096` when pasting the link on the tunneled laptop.

```bash
client_url=http://127.0.0.1:4096
(
  response=$(curl --fail --silent --show-error \
    --user "opencode${OPENCODE_PASSWORD:+:$OPENCODE_PASSWORD}" \
    -X POST http://127.0.0.1:4096/api/pair) || exit 1
  code=$(printf '%s\n' "$response" |
    sed -nE 's/.*"code"[[:space:]]*:[[:space:]]*"([A-Za-z0-9_-]+)".*/\1/p')
  if [ -z "$code" ]; then
    printf 'OpenCode did not return a pairing code.\n' >&2
    exit 1
  fi
  printf '%s/auth/connect/%s\n' "$client_url" "$code"
)
```

- **Desktop:** Install the official Desktop build from the
  [v2.4.5 release](https://github.com/anomalyco/opencode/releases/tag/v2.4.5).
  Open the server connection UI and paste the full pairing link into the server
  address field. Select the remote checkout and open its session list.
- **Web:** Open a fresh pairing link in the browser. The server exchanges it for
  a browser cookie and serves its own Web app.
- Links are single use and expire. Treat the link and server password as
  credentials. The foreground server's `POST /api/pair` endpoint works with
  Basic auth. In this binary `opencode pair --server` is unavailable.
  [Official pairing instructions](https://opencode.ai/docs/cli/web#access)

For another project on the same host, use a distinct host port and profile
volume, then use a distinct local tunnel port on the laptop. Upstream Desktop
documents session navigation and an automation view across connected servers.
See the [remote verification guide](opencode-remote-verification.md) for two-server Web results and the Desktop and bastion checklist. [OpenCode changelog](https://opencode.ai/changelog)

## Attach terminal and programmatic clients

From the target directory in the same container, point terminal and headless
clients explicitly at the running server. Supply the same
`OPENCODE_PASSWORD`. The clients use the server's checkout and state.

```bash
server=http://127.0.0.1:4096
opencode --server "$server"
opencode session list --server "$server"
opencode run --server "$server" --model ollama/gpt-oss:20b \
  --format json 'Read greeting.txt and report its contents.'
curl --fail --silent --show-error -u "opencode:$OPENCODE_PASSWORD" "$server/api/info"
```

For API clients, the version-matched OpenAPI schema is at `/openapi.json`. Use
`POST /api/session` with a JSON title (and location if needed), then
`POST /api/session/{id}/prompt` with `{"text":"…"}`. Read the new ID from
`data.id` and retain it. Prompt submission queues the request. Inspect
`GET /api/session/{id}/message` or wait with
`POST /api/experimental/session/{id}/wait`. Run experiments on a disposable
project using the [greeting fixture](../examples/README.md).
[OpenCode API](https://opencode.ai/docs/build/api)

## Storage and credentials

| Path inside the server profile | Contents |
| --- | --- |
| `config/opencode` | Copy of shared settings and links to shared agents, commands and skills. Keep Code Foundry mounted at a stable path. Project configuration stays in the target checkout. |
| `data/opencode/opencode.db` | Session history and server state. Retain the whole data directory, including SQLite sidecar files when present. |
| `state` and `cache` | OpenCode XDG state and cache roots. |
| `server-password` | Local server password, stored with mode 0600 outside Git. |

Keep the named volume when recreating the container and restart the server with
the same profile and target path. Back up the data directory after stopping
OpenCode. Persisted session history does not guarantee that an in-flight turn
resumes after a server crash, restart or host failure.

`foundry_profile` preserves the calling environment's GitHub CLI config
directory before setting OpenCode's XDG paths. Verify with
`foundry_profile gh auth status --hostname github.com` and
`foundry_profile gh issue view 15 -R aarondewindt/code-foundry --json number,state`.
Authenticate in the devcontainer again if your normal `gh` profile is lost on
rebuild. Use GitHub reads outside prompts. Keep tool permissions scoped to the
project and remember that a server user with credentials can access them.

## Native automations and phase boundaries

The official `@opencode/cli@2.4.5` matches the upstream v2.4.5 release and its
Desktop assets. GitHub reported that release as latest during verification.
Its native Web, API and automation capabilities cover #15, so retain the pin.
Older V1 server and authentication instructions use different interfaces.
[Upstream release](https://github.com/anomalyco/opencode/releases/tag/v2.4.5)

V2.4 automation is upstream and experimental. The pinned server exposes
one-shot, interval, cron and MCP event triggers, with prompt, Code Mode and
shell actions. Its API can list, create, pause, resume, run and delete
automations. There is no top-level `opencode automation` subcommand in this
binary. Use the GUI or the native API. #17 must verify queue eligibility,
overlap prevention, interruption and missed-run handling before adopting native
automation as the scheduler. [OpenCode automation release notes](https://opencode.ai/changelog)

The [#16 workflow](single-ticket.md) exposes native commands and attaches
planning, implementation, correction and fresh review to the same project
server while preserving validation and commit gates. See [#20 lifecycle evidence](opencode-remote-verification.md) for reconnect, interruption and restart behavior.

## Observed in the existing devcontainer

| Check | Result |
| --- | --- |
| Distribution and modes | Official OpenCode 2.4.5 started with `serve` on container loopback. A separate disposable profile started and stopped the managed `service` on a different loopback port. |
| Profile and local inference | Server config showed the shared Ollama URL and a shared default of `qwen3:8b`. The project selected `gpt-oss:20b`. An API-created session completed read, edit and shell tools against Ollama 0.40.14. Independent `node --test greeting.test.mjs` passed. |
| CLI and GitHub | A headless invocation attached to the existing session ID. `session list` and `api GET` inspected the same server history. The profiled `gh` read reopened #15. |
| Authentication and Web | Anonymous info and pairing requests returned 401. Authenticated pairing loaded the native Web app in Chromium. It displayed the API-created session and its transcript, plus the automation session. |
| Scheduling without a client | A native one-shot prompt fired in a second session with no browser connected. It read the edited file through Ollama and its result appeared in Web. Recurrence, pause behavior, missed runs and interruption remain unverified. |
| Process restart | Restarting the server with the same XDG data preserved both session IDs and their histories. A newly paired browser opened the original transcript again. |
| Host-only checks | This workspace lacks a Docker/Podman engine and socket. Rebuild, Docker host-loopback publication, volume retention across recreation, the user's bastion path and native Desktop interaction await host-side verification. |
