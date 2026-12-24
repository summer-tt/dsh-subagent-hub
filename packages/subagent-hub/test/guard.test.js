import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GUARD_PREFIX, concurrencyVerdict, creationRouteVerdict, effectiveRoute, guardVerdict } from '../lib/guard.js'
import { buildCatalog } from '../lib/catalog.js'

const catalog = buildCatalog({
  routes: [
    { id: 'flash', provider: 'p', model: 'flash', tags: ['fast'] },
    { id: 'pro', provider: 'p', model: 'pro', tags: ['reasoning'] },
  ],
  agents: [
    { id: 'reviewer', description: 'Reviews diffs', routes: ['flash'] },
    { id: 'generalist', description: 'Any model' },
  ],
})
// buildCatalog drops agents with unknown route references, so forge the misconfigured entry.
const catalogWithBroken = {
  routes: catalog.routes,
  byPreset: new Map(catalog.byPreset).set('hub-agent-broken', { id: 'broken', presetId: 'hub-agent-broken', routes: ['missing'] }),
}
const parent = (provider, model) => ({ options: { provider, model } })

const verdict = (args, parentAgent = parent('p', 'flash')) => guardVerdict({ arguments: args, parent: parentAgent, catalog })

test('calls without an agent_preset, or with a foreign preset, are not ours to judge', () => {
  assert.equal(verdict({ description: 'x' }), undefined)
  assert.equal(verdict({ agent_preset: 'standard' }), undefined)
})

test('unconstrained named agents allow any request', () => {
  assert.equal(verdict({ agent_preset: 'hub-agent-generalist', provider: 'p', model: 'pro' }), undefined)
})

test('explicit allowed and inherited allowed routes pass', () => {
  assert.equal(verdict({ agent_preset: 'hub-agent-reviewer', provider: 'p', model: 'flash' }), undefined)
  assert.equal(verdict({ agent_preset: 'hub-agent-reviewer' }), undefined, 'inherits p/flash from the parent')
})

test('explicit route outside the named agent routes is rejected with both lists', () => {
  const reason = verdict({ agent_preset: 'hub-agent-reviewer', provider: 'p', model: 'pro' })
  assert.ok(reason.startsWith(GUARD_PREFIX), reason)
  assert.match(reason, /named agent "reviewer" is limited to routes provider="p" model="flash"/)
  assert.match(reason, /requested provider="p" model="pro" is not allowed/)
  assert.match(reason, /route ids: flash/)
})

test('an inherited parent route outside the named agent routes is rejected too', () => {
  const reason = verdict({ agent_preset: 'hub-agent-reviewer' }, parent('p', 'pro'))
  assert.match(reason, /would use the default or inherited route provider="p" model="pro"/)
  assert.match(reason, /named-agent route limit/)
  assert.match(reason, /Pass `provider` and `model` together/)
})

test('a half-specified pair is left to the official tool pairing error', () => {
  assert.equal(verdict({ agent_preset: 'hub-agent-reviewer', provider: 'p' }), undefined)
  assert.equal(verdict({ agent_preset: 'hub-agent-reviewer', model: 'flash' }), undefined)
})

test('an unknown route reference denies instead of silently unconstraining', () => {
  const reason = guardVerdict({ arguments: { agent_preset: 'hub-agent-broken', provider: 'p', model: 'flash' }, parent: parent('p', 'flash'), catalog: catalogWithBroken })
  assert.match(reason, /references unknown route "missing"/)
})

test('the concurrency limit refuses a delegation past the cap', () => {
  const base = { toolName: 'subagent', delegationTools: ['subagent', 'subagent_fork'], limit: 2 }
  assert.equal(concurrencyVerdict({ ...base, running: 1 }), undefined)
  const reason = concurrencyVerdict({ ...base, running: 2 })
  assert.ok(reason.startsWith(GUARD_PREFIX), reason)
  assert.match(reason, /2 个子 agent 正在运行（上限 2）/)
  assert.match(reason, /等其中一个结束后再派发/)
})

test('the concurrency limit ignores other tools and an unlimited setting', () => {
  const base = { toolName: 'read', delegationTools: ['subagent'], limit: 1, running: 5 }
  assert.equal(concurrencyVerdict(base), undefined)
  assert.equal(concurrencyVerdict({ ...base, toolName: 'subagent', limit: 0 }), undefined)
  assert.equal(concurrencyVerdict({ ...base, toolName: 'subagent', limit: -1 }), undefined)
})

