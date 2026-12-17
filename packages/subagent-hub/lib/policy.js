// Compare Hub routes with the live Host setting for explicit child selection.
import { routeLabel } from './router.js'

/** Layer labels shared by every rejection that names its source. */
export const LAYERS = {
  /** Live plugin configuration, read on each call. */
  config: 'Hub route configuration (layer 1/2)',
  /** The live Host allowlist for explicit requests. */
  session: 'Host model allowlist (layer 2/2)',
  /** One named agent's own narrowing of the configured routes. */
  agent: 'named-agent route limit',
}

const SEP = '\u0000'

/** Stable key of one exact route pair. */
export function pairKey(provider, model) {
  return `${provider}${SEP}${model}`
}

/**
 * Exact, unique `{provider, model}` pairs from a loose route list. Entries without both a
 * non-empty provider and model are dropped instead of being treated as a wildcard.
 * @param {unknown} list
 * @returns {Array<{ provider: string, model: string }>}
 */
export function routePairs(list) {
  const pairs = []
  const seen = new Set()
  for (const item of Array.isArray(list) ? list : []) {
    const provider = item?.provider
    const model = item?.model
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') continue
    const key = pairKey(provider, model)
    if (seen.has(key)) continue
    seen.add(key)
    pairs.push({ provider, model })
  }
  return pairs
}

/** Whether one exact route is present in a pair list. */
export function includesPair(pairs, provider, model) {
  return pairs.some(pair => pair.provider === provider && pair.model === model)
}

/** Model-facing list of exact routes; an empty list reads as `none`, never as "anything". */
export function describePairs(pairs) {
  return pairs.length === 0 ? 'none' : pairs.map(routeLabel).join(', ')
}

/** Whether two pair lists describe the same set, in any order. */
export function samePairs(left, right) {
  if (left.length !== right.length) return false
  const keys = new Set(left.map(pair => pairKey(pair.provider, pair.model)))
  return right.every(pair => keys.has(pairKey(pair.provider, pair.model)))
}

/** Pairs present in `left` but absent from `right`. */
export function missingFrom(left, right) {
  return left.filter(pair => !includesPair(right, pair.provider, pair.model))
}

/**
 * Compare the live configuration with the current Host allowlist.
 * @param {unknown} configRoutes configured route list (plugin configuration)
 * @param {unknown} sessionRoutes the current Host allowlist, or undefined when unknown
 * @returns {{ config: Array<{provider: string, model: string}>, session: Array<{provider: string, model: string}>,
 *   inSync: boolean, notInSession: Array<{provider: string, model: string}>, notInConfig: Array<{provider: string, model: string}> }}
 */
export function compareLayers(configRoutes, sessionRoutes) {
  const config = routePairs(configRoutes)
  const session = routePairs(sessionRoutes)
  return {
    config,
    session,
    inSync: samePairs(config, session),
    notInSession: missingFrom(config, session),
    notInConfig: missingFrom(session, config),
  }
}

/** The Host samples the setting for every explicit selection, including retries. */
export function sessionPolicyNotice(layers) {
  if (layers.session.length === 0 || layers.inSync) return ''
  return `The ${LAYERS.session} currently permits explicit selection of ${describePairs(layers.session)}. Choose a route also permitted by the Hub and the assigned role. Check list_subagent_models for changes.`
}

/**
 * Named agents whose declared routes are missing from the Host allowlist.
 * Reported when presets are registered, not when someone calls them.
 * @param {{ agents: Array<any>, routes: Map<string, any> }} catalog
 * @param {unknown} allowedModels the Host allowlist, or undefined when unknown
 * @returns {Array<{ presetId: string, agentId: string, outside: string[], missing: string[], allowed: string[], text: string }>}
 */
export function presetRouteProblems(catalog, allowedModels) {
  const allowed = routePairs(allowedModels)
  if (allowed.length === 0) return []
  const problems = []
  for (const agent of catalog?.agents ?? []) {
    const declared = agent.routes ?? []
    if (declared.length === 0) continue // an unconstrained agent can use any allowlisted route
    const routes = declared.map(id => catalog.routes.get(id)).filter(route => route !== undefined)
    const outside = routes.filter(route => !includesPair(allowed, route.provider, route.model))
    if (outside.length === 0) continue
    const missing = outside.map(route => route.id)
    const labels = outside.map(routeLabel)
    problems.push({
      presetId: agent.presetId,
      agentId: agent.id,
      outside: labels,
      missing,
      allowed: allowed.map(routeLabel),
      text: `named agent "${agent.id}" (${agent.presetId}) declares route${missing.length > 1 ? 's' : ''} `
        + `${labels.join(', ')} outside the Host allowlist (${describePairs(allowed)}); `
        + 'sessions refuse it before the child starts. Enable manageOfficialSettings, or add it to the official '
        + 'subagent model allowlist before delegating.',
    })
  }
  return problems
}
