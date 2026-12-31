<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, resetAccountPassword, user, type User, type Role } from '@/api'
import { demo, localDemo, errorText, useList } from '@/model'
import { useRoles } from '@/access'

type Account = Pick<User, 'id' | 'username' | 'displayName' | 'role'> & {
  active: boolean
  createdAt?: string
  lastLoginAt?: string
}
type Mode = 'new' | 'edit' | 'reset'
const { rows, loading, error, reload } = useList<Account>('/users')
const search = ref('')
const role = ref<Role | ''>('')
const status = ref<'on' | 'off' | ''>('')
const page = ref(1)
const size = ref(10)
const filtered = computed(() => {
  const text = search.value.trim().toLowerCase()
  return rows.value.filter(
    (row) =>
      (!role.value || row.role === role.value) &&
      (!status.value || row.active === (status.value === 'on')) &&
      [row.username, row.displayName].some((s) => s.toLowerCase().includes(text))
  )
})
const displayed = computed(() => filtered.value.slice((page.value - 1) * size.value, page.value * size.value))
watch([search, role, status, size], () => {
  page.value = 1
})
watch(filtered, (list) => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(list.length / size.value)))
})
function resetFilters() {
  search.value = ''
  role.value = ''
  status.value = ''
  page.value = 1
}

