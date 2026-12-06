# Code Foundry

Code Foundry is a version-controlled home for shared OpenCode configuration for software development with local Ollama models. The goal is to process explicitly approved GitHub issues one at a time and leave validated, independently reviewed local commits for the operator.

## Development environment

Open this checkout in its devcontainer. It installs OpenCode **2.4.5**, Git, GitHub CLI and curl. Ollama runs on the host. The container maps `host.docker.internal` and sets `OLLAMA_HOST` to its Ollama endpoint. The host service must accept connections from the container network.

```sh
opencode --version
git --version
gh --version
curl --noproxy '*' --fail --max-time 10 "$OLLAMA_HOST/api/version"
```

Use the [shared profile setup](opencode/README.md) to activate Code Foundry from an approved checkout. See the [disposable-project verification](examples/README.md) for a live tool run and the [research findings](docs/opencode-workflow-research.md) for the decisions behind the profile.

## Repository layout

- [`opencode/`](opencode/README.md) contains the shared configuration layout for agents, commands and skills.
- `scripts/` is reserved for small utilities where native tooling leaves a demonstrated gap.
- [`examples/`](examples/README.md) shows where project-specific instructions and overrides belong.
- [`docs/history/`](docs/history/opencode-v1.md) preserves local Ollama experiment evidence. The `legacy` branch contains the previous application and its full history.

## Roadmap

[The repository reset](https://github.com/aarondewindt/code-foundry/issues/13) and [workflow research](https://github.com/aarondewindt/code-foundry/issues/14) established the baseline for [the reusable environment](https://github.com/aarondewindt/code-foundry/issues/15). The next phases are [one-ticket workflow](https://github.com/aarondewindt/code-foundry/issues/16), [sequential issue processing](https://github.com/aarondewindt/code-foundry/issues/17), [disposable-project acceptance](https://github.com/aarondewindt/code-foundry/issues/18) and [separately approved Vela integration](https://github.com/aarondewindt/code-foundry/issues/19).
