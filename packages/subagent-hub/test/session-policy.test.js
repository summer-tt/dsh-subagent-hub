// Explicit child model selection reads Host authorization on every call.
// These tests run the actual Host methods with only the framework imports stubbed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { buildCatalog } from '../lib/catalog.js'
import * as guards from '../lib/guard.js'
import * as policy from '../lib/policy.js'
import * as official from '../lib/official-settings.js'

const schema = new Proxy(function () {}, { get: () => schema, apply: () => schema })
class Service { static init = Symbol('init') }
const source = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')
  .replace('export default class SubagentHub', 'class SubagentHub')
  .replace(/^export \{.*\}$/gm, '')
const sandbox = { Service, z: schema, buildCatalog, ...guards, ...policy, ...official, setTimeout, clearTimeout }
vm.runInNewContext(source + '\nglobalThis.Host = SubagentHub', sandbox)
const SubagentHub = sandbox.Host

const flash = { id: 'flash', provider: 'deepseek-official', model: 'deepseek-flash', tags: ['cheap'] }
const pro = { id: 'pro', provider: 'deepseek-official', model: 'deepseek-v4-pro', tags: ['reasoning'] }
const definition = { name: 'subagent', parameters: { properties: {
  name: {}, description: {}, prompt: {}, provider: {}, model: {}, agent_preset: {}, reasoning_effort: {},
} } }
const parent = {
  id: 'parent',
  model: { current: () => ({ provider: flash.provider, model: flash.model, reasoningEffort: 'high' }) },
  session: { header: { id: 'parent' } },
}
const task = { description: 'Review changes', prompt: 'Review the diff' }
const call = args => ({ name: 'subagent', definition, arguments: { ...task, ...args }, agent: parent })

function service({ selection, routes = [flash, pro], agents = [], official, manageOfficialSettings = false } = {}) {
  const warnings = []
  const hub = Object.create(SubagentHub.prototype)
  const entries = official === undefined ? [] : [{ options: { id: 'subagent-model-selection-settings', config: official } }]
  Object.defineProperty(hub, 'ctx', {
    value: {
      get: (name) => {
        if (name === 'subagentModelSelection') return selection
        if (name === 'subagents') return { namesOf() {}, startActivation() {}, resolveMaxDepth() {} }
        if (name === 'configEditor') {
          return { entries: () => entries, configuration: () => entries.map(entry => ({ entry, inherited: {} })) }
        }
        return undefined
      },
      logger: { warn: message => warnings.push(message) },
    },
  })
  hub.config = { routes, agents, maxConcurrent: 4, delegationTools: ['subagent', 'subagent_fork'], manageOfficialSettings }
  hub.cache = {}
  return { hub, warnings }
}

test('explicit routes come from live Host authorization even when the configuration differs', () => {
  const allowed = [{ provider: 'q', model: 'only-here' }]
  const { hub } = service({ selection: { allowedRoutes: () => allowed }, official: { enabled: true, allowedModels: routesOf([flash]) } })
  assert.deepEqual(hub.explicitRoutes(parent), allowed)
  const layers = policy.compareLayers([...hub.catalog.routes.values()], hub.explicitRoutes(parent))
  assert.deepEqual(layers.notInSession, routesOf([flash, pro]))
  assert.deepEqual(layers.notInConfig, allowed)
})

test('the same explicit call observes Host grants and revocations without restarting the Session', async () => {
  let allowed = [pro]
  const { hub } = service({ selection: { allowedRoutes: () => routesOf(allowed) } })
  const exec = call({ provider: flash.provider, model: flash.model })
  let starts = 0
  const next = async () => { starts++; return { kind: 'allow' } }
  const result = await hub.preExecute(exec, next)
  assert.equal(result.kind, 'deny')
  assert.equal(starts, 0)
  assert.match(result.reason, /^subagent-hub: refused by the Host model allowlist \(layer 2\/2\)/)
  assert.match(result.reason, /provider="deepseek-official" model="deepseek-v4-pro"/, 'the refusing layer lists its own routes')
  assert.match(result.reason, /Check list_subagent_models before retrying/)
  assert.doesNotMatch(result.reason, /new.*Session/)
  allowed = [flash, pro]
  assert.equal((await hub.preExecute(exec, next)).kind, 'allow')
  assert.equal(starts, 1)
  allowed = [pro]
  assert.equal((await hub.preExecute(exec, next)).reason, result.reason)
  assert.equal(starts, 1)
})

test('disabled or absent Host selection permits explicit selection of only the current parent pair', async () => {
  for (const selection of [undefined, { allowedRoutes: () => undefined }]) {
    const { hub } = service({ selection })
    assert.deepEqual(hub.explicitRoutes(parent), routesOf([flash]))
    const next = async () => ({ kind: 'allow' })
    assert.equal((await hub.preExecute(call({ provider: flash.provider, model: flash.model }), next)).kind, 'allow')
    const denied = await hub.preExecute(call({ provider: pro.provider, model: pro.model }), assert.fail)
    assert.equal(denied.kind, 'deny')
    assert.match(denied.reason, /Host model allowlist .*which allows provider="deepseek-official" model="deepseek-flash"/)
  }
})

