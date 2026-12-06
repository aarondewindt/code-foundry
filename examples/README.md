# Project integration example

A project keeps its own instructions, validation commands and overrides in its checkout. Code Foundry supplies the shared configuration from a separate checkout.

```text
sample-project/
  AGENTS.md       Project conventions and exact validation commands
  opencode.jsonc Project model or tool permission overrides when needed
  .opencode/     Project-specific agents, commands or skills when needed
```

OpenCode runs from the project directory so project instructions and relative paths resolve there. Phase 3 will verify layering and document opt-in activation. The Ollama configuration in the research report was exercised in a disposable project and is a starting point for that phase.
