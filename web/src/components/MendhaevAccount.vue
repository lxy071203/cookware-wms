<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api, resetAccountPassword, user, type User } from '@/api'
import { demo, demoEnabled, localDemo, errorText } from '@/model'

type Account = Pick<User, 'id' | 'username' | 'displayName' | 'role'> & { active: boolean }
const emit = defineEmits(['changed', 'logout', 'closed'])
const visible = ref(true)
const saving = ref(false)
const switching = ref(false)
const busy = computed(() => saving.value || switching.value)
const admin = computed(() => user.value?.role === 'admin')
const practice = computed(() => localDemo.value || demo.value)
const enabled = computed(() => practice.value || demoEnabled.value)
const accounts = shallowRef<Account[]>([])
const roles = shallowRef<Record<string, string>>({})
const loading = ref(false)
const loadError = ref('')
const selected = ref(user.value!.id)
const self = computed(() => selected.value === user.value?.id)
const presetNames = new Set(['admin', 'keeper', 'reader', 'supervisor', 'quality', 'production', 'packing'])
const shortcutSelf = computed(
  () => practice.value && self.value && presetNames.has(user.value?.username || '')
)
const target = computed(() => (self.value ? user.value : accounts.value.find((a) => a.id === selected.value)))
const oldPassword = ref('')
const password = ref('')
const confirm = ref('')
const error = ref('')

function label(a: Account) {
  const role = roles.value[a.role] || a.role
  return [
    a.username,
    a.displayName === role || a.displayName.toLowerCase() === a.username.toLowerCase() ? '' : a.displayName,
    role,
    a.id === user.value?.id ? '当前账号' : a.active ? '' : '已停用'
  ]
    .filter(Boolean)
    .join(' · ')
}
async function loadAccounts() {
  if (!admin.value || loading.value) return
  loading.value = true
  try {
    const [users, directory] = await Promise.all([
      api<Account[]>('/users'),
      api<{ roles: { code: string; name: string }[] }>('/roles')
    ])
    accounts.value = users
    roles.value = Object.fromEntries(directory.roles.map((r) => [r.code, r.name]))
    loadError.value = ''
  } catch (e) {
    loadError.value = errorText(e)
  } finally {
    loading.value = false
  }
}
onMounted(loadAccounts)
function clearPasswords() {
  oldPassword.value = password.value = confirm.value = error.value = ''
}
watch(selected, clearPasswords, { flush: 'sync' })
async function save() {
  if (busy.value || shortcutSelf.value || !target.value || (!self.value && !admin.value)) return
  if (self.value && !oldPassword.value) {
    error.value = '请输入当前密码。'
    return
  }
  if (password.value.length < 10 || password.value.length > 128) {
    error.value = '新密码长度应为 10 至 128 位。'
    return
  }
  if (password.value !== confirm.value) {
    error.value = '两次输入的新密码不一致。'
    return
  }
  error.value = ''
  saving.value = true
  try {
    if (self.value) {
      await api('/password', { oldPassword: oldPassword.value, password: password.value })
      clearPasswords()
      ElMessage.success('密码已修改，请重新登录')
      emit('changed')
    } else {
      await resetAccountPassword(selected.value, password.value)
      ElMessage.success(target.value.username + ' 的密码已重置')
      clearPasswords()
      visible.value = false
    }
  } catch (e) {
    error.value = errorText(e)
  } finally {
    saving.value = false
  }
}
async function changeMode() {
  if (busy.value || !admin.value || practice.value) return
  const next = !demoEnabled.value
  const action = next ? '开启' : '关闭'
  switching.value = true
  try {
    await ElMessageBox.confirm(
      next
        ? '所有访客都能从登录页选择七个演示岗位，共用独立的练习数据。开启后将返回登录页。'
        : '所有演示账号将立即退出，练习数据会被清空且无法恢复。正式数据不受影响，关闭后将返回登录页。',
      action + '全站演示模式',
      {
        type: 'warning',
        confirmButtonText: '确认' + action,
        cancelButtonText: '取消',
        closeOnClickModal: false
      }
    )
    if (!admin.value || practice.value) return
    await api('/demo-mode', { enabled: next })
    window.location.replace('/login')
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(errorText(e))
  } finally {
    switching.value = false
  }
}
</script>
<template>
  <el-dialog
    v-model="visible"
    class="mendhaev-account"
    width="540px"
    title="账户设置"
    align-center
    append-to-body
    :close-on-click-modal="false"
    :show-close="!busy"
    :close-on-press-escape="!busy"
    @close="clearPasswords"
    @closed="emit('closed')"
  >
    <section v-if="admin" class="account-demo">
      <div class="mode-heading">
        <h2>全站演示模式</h2>
        <div class="row">
          <span>{{ enabled ? '已开启' : '已关闭' }}</span>
          <el-switch
            aria-label="全站演示模式"
            :model-value="enabled"
            :disabled="practice || busy"
            :loading="switching"
            @change="changeMode"
          />
        </div>
      </div>
      <p v-if="localDemo">本机预览固定开启演示模式，无法在此关闭。</p>
      <p v-else-if="demo">请用正式管理员账号登录后关闭演示模式。</p>
      <p v-else>所有访客都能在登录页选择岗位，共用一套练习数据。关闭后清空练习记录并退出所有演示账号。</p>
    </section>
    <el-form label-width="94px" label-position="left" :disabled="busy" @submit.prevent="save">
      <el-form-item v-if="admin" label="选择账号">
        <el-select
          v-model="selected"
          class="account-target"
          filterable
          :loading="loading"
          aria-label="选择账号"
          placeholder="按用户名、姓名或角色搜索"
        >
          <el-option v-for="a in accounts" :key="a.id" :value="a.id" :label="label(a)" />
          <el-option
            v-if="!accounts.length && user"
            :value="user.id"
            :label="user.username + ' · ' + user.displayName + ' · ' + user.roleName + ' · 当前账号'"
          />
        </el-select>
      </el-form-item>
      <p v-else class="account-name">{{ user?.username }} · {{ user?.displayName }} · {{ user?.roleName }}</p>
      <p v-if="loadError" role="alert" class="account-error">
        账号列表加载失败，{{ loadError }}
        <el-button link type="primary" @click="loadAccounts">重试</el-button>
      </p>
      <p v-if="shortcutSelf" class="account-tip">
        当前为预设演示岗位，快捷登录无需密码。
        <template v-if="admin">选择其他练习账号即可练习重置密码。</template>
      </p>
      <template v-else>
        <p v-if="practice" class="account-tip">仅修改练习账号，请勿使用真实密码。</p>
        <p v-if="!self && target" class="account-tip">
          重置 {{ target.username }} 的密码后，该用户需重新登录。账号角色和启用状态保持不变。
        </p>
        <el-form-item v-if="self" label="当前密码">
          <el-input
            v-model="oldPassword"
            type="password"
            show-password
            autocomplete="current-password"
            placeholder="请输入当前密码"
          />
        </el-form-item>
        <el-form-item label="新密码">
          <el-input
            v-model="password"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="10 至 128 位"
          />
        </el-form-item>
        <el-form-item label="确认新密码">
          <el-input
            v-model="confirm"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="再次输入新密码"
            @keyup.enter="save"
          />
        </el-form-item>
        <p v-if="error" class="account-error" role="alert">{{ error }}</p>
      </template>
    </el-form>
    <template #footer>
      <el-button
        v-if="practice"
        class="account-exit"
        link
        type="primary"
        :disabled="busy"
        @click="emit('logout')"
        >退出到登录页</el-button
      >
      <el-button :disabled="busy" @click="visible = false">取消</el-button>
      <el-button
        v-if="!shortcutSelf"
        type="primary"
        :loading="saving"
        :disabled="switching || !target"
        @click="save"
        >{{ self ? '保存并重新登录' : '确认重置' }}</el-button
      >
    </template>
  </el-dialog>
