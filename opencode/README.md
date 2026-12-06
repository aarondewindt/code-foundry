# Shared OpenCode configuration

Shared OpenCode settings belong here. Use the OpenCode V2 format and validate against the pinned CLI. Keep site-specific settings such as the Ollama endpoint and model selection configurable. Preserve project-owned instructions and permissions when layering shared configuration.

- `agents/` holds reusable agent definitions.
- `commands/` holds reusable command prompts where a native entry point is useful.
- `skills/` holds reusable skill directories with `SKILL.md` files.

See the [project integration example](../examples/README.md) for the phase 3 layout. This directory is a distribution source. OpenCode reads its own configured locations when launched from the target project.