test('effective route prefers explicit arguments, then the parent request header, then creation options', () => {
  assert.deepEqual(effectiveRoute({ provider: 'q', model: 'm' }, parent('p', 'pro')), { provider: 'q', model: 'm', source: 'requested' })
  const headerParent = { options: { provider: 'created', model: 'created' }, session: { requestHeader: () => ({ config: { provider: 'p', model: 'pro' } }) } }
  assert.deepEqual(effectiveRoute({}, headerParent), { provider: 'p', model: 'pro', source: 'inherited parent' })
  assert.deepEqual(effectiveRoute({}, parent('p', 'pro')), { provider: 'p', model: 'pro', source: 'inherited parent' })
  assert.equal(effectiveRoute({ provider: 'p' }, parent('p', 'pro')), undefined)
  assert.equal(effectiveRoute({}, undefined), undefined)
})

// The Host's live allowlist applies to explicit choices. The Hub also checks inheritance.
const selecting = { properties: { provider: {}, model: {} } }
const explicit = (allowed, model = 'flash') => creationRouteVerdict({
  toolName: 'subagent', arguments: { provider: 'p', model }, parent: parent('p', 'flash'),
  catalog, parameters: selecting, sessionPolicy: allowed,
})

test('the Host can refuse an explicit choice that the Hub allows', () => {
  const reason = explicit([{ provider: 'q', model: 'pro' }])
  assert.ok(reason.startsWith(GUARD_PREFIX), reason)
  assert.match(reason, /refused by the Host model allowlist \(layer 2\/2\)/)
  assert.match(reason, /provider="q" model="pro"/, 'the layer lists the routes it actually allows')
  assert.match(reason, /The call subagent would use provider="p" model="flash"/)
  assert.match(reason, /No child was started\. Check list_subagent_models before retrying/)
  assert.doesNotMatch(reason, /layer 1\/2|new.*Session|outside the configured child routes/)
})

test('each configured route missing from the Host list requires its own exact authorization', () => {
  const allowed = [{ provider: 'q', model: 'pro' }, { provider: 'p', model: 'other' }]
  for (const model of ['flash', 'pro']) {
    const reason = explicit(allowed, model)
    assert.match(reason, /Host model allowlist .*which allows provider="q" model="pro", provider="p" model="other"/)
    assert.ok(reason.includes(`The call subagent would use provider="p" model="${model}"`))
    assert.equal(explicit([...allowed, { provider: 'p', model }], model), undefined)
  }
})

test('a Host-authorized route that the Hub dropped is refused by the config layer', () => {
  const reason = creationRouteVerdict({
    toolName: 'subagent', arguments: { provider: 'z', model: 'old' }, parent: parent('z', 'old'),
    catalog, parameters: selecting, sessionPolicy: [{ provider: 'z', model: 'old' }],
  })
  assert.match(reason, /refused by the Hub route configuration \(layer 1\/2\), which allows provider="p" model="flash", provider="p" model="pro"/)
  assert.match(reason, /would use provider="z" model="old"/)
  assert.ok(reason.includes('No child was started.'))
  assert.doesNotMatch(reason, /layer 2\/2/)
})

test('the pure guard accepts matching routes and checks the Hub alone without a supplied policy', () => {
  assert.equal(explicit([{ provider: 'p', model: 'flash' }]), undefined)
  assert.equal(explicit([{ provider: 'p', model: 'flash' }, { provider: 'q', model: 'pro' }]), undefined)
  assert.equal(explicit(undefined), undefined)
  assert.equal(explicit([]), undefined)
  assert.match(explicit(undefined, 'old'), /Hub route configuration \(layer 1\/2\)/)
})

test('model-less fork checks the inherited pair against the Hub and gives usable guidance', () => {
  const fork = {
    toolName: 'subagent_fork', arguments: {}, parent: parent('p', 'pro'), catalog,
    parameters: { properties: { prompt: {} } },
  }
  assert.equal(creationRouteVerdict(fork), undefined)
  const reason = creationRouteVerdict({ ...fork, parent: parent('q', 'pro') })
  assert.match(reason, /Hub route configuration \(layer 1\/2\), which allows provider="p" model="flash", provider="p" model="pro"/)
  assert.match(reason, /The call subagent_fork would use provider="q" model="pro"/)
  assert.match(reason, /no provider\/model selector and inherits the parent model/)
  assert.match(reason, /select an allowed parent model first/)
  assert.doesNotMatch(reason, /layer 2\/2|new.*Session/)
})
