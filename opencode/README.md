# Shared OpenCode configuration

This profile uses OpenCode **2.4.5**, native Ollama discovery and no workflow plugins. OpenCode reads the shared `opencode.jsonc` as user-level configuration. Run it from the target checkout so its own `AGENTS.md`, `opencode.jsonc` and `.opencode/` apply. Project configuration can override the default model and set tool permissions. The user-level provider policy permits only the Ollama provider. [OpenCode configuration](https://opencode.ai/docs/config/) · [Policy precedence](https://opencode.ai/docs/policies/#precedence)

- `agents/`, `commands/` and `skills/` are locations for shared assets. The baseline uses the built-in Build agent.
- The [single-ticket workflow](../docs/single-ticket.md) provides native `/foundry-implement`, `/foundry-plan` and `/foundry-review` commands, built-in Plan and Build, a read-only reviewer and the pinned TDD skill.
- See the [disposable project](../examples/README.md) for a live test with project-level model and permission settings.

## Install and activate

Use the Code Foundry devcontainer, which installs the pinned CLI, Node.js, Git, GitHub CLI and curl. For a separate Linux environment with Node.js and npm, install the same CLI with `npm install --global @opencode/cli@2.4.5` and make Git, `gh` and curl available.

From the Code Foundry root, run this once. The symlink keeps Code Foundry as the source of the profile. `ln -sT` fails if the destination already exists. If you move the checkout, inspect the existing link before replacing it.

```bash
export CODE_FOUNDRY_PROFILE="$HOME/.local/share/code-foundry"
mkdir -p "$CODE_FOUNDRY_PROFILE/config"
ln -sT "$(pwd -P)/opencode" "$CODE_FOUNDRY_PROFILE/config/opencode"
```

Define these shell functions where you want to use the profile. The subshell scopes the configuration, data, cache and state paths to each invocation. The [server setup](../docs/opencode-server.md) uses `foundry_profile` to launch a persistent server. `foundry_opencode` starts a private server for a standalone invocation.

```bash
foundry_profile() (
  profile=${CODE_FOUNDRY_PROFILE:-"$HOME/.local/share/code-foundry"}
  test -r "$profile/config/opencode/opencode.jsonc" || {
    printf 'Missing Code Foundry profile at %s\n' "$profile" >&2
    exit 1
  }
  export GH_CONFIG_DIR=${GH_CONFIG_DIR:-"${XDG_CONFIG_HOME:-$HOME/.config}/gh"}
  export XDG_CONFIG_HOME="$profile/config" XDG_DATA_HOME="$profile/data"
  export XDG_CACHE_HOME="$profile/cache" XDG_STATE_HOME="$profile/state"
  export OLLAMA_HOST=${OLLAMA_HOST:-http://127.0.0.1:11434}
  export CODE_FOUNDRY_MODEL=${CODE_FOUNDRY_MODEL:-ollama/gpt-oss:20b}
  "$@"
)

foundry_opencode() {
  foundry_profile opencode --standalone "$@"
}
```

From an approved target checkout, use `foundry_opencode mini` for the terminal UI or `foundry_opencode run --format json 'Your task'` for a headless run. Use `run --session <id>` to continue a known session. Inspect the JSON stream for failed tool calls and validate the changes separately. A zero CLI exit can accompany a tool denial.

## Ollama and model selection

The devcontainer supplies `OLLAMA_HOST=http://host.docker.internal:11434`. Outside the devcontainer, set `OLLAMA_HOST` to the reachable Ollama HTTP origin, without a trailing slash or `/v1`. The shared profile adds `/v1`. If Docker cannot reach the Ubuntu service, configure Ollama to listen on an interface reachable from the container and limit access to the intended network. Use a trusted local server and installed local tags.

The default is `ollama/gpt-oss:20b`. To change the shared default for your shell, export `CODE_FOUNDRY_MODEL=ollama/<tag>`. A project's `model` setting takes precedence over that default. To select a model for a single invocation, pass `--model ollama/<tag>` to `mini` or `run`. Check `foundry_opencode models` for the available chat models before selecting one.

## Diagnostics

Run these in the target checkout. `debug config` shows the config sources and expanded values. Review its output before sharing it.

```bash
foundry_opencode --version
git --version
gh --version
curl --noproxy '*' --fail --max-time 10 "${OLLAMA_HOST:-http://127.0.0.1:11434}/api/version"
curl --noproxy '*' --fail --max-time 10 "${OLLAMA_HOST:-http://127.0.0.1:11434}/api/tags"
foundry_opencode debug config
foundry_opencode models
```

Authenticate GitHub CLI with `gh auth login --hostname github.com` if needed. Run the authentication and issue checks in your ordinary shell, outside the OpenCode session. Keep tokens out of files in the checkout and out of model prompts.

```bash
gh auth status --hostname github.com
gh repo view aarondewindt/code-foundry
gh issue view 15 --repo aarondewindt/code-foundry --comments
```

## Permissions

Set unattended permissions in the disposable project's config. Its rules allow reading, editing and running one test command. Check and adapt any permissions in an approved project before running unattended.

Permissions are OpenCode tool checks. The devcontainer and standalone service run with the development user's access to mounted files and supplied credentials. Shell commands and test code have that access. The Ollama policy controls OpenCode provider selection. It does not restrict network access or what the configured server does. Use disposable files and a credential-free environment for experiments, as in the [verification recipe](../examples/README.md).
