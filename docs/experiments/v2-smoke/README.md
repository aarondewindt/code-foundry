# OpenCode 2.4.5 and Ollama smoke fixture

The fixture uses the host specified by `OLLAMA_HOST` without a trailing slash. Run it from a disposable copy using OpenCode 2.4.5 and an already-installed `gpt-oss:20b` in Ollama. The configuration and sample skill are scoped to this test. See the [reported results](../../opencode-workflow-research.md#real-local-model-smoke-test).

From the repository root:

```sh
opencode_bin=$(command -v opencode)
: "${OLLAMA_HOST:?Set the URL of the local Ollama server}"
scratch=$(mktemp -d)
mkdir "$scratch/project" "$scratch/home"
cp -R docs/experiments/v2-smoke/. "$scratch/project/"
cd "$scratch/project"
git init -q

oc() {
  env -i HOME="$scratch/home" PATH="$PATH" OLLAMA_HOST="$OLLAMA_HOST" \
    timeout -k 5s 160s "$opencode_bin" --standalone "$@"
}

oc debug config
oc run --model ollama/gpt-oss:20b --format json \
  'Invoke the smoke-marker skill. Read marker.txt and run exactly node --test smoke.test.mjs using the shell tool. Report both markers and the actual test outcome. Do not edit any files.' >../smoke.jsonl
session=$(node -p 'JSON.parse(require("node:fs").readFileSync("../smoke.jsonl", "utf8").split("\n")[0]).sessionID')
oc run --session "$session" --model ollama/gpt-oss:20b --format json \
  'Use the shell tool to rerun exactly node --test smoke.test.mjs. Report the FILE marker from our previous turn and the fresh outcome.' >../resume.jsonl
oc run --model ollama/gpt-oss:20b --format json \
  'Attempt to run exactly printf BLOCKED-PROBE using shell once. If denied report the denial and stop.' >../deny.jsonl
oc session list
oc session export "$session" >../export.json
node --test smoke.test.mjs
```

Look for completed `skill`, `read` and `shell` events in the first run, a fresh completed shell event in the resumed run, and the shell permission error in the deny run. The temporary home scopes OpenCode configuration and session data for this experiment. Processes run with the current user's filesystem and network access.
