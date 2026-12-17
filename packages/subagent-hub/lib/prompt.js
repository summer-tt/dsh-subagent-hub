// Model-facing catalog section: which named agent to use for what, and which model carries
// which capability tags, including the optional plugin-owned native Team routing entry.

import { sessionPolicyNotice } from './policy.js'
import { allowedModels, routeLabel, routeSummary } from './router.js'

/**
 * @typedef {import('./router.js').Route} Route
 * @typedef {import('./guard.js').GuardAgent & { description: string, needs?: string[] }} PromptAgent
 * @typedef {{ routes: Map<string, Route>, agents: PromptAgent[], tags: string[], problems: string[] }} PromptCatalog
 * @typedef {{ name: string, agentPreset: boolean, model: boolean, nameInput?: boolean, effort?: boolean }} DelegationInputs
 * @typedef {{ agentPreset: boolean, model: boolean, independent?: DelegationInputs[], team?: { model: boolean, agentPreset?: boolean, effort?: boolean, hubRouting?: boolean } }} PromptParameters
 */

/**
 * Compose the section text. Parameters that the official tool does not expose in this
 * composition are described as informational instead of inviting a failing call.
 * @param {{ catalog: PromptCatalog, params: PromptParameters, limit?: number, limitTools?: string[],
 *   layers?: import('./policy.js').ReturnType<typeof import('./policy.js').compareLayers> }} input
 * @returns {string} section markdown, or '' when there is nothing to say.
 */
export function promptSection({ catalog, params, limit = 0, limitTools = ['subagent', 'subagent_fork'], layers }) {
  const { agents, routes, tags, problems } = catalog
  if (agents.length === 0 && routes.size === 0) return ''
  const lines = ['## Choosing a subagent']
  const namedTools = (params.independent ?? []).filter(tool => tool.nameInput)
  const nativeNamed = namedTools.length > 0
  lines.push(guidance(params))
  if (nativeNamed) {
    lines.push(`Use the native ${namedTools.map(tool => `\`${tool.name}\``).join(' or ')} creation tool. Its \`name\` is the child's identity for messages and task ownership; a name never assigns a Hub role. Choose a role only with \`agent_preset\` on a tool whose schema exposes it.`)
    lines.push('Native subagents can continue through `send_message`; use the returned name and the paths shown by `list_agents` for nested agents. An inactive agent is not evidence of task completion. Nested delegation keeps the base preset\'s tools and restrictions and remains subject to the host maxDepth and authorization limits.')
    if (namedTools.some(tool => tool.name === 'subagent_fork' && !tool.agentPreset)) lines.push('`subagent_fork` inherits the completed conversation and its tool composition; its schema does not select a separate role preset. Use `subagent` with `agent_preset` when an independent role composition is required.')
  }
  if (params.team !== undefined) {
    if (params.team.hubRouting) {
      lines.push('For a durable Team member on a chosen Hub model, call `hub_spawn_teammate` with `name`, `description`, `prompt`, and `route` (the exact Hub route ID listed below). `context=fresh` starts without Lead history; `context=fork` copies completed history; both use the selected route. The Lead keeps its own model.')
      lines.push('Optionally pass `role` as an exact Hub role ID to apply its instruction snapshot and route limits. A member name never implies a role. This entry keeps the native inherited tool composition; roles with a custom basePreset are unsupported. Do not claim it applied a separate Agent Preset.')
      lines.push('Use the returned `target` with native send_message and shared task ownership. Initial-message acceptance is not task completion. The member model is pinned and restored from persisted selection; later configuration changes do not silently retarget existing members.')
    }
  }
  if (agents.length > 0) {
    lines.push('', 'Named agents:')
    for (const agent of agents) {
      const details = []
      const needs = [...new Set([...(agent.needs ?? []), ...declaredTags(routes, agent.routes)])]
      if (needs.length > 0) details.push(`tags: ${needs.join(', ')}`)
      details.push(`routes: ${describeRoutes(routes, agent.routes)}`)
      const teamRole = params.team?.hubRouting ? `; Hub Team role ID: ${JSON.stringify(agent.id)}` : ''
      lines.push(`- \`${agent.presetId}\` — ${agent.description} (${details.join('; ')}${teamRole}).`)
    }
  }
  if (routes.size > 0) {
    lines.push('', 'Models:')
    for (const route of routes.values()) {
      const tagsPart = route.tags.length > 0 ? ` — tags: ${route.tags.join(', ')}` : ''
      const notePart = route.note === undefined ? '' : `; ${route.note}`
      const effortPart = route.reasoningEffort === undefined ? '' : `; default reasoning_effort: ${JSON.stringify(route.reasoningEffort)}`
      const teamRoute = params.team?.hubRouting ? `Hub route ID ${JSON.stringify(route.id)}: ` : ''
      lines.push(`- ${teamRoute}\`${routeLabel(route)}\`${tagsPart}${effortPart}${notePart}`)
    }
    if ([...routes.values()].some(route => route.reasoningEffort !== undefined)) {
      const scope = 'This route effort guidance does not apply to `workflow`.'
      if (nativeNamed) lines.push('On this native named-subagent host, explicit `provider`/`model` selection without effort uses the model default, even for the parent route. `reasoning_effort` requires both `provider` and `model`; when correcting inherited effort, pass all three together.')
      lines.push(`When dispatching via \`subagent\` or \`subagent_fork\` whose schema exposes \`reasoning_effort\`, explicitly pass the route default in \`reasoning_effort\` unless the task clearly needs a different effort. Explicit values take precedence. ${scope}`)
    }
    if (tags.length > 0) lines.push(`Capability tags: ${tags.map(tag => `\`${tag}\``).join(', ')}.`)
    const creationTools = nativeNamed
      ? (params.independent ?? []).map(tool => `\`${tool.name}\``).join(', ')
      : '`subagent` and `subagent_fork`'
    lines.push(`The configured child route list applies to ${creationTools}, including inherited models and Host default routes. If the parent model is not listed, use a tool that actually exposes provider/model to select an allowed child route.`
      + (params.team?.hubRouting ? ' `hub_spawn_teammate` instead validates its explicit Hub route before creation and checks that assignment before every member step.' : ''))
    const notice = layers === undefined ? '' : sessionPolicyNotice(layers)
    if (notice !== '') lines.push(notice)
    const restricted = agents.some(agent => (agent.routes?.length ?? 0) > 0)
    if (restricted) lines.push('When a named agent lists routes, the child `provider`/`model` must be one of that agent\'s routes; any other route is rejected before the child starts.')
  }
  if (limit > 0) {
    if (params.team !== undefined) {
      const covered = (params.independent ?? []).filter(tool => limitTools.includes(tool.name)).map(tool => `\`${tool.name}\``)
      if (covered.length > 0) lines.push('', `The Hub per-session concurrency cap is ${limit}, enforced on ${covered.join(', ')}. The native subagent capacity applies across the tree.`)
      if (params.team.hubRouting) lines.push(`The same Hub running-child cap of ${limit} also applies to \`hub_spawn_teammate\`; the native subagent capacity remains a separate limit.`)
    } else {
      lines.push('', `At most ${limit} child agents may run at the same time in one Session; a delegation beyond that is refused, so wait for one to finish instead of queueing more.`)
    }
  }
  if (problems.length > 0) lines.push('', `Ignored configuration problems: ${problems.join('; ')}`)
  return lines.join('\n')
}

