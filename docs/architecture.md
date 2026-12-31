# Architecture

PatchPilot is a Node.js 22+ TypeScript ESM application. `src/cli.ts` sets `NODE_ENV` and loads `src/main.tsx`, which owns command-line parsing and launches the Ink UI. The runtime is split into a local-model layer, an agent loop, bounded workspace tools, persistent context/session stores, and one Ink shell that writes the transcript to the terminal's scrollback.

## Runtime flow

1. CLI and onboarding resolve the workspace, provider, endpoint, model, permissions, and generation limits. On Apple Silicon, `autostart` starts `mlx_lm.server` when the configured OpenAI-compatible endpoint does not serve the model.
2. `modelClient` creates either an `OllamaClient` or `LocalOpenAIClient`.
3. Capability probing determines native tool-call, JSON-schema, streaming, and context behavior.
4. `AgentRunner` builds the bounded prompt and advertises only the tools allowed in the current mode.
5. The runtime streams visible text, reasoning where exposed, and partial tool-call progress.
6. Tool calls are validated, repaired when safe, loop-checked, approved when required, and executed through `WorkspaceTools`.
7. Events are rendered in the TUI and appended to the session/context stores.

## Main modules

| Module | Responsibility |
|---|---|
| `modelCatalog` / `localRuntimes` | Discover Ollama, LM Studio/Bionic, MLX, llama.cpp, and vLLM models. |
| `ollama` | Ollama chat, model inventory, load state, and model unloading. |
| `localOpenAI` | OpenAI-compatible local chat, streaming, capability probing, and LM Studio/Bionic unloading. |
| `capability` | Choose native tools, constrained JSON, or safe fallback behavior for a model/runtime pair. |
| `agent` | Primary loop, context measurement, tool scheduling, repetition guards, cancellation, and event emission. |
| `toolSchema` / `toolRepair` | Define the nine-tool surface and validate or repair model-emitted calls. |
| `workspace` | Enforce workspace boundaries, secret-path protections, approvals, shell policy, and concrete tool execution. |
| `subagentRunner` | Run bounded `explore` and `general` child loops with isolated context and narrow tool allowlists. |
| `contextStore` / `compaction` | Persist, pin, export, clear, and compact session context. |
| `session` | Append JSONL events and maintain the global session index. |
| `agentSupervisor` / `writeCoordinator` | Keep background children for the session, deliver their results, and refuse writes to files that changed since an agent last read them. |
| `autostart` | Start and stop an MLX server for the configured model when nothing else serves it. |
| `src/tui` | Own commands, state, onboarding, model/host selection, telemetry, and terminal rendering. |

## Onboarding

First launch probes every known runtime in parallel (`discoverModels`) and lists the running ones first (`onboardingSetup.ts`). An installed but stopped MLX can be started from that list. With nothing running, setup shows per-OS install commands and probes again on enter. After the model and defaults are chosen, it runs the capability probe once and shows whether native tool calls work; the result is cached, so the first task does not probe again.

## Local model boundary

`ModelProvider` has exactly two values:

- `ollama` uses Ollama's native API.
- `local-openai` uses an OpenAI-compatible local `/v1` endpoint.

Known local runtimes are described in one registry. Model discovery probes their default ports and ranks usable chat models. MLX and llama.cpp share port 8080, so discovery uses server responses instead of assuming a runtime from its port.

Remote compute is intentionally limited to Ollama inference. `/connect` can select a verified LAN or Tailscale Ollama host, while reads, writes, Git, tests, and shell commands remain on the machine running PatchPilot.

## Agent protocol

PatchPilot advertises nine public tools: `read`, `write`, `edit`, `glob`, `grep`, `bash`, `fetch_url`, `task`, and `todo`.

Native function calling is preferred. When a local model/runtime cannot use it reliably, PatchPilot falls back to a JSON command envelope validated with Zod. Repair handles bounded, unambiguous formatting mistakes; repeated invalid or identical calls stop instead of consuming the remaining step budget.

Context usage is measured against the runtime's effective window. Large tool results are pruned before the model loses the system prompt, and saved context can be compacted while pinned items remain available.

## Child agents

The primary model can issue a `task` call when child agents are enabled or when the user's prompt explicitly requests delegation.

| Type | Tools |
|---|---|
| `explore` | `read`, `glob`, `grep` |
| `general` | `read`, `glob`, `grep`, `write`, `edit` |

Children receive a fresh context, cannot run shell commands, cannot spawn grandchildren, and are capped at 25 steps per run. In the TUI they run in the background under `AgentSupervisor`, two at a time, each with its own cancellation, while the main agent keeps working. The compact result returns to the parent; the detailed trace is stored under `.patchpilot/subagents/`.

## Safety model

- `plan` exposes only read-only tools.
- `build` can request per-action write and shell approval.
- `bypass` skips routine approvals only after explicit trusted-workspace selection.
- Paths are resolved against the workspace and common secret/credential locations are rejected.
- Network retrieval rejects private, loopback, link-local, and cloud-metadata destinations after DNS resolution.
- Shell arguments and metacharacters are classified before execution; high-risk forms retain explicit gates.
- Session approvals are scoped to the concrete action rather than becoming global permission.

## Persistence

Workspace session data lives under `.patchpilot/` and is excluded from release artifacts. Session events are append-only JSONL. A global index under `~/.patchpilot/` supports cross-workspace session listing, while user settings are stored in `~/.patchpilot/.env`.

## Constraints that are easy to break

**Conversation and prompt cache**

- There is one `ChatMessage[]` per session, and every run extends it. Tool calls stay in it as `assistant.toolCalls` and native results as `role: "tool"` messages matched by id. Do not flatten them into text: models copy their own history and start describing calls instead of making them.
- A stopped run can leave calls without results, which most chat templates reject. `sealDanglingToolCalls` fills them in.
- The system prompt is the cached prefix. Per-turn context goes on the user message through `withTurnContext`. Any rewrite of earlier messages makes a local runtime read the prompt again, so tool output is pruned only from 70 % of the window and older turns are summarised from 85 %.
- A turn ends when the model answers without a tool call. The step limit is only a safety cap.

**Repair ladder (`toolRepair.ts`)**

Each step catches what the one before it missed:

- L1: grammar-constrained decoding, in the provider clients.
- L0: a correct call the serving layer left as a string in `content`.
- L2: a call printed in a code fence.
- L3: alias names, synonym arguments, and nearly valid JSON.
- L4: failures returned as tool results that name the valid next action.
- L5: an identical failing call is refused.
- L6: the model is prompted again when it asks for permission it already has.

**Runtimes**

- Ollama drops the oldest tokens silently when the window is full, starting with the system prompt. That is why `num_ctx` is always sent, 32k by default.
- `repeat_penalty` is sent as 1.0. Ollama's 1.1 punishes the braces, quotes, and field names a tool call has to repeat.
- Chat requests use `postToModel` (`node:http`), not `fetch`, which drops a response after 300 s without a byte. Local servers can be silent for longer while they read a prompt or parse a large tool call.

**Terminal UI**

- History renders through Ink's `<Static>`, which prints each entry once and by index. An entry must be complete before it is appended, and `lines` is never trimmed.
- Panels such as onboarding and the model picker render inside the live region. Replacing `<Shell>` as the root remounts `<Static>` and prints the transcript again.

## Release flow

A signed `v*` tag triggers `.github/workflows/release.yml`. The workflow verifies tag/package version alignment and release notes, installs from the lockfile, runs tests and the build, audits production dependencies and npm signatures, packs the CLI, publishes `@jx-grxf/patchpilot`, and creates the GitHub Release with the tarball.
