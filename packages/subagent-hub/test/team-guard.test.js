import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import vm from 'node:vm'
import { buildCatalog } from '../lib/catalog.js'
import { promptSection } from '../lib/prompt.js'
import * as guards from '../lib/guard.js'
import * as policy from '../lib/policy.js'
import * as official from '../lib/official-settings.js'
import * as team from '../lib/team-routing-state.js'

// Run both creation paths without an installed DSH. Native tools go through
// preExecute. hub_spawn_teammate checks its own route before startActivation.
const schema = new Proxy(function () {}, { get: () => schema, apply: () => schema })
class Service { static init = Symbol('init') }
const source = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace('export default class SubagentHub', 'class SubagentHub')
  .replace(/^export \{.*\}$/gm, '')
const sandbox = { Service, z: schema, buildCatalog, promptSection, ...guards, ...policy, ...official, setTimeout, clearTimeout }
vm.runInNewContext(source + '\nglobalThis.Host = SubagentHub', sandbox)
const SubagentHub = sandbox.Host

const teamSource = readFileSync(new URL('../lib/team-routing.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?from ['"][^'"]+['"]\n/gm, '')
  .replace('export function installTeamRouting', 'function installTeamRouting')
const TeamRouting = vm.runInNewContext(teamSource + '\nTeamRouting', {
  ...team, randomUUID, AbortController, AbortSignal, AgentToolRegistry: class {},
  sessionRecords: { appendPluginRecord(session, type, data) {
    session.state = team.teamRoutingFold(session.state, { seq: 1, ignorable: true, type, data })
  } },
})

const minimax = { id: 'minimax', provider: 'minimax', model: 'MiniMax-M3.1-Flash', tags: ['免费'] }
const codex = { id: 'codex', provider: 'codex', model: 'gpt-6.1-sol' }
const builder = { id: 'builder', description: 'Build', instructions: 'Implement the server', routes: ['minimax'] }
const pair = ({ provider, model }) => ({ provider, model })
const task = { name: 'model-server', description: 'Implement the model server', prompt: 'Use MiniMax' }
const common = { name: {}, description: {}, prompt: {} }
const native = { name: 'subagent', parameters: { properties: { ...common, provider: {}, model: {}, reasoning_effort: {}, agent_preset: {} } } }
const fork = { name: 'subagent_fork', parameters: { properties: common } }
const parent = {
  id: 'parent', session: { header: { id: 'parent' } }, model: { current: () => pair(codex) },
}
const allowedParent = { ...parent, model: { current: () => pair(minimax) } }

function service({ routes = [minimax], agents = [], tools = { subagent: native, subagent_fork: fork },
  selection = { allowedRoutes: () => routes.map(pair), defaultRoute: () => undefined } } = {}) {
  const hub = Object.create(SubagentHub.prototype)
  const ctx = {
    tools: { get: name => tools[name] },
    subagentModelSelection: selection,
    subagents: { namesOf() {}, startActivation() {}, resolveMaxDepth() {} },
    get: key => ctx[key],
    logger: { warn() {} },
  }
  Object.defineProperty(hub, 'ctx', { value: ctx })
  hub.config = { routes, agents, maxConcurrent: 4, delegationTools: ['subagent', 'subagent_fork'] }
  hub.cache = {}
  return hub
}

async function execute(hub, { name = 'subagent', definition = hub.ctx.tools.get(name), arguments: values = {}, agent = parent } = {}) {
  let starts = 0
  const result = await hub.preExecute({ name, definition, arguments: { ...task, ...values }, agent }, async () => {
    starts++
    return { kind: 'allow' }
  })
  assert.equal(starts, result.kind === 'allow' ? 1 : 0, 'denials must stop the tool before child creation')
  return result
}

test('native fork cannot inherit Codex when only MiniMax is allowed', async () => {
  const result = await execute(service(), { name: 'subagent_fork' })
  assert.equal(result.kind, 'deny')
  assert.match(result.reason, /provider="codex" model="gpt-6\.1-sol"/)
  assert.match(result.reason, /provider="minimax" model="MiniMax-M3\.1-Flash"/)
  assert.match(result.reason, /subagent_fork schema has no provider\/model selector and inherits the parent model/)
})

test('native fresh creation checks inheritance even with empty model fields', async () => {
  for (const args of [{}, { provider: '', model: '', reasoning_effort: '' }]) {
    const result = await execute(service(), { arguments: args })
    assert.equal(result.kind, 'deny')
    assert.match(result.reason, /Hub route configuration .*subagent would use provider="codex"/)
  }
})

test('both native tools can inherit MiniMax even if only Codex is authorized for explicit selection', async () => {
  const hub = service({ selection: { allowedRoutes: () => [pair(codex)], defaultRoute: () => undefined } })
  for (const name of ['subagent', 'subagent_fork']) {
    assert.equal((await execute(hub, { name, agent: allowedParent })).kind, 'allow')
  }
  assert.match((await execute(hub, { agent: allowedParent, arguments: pair(minimax) })).reason, /Host model allowlist/)
})

test('the executed schema overrides registry capabilities so extra fields cannot disguise inheritance', async () => {
  const hub = service({ selection: { allowedRoutes: () => [pair(minimax)], defaultRoute: () => pair(minimax) } })
  const result = await execute(hub, { definition: { ...native, parameters: fork.parameters }, arguments: pair(minimax) })
  assert.equal(result.kind, 'deny')
  assert.match(result.reason, /provider="codex" model="gpt-6\.1-sol"/)
  assert.match(result.reason, /no provider\/model selector/)
})

test('the current parent model takes precedence over creation options and the last request', async () => {
  const agent = { ...parent, options: pair(minimax), session: { ...parent.session, requestHeader: () => ({ config: pair(minimax) }) } }
  const result = await execute(service(), { agent })
  assert.equal(result.kind, 'deny')
  assert.match(result.reason, /provider="codex" model="gpt-6\.1-sol"/)
})

test('an unconfirmed inherited model and an invalid nonempty route list both stop creation', async () => {
  const unknown = await execute(service(), { agent: { ...parent, model: { current: () => ({}) } } })
  assert.equal(unknown.kind, 'deny')
  assert.match(unknown.reason, /unconfirmed model/)
  const invalid = await execute(service({ routes: [{ id: 'broken', provider: '', model: '' }] }))
  assert.equal(invalid.kind, 'deny')
  assert.match(invalid.reason, /no valid routes/)
})

test('empty child routes retain ordinary native inheritance', async () => {
  for (const name of ['subagent', 'subagent_fork']) assert.equal((await execute(service({ routes: [] }), { name })).kind, 'allow')
})

test('unavailable model or tool metadata cannot turn a verification failure into permission', async () => {
  for (const options of [{ agent: { ...parent, model: { current() { throw new Error('unavailable') } } } }, { definition: null }]) {
    const result = await execute(service(), options)
    assert.equal(result.kind, 'deny')
    assert.match(result.reason, /could not verify its model.*No child was started/)
  }
})

test('explicit model selection overrides the parent and is still subject to Hub limits', async () => {
  const hub = service({ selection: { allowedRoutes: () => [pair(minimax), pair(codex)] } })
  assert.equal((await execute(hub, { arguments: pair(minimax) })).kind, 'allow')
  const denied = await execute(hub, { agent: allowedParent, arguments: pair(codex) })
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /Hub route configuration .*subagent would use provider="codex"/)
})

test('named roles narrow explicit, default and inherited routes while a name alone grants no role', async () => {
  let defaultModel = pair(codex)
  const selection = { allowedRoutes: () => [pair(minimax), pair(codex)], defaultRoute: () => defaultModel }
  const hub = service({ routes: [minimax, codex], agents: [builder], selection })
  const role = { agent_preset: 'hub-agent-builder' }
  for (const args of [role, { ...role, ...pair(codex) }]) {
    const denied = await execute(hub, { agent: allowedParent, arguments: args })
    assert.equal(denied.kind, 'deny')
    assert.match(denied.reason, /named agent "builder".*provider="codex"/)
  }
  assert.equal((await execute(hub, { arguments: { ...role, ...pair(minimax) } })).kind, 'allow')
  assert.equal((await execute(hub, { arguments: { name: 'builder' } })).kind, 'allow')
  defaultModel = undefined
  assert.match((await execute(hub, { arguments: role })).reason, /named agent "builder".*default or inherited route/)
})

test('the Host default replaces inheritance only for a model-capable tool', async () => {
  const hub = service({ selection: { allowedRoutes: () => [pair(codex)], defaultRoute: () => pair(minimax) } })
  assert.equal((await execute(hub)).kind, 'allow')
  assert.match((await execute(hub, { name: 'subagent_fork' })).reason, /Hub route configuration .*provider="codex"/)
  hub.ctx.subagentModelSelection.defaultRoute = () => pair(codex)
  assert.match((await execute(hub, { agent: allowedParent })).reason, /Hub route configuration .*provider="codex"/)
})

test('unrelated, unknown and retired tools are outside native model and effort guards', async () => {
  const hub = service({ routes: [{ ...minimax, reasoningEffort: 'high' }] })
  for (const name of ['read', 'unknown', 'spawn_teammate']) {
    for (const route of [codex, minimax]) {
      assert.equal((await execute(hub, { name, definition: { ...native, name }, arguments: pair(route) })).kind, 'allow')
    }
  }
})

test('unsupported model fields do not bypass a role constraint on a tool without selectors', async () => {
  const hub = service({ routes: [minimax, codex], agents: [builder] })
  const result = await execute(hub, { definition: { ...native, parameters: { properties: { ...common, agent_preset: {} } } },
    arguments: { agent_preset: 'hub-agent-builder', ...pair(minimax) } })
  assert.equal(result.kind, 'deny')
  assert.match(result.reason, /named agent "builder".*provider="codex".*no provider\/model selector/)
  assert.doesNotMatch(result.reason, /Pass `provider` and `model` together/)
})

test('half-specified supported model inputs retain the native pairing error path', async () => {
  for (const args of [{ provider: minimax.provider }, { model: minimax.model }]) {
    assert.equal((await execute(service(), { arguments: args })).kind, 'allow')
  }
})

test('a retired Team tool alone no longer advertises a catalog or selection capability', () => {
  const hub = service({ tools: { spawn_teammate: { parameters: { properties: { context: {} } } } } })
  assert.equal(hub.exposedParameters(parent), undefined)
  assert.equal(hub.sectionText(parent), '')
})

test('mixed sessions distinguish native model selection from inherited fork composition', () => {
  const hub = service()
  assert.deepEqual(Array.from(hub.exposedParameters(parent).independent, tool => ({ ...tool })), [
    { name: 'subagent', agentPreset: true, model: true, nameInput: true, effort: true },
    { name: 'subagent_fork', agentPreset: false, model: false, nameInput: true, effort: false },
  ])
  const text = hub.sectionText(parent)
  assert.match(text, /`subagent_fork` inherits .*does not select a separate role preset/)
  assert.match(text, /provider="minimax" model="MiniMax-M3\.1-Flash"/)
  assert.match(text, /including inherited models and Host default routes/)
  assert.doesNotMatch(text, /spawn_teammate|set `manageOfficialSettings: true`/)
})

// Keep the real binding projection and initialization checks. Only the framework's
// session storage, model inventory, and native activation boundary are in memory.
function teamService() {
  const routes = [{ ...minimax, reasoningEffort: 'high' }, codex]
  const tools = { subagent: native, subagent_fork: fork, team_task_list: {}, hub_spawn_teammate: {} }
  const hub = service({ routes, agents: [builder], tools })
  const ctx = hub.ctx
  const header = { id: 'lead-id' }
  const lead = { id: header.id, session: { header, state: team.teamRoutingProjection.init(header) },
    model: { current: parent.model.current, select: () => assert.fail('must not change the Lead model') } }
  const starts = []
  const selected = []
  ctx.agents = { get: id => id === lead.id ? lead : undefined, list: () => [lead] }
  ctx.agentTeams = { isEnabled: () => true }
  ctx.sessions = { flush: async () => true }
  ctx.llm = {
    listProviders: () => routes.map(route => ({ id: route.provider })),
    listModels: async provider => routes.filter(route => route.provider === provider).map(route => ({ id: route.model })),
    resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'high' }, { id: 'low' }] }, context: { contextWindow: 65536 } }),
  }
  const routing = new TeamRouting(hub, ctx, { stateOf: session => session.state })
  routing.ready = true
  hub.teamRouting = routing
  ctx.subagents.rootOf = () => lead
  ctx.subagents.getProvider = name => ({ continuable: true, inheritsParentContext: name === team.TEAM_BACKENDS.fork })
  ctx.subagents.startActivation = async request => {
    starts.push(request)
    const header = { id: request.childId, parentSession: lead.id, origin: 'subagent' }
    const state = team.teamRoutingFold(team.teamRoutingProjection.init(header), {
      seq: 0, type: 'subagent/descriptor', data: { provider: request.provider },
    })
    await routing.initialize({ id: header.id, session: { header, state }, model: { select: value => selected.push(value) } }, request.signal)
    return { name: request.name, childId: header.id, messageId: 'accepted' }
  }
  const spawn = args => routing.spawn({ ...task, route: 'minimax', ...args }, { agent: lead, signal: new AbortController().signal })
  return { hub, lead, tools, starts, selected, spawn }
}