const { roles, descriptions: roleDescription, error: rolesError } = useRoles()
const mode = ref<Mode>('new')
const visible = ref(false)
const saving = ref(false)
const saveError = ref('')
const password = ref('')
const repeat = ref('')
const empty = (): Account => ({ id: 0, username: '', displayName: '', role: 'reader', active: true })
const draft = reactive<Account>(empty())
const editingSelf = computed(() => user.value?.id === draft.id)
const presetNames = new Set(['admin', 'keeper', 'reader', 'supervisor', 'quality', 'production', 'packing'])
function protectedAccount(row: Account) {
  return demo.value && !localDemo.value && !!row.id && presetNames.has(row.username)
}
const locked = computed(() => editingSelf.value || protectedAccount(draft))
const before = computed(() => rows.value.find((row) => row.id === draft.id))
const title = computed(() => ({ new: '新增用户', edit: '编辑用户', reset: '重置密码' })[mode.value])
const validation = computed(() => {
  if (mode.value === 'new' && !/^[a-zA-Z0-9_.-]{3,32}$/.test(draft.username.trim())) {
    return '用户名需为 3 至 32 位，可用字母、数字、点、短横线和下划线。'
  }
  if (!draft.displayName.trim()) return '请填写姓名。'
  if (mode.value !== 'edit') {
    if (password.value.length < 10 || password.value.length > 128) return '密码长度应为 10 至 128 位。'
    if (repeat.value !== password.value) return '两次输入的密码不一致。'
  }
  if (editingSelf.value && (mode.value === 'reset' || !draft.active || draft.role !== 'admin')) {
    return '请在个人菜单修改自己的密码。当前账号不能停用或更换角色。'
  }
  return ''
})
function clearDialog() {
  password.value = ''
  repeat.value = ''
  saveError.value = ''
}
function open(kind: Mode, row?: Account) {
  if (saving.value || (kind === 'reset' && row?.id === user.value?.id)) return
  clearDialog()
  mode.value = kind
  Object.assign(draft, row ?? empty())
  visible.value = true
}
function dismiss() {
  if (saving.value) return
  visible.value = false
  clearDialog()
}
async function save() {
  if (saving.value || !visible.value || user.value?.role !== 'admin') return
  saveError.value = validation.value
  if (saveError.value) return
  saving.value = true
  try {
    if (mode.value === 'reset') {
      await resetAccountPassword(draft.id, password.value)
    } else {
      const body = {
        id: draft.id || undefined,
        username: draft.username.trim(),
        displayName: draft.displayName.trim(),
        role: draft.role,
        active: draft.active,
        ...(mode.value === 'new' ? { password: password.value } : {})
      }
      await api('/users', body)
      if (editingSelf.value && user.value) user.value.displayName = body.displayName
    }
    clearDialog()
    visible.value = false
    ElMessage.success(mode.value === 'reset' ? '密码已重置' : '用户信息已保存')
    if (mode.value === 'new') resetFilters()
    await reload()
    if (mode.value === 'new') page.value = Math.max(1, Math.ceil(filtered.value.length / size.value))
  } catch (e) {
    saveError.value = errorText(e)
  } finally {
    saving.value = false
  }
}
async function toggle(row: Account) {
  if (row.id === user.value?.id || protectedAccount(row) || saving.value || user.value?.role !== 'admin')
    return
  const action = row.active ? '停用' : '启用'
  const message = row.active ? '停用后，该账号会退出登录并暂停访问系统。' : '启用后，该账号可以重新登录。'
  try {
    await ElMessageBox.confirm(message, action + '用户 ' + row.username, {
      type: 'warning',
      confirmButtonText: '确认' + action,
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  saving.value = true
  try {
    await api('/users', { ...row, active: !row.active })
    ElMessage.success('用户已' + action)
    await reload()
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="grid">
    <form class="art-card panel filters-row" role="search" @submit.prevent="page = 1">
      <el-input v-model="search" clearable placeholder="搜索用户名或姓名" aria-label="用户名或姓名">
        <template #prefix><WIcon name="search-line" :size="16" /></template>
      </el-input>
      <el-select v-model="role" clearable placeholder="全部角色" aria-label="角色">
        <el-option v-for="(name, key) in roles" :key="key" :value="key" :label="name" />
      </el-select>
      <el-select v-model="status" clearable placeholder="全部状态" aria-label="启用状态">
        <el-option label="已启用" value="on" />
        <el-option label="已停用" value="off" />
      </el-select>
      <el-button type="primary" native-type="submit">查询</el-button>
      <el-button @click="resetFilters">重置</el-button>
    </form>

    <section class="art-card panel">
      <header class="panel-title">
        <h2>用户管理</h2>
        <div class="row">
          <RouterLink to="/roles">管理角色权限</RouterLink
          ><el-button type="primary" :disabled="saving || !!rolesError" @click="open('new')">
            <WIcon name="add-line" :size="16" /><span>新增用户</span>
          </el-button>
          <el-button aria-label="刷新用户列表" :loading="loading" :disabled="saving" @click="reload">
            <WIcon v-if="!loading" name="refresh-line" :size="16" />
          </el-button>
        </div>
      </header>
      <p v-if="demo && !localDemo" class="muted hint">
        为保留七个岗位的快捷登录，预设账号只能改名或修改密码。新增账号可更换角色、启用或停用。
      </p>
      <el-alert
        v-if="error || rolesError"
        :title="error || rolesError"
        show-icon
        type="error"
        :closable="false"
      />
      <el-table v-loading="loading" :data="displayed" row-key="id" empty-text="没有符合条件的用户">
        <el-table-column label="用户名 / 姓名" min-width="175">
          <template #default="{ row }">
            <div class="row name-row">
              <strong>{{ row.username }}</strong>
              <el-tag v-if="row.id === user?.id" size="small" effect="plain">当前账号</el-tag>
            </div>
            <div class="muted">{{ row.displayName }}</div>
          </template>
        </el-table-column>
        <el-table-column label="角色" min-width="124">
          <template #default="{ row }">{{ roles[row.role as Role] }}</template>
        </el-table-column>
        <el-table-column label="权限范围" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="muted">{{ roleDescription[row.role as Role] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="创建时间 / 最近登录" width="186"
          ><template #default="{ row }"
            >{{ row.createdAt || '历史时间未记录' }}
            <div class="muted">{{ row.lastLoginAt || '暂无登录记录' }}</div></template
          ></el-table-column
        >
        <el-table-column label="状态" width="95">
          <template #default="{ row }">
            <el-tag :type="row.active ? 'success' : 'info'" size="small">{{
              row.active ? '已启用' : '已停用'
            }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="198" fixed="right">
          <template #default="{ row }">
            <div class="row">
              <el-button type="primary" link :disabled="saving || loading" @click="open('edit', row)"
                >编辑</el-button
              >
              <template v-if="row.id !== user?.id">
                <el-button type="primary" link :disabled="saving || loading" @click="open('reset', row)"
                  >重置密码</el-button
                >
                <el-button
                  :type="row.active ? 'danger' : 'primary'"
                  link
                  :disabled="saving || loading || protectedAccount(row)"
                  :title="protectedAccount(row) ? '预设演示账号需保持启用' : undefined"
                  @click="toggle(row)"
                >
                  {{ row.active ? '停用' : '启用' }}
                </el-button>
              </template>
            </div>
          </template>
        </el-table-column>
      </el-table>
      <footer v-if="filtered.length" class="pager">
        <span class="muted">共 {{ filtered.length }} 个账号</span>
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="size"
          :total="filtered.length"
          :page-sizes="[10, 20, 50]"
          :pager-count="5"
          layout="sizes, prev, pager, next"
          background
        />
      </footer>
    </section>

    <el-dialog
      v-model="visible"
      append-to-body
      destroy-on-close
      :title="title"
      width="490px"
      :close-on-click-modal="false"
      :show-close="!saving"
      :close-on-press-escape="!saving"
      @close="clearDialog"
    >
      <el-form label-position="top" :disabled="saving" autocomplete="off" @submit.prevent="save">
        <el-form-item v-if="mode !== 'reset'" label="用户名" required>
          <el-input
            v-model="draft.username"
            maxlength="32"
            :disabled="mode !== 'new'"
            placeholder="3 至 32 位字母、数字、点、短横线或下划线"
            autocomplete="off"
          />
        </el-form-item>
        <el-form-item v-if="mode !== 'reset'" label="姓名" required>
          <el-input v-model="draft.displayName" maxlength="32" placeholder="请输入姓名" />
        </el-form-item>
        <div v-if="mode !== 'reset'" class="form-pair">
          <el-form-item label="角色" required>
            <el-select v-model="draft.role" :disabled="locked">
              <el-option v-for="(name, key) in roles" :key="key" :label="name" :value="key" />
            </el-select>
          </el-form-item>
          <el-form-item label="状态" required>
            <el-switch
              v-model="draft.active"
              :disabled="locked"
              :active-text="draft.active ? '已启用' : '已停用'"
            />
          </el-form-item>
        </div>
        <div v-if="mode !== 'reset'" class="muted hint">
          {{
            editingSelf
              ? '当前账号仅可修改姓名。请在右上角的账户设置中修改自己的密码。'
              : protectedAccount(draft)
                ? '预设演示账号需保留原岗位和启用状态，您可以修改姓名。'
                : roleDescription[draft.role]
          }}
        </div>
        <el-alert
          v-if="mode === 'reset' || (before && (!draft.active || before.role !== draft.role))"
          show-icon
          type="warning"
          :closable="false"
          :title="
            mode === 'reset'
              ? '重置 ' +
                draft.username +
                ' 的密码后，该用户需重新登录。' +
                (demo || localDemo ? '仅影响练习账号，请勿使用真实密码。' : '')
              : '该用户当前的登录会话将失效。'
          "
        />
        <template v-if="mode !== 'edit'">
          <el-form-item :label="mode === 'new' ? '初始密码' : '新密码'" required>
            <el-input
              v-model="password"
              type="password"
              autocomplete="new-password"
              maxlength="128"
              placeholder="手动输入 10 至 128 位密码"
            />
          </el-form-item>
          <el-form-item label="确认密码" required>
            <el-input
              v-model="repeat"
              type="password"
              autocomplete="new-password"
              maxlength="128"
              placeholder="再次输入密码"
              @keyup.enter="save"
            />
          </el-form-item>
        </template>
        <el-alert v-if="saveError" :title="saveError" show-icon type="error" :closable="false" />
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="dismiss">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">
          {{ mode === 'reset' ? '确认重置' : '保存' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.name-row {
  gap: 6px;
}
.name-row strong {
  color: var(--el-text-color-primary);
  font-weight: 600;
}
.hint,
.el-alert {
  margin-bottom: 12px;
}
@media (max-width: 680px) {
  .row {
    gap: 6px;
  }
  .panel :deep(.el-table-fixed-column--right) {
    position: static !important;
    box-shadow: none !important;
  }
  .panel :deep(.el-table-fixed-column--right::before) {
    display: none;
  }
}
</style>
