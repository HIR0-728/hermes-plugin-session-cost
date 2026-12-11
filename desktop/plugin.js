/**
 * session-cost — セッションごとの金額、エージェント(プロファイル)ごとの合計、全体の合計を新UIのサイドバーに表示。
 *
 * The new sidebar's rows ignore the classic "cost" row option, so this fills the gap with the three plugin
 * seams the app offers: a row slot, a profile-group header slot and a status-bar item. The numbers come from
 * the app's own persisted session list (read-only, `host.listPersistedSessions`), with the classic rule:
 * the actual price, else the estimate, and nothing below one cent.
 */
import {
  Button, cn, host, Popover, PopoverContent, PopoverTrigger, queryClient, SESSION_ROW_AREAS,
  SIDEBAR_PROFILE_GROUP_HEADER_AREA, STATUSBAR_AREAS, usePluginI18n, useQuery
} from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'session-cost'
const KEY = [ID, 'all']
const ROUTES_KEY = [ID, 'routes']
// The persisted-list door serves at most this many sessions per profile (newest created first).
const PAGE = 500
const REFETCH_MS = 2 * 60e3

const LOCALES = {
  en: {
    title: 'Session cost', chipTip: 'Total spend across all profiles — click for details', total: 'Total',
    sessions: n => `${n} sessions`, capped: n => `newest ${n} sessions only`, failed: 'Could not load',
    loading: 'Loading…', refresh: 'Refresh', rowTip: 'Spend of this session',
    note: 'Actual price when the provider quotes one, otherwise an estimate. Amounts under $0.01 are hidden.'
  },
  ja: {
    title: 'セッションの金額', chipTip: '全プロファイルの合計金額 — クリックで内訳', total: '合計',
    sessions: n => `${n} 件`, capped: n => `新しい ${n} 件のみ`, failed: '取得できません',
    loading: '読み込み中…', refresh: '更新', rowTip: 'このセッションの金額',
    note: 'プロバイダが実際の料金を返す場合はそれを、なければ推定額を使います。$0.01 未満は表示しません。'
  }
}

// ── Pure logic (exported for tests) ──────────────────────────────────────────────────────────────────────────

/** Same rule as the classic sidebar: the actual price when there is one, else the estimate. */
export const costOf = row => row?.actual_cost_usd || row?.estimated_cost_usd || 0

/** The durable id a sidebar row slot hands to a plugin: the lineage root, else the row's own id. */
export const pinOf = row => row._lineage_root_id ?? row.id

/** Sub-cent spend reads as a bug ("$0.00") rather than as a cheap session, so it says nothing. */
export const fmtUsd = cost => (cost >= 0.01 ? `$${cost.toFixed(2)}` : '')

/** `entries`: one `{ route, rows?, total?, error? }` per profile route, as fetched. */
export function summarize(entries) {
  const byPin = {}
  let total = 0

  const groups = entries.map(({ route, rows = [], total: listed = rows.length, error = null }) => {
    let sum = 0

    for (const row of rows) {
      const cost = costOf(row)
      byPin[pinOf(row)] = cost
      sum += cost
    }

    total += sum

    return {
      connectionId: route.connectionId, profile: route.profile, targetProfile: route.targetProfile,
      mode: route.mode, primary: Boolean(route.primary),
      total: sum, count: rows.length, capped: rows.length >= PAGE && listed > rows.length, error
    }
  })

  return { byPin, groups, total }
}

/** The group a sidebar header asks about; a null connection is the primary (local) one. */
export function groupFor(groups, { connectionId, profile }) {
  const sameProfile = g => g.profile === profile || g.targetProfile === profile

  return groups.find(g => sameProfile(g) && (connectionId ? g.connectionId === connectionId : g.primary || g.mode === 'local')) || null
}

// ── Data ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function fetchAll() {
  const routes = await queryClient.fetchQuery({ queryKey: ROUTES_KEY, queryFn: () => host.profileRoutes(), staleTime: 5 * 60e3 })

  const entries = await Promise.all((routes || []).map(async route => {
    try {
      const page = await host.listPersistedSessions(route, { profile: route.targetProfile, limit: PAGE })

      return { route, rows: page?.sessions || [], total: page?.total }
    } catch (err) {
      return { route, error: err?.message || String(err) }
    }
  }))

  return summarize(entries)
}