/** One-line instruction keyed to the parameters the official tool currently exposes. */
function guidance({ agentPreset, model }) {
  if (agentPreset && model) {
    return 'Pass `agent_preset` to choose a named agent, and `provider` plus `model` together to choose the child model. Pick the model by capability tags; never invent a model id or a provider id that is not listed here.'
  }
  if (agentPreset) {
    return 'Pass `agent_preset` to choose a named agent. This composition does not expose child `provider`/`model`; children inherit the parent route.'
  }
  if (model) {
    return 'Pass `provider` plus `model` together to choose the child model. No named-agent parameter is exposed in this composition.'
  }
  return 'These official delegation tools expose neither `agent_preset` nor `provider`/`model`. The catalog below is informational; set `manageOfficialSettings: true` on dsh-subagent-hub (or configure the official allowlists yourself) to make it actionable.'
}

/** Tags advertised by the routes an agent is confined to. */
function declaredTags(routes, routeIds) {
  if (routeIds === undefined || routeIds.length === 0) return []
  return [...new Set(routeIds.flatMap(id => routes.get(id)?.tags ?? []))]
}

/** Route ids with their concrete provider/model; an empty declaration means "any configured model". */
function describeRoutes(routes, routeIds) {
  if (routeIds === undefined || routeIds.length === 0) {
    const labels = allowedModels(routes).map(routeLabel)
    return labels.length === 0 ? 'any configured model' : `any configured model (${labels.join(', ')})`
  }
  return routeIds
    .map((id) => {
      const route = routes.get(id)
      return route === undefined ? `${id} (unknown)` : `${id} = ${routeSummary(route)}`
    })
    .join(', ')
}
