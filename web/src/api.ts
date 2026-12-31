import { ref } from 'vue'

export type Role = string
export interface User {
  id: number
  username: string
  displayName: string
  role: Role
  roleName: string
  permissions: string[]
}
export interface Product {
  id: number
  code: string
  name: string
  category: string
  form: string
  series: string
  spec: string
  material: string
  color: string
  unit: string
  stdLayers: number
  piecesPerLayer: number
  safetyStock: number
  active: boolean
  qty: number
}
export interface Location {
  code: string
  area: string
  maxLayers: number
  maxHeight: number
  capacity: number
  maxWeight: number
  active: boolean
  note: string
  stack: string | null
}
export type StackStatus = '待包装' | '待检' | '暂停'
export interface Stack {
  stack: string
  product: string
  name: string
  form: string
  obstructionNote: string
  spec: string
  color: string
  unit: string
  batch: string
  productionDate: string
  inboundAt: string
  age: number
  source: string
  location: string
  area: string
  separator: string
  layers: number
  piecesPerLayer: number
  topQty: number
  qty: number
  height: number
  weight: number
  status: StackStatus
  label: string
  alerts: string[]
  version: number
  note: string
  mixed: boolean
  partial: boolean
  estimated: boolean
}
export interface Txn {
  txn: string
  order: string
  kind: 'RK' | 'CK' | 'PD' | 'HC'
  createdAt: string
  operator: string
  stack: string
  batch: string
  product: string
  name: string
  location: string
  beforeQty: number
  change: number
  afterQty: number
  note: string
  target: string
  recipient: string
  reviewer: string
  source: string
  productionDate: string
  piecesPerLayer: number
  beforeLayers: number
  afterLayers: number
  reversalOf: string | null
  reversed: boolean
}
export interface Receipt {
  order: string
  stack: string
  batch: string
  qty: number
}
export interface Session {
  user: User | null
  csrf: string
  demo: boolean
  demoEnabled: boolean
  localDemo: boolean
}
export const user = ref<User | null>(null)
export const demo = ref(false)
export const demoEnabled = ref(false)
export const localDemo = ref(false)
export function can(permission: string) {
  return user.value?.role === 'admin' || !!user.value?.permissions.includes(permission)
}
export const workflowAllowed = () =>
  [
    'applyInbound',
    'applyOutbound',
    'inbound',
    'outbound',
    'review',
    'quality',
    'workflowRead',
    'reverse',
    'stocktake'
  ].some(can)
let csrf = ''
let legacyPreview = false
export function setSession(session: Session | { user: null; csrf: '' }) {
  demo.value = 'demo' in session && session.demo
  if ('demo' in session) {
    // 本机旧版预览在更新静态页面后可能还在运行，原来的 demo 同时表示快捷入口和本机库。
    legacyPreview =
      session.demo &&
      session.localDemo === undefined &&
      ['localhost', '127.0.0.1'].includes(location.hostname)
    demoEnabled.value = session.demoEnabled ?? legacyPreview
    localDemo.value = session.localDemo ?? legacyPreview
  }
  user.value = session.user
  csrf = session.csrf
}

export async function resetAccountPassword(id: number, password: string) {
  if (legacyPreview) {
    const accounts = await api<(User & { active: boolean })[]>('/users')
    const target = accounts.find((u) => u.id === id)
    if (!target) throw new Error('账号不存在')
    return api('/users', {
      id,
      displayName: target.displayName,
      role: target.role,
      active: target.active,
      password
    })
  }
  return api('/reset-password', { id, password })
}

// 登录页及演示中的旧标签页应及时反映管理员在另一台电脑上的切换。
let checking = false
export async function syncMode() {
  if (checking || document.hidden || localDemo.value) return
  const active = csrf
  checking = true
  try {
    const state = await api<Session>('/session')
    if (active !== csrf) return
    demoEnabled.value = state.demoEnabled
    if (user.value && (!state.user || state.csrf !== active)) {
      setSession({ user: null, csrf: '' })
      window.dispatchEvent(new Event('session-ended'))
    }
  } catch {
    // 临时掉线时保留已填写的表单，服务端会再次核验每次登录和操作。
  } finally {
    checking = false
  }
}
export const newKey = () => crypto.randomUUID()
const stockWrites = new Set([
  '/inbounds',
  '/outbounds',
  '/stocktakes',
  '/reversals',
  '/mix',
  '/appends',
  '/applications',
  '/decisions',
  '/inspections',
  '/stacks',
  '/products',
  '/locations'
])
export async function api<T>(path: string, body?: unknown, key?: string): Promise<T> {
  const activeSession = csrf
  const res = await fetch('/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf,
      ...(key ? { 'Idempotency-Key': key } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data === null) {
    if (res.status === 401 && user.value && activeSession === csrf) {
      setSession({ user: null, csrf: '' })
      window.dispatchEvent(new Event('session-ended'))
    }
    throw new Error(data?.message || '连接服务失败，请稍后重试')
  }
  if (body !== undefined && stockWrites.has(path) && activeSession === csrf) {
    window.dispatchEvent(new Event('wms-change'))
  }
  if (body !== undefined && path === '/readings' && activeSession === csrf)
    window.dispatchEvent(new Event('wms-work'))
  return data as T
}
