// Pure-logic tests for desktop/plugin.js. The plugin imports only the Hermes SDK and React, so both are
// replaced with stubs before the file is loaded; run with `node --test tests/`.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

const SRC = new URL('../desktop/plugin.js', import.meta.url)

async function loadPlugin() {
  const dir = mkdtempSync(join(tmpdir(), 'session-cost-'))
  const stub = (name, body) => {
    writeFileSync(join(dir, name), body)
    return pathToFileURL(join(dir, name)).href
  }
  const sdk = stub('sdk.mjs', `
    const noop = () => null
    export const Button = noop, Popover = noop, PopoverContent = noop, PopoverTrigger = noop
    export const cn = (...a) => a.filter(Boolean).join(' ')
    export const host = {}
    export const usePluginI18n = () => k => k
    export const useQuery = noop, queryClient = {}
    export const SESSION_ROW_AREAS = { leading: 'l', trailing: 't' }
    export const SIDEBAR_PROFILE_GROUP_HEADER_AREA = 'h'
    export const STATUSBAR_AREAS = { right: 'r' }
  `)
  const react = stub('react.mjs', 'export const jsx = () => null, jsxs = () => null')
  const code = readFileSync(SRC, 'utf8')
    .replace("'@hermes/plugin-sdk'", `'${sdk}'`)
    .replace("'react/jsx-runtime'", `'${react}'`)
  writeFileSync(join(dir, 'plugin.mjs'), code)
  return import(pathToFileURL(join(dir, 'plugin.mjs')).href)
}

const { costOf, fmtUsd, pinOf, summarize, groupFor } = await loadPlugin()

test('cost prefers the actual price and falls back to the estimate, like the classic sidebar', () => {
  assert.equal(costOf({ actual_cost_usd: 1.5, estimated_cost_usd: 9 }), 1.5)
  assert.equal(costOf({ actual_cost_usd: 0, estimated_cost_usd: 2.25 }), 2.25)
  assert.equal(costOf({ actual_cost_usd: null, estimated_cost_usd: null }), 0)
  assert.equal(costOf({}), 0)
})

test('a row is keyed by its lineage root, which is the id the sidebar slot hands to a plugin', () => {
  assert.equal(pinOf({ id: 'tip', _lineage_root_id: 'root' }), 'root')
  assert.equal(pinOf({ id: 'solo' }), 'solo')
  assert.equal(pinOf({ id: 'solo', _lineage_root_id: null }), 'solo')
})

test('amounts under one cent are not shown, so a cheap session never reads as "$0.00"', () => {
  assert.equal(fmtUsd(0.004), '')
  assert.equal(fmtUsd(0), '')
  assert.equal(fmtUsd(0.01), '$0.01')
  assert.equal(fmtUsd(5.1), '$5.10')
  assert.equal(fmtUsd(121.334), '$121.33')
})

const route = (connectionId, profile, extra = {}) => ({ connectionId, mode: 'local', profile, targetProfile: profile, ...extra })

test('summarize indexes rows by lineage root and totals each profile and everything', () => {
  const out = summarize([
    { route: route('local', 'default'), rows: [
      { id: 'a', actual_cost_usd: 1 },
      { id: 'tip', _lineage_root_id: 'root', estimated_cost_usd: 2 },
      { id: 'free' }
    ], total: 3 },
    { route: route('local', 'work'), rows: [{ id: 'w', actual_cost_usd: 0.5 }], total: 1 }
  ])
  assert.deepEqual(out.byPin, { a: 1, root: 2, free: 0, w: 0.5 })
  assert.equal(out.total, 3.5)
  const [d, w] = out.groups
  assert.deepEqual([d.profile, d.total, d.count], ['default', 3, 3])
  assert.deepEqual([w.profile, w.total, w.count], ['work', 0.5, 1])
})

test('a profile that returned a full page is flagged as capped, since its total may be partial', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: `s${i}`, actual_cost_usd: 0.01 }))
  const out = summarize([{ route: route('local', 'default'), rows, total: 620 }])
  assert.equal(out.groups[0].capped, true)
  assert.equal(summarize([{ route: route('local', 'x'), rows: rows.slice(0, 3), total: 3 }]).groups[0].capped, false)
})

test('a failed profile is reported without dropping the others', () => {
  const out = summarize([
    { route: route('local', 'default'), error: 'boom' },
    { route: route('local', 'work'), rows: [{ id: 'w', actual_cost_usd: 1 }], total: 1 }
  ])
  assert.equal(out.groups[0].error, 'boom')
  assert.equal(out.groups[0].total, 0)
  assert.equal(out.total, 1)
  assert.equal(out.byPin.w, 1)
})

test('a sidebar group is found by connection and profile; a null connection means the primary one', () => {
  const out = summarize([
    { route: route('local', 'default', { primary: true }), rows: [{ id: 'a', actual_cost_usd: 1 }], total: 1 },
    { route: route('remote-1', 'default', { mode: 'remote' }), rows: [{ id: 'r', actual_cost_usd: 7 }], total: 1 }
  ])
  assert.equal(groupFor(out.groups, { connectionId: 'remote-1', profile: 'default' }).total, 7)
  assert.equal(groupFor(out.groups, { connectionId: 'local', profile: 'default' }).total, 1)
  assert.equal(groupFor(out.groups, { connectionId: null, profile: 'default' }).total, 1)
  assert.equal(groupFor(out.groups, { connectionId: 'local', profile: 'nope' }), null)
})