test('Hub Team creation pins the selected route and role for default, fresh and fork contexts', async () => {
  for (const context of [undefined, 'fresh', 'fork']) {
    const { spawn, starts, selected, lead } = teamService()
    const result = await spawn({ context, role: 'builder' })
    const expected = { ...pair(minimax), reasoningEffort: 'high' }
    assert.equal(result.context, context ?? 'fresh')
    assert.equal(result.role, 'builder')
    assert.equal(result.route, 'minimax')
    assert.equal(result.status, 'initial-message-accepted')
    assert.equal(starts.length, 1)
    assert.equal(starts[0].provider, context === 'fork' ? 'hub-team-fork' : 'hub-team-spawn')
    assert.deepEqual({ ...starts[0].agentOptions }, expected)
    assert.deepEqual(selected, [expected])
    assert.equal(lead.session.state.bindings[0].role.instructions, builder.instructions)
  }
})

test('Hub Team checks Host authorization, route and role before reserving or starting any child', async () => {
  for (const context of [undefined, 'fresh', 'fork']) {
    const { hub, lead, starts, spawn } = teamService()
    await assert.rejects(spawn({ context, route: 'missing' }), /Unknown Hub route/)
    await assert.rejects(spawn({ context, role: 'missing' }), /Unknown Hub role/)
    await assert.rejects(spawn({ context, route: 'codex', role: 'builder' }), /Role "builder" does not allow route "codex"/)
    hub.ctx.subagentModelSelection.allowedRoutes = () => [pair(codex)]
    await assert.rejects(spawn({ context }), /outside the current Host child-model allowlist/)
    hub.ctx.subagentModelSelection.allowedRoutes = () => undefined
    await assert.rejects(spawn({ context }), /outside the current Host child-model allowlist/)
    assert.equal(starts.length, 0)
    assert.deepEqual(lead.session.state.bindings, [])
  }
})