test('the runtime context follows Host changes and reports invalid settings before a delegation', async () => {
  let allowed = [flash, pro]
  const selection = { allowedRoutes: () => routesOf(allowed), defaultRoute: () => undefined }
  const { hub } = service({ selection })
  assert.equal(hub.sessionContextText(parent), '')
  allowed = [flash]
  const text = hub.sessionContextText(parent)
  assert.match(text, /currently permits explicit selection of provider="deepseek-official" model="deepseek-flash"/)
  assert.match(text, /Check list_subagent_models for changes/)
  assert.doesNotMatch(text, /deepseek-v4-pro|new.*Session/)
  assert.equal(hub.sessionContextText(undefined), '')
  selection.allowedRoutes = () => { throw new Error('INVALID_MODEL_SELECTION_SETTINGS') }
  assert.match(hub.sessionContextText(parent), /Host subagent model selection settings are invalid/)
  const denied = await hub.preExecute(call({ provider: flash.provider, model: flash.model }), assert.fail)
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /could not verify its model/)
  assert.equal((await hub.preExecute(call({}), async () => ({ kind: 'allow' }))).kind, 'allow')
})

test('named agents outside the Host allowlist are reported when presets load', () => {
  const agents = [{ id: 'reviewer', description: 'Reviews diffs', routes: ['pro'] }]
  const { hub, warnings } = service({ agents, official: { enabled: true, allowedModels: routesOf([flash]) } })
  const report = hub.validatePresetRoutes()
  assert.equal(report.problems.length, 1)
  assert.equal(hub.policyProblems.length, 1)
  assert.match(report.problems[0].text, /hub-agent-reviewer/)
  assert.match(report.problems[0].text, /provider="deepseek-official" model="deepseek-v4-pro"/)
  assert.equal(warnings.length, 1, 'the problem is logged at load time, before any delegation')
  assert.match(warnings[0], /^dsh-subagent-hub: named agent "reviewer"/)
})

test('an allowlist that matches, is unknown, or is managed by the Hub reports nothing', () => {
  const agents = [{ id: 'reviewer', description: 'Reviews diffs', routes: ['pro'] }]
  const matching = service({ agents, official: { enabled: true, allowedModels: routesOf([flash, pro]) } })
  assert.equal(matching.hub.validatePresetRoutes().problems.length, 0)
  // When selection is disabled the parent's current pair is only known at call time.
  const disabled = service({ agents, official: { enabled: false, allowedModels: [] } })
  assert.equal(disabled.hub.validatePresetRoutes().problems.length, 0)
  const unreadable = service({ agents })
  assert.equal(unreadable.hub.validatePresetRoutes().allowlist, undefined)
  assert.equal(unreadable.hub.validatePresetRoutes().problems.length, 0)
  // Managed mode writes the live routes itself, so a declared route is always inside it.
  const managed = service({ agents, manageOfficialSettings: true, official: { enabled: true, allowedModels: [] } })
  assert.equal(managed.hub.validatePresetRoutes().problems.length, 0)
})

test('preExecute corrects effort after route checks without mutating frozen arguments', async () => {
  const routes = [{ ...flash, reasoningEffort: 'high' }, pro]
  const { hub } = service({ routes })
  const exec = Object.freeze(call({ provider: flash.provider, model: flash.model }))
  const args = Object.freeze(exec.arguments)
  let starts = 0
  const next = async (...values) => { assert.equal(values.length, 0); starts++; return { kind: 'allow' } }
  const correction = await hub.preExecute(exec, next)
  assert.equal(correction.kind, 'deny')
  assert.match(correction.reason, /adding only `reasoning_effort: "high"`/)
  assert.equal(starts, 0)
  assert.equal(exec.arguments, args)
  assert.equal(args.reasoning_effort, undefined)
  assert.equal((await hub.preExecute({ ...exec, arguments: Object.freeze({ ...args, reasoning_effort: 'low' }) }, next)).kind, 'allow')
  assert.equal(starts, 1)
  const { hub: restricted } = service({ routes, selection: { allowedRoutes: () => routesOf([pro]) } })
  const rejected = await restricted.preExecute(exec, next)
  assert.equal(rejected.kind, 'deny')
  assert.match(rejected.reason, /Host model allowlist/)
  assert.doesNotMatch(rejected.reason, /adding only/)
  assert.equal(starts, 1)
})

test('only suggest an effort retry when the Host default can also be explicitly selected', async () => {
  const routes = [flash, { ...pro, reasoningEffort: 'high' }]
  let allowed = [flash]
  const selection = { allowedRoutes: () => routesOf(allowed), defaultRoute: () => routesOf([pro])[0] }
  const { hub } = service({ routes, selection })
  const exec = call({})
  assert.equal((await hub.preExecute(exec, async () => ({ kind: 'allow' }))).kind, 'allow')
  allowed = [pro]
  const correction = await hub.preExecute(exec, assert.fail)
  assert.equal(correction.kind, 'deny')
  assert.match(correction.reason, /`provider: "deepseek-official"`, `model: "deepseek-v4-pro"`, and `reasoning_effort: "high"` together/)
})

test('preExecute allows when the effort verdict itself throws', async () => {
  const original = sandbox.routeEffortVerdict
  let inspected = false
  sandbox.routeEffortVerdict = () => { inspected = true; throw new Error('effort failure') }
  try {
    const { hub } = service()
    const result = await hub.preExecute(call({}), async () => ({ kind: 'allow' }))
    assert.equal(inspected, true)
    assert.equal(result.kind, 'allow')
  } finally {
    sandbox.routeEffortVerdict = original
  }
})

function routesOf(list) {
  return list.map(route => ({ provider: route.provider, model: route.model }))
}
