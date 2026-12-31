import { computed, ref, shallowRef, watch } from 'vue'
import { api, can, user, newKey, workflowAllowed, type Receipt, type StackStatus } from './api'
import { errorText } from './model'
export type WorkKind = 'inbound' | 'outbound' | 'stocktake' | 'quality' | 'reversal'
export type WorkStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'
export const workTitles = {
  inbound: '生产转入',
  outbound: '包装领用',
  stocktake: '库存盘点',
  quality: '质量检验',
  reversal: '单据红冲'
}
export const stateNames = { pending: '待处理', approved: '已通过', rejected: '已驳回', cancelled: '已撤回' }
export const stateColors = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'info'
} as const
export interface CountLine {
  stack: string
  batch: string
  version: number
  qty: number
  layers: number
  note?: string
  beforeQty: number
  beforeLayers: number
  location: string
  product: string
  piecesPerLayer: number
}
export interface Work {
  id: string
  kind: WorkKind
  status: WorkStatus
  createdAt: string
  applicantId: number
  applicant: string
  reviewer: string
  reviewedAt: string
  comment: string
  receipts: Receipt[]
  canReview: boolean
  mine: boolean
  unread: boolean
  allocations?: {
    stack: string
    batch: string
    version: number
    qty: number
    location: string
    productionDate: string
    available: number
  }[]
  payload: {
    product?: string
    qty?: number
    batch?: string
    note?: string
    productionDate?: string
    source?: string
    target?: string
    stack?: string
    location?: string
    version?: number
    beforeQty?: number
    afterQty?: number
    beforeStatus?: StackStatus
    status?: StackStatus
    batches?: { batch: string; qty: number }[]
    order?: string
    kind?: 'RK' | 'CK'
    change?: number
    reason?: string
    scope?: 'single' | 'area' | 'all'
    area?: string
    lines?: CountLine[]
  }
}
export interface RequestProduct {
  code: string
  name: string
  form: string
  spec: string
  color: string
  unit: string
  active: boolean
  available?: number
}
type Feed = { items: Work[]; pending: number; unread: number }
const empty = (): Feed => ({ items: [], pending: 0, unread: 0 })
export const workFeed = shallowRef<Feed>(empty())
export const workError = ref('')
export const workLoading = ref(false)
export const mayReview = computed(() => ['inbound', 'outbound', 'review', 'workflowRead'].some(can))
let tick = 0
watch(
  () => user.value?.id,
  () => {
    tick++
    workFeed.value = empty()
    workError.value = ''
    workLoading.value = false
  },
  { flush: 'sync' }
)
export async function refreshWork() {
  const next = ++tick
  if (!user.value || !workflowAllowed()) return
  workLoading.value = true
  try {
    const response = await api<Feed>('/workflows')
    if (next === tick) {
      workFeed.value = response
      workError.value = ''
    }
  } catch (e) {
    if (next === tick) workError.value = errorText(e)
  } finally {
    if (next === tick) workLoading.value = false
  }
}
export async function readWork(items: Work[]) {
  const ids = items.filter((i) => i.unread).map((i) => i.id)
  if (ids.length) {
    for (let start = 0; start < ids.length; start += 50)
      await api('/readings', { ids: ids.slice(start, start + 50) }, newKey())
    await refreshWork()
  }
}
export function countSummary(lines: CountLine[]) {
  const up = lines.reduce((n, l) => n + Math.max(l.qty - l.beforeQty, 0), 0)
  const down = lines.reduce((n, l) => n + Math.max(l.beforeQty - l.qty, 0), 0)
  return lines.length + ' 条 · 盘盈 ' + up + ' 件 · 盘亏 ' + down + ' 件'
}
export function workSummary(w: Work) {
  const p = w.payload
  switch (w.kind) {
    case 'inbound':
      return p.source + ' · ' + p.qty + ' 件'
    case 'outbound':
      return p.target + ' · ' + p.qty + ' 件'
    case 'stocktake':
      return countSummary(p.lines || [])
    case 'reversal':
      return p.order + ' · 原变动 ' + (p.change! > 0 ? '+' : '') + p.change + ' 件'
    case 'quality':
      return p.stack + ' · ' + p.beforeStatus + ' → ' + p.status
  }
}
// 失败后保留同一表单的请求号。用户修改内容才为新的业务生成请求号。
export function useSubmission<T>() {
  const saving = ref(false),
    error = ref('')
  const attempts = new Map<string, string>()
  function reset() {
    error.value = ''
    attempts.clear()
  }
  async function submit(path: string, body: unknown) {
    if (saving.value) return
    const input = JSON.stringify([path, body])
    const id = attempts.get(input) || newKey()
    attempts.set(input, id)
    saving.value = true
    error.value = ''
    try {
      const value = await api<T>(path, body, id)
      reset()
      return value
    } catch (e) {
      error.value = errorText(e)
    } finally {
      saving.value = false
    }
  }
  return { saving, error, submit, reset }
}
