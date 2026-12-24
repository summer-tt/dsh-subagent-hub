<p align="center">
  <img src="https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/hero.webp" alt="Subagent Hub — Named roles. Clear routes. Visible models." width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.14.0%2B0.4-66c8ab" alt="Version 0.14.0+0.4">
  <a href="https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/DSH-0.3.0--rc.4-7087ad" alt="DSH 0.3.0-rc.4">
</p>

<p align="center"><a href="https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/README.md">简体中文</a> · <b>English</b></p>

# Subagent Hub

**0.14.0+0.4** targets DSH **0.3.0-rc.4**. The rc.1 and rc.2 notes, screenshots and historical checks below refer to upstream 0.14.0 on DSH 0.2.2.

**Roles, model selection context, and route boundaries for official DeepSeek Harness subagents.** Give the main agent useful reviewer, tester, or research roles; manage allowed models in Settings; inspect the most recent model request from a child conversation.

Uses official `subagent` / `subagent_fork` dispatch, Agent Presets, and conversation UI. Keep your existing main-agent preset.

**Cross-model collaboration.** Native `subagent` and `subagent_fork` use `name` to identify a member. Use `agent_preset` to select a role when the tool exposes it. Eligible Team Leads can also select a route with `hub_spawn_teammate`. See [Team model routing](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/team-model-routing.md) for earlier release checks.

