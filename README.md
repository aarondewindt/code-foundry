# Code Foundry

Code Foundry is a version-controlled home for shared OpenCode configuration for software development with local Ollama models. The goal is to process explicitly approved GitHub issues one at a time and leave validated, independently reviewed local commits for the operator.

OpenCode Desktop is the primary interface, with OpenCode Web as an alternative.
The OpenCode server in each project devcontainer owns sessions, model execution
and native automation. Code Foundry provides shared configuration and GitHub
development workflows. Projects own their instructions, tooling and validation.

## Development environment

Open this checkout in its devcontainer. It installs OpenCode **2.4.5**, Git, GitHub CLI and curl. Ollama runs on the host. The container maps `host.docker.internal` and sets `OLLAMA_HOST` to its Ollama endpoint. The host service must accept connections from the container network.

```sh
opencode --version
git --version
gh --version
curl --noproxy '*' --fail --max-time 10 "$OLLAMA_HOST/api/version"
```

Follow the [persistent server setup](docs/opencode-server.md) for Desktop, Web, SSH and API access. Use the [shared profile setup](opencode/README.md) to activate Code Foundry from an approved checkout. See the [disposable-project verification](examples/README.md) for a live tool run and the [research findings](docs/opencode-workflow-research.md) for the decisions behind the profile.

## Repository layout

- [`opencode/`](opencode/README.md) contains the shared configuration layout for agents, commands and skills.
- [`scripts/ticket.mjs`](docs/single-ticket.md) runs one explicitly approved ticket through OpenCode, validation, independent review and a local commit.
- [`scripts/queue.mjs`](docs/issue-queue.md) runs approved issues sequentially on the project server.
- [`examples/`](examples/README.md) shows where project-specific instructions and overrides belong.
- [`docs/history/`](docs/history/opencode-v1.md) preserves local Ollama experiment evidence. The `legacy` branch contains the previous application and its full history.

## Roadmap

[The repository reset](https://github.com/aarondewindt/code-foundry/issues/13) and [workflow research](https://github.com/aarondewindt/code-foundry/issues/14) established the baseline for [the reusable environment](https://github.com/aarondewindt/code-foundry/issues/15). The next phases are [one-ticket workflow](https://github.com/aarondewindt/code-foundry/issues/16), [native GUI and remote lifecycle](https://github.com/aarondewindt/code-foundry/issues/20), [sequential issue processing](https://github.com/aarondewindt/code-foundry/issues/17), [disposable-project acceptance](https://github.com/aarondewindt/code-foundry/issues/18) and [separately approved Vela integration](https://github.com/aarondewindt/code-foundry/issues/19).
