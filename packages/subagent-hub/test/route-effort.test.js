import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeEffortVerdict, creationRouteVerdict, guardVerdict, GUARD_PREFIX } from '../lib/guard.js'
import { indexRoutes, routeLabel } from '../lib/router.js'
import { buildCatalog } from '../lib/catalog.js'
import { promptSection } from '../lib/prompt.js'
import { dispatchFold, dispatchProjection } from '../lib/dispatch-history.js'

const route = { id: 'sol', provider: 'magpie-responses', model: 'codex/gpt-6.1-sol', reasoningEffort: 'high' }
const parameters = { properties: { provider: {}, model: {}, reasoning_effort: {} } }
const parent = { options: { provider: 'p', model: 'other', reasoningEffort: 'high' } }
const base = { toolName: 'subagent', arguments: { provider: route.provider, model: route.model }, parent,
  catalog: indexRoutes([route]), parameters }
const verdict = changes => routeEffortVerdict({ ...base, ...changes })

for (const toolName of ['subagent', 'subagent_fork']) {
  test(`${toolName} refuses omitted effort on a different route with actionable retry`, () => {
    const reason = verdict({ toolName, explicitRouteEffortDefault: true })
    assert.ok(reason.startsWith(GUARD_PREFIX))
    assert.match(reason, /No child was started/)
    assert.ok(reason.includes('provider="magpie-responses" model="codex/gpt-6.1-sol"'))
    assert.match(reason, /default reasoning effort "high"/)
    assert.match(reason, /original call unchanged, adding only `reasoning_effort: "high"`/)
    assert.match(reason, /does not block explicit values/)
  })
}
test('the retired Team tool cannot trigger effort retries even with model selectors', () => {
  for (const schema of [parameters, { properties: { context: {} } }]) {
    assert.equal(verdict({ toolName: 'spawn_teammate', parameters: schema }), undefined)
  }
})
test('Hub Team routes apply effort in their own handler and unrelated tools receive no native retry', () => {
  for (const toolName of ['hub_spawn_teammate', 'workflow', 'read', 'unknown']) {
    assert.equal(verdict({ toolName, explicitRouteEffortDefault: true }), undefined)
  }
})
test('the current schema must expose reasoning_effort', () => {
  assert.ok(verdict({}))
  for (const parameters of [undefined, {}, { properties: { provider: {}, model: {} } }]) assert.equal(verdict({ parameters }), undefined)
})
test('empty effort is corrected and all explicit values are left to the runtime', () => {
  for (const reasoning_effort of [undefined, null, '']) assert.ok(verdict({ arguments: { ...base.arguments, reasoning_effort } }))
  for (const reasoning_effort of ['high', 'low', 'unsupported', ' ', 0, false]) assert.equal(verdict({ arguments: { ...base.arguments, reasoning_effort } }), undefined)
})
test('only an exact configured route with a default is eligible', () => {
  assert.equal(verdict({ catalog: indexRoutes([{ ...route, reasoningEffort: undefined }]) }), undefined)
  assert.equal(verdict({ catalog: indexRoutes([]) }), undefined)
  assert.equal(verdict({ arguments: { provider: 'magpie-responses/codex', model: 'gpt-6.1-sol' } }), undefined)
  assert.equal(verdict({ arguments: { provider: route.provider } }), undefined)
  assert.equal(verdict({ arguments: {}, parent: undefined }), undefined)
})
test('inherited and explicitly selected parent routes compare latest parent effort', () => {
  for (const args of [{}, base.arguments]) {
    const options = { ...route, reasoningEffort: 'low' }
    const sameParent = { options, session: { requestHeader: () => ({ config: { ...route, reasoningEffort: 'high' } }) } }
    assert.equal(verdict({ arguments: args, parent: sameParent }), undefined)
    assert.ok(verdict({ arguments: args, parent: { options: { ...route, reasoningEffort: 'high' }, session: { requestHeader: () => ({ config: options }) } } }))
    assert.equal(verdict({ arguments: args, parent: { options: { ...route, reasoningEffort: 'high' } } }), undefined)
    assert.ok(verdict({ arguments: args, parent: { options } }))
    assert.ok(verdict({ arguments: args, parent: { options: { ...route, reasoningEffort: undefined } } }))
  }
})
test('native explicit same-route selection clears parent effort and requires an explicit default', () => {
  for (const toolName of ['subagent', 'subagent_fork']) {
    const sameParent = { options: { ...route, reasoningEffort: 'high' } }
    const reason = verdict({ toolName, parent: sameParent, explicitRouteEffortDefault: true })
    assert.match(reason, /adding only `reasoning_effort: "high"`/)
    assert.equal(verdict({ toolName, parent: sameParent, arguments: {}, explicitRouteEffortDefault: true }), undefined)
    assert.equal(verdict({ toolName, parent: sameParent, explicitRouteEffortDefault: true,
      arguments: { ...base.arguments, reasoning_effort: 'low' } }), undefined)
  }
})
test('native inherited-route correction supplies provider, model and effort together', () => {
  const reason = verdict({ arguments: {}, parent: { options: { ...route, reasoningEffort: 'low' } }, explicitRouteEffortDefault: true })
  assert.match(reason, /provider: "magpie-responses"/)
  assert.match(reason, /model: "codex\/gpt-6.1-sol"/)
  assert.match(reason, /reasoning_effort: "high"` together/)
  assert.doesNotMatch(reason, /adding only/)
})
test('native effort advice does not invent unsupported selectors or replace native pairing validation', () => {
  const parent = { options: { ...route, reasoningEffort: 'low' } }
  assert.equal(verdict({ arguments: {}, parent, explicitRouteEffortDefault: true,
    parameters: { properties: { reasoning_effort: {} } } }), undefined)
  for (const args of [{ provider: route.provider }, { model: route.model }]) {
    assert.equal(verdict({ arguments: args, parent, explicitRouteEffortDefault: true }), undefined)
  }
})
test('model-less fork uses the inherited route despite unsupported model arguments', () => {
  assert.ok(verdict({ toolName: 'subagent_fork', parameters: { properties: { reasoning_effort: {} } },
    arguments: { provider: 'ignored', model: 'ignored' }, parent: { options: { ...route, reasoningEffort: 'low' } } }))
})
test('effort inspection exceptions always allow the call', () => {
  assert.equal(routeEffortVerdict(undefined), undefined)
  assert.equal(verdict({ catalog: { get routes() { throw new Error('unavailable') } } }), undefined)
  assert.equal(verdict({ arguments: { get reasoning_effort() { throw new Error('unavailable') } } }), undefined)
  assert.equal(verdict({ parent: { get options() { throw new Error('unavailable') } } }), undefined)
  assert.equal(verdict({ parent: { options: { ...route, reasoningEffort: 'low' }, session: { requestHeader() { throw new Error('header failure') } } } }), undefined)
})
test('prompt advertises the effort and scopes its instruction to schema-capable independent tools', () => {
  const text = promptSection({ catalog: buildCatalog({ routes: [route], agents: [] }), params: { model: true } })
  assert.ok(text.includes(routeLabel(route)))
  assert.match(text, /default reasoning_effort: "high"/)
  assert.match(text, /explicitly pass the route default.*unless the task clearly needs a different effort/)
  assert.match(text, /via `subagent` or `subagent_fork` whose schema exposes `reasoning_effort`/)
  assert.match(text, /Explicit values take precedence.*does not apply to `workflow`/)
  assert.doesNotMatch(text, /spawn_teammate/)
})
test('Hub Team guidance uses route and role IDs and keeps native effort retries separate', () => {
  const catalog = buildCatalog({ routes: [route], agents: [{ id: 'builder', description: 'Build', routes: ['sol'] }] })
  const params = { model: true, agentPreset: true, team: { hubRouting: true }, independent: [
    { name: 'subagent', model: true, nameInput: true, agentPreset: true, effort: true },
    { name: 'subagent_fork', model: false, nameInput: true, agentPreset: false, effort: false },
  ] }
  const text = promptSection({ catalog, params })
  assert.match(text, /call `hub_spawn_teammate` with `name`, `description`, `prompt`, and `route`/)
  assert.match(text, /context=fresh.*context=fork.*both use the selected route/)
  assert.match(text, /pass `role` as an exact Hub role ID.*route limits/)
  assert.match(text, /Hub Team role ID: "builder"/)
  assert.match(text, /Hub route ID "sol".*default reasoning_effort: "high"/)
  assert.match(text, /`reasoning_effort` requires both `provider` and `model`/)
  assert.doesNotMatch(text, /`spawn_teammate`|spawn_teammate\.agent_preset|catalog below is informational/)
  assert.doesNotMatch(promptSection({ catalog, params: { ...params, team: undefined } }), /hub_spawn_teammate|Hub Team role ID/)
})
test('effort denials enter dispatch history through native errors and structured reasons', () => {
  for (const tool of ['subagent', 'subagent_fork']) {
    const reason = verdict({ toolName: tool })
    for (const structured of [false, true]) {
      let state = dispatchProjection.init()
      state = dispatchFold(state, { type: 'tool/call', data: { callId: 'effort', name: tool } })
      state = dispatchFold(state, { type: 'tool/result', seq: 2, time: 100, data: {
        ...(structured ? { error: { reason } } : {}),
        message: { toolCallId: 'effort', isError: true, content: [{ type: 'text', text: `Error: ${reason}` }] },
      } })
      assert.equal(state.view.total, 1)
      assert.equal(state.view.records[0].reason, reason)
      assert.equal(state.view.records[0].tool, tool)
    }
  }
})
for (const correct of [route, { ...route, provider: 'a/b/c', model: 'd/e/f' }]) {
  test(`incorrect slash splitting is corrected for ${correct.provider}`, () => {
    const wrong = correct === route ? { provider: 'magpie-responses/codex', model: 'gpt-6.1-sol' } : { provider: 'a/b', model: 'c/d/e/f' }
    assert.notEqual(routeLabel(correct), routeLabel(wrong))
    for (const sessionPolicy of [undefined, [correct]]) {
      const reason = creationRouteVerdict({ toolName: 'subagent', arguments: wrong, parameters,
        catalog: indexRoutes([correct]), sessionPolicy })
      assert.match(reason, /provider\/model split is incorrect/)
      assert.ok(reason.includes(`exact separate values: ${routeLabel(correct)}`))
      assert.doesNotMatch(reason, /new.*Session/)
    }
  })
}
test('named-agent constraints explain an incorrect split with exact separate values', () => {
  const catalog = buildCatalog({ routes: [route], agents: [{ id: 'reviewer', description: 'Review', routes: ['sol'] }] })
  const reason = guardVerdict({ catalog, arguments: { agent_preset: 'hub-agent-reviewer', provider: 'magpie-responses/codex', model: 'gpt-6.1-sol' } })
  assert.match(reason, /provider\/model split is incorrect/)
  assert.ok(reason.includes(`exact separate values: ${routeLabel(route)}`))
  assert.doesNotMatch(reason, /new.*Session/)
})
test('a differently split Host route does not authorize the exact configured pair', () => {
  const reason = creationRouteVerdict({ toolName: 'subagent', arguments: base.arguments,
    parameters, catalog: base.catalog, sessionPolicy: [{ provider: 'magpie-responses/codex', model: 'gpt-6.1-sol' }] })
  assert.match(reason, /Host model allowlist .*which allows provider="magpie-responses\/codex" model="gpt-6.1-sol"/)
  assert.ok(reason.includes(`The call subagent would use ${routeLabel(route)}`))
  assert.match(reason, /No child was started\. Check list_subagent_models before retrying/)
  assert.doesNotMatch(reason, /split is incorrect|new.*Session/)
})
test('unlisted routes do not suggest a new Session when the Host and Hub agree', () => {
  const reason = creationRouteVerdict({ toolName: 'subagent', arguments: { provider: 'foreign', model: 'unknown' },
    parameters, catalog: base.catalog, sessionPolicy: [route] })
  assert.match(reason, /Host model allowlist .*The call subagent would use provider="foreign" model="unknown"/)
  assert.doesNotMatch(reason, /new.*Session|older list/)
})
