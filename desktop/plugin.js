/**
 * progress-bars — live progress for Hermes actions (downloads, installs, builds, plans).
 *
 * Feeds: gateway events tool.started / tool.progress / tool.completed (+ tool.complete),
 * todo.updated, background.complete, message.start.
 * UI: a statusbar chip (mini bar + %) and a right-side "Progress" pane
 * (active tasks, plan bar from todos, recent completions).
 *
 * Agent side: long tools report via tool.progress automatically; use the todo list
 * for multi-step plans and it renders as the plan bar.
 */

import { cn, haptic, host, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA } from '@hermes/plugin-sdk'
import { useEffect, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

// ---------------------------------------------------------------- store

const MAX_RECENT = 8
const store = {
  version: 0,
  tasks: new Map(), // tool_id -> {id, label, percent, message, startedAt, done}
  todos: null, // {done, total} | null
  recent: [], // [{label, at}]
  listeners: new Set()
}

function bump() {
  store.version += 1
  for (const fn of store.listeners) fn()
}

function subscribe(fn) {
  store.listeners.add(fn)
  return () => store.listeners.delete(fn)
}

function useStoreVersion() {
  const [, setTick] = useState(0)
  useEffect(() => subscribe(() => setTick((t) => t + 1)), [])
  return store.version
}

function clampPct(n) {
  const v = Number(n)
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : null
}

function normalizeEvent(ev) {
  const type = ev?.type || ev?.params?.type || ''
  const payload = ev?.payload ?? ev?.params?.payload ?? ev?.params ?? {}
  return { type, payload: payload && typeof payload === 'object' ? payload : {} }
}

function labelFrom(payload, fallback) {
  const raw = payload.message || payload.preview || payload.name || payload.tool_name || fallback
  return String(raw || fallback).slice(0, 90)
}

function percentFrom(payload) {
  if (payload.percent != null) {
    // Accept 0-1 or 0-100 scales.
    const p = Number(payload.percent)
    if (Number.isFinite(p)) return clampPct(p <= 1 ? p * 100 : p)
  }
  if (payload.progress != null && payload.total != null) {
    const done = Number(payload.progress)
    const total = Number(payload.total)
    if (Number.isFinite(done) && Number.isFinite(total) && total > 0) {
      return clampPct((done / total) * 100)
    }
  }
  return null
}

function upsertTask(id, patch) {
  const existing = store.tasks.get(id)
  const task = existing || {
    id,
    label: patch.label || 'task',
    percent: null,
    message: '',
    startedAt: Date.now(),
    done: false
  }
  Object.assign(task, patch)
  store.tasks.set(id, task)
}

function completeTask(id) {
  const task = store.tasks.get(id)
  if (!task) return
  task.done = true
  task.percent = task.percent == null ? 100 : task.percent
  store.tasks.delete(id)
  store.recent.unshift({ label: task.label, at: Date.now() })
  if (store.recent.length > MAX_RECENT) store.recent.length = MAX_RECENT
}

let wired = false
function wireEvents() {
  if (wired) return
  wired = true
  if (typeof host.onEvent !== 'function') return
  try {
    host.onEvent('*', (ev) => {
    const { type, payload } = normalizeEvent(ev)
    const id = String(payload.tool_id || payload.tool_call_id || payload.id || type + ':' + Date.now())
    switch (type) {
      case 'tool.started':
        upsertTask(id, { label: labelFrom(payload, 'tool'), percent: null, message: '', done: false })
        bump()
        break
      case 'tool.generating':
        upsertTask(id, { label: labelFrom(payload, 'tool') })
        bump()
        break
      case 'tool.progress': {
        const pct = percentFrom(payload)
        upsertTask(id, {
          label: labelFrom(payload, store.tasks.get(id)?.label || 'tool'),
          percent: pct,
          message: String(payload.message || '').slice(0, 90)
        })
        bump()
        break
      }
      case 'tool.completed':
      case 'tool.complete':
        completeTask(id)
        bump()
        break
      case 'todo.updated': {
        const todos = Array.isArray(payload.todos) ? payload.todos : null
        if (todos) {
          const done = todos.filter((t) => t && (t.status === 'completed' || t.done === true)).length
          store.todos = todos.length ? { done, total: todos.length } : null
          bump()
        }
        break
      }
      case 'background.complete':
        store.recent.unshift({ label: labelFrom(payload, 'background job'), at: Date.now() })
        if (store.recent.length > MAX_RECENT) store.recent.length = MAX_RECENT
        bump()
        break
      default:
        break
    }
  })
  } catch (e) { /* event wiring failure must not kill the UI */ }
}

// ---------------------------------------------------------------- ui bits

const STYLES = `
@keyframes pb-indeterminate {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(250%); }
}
.pb-track { position: relative; overflow: hidden; border-radius: 999px; background: var(--ui-stroke-secondary); }
.pb-fill { height: 100%; border-radius: 999px; background: var(--ui-accent); transition: width 240ms ease; }
.pb-indet { position: absolute; inset: 0; width: 40%; border-radius: 999px; background: var(--ui-accent); opacity: 0.85; animation: pb-indeterminate 1.2s ease-in-out infinite; }
`

function Bar({ percent, height = 6, className }) {
  const known = percent != null
  return jsxs('div', {
    className: cn('pb-track w-full', className),
    style: { height: `${height}px` },
    children: known
      ? jsx('div', { className: 'pb-fill', style: { width: `${percent}%` } })
      : jsx('div', { className: 'pb-indet' })
  })
}

function elapsedLabel(startedAt) {
  const s = Math.max(0, Math.round((Date.now() - startedAt) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

function useTick(active, ms = 1000) {
  const [, setT] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const h = setInterval(() => setT((t) => t + 1), ms)
    return () => clearInterval(h)
  }, [active, ms])
}

// ---------------------------------------------------------------- chip

function Chip() {
  useStoreVersion()
  const active = [...store.tasks.values()].filter((t) => !t.done)
  const busy = active.length > 0
  const single = active.length === 1 ? active[0] : null
  const pct = single ? single.percent : null

  useTick(busy)

  return jsx('div', {
    className: 'flex h-full items-center gap-1.5 px-1.5',
    children: jsxs('button', {
      type: 'button',
      title: busy
        ? `${active.length} active task${active.length > 1 ? 's' : ''}`
        : 'No active progress',
      onClick: () => {
        haptic('tap')
        host.navigate('/progress')
      },
      children: [
        jsx('span', {
          className: 'text-[0.6875rem] text-(--ui-text-tertiary)',
          children: busy ? (pct != null ? `⏳ ${Math.round(pct)}%` : '⏳') : '✓'
        }),
        jsx('div', {
          className: 'w-10',
          children: jsx(Bar, { percent: busy ? pct : 100, height: 4 })
        })
      ]
    })
  })
}

// ---------------------------------------------------------------- pane

function TaskRow({ task }) {
  useTick(!task.done)
  return jsxs('div', {
    className: 'flex flex-col gap-1 rounded-md px-2 py-1.5 hover:bg-(--chrome-action-hover)',
    children: [
      jsxs('div', { className: 'flex items-center justify-between gap-2 text-xs', children: [
        jsx('span', {
          className: 'truncate text-(--ui-text-secondary)',
          title: task.message || task.label,
          children: task.message || task.label
        }),
        jsx('span', {
          className: 'shrink-0 tabular-nums text-(--ui-text-quaternary)',
          children: task.percent != null ? `${Math.round(task.percent)}%` : elapsedLabel(task.startedAt)
        })
      ] }),
      jsx(Bar, { percent: task.percent, height: 5 })
    ]
  })
}

function RecentRow({ item }) {
  return jsxs('div', {
    className: 'flex items-center gap-2 px-2 py-1 text-xs text-(--ui-text-quaternary)',
    children: [
      jsx('span', { children: '✓' }),
      jsx('span', { className: 'truncate', title: item.label, children: item.label }),
      jsx('span', { className: 'ml-auto shrink-0', children: new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })
    ]
  })
}

function Pane() {
  useStoreVersion()
  const tasks = [...store.tasks.values()].filter((t) => !t.done)
  const todos = store.todos
  const recent = store.recent
  useTick(tasks.length > 0)

  return jsxs('div', {
    className: 'flex h-full flex-col gap-3 overflow-y-auto p-3 text-sm',
    children: [
      jsx('style', { children: STYLES }),
      jsxs('div', { className: 'flex items-center justify-between', children: [
        jsx('div', { className: 'text-xs font-medium uppercase tracking-wide text-(--ui-text-tertiary)', children: 'Progress' }),
        jsx('div', { className: 'text-xs text-(--ui-text-quaternary)', children: tasks.length ? `${tasks.length} active` : 'idle' })
      ] }),

      todos && jsxs('div', { className: 'flex flex-col gap-1', children: [
        jsxs('div', { className: 'flex items-center justify-between text-xs', children: [
          jsx('span', { className: 'text-(--ui-text-secondary)', children: 'Plan' }),
          jsx('span', { className: 'tabular-nums text-(--ui-text-quaternary)', children: `${todos.done}/${todos.total}` })
        ] }),
        jsx(Bar, { percent: todos.total ? (todos.done / todos.total) * 100 : 0, height: 6 })
      ] }),

      tasks.length > 0
        ? jsx('div', { className: 'flex flex-col gap-1', children: tasks.map((t) => jsx(TaskRow, { task: t, key: t.id })) })
        : jsx('div', { className: 'px-2 py-3 text-xs text-(--ui-text-quaternary)', children: 'No active tasks. Downloads, installs, builds and tool runs show up here.' }),

      recent.length > 0 && jsxs('div', { className: 'flex flex-col gap-0.5', children: [
        jsx('div', { className: 'px-2 text-[0.6875rem] uppercase tracking-wide text-(--ui-text-quaternary)', children: 'Recent' }),
        recent.map((item, i) => jsx(RecentRow, { item, key: `${item.at}-${i}` }))
      ] })
    ]
  })
}

// ---------------------------------------------------------------- export

export default {
  id: 'progress-bars',
  name: 'Progress Bars',
  register(ctx) {
    wireEvents()
    ctx.register({
      id: 'pane',
      area: 'panes',
      title: 'progress',
      data: { placement: 'right', width: '260px' },
      render: () => jsx(Pane, {})
    })
    ctx.register({
      id: 'chip',
      area: 'statusBar.right',
      order: 125,
      render: () => jsx(Chip, {})
    })
    ctx.register({
      id: 'page',
      area: ROUTES_AREA,
      data: { path: '/progress' },
      render: () => jsx(Pane, {})
    })
    ctx.register({
      id: 'nav',
      area: SIDEBAR_NAV_AREA,
      data: { path: '/progress', label: 'Progress', codicon: 'pulse' }
    })
    ctx.register({
      id: 'palette',
      area: PALETTE_AREA,
      data: {
        id: 'progress-bars.open',
        label: 'Open progress panel',
        keywords: ['progress', 'tasks', 'downloads', 'plan'],
        run: () => host.navigate('/progress')
      }
    })
  }
}