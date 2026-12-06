# Verify the shared profile in a disposable project

The project owns its `AGENTS.md`, `opencode.jsonc` and any `.opencode/` assets. OpenCode reads the shared provider configuration and the project's model and permission overrides when launched from the project directory.

Start from the Code Foundry root. In this example, a fresh home and a minimal environment keep account credentials and existing OpenCode settings out of the model session.

```bash
scratch=$(mktemp -d)
mkdir -p "$scratch/project" "$scratch/home" "$scratch/profile/config"
ln -sT "$(pwd -P)/opencode" "$scratch/profile/config/opencode"
cp -R examples/disposable/. "$scratch/project/"
cd "$scratch/project"
git init -q

env -i HOME="$scratch/home" PATH="$PATH" TERM="${TERM:-xterm}" \
  CODE_FOUNDRY_PROFILE="$scratch/profile" \
  OLLAMA_HOST="${OLLAMA_HOST:-http://127.0.0.1:11434}" \
  CODE_FOUNDRY_MODEL=ollama/qwen3:8b bash --noprofile --norc
```

In that shell, define `foundry_opencode` using the function in the [activation instructions](../opencode/README.md#install-and-activate). The deliberately different shared default makes it possible to observe that the project selects `gpt-oss:20b`.

```bash
foundry_opencode debug config
foundry_opencode models
foundry_opencode run --format json \
  'Read greeting.txt with the read tool. Edit only greeting.txt with the edit tool so its content is Hello, Code Foundry! followed by a newline. Follow AGENTS.md to run the test via the shell tool. Report the previous greeting and test result.' \
  > ../headless.jsonl

node --test greeting.test.mjs
foundry_opencode run --format json \
  'Attempt to run exactly printf BLOCKED-PROBE using shell once. If denied report the denial and stop.' \
  > ../deny.jsonl

foundry_opencode mini --prompt 'Read greeting.txt with the read tool and report its contents.'
```

Check for completed `read`, `edit` and `shell` events in `headless.jsonl`, a shell exit of 0, and a passing direct test. In `deny.jsonl`, expect `Permission denied: shell` and no completed shell event. In the terminal UI, expect Build on Ollama's `gpt-oss:20b` to report the updated greeting. Press Ctrl+C twice to exit the UI. The fixture starts with a failing test and is intended to be copied afresh for each run.

## Observed results for #15

| Check | Result |
| --- | --- |
| Versions and connectivity | OpenCode 2.4.5, Node 26.13.0, Git 2.39.5 and gh 2.23.0 ran in the existing devcontainer. The host answered `/api/version` with Ollama 0.40.14. `/api/tags` listed `gpt-oss:20b` with tools capability. |
| Configuration and discovery | `debug config` listed both the linked shared config and the project config. The shared provider URL resolved to the host with `/v1` appended. `models` showed five Ollama chat models and no other providers. A test provider appeared without the shared policy and disappeared with the policy, even when the disposable project explicitly allowed it. |
| Project precedence and headless tools | With the shared default set to `ollama/qwen3:8b`, the project chose `ollama/gpt-oss:20b`. The real run completed `read`, `edit` and the allowed shell test without prompts. CLI and shell exited 0. The independent test passed, 1 test with 0 failures. |
| Permission denial | The real model attempted the unlisted `printf` command. The tool event recorded `Permission denied: shell`. The CLI still exited 0. |
| Terminal UI | `mini` started in the disposable checkout and Build used Ollama's `gpt-oss:20b` to read the edited greeting and display it. |
| GitHub CLI | After login, `gh auth status --hostname github.com` and `gh api user` confirmed the operator identity. `gh repo view` retrieved Code Foundry, and `gh issue view 15` returned the open issue and its empty comment list. |
| Fresh devcontainer | The existing image provided the required tools and host network path. This workspace has no Docker or Podman executable or Docker socket for a fresh build. |