</template>
<style>
.el-dialog.mendhaev-account {
  display: flex;
  flex-direction: column;
  max-height: 90dvh;
  margin-block: auto !important;
}
.mendhaev-account .el-dialog__body {
  padding: 2px 2px 0 !important;
  overflow: auto;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.mendhaev-account .el-dialog__footer {
  flex-wrap: wrap;
}
.mendhaev-account .account-exit {
  margin-right: auto;
}
.mendhaev-account .el-form-item {
  margin-bottom: 14px;
}
.mendhaev-account .el-form-item:last-child {
  margin-bottom: 2px;
}
.mendhaev-account .account-demo {
  padding: 10px 14px;
  border: 1px solid var(--art-card-border);
  border-radius: var(--custom-radius);
  background: var(--el-fill-color-light);
  margin-bottom: 18px;
  font-size: 13px;
}
.mendhaev-account .mode-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 3px;
}
.mendhaev-account .mode-heading h2 {
  font-size: 14px;
  color: var(--el-text-color-primary);
}
.mendhaev-account .account-name,
.mendhaev-account .account-tip {
  color: var(--art-gray-700);
  margin-bottom: 14px;
}
.mendhaev-account .account-tip {
  font-size: 13px;
}
.mendhaev-account .account-error {
  color: var(--el-color-danger);
  font-size: 13px;
  margin-bottom: 8px;
}
</style>
