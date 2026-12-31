import { computed, onMounted, shallowRef, ref } from 'vue'
import { api } from './api'
import { errorText } from './model'
export interface Grant {
  code: string
  name: string
  description: string
  requires?: string
}
export interface RoleInfo {
  code: string
  name: string
  permissions: string[]
  members: number
  version: number
  builtin: boolean
  locked: boolean
  defaults?: string[]
}
type Directory = { roles: RoleInfo[]; grants: Grant[] }
export function useRoles() {
  const list = shallowRef<Directory>({ roles: [], grants: [] })
  const loading = ref(false),
    error = ref('')
  const roles = computed(() => Object.fromEntries(list.value.roles.map((r) => [r.code, r.name])))
  const grantNames = computed(() => Object.fromEntries(list.value.grants.map((g) => [g.code, g.name])))
  const descriptions = computed(() =>
    Object.fromEntries(
      list.value.roles.map((r) => [
        r.code,
        r.code === 'admin'
          ? '全部业务和系统权限，含账号、角色、日志与红冲复核'
          : r.permissions.map((k) => grantNames.value[k]).join('、')
      ])
    )
  )
  async function reload() {
    loading.value = true
    try {
      list.value = await api<Directory>('/roles')
      error.value = ''
    } catch (e) {
      error.value = errorText(e)
    } finally {
      loading.value = false
    }
  }
  onMounted(reload)
  return { list, roles, grantNames, descriptions, loading, error, reload }
}