/** One shared query for the row slots, the group headers and the status bar. */
function useCosts(select) {
  return useQuery({ queryKey: KEY, queryFn: fetchAll, refetchInterval: REFETCH_MS, staleTime: 60e3, retry: 1, select })
}

// ── UI ───────────────────────────────────────────────────────────────────────────────────────────────────────

const FIGURE = 'tabular-nums text-[0.625rem] leading-none text-(--ui-text-tertiary)'

function makeRowCost() {
  return function RowCost({ sessionId }) {
    const t = usePluginI18n(ID)
    const { data: cost } = useCosts(d => d.byPin[sessionId] ?? null)
    const text = fmtUsd(cost)

    return text ? jsx('span', { className: cn(FIGURE, 'inline-flex shrink-0 items-center pl-1'), title: t('rowTip'), children: text }) : null
  }
}

function makeGroupTotal() {
  return function GroupTotal({ route }) {
    const t = usePluginI18n(ID)
    const { data } = useCosts(d => groupFor(d.groups, route))

    if (!data || !fmtUsd(data.total)) return null

    return jsx('div', {
      className: cn(FIGURE, 'flex items-center gap-1 px-3 py-1'),
      title: data.capped ? t('capped', data.count) : undefined,
      children: [t('total'), fmtUsd(data.total), `· ${t('sessions', data.count)}`, data.capped ? '+' : ''].filter(Boolean).join(' ')
    })
  }
}

function makeChip() {
  return function CostChip() {
    const t = usePluginI18n(ID)
    const q = useCosts()
    const data = q.data
    const text = data ? fmtUsd(data.total) || '$0' : q.isError ? `$ ${t('failed')}` : t('loading')

    return jsxs(Popover, {
      children: [
        jsx(PopoverTrigger, {
          asChild: true,
          children: jsx('button', {
            type: 'button',
            className: cn(
              'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] tabular-nums transition-colors',
              'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
            ),
            title: t('chipTip'),
            children: text
          })
        }),
        jsx(PopoverContent, {
          side: 'top', align: 'end', className: 'w-80',
          children: jsxs('div', {
            className: 'flex flex-col gap-3 p-1',
            children: [
              jsxs('div', {
                className: 'flex items-center justify-between',
                children: [
                  jsx('span', { className: 'text-sm font-semibold', children: t('title') }),
                  jsx(Button, { variant: 'ghost', size: 'sm', disabled: q.isFetching, onClick: () => void q.refetch(), children: t('refresh') })
                ]
              }),
              ...(data?.groups || []).map(g => jsxs('div', {
                className: 'flex items-baseline justify-between gap-2 text-xs',
                title: g.capped ? t('capped', g.count) : undefined,
                children: [
                  jsx('span', { className: 'truncate', children: g.profile }),
                  jsx('span', {
                    className: 'tabular-nums text-(--ui-text-secondary)',
                    children: g.error ? t('failed') : `${fmtUsd(g.total) || '$0'} · ${t('sessions', g.count)}${g.capped ? '+' : ''}`
                  })
                ]
              }, `${g.connectionId}::${g.profile}`)),
              jsxs('div', {
                className: 'flex items-center justify-between border-t border-(--ui-stroke-secondary) pt-2 text-xs font-medium',
                children: [jsx('span', { children: t('total') }), jsx('span', { className: 'tabular-nums', children: data ? fmtUsd(data.total) || '$0' : '—' })]
              }),
              jsx('div', { className: 'text-[0.6875rem] leading-snug text-(--ui-text-quaternary)', children: t('note') })
            ]
          })
        })
      ]
    })
  }
}

export default {
  id: ID,
  name: 'Session cost',
  description: 'Spend per session, per agent and in total in the sidebar and status bar.',
  register(ctx) {
    ctx.i18n.register(LOCALES)
    const RowCost = makeRowCost()
    const GroupTotal = makeGroupTotal()
    const Chip = makeChip()

    ctx.register({ id: 'row-cost', area: SESSION_ROW_AREAS.trailing, data: { render: props => jsx(RowCost, props) } })
    ctx.register({ id: 'group-total', area: SIDEBAR_PROFILE_GROUP_HEADER_AREA, data: { render: route => jsx(GroupTotal, { route }) } })
    ctx.register({ id: 'chip', area: STATUSBAR_AREAS.right, order: 121, render: () => jsx(Chip, {}) })
  }
}