[Install](#quick-start) · [Upstream releases](https://github.com/ccsert/dsh-subagent-hub/releases/latest) · [Configuration example](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/examples/subagent-hub.yml) · [Upstream changelog](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/CHANGELOG.md) · [Contribute](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/CONTRIBUTING.md)

## Features

| Feature | Behavior |
|---|---|
| **Named roles** | Register official `hub-agent-<id>` presets and dispatch with `agent_preset` |
| **Model selection catalog** | Provide configured routes, capabilities, purposes, and role instructions to the main agent |
| **Route guard** | Check the global child routes before subagent, fork, and Team creation; named roles can narrow that range further |
| **Per-session concurrency** | Limit child agents in each parent session, alongside DSH's global capacity |
| **Native settings form** | Search, collapse, and reorder roles and models in separate Roles, Models and General tabs; filter models by provider |
| **Configuration assistant** | Design roles and adjust settings in the Hub 配置助手 mode; preview changes and save to the same configuration as the settings page |
| **Cross-model Team** | Use native named delegation or select a Hub route when the Lead has `hub_spawn_teammate` |
| **Request model visibility** | Read the latest provider/model from the child header; expand for full IDs and recorded reasoning effort |
| **Route reasoning effort** | Explicit `reasoning_effort` wins. When omitted, `hub_spawn_teammate` uses the route default. For native tools, Hub can request a retry when explicit selection is supported and authorized |
| **Agent overview** (optional) | A live header monitor: each child's task, current action, plan, report, model and effort, token use by route, and new-result and stall alerts; off by default |

Click **Agents** in the session header to open the overview in the right sidebar or switch back to its tab. Click again to close the overview and collapse the sidebar. Other tabs stay open. If the overview is only visible in a floating panel, the button closes just that panel.

After a reconnect, the overview uses the Host's running state for each member. If a running member's last recorded action is the end of a previous turn, the overview checks for new activity before raising a stall alert. A new turn can start before its first activity update arrives. Time spent idle between turns does not count toward the new turn's stall alert. The header and sidebar share each check. If the Host is unavailable, the overview retries after 15 seconds, then 30 seconds, then once a minute while the conflict persists.

The default Usage analysis groups by the public preset projection, with input/cache/output tokens, retry coverage, and actual request routes. Configuration comparisons are informational: explicit overrides or later configuration changes can explain differences. Missing usage stays unknown, estimates are labeled, and incomplete route records are disclosed.

In the Usage tab, click status or model labels to hide or restore matching entries in both the treemap and the list. Combine exclusions or show all again; cumulative totals stay unchanged and a separate summary shows visible usage. Idle Team members are distinct from finished tasks. Usage filters survive tab switches and live refreshes while the monitor stays open. The shared task board combines status and owner filters, links to prerequisites and conflicting tasks, and opens owners only through authoritative Team membership. Task mutations remain with native Team tools.

## Screenshots

**Roles and the configuration assistant**

![Actual configuration component with demo models and named agents](https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/settings.webp)

**The latest child request**

![Child header naming the model, with the full provider, model ID and reasoning effort in the details](https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/model-badge.webp)

**Agent overview**

![Default usage analysis: roles, actual routes, cache and retry coverage](https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/overview-analysis.webp)

![Overview monitor: each agent's task, current action, plan and report](https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/overview-sidebar.webp)

**Usage by route**

![Usage tab: total and cache hits, a route-colored treemap and ranked agents](https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/usage-filters.webp)

**Shared task board**

![Native sidebar task filters, dependencies and owner navigation](https://raw.githubusercontent.com/ccsert/dsh-subagent-hub/v0.14.0/docs/assets/task-board-sidebar.webp)

These are the actual plugin components rendered with demo data. They contain no user profile, private conversation, or credentials. See [screenshot provenance](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/screenshots.md) for provenance and historical 0.13.0 views; historical narrow views do not establish mobile acceptance for this release. The Hero was generated with [dsh-image-gen](https://github.com/shanliuling/dsh-image-gen).

## Quick start

Configure a working model provider in DSH 0.3.0-rc.4 first. Keep `&path:packages/subagent-hub` when using a Git dependency. For a local archive, follow these steps.

1. Run `npm pack --ignore-scripts` in `packages/subagent-hub` in the compatibility checkout.
2. Install it from the target profile directory:

   ```bash
   pnpm add /absolute/path/to/dsh-subagent-hub-0.14.0+0.4.tgz
   ```

3. **Append** `"dsh-subagent-hub"` to `dsh.profile.bundles` in that profile's package manifest. Preserve existing bundles and restart DSH to load the plugin code.
4. Open **Settings → Subagent Hub**, select models already available in your DSH, and add a role. Enable **Manage the official delegation settings** if you want Hub to synchronize the official allowlists. Save, then start a new conversation.

This compatibility package is private. npm and upstream GitHub Releases distribute the upstream builds.

## Configuration assistant

Click **Configuration assistant** in Settings, or select **Hub 配置助手** when starting a new conversation. Ask it to design roles, choose existing models and preview configuration changes before saving. It shares the settings namespace and rejects stale revisions. See [assistant and role setup](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/configuration-assistant.md).

## Minimal configuration

The settings form and profile patch edit the same configuration. The provider/model below must already be available in your DSH:

```yaml
- id: subagent-hub
  config:
    maxConcurrent: 4
    manageOfficialSettings: true
    routes:
      - id: flash
        provider: deepseek-official
        model: deepseek-flash
        tags: [fast, cheap]
    agents:
      - id: reviewer
        description: Reviews changes and reports concrete findings
        instructions: Read the diff, report actionable findings, and do not edit files.
        routes: [flash]
```

Try: **“Use reviewer to review the current changes. Report concrete findings without editing files.”**

The main agent selects a role based on the task and catalog. When the official tool exposes the parameter, `agent_preset: hub-agent-reviewer` selects this role. The route guard checks the delegation before dispatch.

## Design intent: an expensive orchestrator, cheap workers

The point of this plugin is not to run more agents. It is to **spend the expensive model only where it cannot be replaced**. Most of the cost usually comes from the main agent reading files one by one and retrying; hand that work to cheap or free routes and keep the expensive model for understanding the request, splitting the work, reviewing the output, and integrating it.

```
Main agent (expensive, e.g. Claude Opus 5.5)
understand → split → delegate → review → integrate → deliver
                        │
        ┌───────────────┴───────────────┐
        ↓                               ↓
Worker A (free route)             Worker B (free route)
reads code / small edits          runs tests / gathers evidence
```

Three settings make this work:

1. **Tag the cheap routes.** Mark free or low-cost models `tags: [free, fast]` and state their purpose in `note`. This catalog is injected into the main agent's system prompt, which is how it picks a model.
2. **Confine roles to cheap routes.** List only cheap routes in a named agent's `routes`. An out-of-range model is refused before dispatch, which saves money and stops a child from quietly using the expensive model.
3. **Configure model access.** With `manageOfficialSettings: true` and a nonempty `routes` list, the plugin synchronizes `allowedAgentPresets` and the model allowlist. You can also manage these settings manually. The active preset determines whether the native tool exposes `provider` and `model`. Hub checks default and inherited routes against global and role limits.

```yaml
- id: subagent-hub
  config:
    maxConcurrent: 4
    manageOfficialSettings: true
    routes:
      - id: cheap            # what children use
        provider: your-gateway
        model: free-model
        tags: [free, fast]
        note: Routine implementation, tests and evidence gathering
      - id: strong           # kept for the main session
        provider: your-gateway
        model: expensive-model
        tags: [reasoning]
    agents:
      - id: worker
        description: Implements a scoped change, runs the related tests, and reports the result
        instructions: Change only the files in scope, run the relevant tests, and report the changes, commands and evidence.
        routes: [cheap]
```

Then simply tell the main agent:

> Handle the plan and the final review yourself; give the implementation and tests to hub-agent-worker.

`maxConcurrent` caps how many children run at once, which is the concurrency gate on what this pattern can spend; the official global parallel capacity still applies.

**Choose an available tool.** Use native `subagent` or `subagent_fork`. If the Lead has `hub_spawn_teammate`, pass a Hub `route` and an optional `role`. Both `fresh` and `fork` contexts use the selected route. The `fork` context also requires `subagent_fork` in the active preset.

What this saves is **expensive-model tokens**, not total cost, and it does not fit every task:

- Tags are your own vocabulary. The plugin verifies no price, estimates no cost, and implements no automatic fallback.
- Children still spend their own tokens and tool calls, and dispatch itself costs something; small tasks are not worth splitting.
- A child has its own context, so the task description must carry enough information; extra clarification rounds cost more than they save.
- Keep deep reasoning, architecture decisions, and the final review with the expensive model. Delegating them to a weaker model usually trades the saving back as rework.

## Behavior to keep in mind

- **Explicit selections use live authorization.** The Host reads the current allowlist on each delegation, including in existing sessions. If a request is refused, check `list_subagent_models` and the Hub route and role limits.
- **rc.2 named and nested delegation.** `name` identifies a member; `agent_preset` selects a role. The standard fork schema inherits its model and role composition. Role presets retain existing base delegation rows without adding permissions, allowlists, or depth. The native default `maxDepth=1` rejects grandchildren; nested roles require sufficient host depth (for example 3) and valid `allowedAgentPresets` authorization in the base preset.
- **rc.2 effort.** Explicit `provider`/`model` without effort uses the model default, even on the parent route. Hub route defaults require an explicit effort; when inherited effort differs, retry with provider, model and `reasoning_effort` together. Explicit overrides are allowed.

- **rc.1 Team context selects history.** Both Hub `fresh` and `fork` creations accept an explicit route; native `spawn_teammate` still inherits the Lead. Hub roles apply instructions and route limits, not a different base preset or tool composition. Native roster labels can retain the inherited creation model; inspect member request records for the actual model. See [Team model routing](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/team-model-routing.md).
- **Global routes also guard inheritance.** A nonempty `routes` list bounds all three creation tools; out-of-list or unconfirmed models are refused. An empty list retains native inheritance. Existing members and later request rewrites are outside this creation check.
- **Tags guide decisions.** Tags such as `fast`, `reasoning`, or `free` are maintained by you. Use a role's `routes` for a hard route boundary. Tags do not verify pricing or implement automatic fallback.
- **The guard runs before dispatch.** Model rewrites performed by other plugins during a later child request are outside this guard. Check those plugins when combining route policies.
- **Fork follows official capabilities.** The target fork provider does not support an independent `agent_preset`; named roles use `subagent`.
- **Managed settings are opt-in.** `manageOfficialSettings` defaults to `false`. Enabling it synchronizes official allowlists. Disabling it stops syncing and retains settings already written.
- **rc.1 managed-write upgrade protection.** The Hub owns only `allowedAgentPresets` on the spawn delegation row (`@deepseek-ai/dsh-tool-subagent` with `provider: spawn`) inside an official preset. Each successful write records a Hub-owned baseline in `cordis.patch.yml.subagent-hub-baseline.json`, and the first write of a run copies the profile patch to `cordis.patch.yml.backup-<timestamp>-subagent-hub` first. After a DSH upgrade, only a preset the Hub wrote and the user has not edited is re-derived wholesale from the new shipped preset; a user-edited preset gets additive repairs only and is marked foreign, so it is never rebased again. A frozen snapshot written by an older version self-heals on the next sync. The primary repair signal is the authoritative preset activation diagnostic (`agentPresets.list()` `broken`): only rows in a line ending exactly `: never started` are removed, and only when the current shipped preset does not declare them; `waiting for` pending rows and base-declared rows are never deleted. Package resolution is a conservative secondary signal: only the running installation's own resolution anchor may decide, a development symlink or profile-local copy can only make the answer ambiguous, and a row neither signal can judge is reported in the log, never deleted. The spawn row is then restored to the current shipped config plus `allowedAgentPresets`, and every other row is left untouched.
- **Existing conversations keep their tool schema.** Saved configuration is live; use a new conversation for newly added roles or tool parameters. Plugin code upgrades require a DSH restart.
- **Desktop model badges need 0.10.3 or newer.** This fixes the required native list-slot registration field. A component demo is distinct from a reload of the current Desktop window; see the [mounting fix record](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/model-badge-acceptance.md).
- **The model badge shows request history.** `lastUsed` identifies the latest request; a different `next` selection is shown separately. A ready empty history says “No request yet”; unavailable data says “Unconfirmed.” A request record does not establish success or billing, and forked history may include inherited requests.
- **The summary names the model; the details keep the ids.** The header summary shows the catalog display name the configuration page uses (for example `Qwen3.8-Flash · Qoder CN`), and falls back to `provider · id tail` when the catalog does not list the route. The expanded details, and a planned route in the agent overview, always keep the exact provider and model id as evidence.

## Development (repository checkout)

```bash
npm ci
npm run test:unit       # no model account required
npm run docs:check      # local documentation links, assets, and metadata
bash test.sh           # real DSH integration in a temporary DSH_HOME
npm run pack:check     # inspect the distributable archive
```

Overview tests cover session changes, preserving other tabs and closing a floating overview. The browser fixture simulates the sidebar. The 316 unit tests and isolated SDK results belong to the [upstream 0.14.0 archive verification](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/compatibility-rc2.md#0140-最终归档门禁2026-11-12).

Issues and PRs are welcome. Read [CONTRIBUTING](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/CONTRIBUTING.md), the [design notes](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/design.md), and the [release guide](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/docs/releasing.md). The previous v0.3.0 architecture remains available at its tag.

[MIT License](https://github.com/ccsert/dsh-subagent-hub/blob/v0.14.0/LICENSE) · Maintained by [ccsert](https://github.com/ccsert)
