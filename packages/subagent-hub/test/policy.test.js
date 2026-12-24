import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareLayers, describePairs, includesPair, presetRouteProblems, routePairs, samePairs, sessionPolicyNotice } from '../lib/policy.js'
import { buildCatalog } from '../lib/catalog.js'

const pair = (provider, model) => ({ provider, model })

test('loose route lists normalize to exact unique pairs and drop unusable rows', () => {
  const pairs = routePairs([
    pair('p', 'flash'),
    pair('p', 'flash'),
    { provider: 'p' },
    { model: 'pro' },
    { provider: '', model: 'pro' },
    null,
    { provider: 'q', model: 'pro' },
  ])
  assert.deepEqual(pairs, [pair('p', 'flash'), pair('q', 'pro')])
  assert.equal(includesPair(pairs, 'q', 'pro'), true)
  assert.equal(includesPair(pairs, 'p', 'pro'), false, 'a provider without a model is not a wildcard')
  assert.equal(describePairs(pairs), 'provider="p" model="flash", provider="q" model="pro"')
  assert.equal(describePairs([]), 'none')
  assert.equal(samePairs(pairs, [pair('q', 'pro'), pair('p', 'flash')]), true, 'order does not matter')
  assert.equal(samePairs(pairs, [pair('p', 'flash')]), false)
})

test('the two layers are compared in both directions', () => {
  const inSync = compareLayers([pair('p', 'flash')], [pair('p', 'flash')])
  assert.equal(inSync.inSync, true)
  assert.deepEqual(inSync.notInSession, [])
  const diverged = compareLayers([pair('p', 'flash'), pair('q', 'pro')], [pair('p', 'flash'), pair('r', 'old')])
  assert.equal(diverged.inSync, false)
  assert.deepEqual(diverged.notInSession, [pair('q', 'pro')], 'configured in the Hub but unavailable for explicit selection')
  assert.deepEqual(diverged.notInConfig, [pair('r', 'old')], 'authorized by the Host but excluded by the Hub')
})

test('no policy notice is emitted without a comparable Host list', () => {
  const layers = compareLayers([pair('p', 'flash')], undefined)
  assert.deepEqual(layers.session, [])
  assert.equal(sessionPolicyNotice(layers), '')
})

test('the notice distinguishes explicit Host authorization from Hub and role restrictions', () => {
  const notice = sessionPolicyNotice(compareLayers(
    [pair('p', 'flash'), pair('q', 'pro')],
    [pair('p', 'flash'), pair('r', 'old')],
  ))
  assert.match(notice, /Host model allowlist \(layer 2\/2\)/)
  assert.match(notice, /currently permits explicit selection of provider="p" model="flash", provider="r" model="old"/)
  assert.doesNotMatch(notice, /provider="q" model="pro"/)
  assert.match(notice, /also permitted by the Hub and the assigned role/)
  assert.match(notice, /Check list_subagent_models for changes/)
  assert.doesNotMatch(notice, /captured|new.*Session/)
})

test('matching Host and Hub routes add no prompt text', () => {
  assert.equal(sessionPolicyNotice(compareLayers([pair('p', 'flash')], [pair('p', 'flash')])), '')
})

test('named agents outside the Host allowlist are reported with both lists', () => {
  const catalog = buildCatalog({
    routes: [
      { id: 'flash', provider: 'p', model: 'flash' },
      { id: 'pro', provider: 'q', model: 'pro' },
    ],
    agents: [
      { id: 'reviewer', description: 'Reviews diffs', routes: ['pro'] },
      { id: 'generalist', description: 'Any configured model' },
    ],
  })
  const problems = presetRouteProblems(catalog, [pair('p', 'flash')])
  assert.equal(problems.length, 1, 'an agent without declared routes adds no role restriction')
  assert.equal(problems[0].presetId, 'hub-agent-reviewer')
  assert.deepEqual(problems[0].missing, ['pro'])
  assert.deepEqual(problems[0].outside, ['provider="q" model="pro"'])
  assert.match(problems[0].text, /named agent "reviewer" \(hub-agent-reviewer\) declares route provider="q" model="pro"/)
  assert.deepEqual(problems[0].allowed, ['provider="p" model="flash"'])
  assert.match(problems[0].text, /outside the Host allowlist \(provider="p" model="flash"\)/)
  assert.match(problems[0].text, /Enable manageOfficialSettings, or add it to the official subagent model allowlist before delegating/)
  assert.doesNotMatch(problems[0].text, /new.*Session/)
  assert.deepEqual(presetRouteProblems(catalog, []), [], 'an unknown allowlist is not an empty one')
  assert.deepEqual(presetRouteProblems(catalog, [pair('p', 'flash'), pair('q', 'pro')]), [])
})
