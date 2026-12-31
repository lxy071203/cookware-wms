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
export const user = ref<User | null>(null)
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
export function setSession(session: { user: User | null; csrf: string }) {
  user.value = session.user
  csrf = session.csrf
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
