import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { api, newKey, user, type Receipt, type Stack, type StackStatus } from '@/api'
import './warehouse.css'

export const statuses: StackStatus[] = ['待包装', '待检', '暂停']
export const statusColor = (status: StackStatus) =>
  status === '待包装' ? 'success' : status === '待检' ? 'warning' : 'info'
export const txLabel = { RK: '生产转入', CK: '包装领用', PD: '盘点调整', HC: '单据红冲' }
export const canWrite = computed(() => user.value?.role === 'admin' || user.value?.role === 'keeper')
export const textOf = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : '请求失败，请重试')
export const itemKey = (row: Pick<Stack, 'stack' | 'batch'>) => JSON.stringify([row.stack, row.batch])
export const numberText = (qty: number) => qty.toLocaleString('zh-CN')
export const today = () =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())

export function layersText(qty: number, pieces: number) {
  if (!Number.isInteger(qty) || qty < 0 || !(pieces > 0)) return '—'
  if (qty === 0) return '已清空'
  const full = Math.floor(qty / pieces)
  const top = qty % pieces
  if (!top) return full + ' 个满层'
  return (full ? full + ' 个满层 + ' : '') + '顶层 ' + top + ' 件'
}

export function fifoOrder(a: Stack, b: Stack) {
  return (
    a.productionDate.localeCompare(b.productionDate) ||
    a.inboundAt.localeCompare(b.inboundAt) ||
    a.stack.localeCompare(b.stack) ||
    a.batch.localeCompare(b.batch)
  )
}

// 只采用最近一次读取的结果，避免快速刷新时旧结果覆盖新结果。
export function useData<T>(initial: T, load: () => Promise<T>) {
  const data = shallowRef<T>(initial)
  const loading = ref(true)
  const loadError = ref('')
  let revision = 0
  async function reload() {
    const current = ++revision
    loading.value = true
    loadError.value = ''
    try {
      const result = await load()
      if (current === revision) data.value = result
    } catch (error) {
      if (current === revision) loadError.value = messageOf(error)
    } finally {
      if (current === revision) loading.value = false
    }
  }
  onMounted(reload)
  onUnmounted(() => {
    revision++
  })
  return { data, loading, loadError, reload }
}

export function useStackList() {
  const route = useRoute()
  const source = useData<Stack[]>([], () => api<Stack[]>('/stacks'))
  const stacks = computed(() => source.data.value.filter((row) => row.qty > 0))
  const selectedKey = ref('')
  const selected = computed(() => stacks.value.find((row) => itemKey(row) === selectedKey.value))
  const requested = computed(() => textOf(route.query.stack))
  const requestedBatch = computed(() => textOf(route.query.batch))
  const missing = ref('')
  function selectRequested() {
    const found = stacks.value.find(
      (row) => row.stack === requested.value && (!requestedBatch.value || row.batch === requestedBatch.value)
    )
    selectedKey.value = found ? itemKey(found) : ''
    missing.value = requested.value && !found ? '未找到指定的在库堆垛或批次，请重新选择。' : ''
  }
  watch([requested, requestedBatch], selectRequested)
  watch(source.data, (_, previous) => {
    if (!previous.length) selectRequested()
    else if (!selected.value) selectedKey.value = ''
  })
  watch(selectedKey, (key) => {
    if (key) missing.value = ''
  })
  return { ...source, stacks, selectedKey, selected, missing }
}

// 服务器可能已经过账但响应丢失。同一份输入在当前表单内重试时复用请求键。
export function usePost(path: '/inbounds' | '/outbounds' | '/stocktakes') {
  const submitting = ref(false)
  const postError = ref('')
  const receipt = shallowRef<Receipt | null>(null)
  const attempts = new Map<string, string>()
  async function post(body: Record<string, unknown>) {
    if (!canWrite.value || submitting.value || receipt.value) return
    submitting.value = true
    postError.value = ''
    try {
      const signature = JSON.stringify(body)
      const key = attempts.get(signature) ?? newKey()
      attempts.set(signature, key)
      const result = await api<Receipt>(path, body, key)
      receipt.value = result
      attempts.clear()
      return result
    } catch (error) {
      postError.value = messageOf(error)
    } finally {
      submitting.value = false
    }
  }
  return { submitting, postError, receipt, post }
}