test('Hub Team uses explicit advertised effort instead of the route default and refuses unsupported effort', async () => {
  const { starts, selected, spawn } = teamService()
  await assert.rejects(spawn({ reasoning_effort: 'invented' }), /not advertised by the selected model/)
  assert.equal(starts.length, 0)
  await spawn({ reasoning_effort: 'low' })
  assert.deepEqual(selected, [{ ...pair(minimax), reasoningEffort: 'low' }])
  assert.equal(starts[0].agentOptions.reasoningEffort, 'low')
})

test('Hub Team guidance and creation require an authorized Lead and visible native tools', async () => {
  const { hub, lead, tools, starts, spawn } = teamService()
  const text = hub.sectionText(lead)
  assert.match(text, /call `hub_spawn_teammate`/)
  assert.match(text, /Hub route ID "minimax".*provider="minimax" model="MiniMax-M3\.1-Flash"/)
  assert.match(text, /running-child cap of 4.*hub_spawn_teammate/)
  assert.doesNotMatch(text, /`spawn_teammate`|set `manageOfficialSettings: true`/)
  delete tools.subagent_fork
  await assert.rejects(spawn({ context: 'fork' }), /Fork is unavailable/)
  for (const key of ['subagent', 'team_task_list']) {
    const saved = tools[key]
    delete tools[key]
    assert.doesNotMatch(hub.sectionText(lead), /hub_spawn_teammate/)
    await assert.rejects(spawn({}), /requires a Team Lead/)
    tools[key] = saved
  }
  hub.ctx.subagents.rootOf = () => parent
  assert.doesNotMatch(hub.sectionText(lead), /hub_spawn_teammate/)
  await assert.rejects(spawn({}), /requires a Team Lead/)
  assert.equal(starts.length, 0)
})

test('a Host revocation during Team reservation cancels the binding before native activation', async () => {
  const { hub, lead, starts, spawn } = teamService()
  hub.ctx.sessions.flush = async () => {
    hub.ctx.subagentModelSelection.allowedRoutes = () => [pair(codex)]
    return true
  }
  await assert.rejects(spawn({ context: 'fork' }), /outside the current Host child-model allowlist/)
  assert.equal(starts.length, 0)
  assert.deepEqual(lead.session.state.bindings, [])
})
