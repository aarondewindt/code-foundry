# Verify remote OpenCode operation

Use the [server setup](opencode-server.md) and [single-ticket workflow](single-ticket.md)
with the official OpenCode 2.4.5 server and Desktop release. Use two disposable
fixtures from `examples/ticket/`. Keep the server running in the Ubuntu
devcontainer while Desktop and Web connect as clients.

## What was verified

The tests ran in the existing Code Foundry devcontainer with host Ollama
0.40.14, model `ollama/gpt-oss:20b`, native OpenCode Web in Chromium and two
loopback servers on ports 43970 and 43971. The servers had separate profiles,
SQLite data, and synthetic Git repositories.

| Check | Observed result |
| --- | --- |
| Start from Web and disconnect | The Web composer submitted `/foundry-implement file:ticket.json`. With its dispatcher tool running and before the ticket commit, the browser process closed. The test stopped sending OpenCode requests and watched only the local Git ref. The workflow finished on the server and created local commit `fe62556` on `ticket/1`. All three tests passed independently and the checkout was clean. |
| Reconnect and inspect | A new browser process reused the pairing cookie, opened the original dispatch session and displayed the completion report. Plan, Build and review were listed on the Web Home screen. Expanding Build’s tool activity showed both edited files and their change counts. The session’s native diff API returned both patches. |
| Interrupt an API-started turn | An API-created session ran the allowed `sleep 45` tool. Web showed the session and its Stop button. Clicking Stop produced an interrupted tool result in the transcript. A subsequent Web prompt in the same session successfully read `greet.mjs`. |
| Interrupt the ticket dispatcher | With Build already prompted, interrupting the dispatcher through the native API returned `interrupted: true`. The dispatcher shell recorded an interruption, Build ended with an error, and the ticket branch remained at its baseline commit. This is one tested timing, so inspect all worker sessions and Git state after a stop. |
| Restart during active execution | Sent SIGTERM to a test server while an API-created session was running `sleep 45`. After startup with the same XDG profile, earlier history and the active session were visible. The active tool was recorded as interrupted and did not finish its original turn. |
| Two servers | One Chromium process opened both servers in separate browser contexts. Each showed only its own session history, including after the second process's restart. Native Desktop server switching was not exercised. |

Browser disconnection and server shutdown have different effects. If only a
client disconnects, reconnect to the same server and inspect the original
dispatcher and worker sessions. After stopping an active workflow, first verify
that its shell and workers have finished, then inspect `git status --short --branch`,
`git log -1 --oneline` and the candidate diff. Preserve any uncommitted changes
while determining whether to resume the existing worker or start a fresh test.
A stopped or restarted server can preserve a transcript while interrupting
work. Host failure, container recreation and abrupt process kill remain
unverified.

## Host acceptance steps

1. On the Ubuntu desktop, rebuild the Code Foundry devcontainer with Docker
   available. Confirm that the OpenCode port is published on host loopback and
   the profile uses the named volume. Use the same version and password setup
   from the [server guide](opencode-server.md). Verify that the container can
   reach Ollama via `curl --fail "$OLLAMA_HOST/api/version"`.
2. From the Code Foundry checkout in the container, initialize a new
   disposable project under the mounted workspace so its path survives
   recreation. Use a fresh directory for each run.

   ```bash
   export CODE_FOUNDRY_ROOT="$(pwd -P)"
   mkdir -p scratch
   fixture=$(mktemp -d "$CODE_FOUNDRY_ROOT/scratch/remote-fixture.XXXXXX")
   cp -R examples/ticket/. "$fixture/"
   cd "$fixture"
   git init -q
   git config user.name 'Code Foundry Fixture'
   git config user.email fixture@example.invalid
   git add .
   git commit -qm 'Synthetic greeting baseline'
   export CODE_FOUNDRY_SERVER=http://127.0.0.1:4096
   export CODE_FOUNDRY_VALIDATION='sleep 12 && node --test'
   ```

3. Start the server from the fixture with the shared profile. On the laptop,
   run the SSH bastion tunnel in the server guide. Pair official Desktop 2.4.5
   and Web with separate single-use links addressed to
   `http://127.0.0.1:14096`. On Desktop, select the paired server and target
   project, then confirm both clients show the same session title and ID.
4. In a new Desktop session run `/foundry-implement file:ticket.json`. When the
   launcher is active and before the commit, quit Desktop, close any Web tab
   attached to this server and stop the SSH tunnel. Leave the devcontainer and
   Ollama running. Reopen the tunnel and Desktop. Check the original dispatch
   session, worker sessions, test results and local commit. From Web Home,
   use the worker title or Search Sessions to navigate to Build. The project
   sidebar can omit other sessions while one is open.
5. On another disposable fixture, start a long active turn by API and open its
   session in Desktop. One option is temporarily allowing the exact shell
   command `sleep 45` in the fixture and queuing a prompt to run it. Click
   Stop while the tool is active. Verify interruption in the transcript and
   send a harmless read request in that same session. Repeat with the
   single-ticket dispatcher if testing the cancellation path needed by #17.
6. Stop the foreground server with Ctrl+C, or send SIGTERM to the detached
   server PID. Recreate the container without removing the named volume, start
   the server from the same fixture path and confirm the same session IDs and
   history in both clients. Check the project checkout and do not assume an
   interrupted turn resumed.
7. For multi-server Desktop verification, run another disposable project with
   a different host loopback port and volume. For example, in a second
   disposable devcontainer use `127.0.0.1:4097:4096` and a different volume
   name. Add `-L 127.0.0.1:14097:127.0.0.1:4097` to the laptop tunnel and
   pair the second server with a link addressed to that port. Switch between
   the two entries in Desktop and verify each opens its own project and
   sessions. Use separate browser profiles for Web if both ports share the
   same hostname and their authentication cookies interfere.

The operator confirmed that the laptop can connect to the Ubuntu desktop
through the bastion. OpenCode port forwarding and Desktop pairing over that
connection, tunnel disconnect and reconnect during a run, Desktop server
switching, and volume retention across container recreation still need host
verification. This workspace has no container engine or access to the user's
host or bastion.
