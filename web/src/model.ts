import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { api, user, type Location, type Product, type Stack, type Role } from './api'
export const demo = ref(false)
export const dark = ref(localStorage.getItem('mendhaev-wms-theme') === 'dark')
export const editor = computed(() => !!user.value && user.value.role !== 'reader')
export const roles: Record<Role, string> = { admin: '系统管理员', keeper: '库管员', reader: '只读用户' }
export const fmt = (v: number) => v.toLocaleString('zh-CN')
export const errorText = (e: unknown) => (e instanceof Error ? e.message : '服务异常，请稍后重试')
export interface Warning {
  alert: string
  description: string
  stack?: string
  product: string
  batch?: string
  name: string
  location?: string
}
export interface Overview {
  products: Product[]
  stacks: Stack[]
  warnings: Warning[]
  locations: Location[]
  generatedAt: string
}
export const emptyOverview: Overview = {
  products: [],
  stacks: [],
  warnings: [],
  locations: [],
  generatedAt: ''
}
export const overview = shallowRef<Overview>(emptyOverview)
export const overviewError = ref('')
let tick = 0
export async function refreshOverview() {
  const seq = ++tick
  if (!user.value) return
  try {
    const data = await api<Overview>('/overview')
    if (seq === tick && user.value) {
      overview.value = data
      overviewError.value = ''
    }
  } catch (e) {
    if (seq === tick) overviewError.value = errorText(e)
  }
}
export function useList<T>(path: string) {
  const rows = shallowRef<T[]>([]),
    loading = ref(false),
    error = ref('')
  let seq = 0
  async function reload() {
    const next = ++seq
    loading.value = true
    try {
      const result = await api<T[]>(path)
      if (seq === next) {
        rows.value = result
        error.value = ''
      }
    } catch (e) {
      if (seq === next) error.value = errorText(e)
    } finally {
      if (seq === next) loading.value = false
    }
  }
  onMounted(reload)
  onUnmounted(() => {
    seq++
  })
  return { rows, loading, error, reload }
}
export const inventoryLink = (row: Pick<Stack, 'stack' | 'batch'>) => ({
  path: '/inventory',
  query: { stack: row.stack, item: row.batch }
})
export function areaInfo(d: Overview) {
  return Array.from(new Set(d.locations.map((l) => l.area)), (area) => {
    const inArea = d.locations.filter((l) => l.area === area)
    const occupied = inArea.filter((l) => l.stack).length
    const available = inArea.filter((l) => l.active && !l.stack).length
    return { area, occupied, available, total: occupied + available, positions: inArea }
  })
}
