<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { api, setSession, syncMode, type Session, type Role } from '@/api'
import { dark, demoEnabled, localDemo, errorText } from '@/model'
import Brand from '@/components/Brand.vue'
import { safeDestination } from '@/router'
const router = useRouter(),
  route = useRoute()
const username = ref(localStorage.getItem('mendhaev-wms-name') || '')
const password = ref('')
const remember = ref(!!username.value)
const busy = ref(''),
  error = ref('')
const examples = [
  { role: 'keeper', label: '库管员', icon: 'archive-2-line' },
  { role: 'admin', label: '管理员', icon: 'admin-line' },
  { role: 'reader', label: '只读用户', icon: 'eye-line' },
  { role: 'production', label: '生产车间', icon: 'tools-line' },
  { role: 'packing', label: '包装车间', icon: 'archive-line' },
  { role: 'quality', label: '质检员', icon: 'shield-check-line' },
  { role: 'supervisor', label: '仓库主管', icon: 'user-star-line' }
] as const
onMounted(syncMode)
async function signIn(role?: Role) {
  if (busy.value) return
  error.value = ''
  if (!role && (!username.value || !password.value)) {
    error.value = '请填写账号和密码'
    return
  }
  busy.value = role || 'login'
  try {
    const data = await api<Session>(
      '/login',
      role ? { demoRole: role } : { username: username.value, password: password.value }
    )
    if (!role) {
      if (remember.value) localStorage.setItem('mendhaev-wms-name', username.value)
      else localStorage.removeItem('mendhaev-wms-name')
    }
    setSession(data)
    await router.replace(safeDestination(route.query.next))
  } catch (e) {
    error.value = errorText(e)
    if (role) void syncMode()
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <main class="auth">
    <section class="login-left-view">
      <div class="logo"><Brand /></div>
      <div class="intro">
        <img class="left-img" src="../assets/login.svg" alt="" />
        <div class="text-wrap">
          <h1>炊具半成品智能摆放与库存管控平台</h1>
          <p>待包装半成品暂存区</p>
        </div>
      </div>
    </section>
    <section class="auth-right">
      <button
        class="plain icon-btn theme"
        :aria-label="dark ? '切换浅色模式' : '切换深色模式'"
        @click="dark = !dark"
      >
        <WIcon :name="dark ? 'sun-line' : 'moon-line'" :size="21" />
      </button>
      <div class="auth-right-wrap">
        <div class="mobile-wordmark"><Brand /></div>
        <h2>登录系统</h2>
        <p class="sub">
          {{
            demoEnabled && !localDemo ? '使用正式账号登录，或在下方选择演示岗位' : '使用你的仓储管理账号登录'
          }}
        </p>
        <el-form label-position="top" @submit.prevent="signIn()">
          <el-form-item label="账号">
            <el-input
              v-model.trim="username"
              name="username"
              size="large"
              autocomplete="username"
              placeholder="请输入账号"
              clearable
            >
              <template #prefix><WIcon name="user-3-line" /></template>
            </el-input>
          </el-form-item>
          <el-form-item label="密码">
            <el-input
              v-model="password"
              name="password"
              size="large"
              type="password"
              autocomplete="current-password"
              placeholder="请输入密码"
              show-password
            >
              <template #prefix><WIcon name="lock-2-line" /></template>
            </el-input>
          </el-form-item>
          <el-checkbox v-model="remember">记住账号</el-checkbox>
          <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
          <el-button
            native-type="submit"
            class="signin"
            type="primary"
            size="large"
            :loading="busy === 'login'"
            >登 录</el-button
          >
        </el-form>
        <template v-if="demoEnabled">
          <el-divider>{{ localDemo ? '本机演示' : '演示模式' }} · 选择岗位免密进入</el-divider>
          <div class="examples">
            <el-button
              v-for="item in examples"
              :key="item.role"
              :loading="busy === item.role"
              @click="signIn(item.role)"
            >
              <WIcon :name="item.icon" :size="16" /><span>{{ item.label }}</span>
            </el-button>
          </div>
          <p v-if="!localDemo" class="mendhaev-demo-note">
            所有人共用练习数据，请勿填写真实信息。<br />关闭演示后，练习记录会清空。
          </p>
        </template>
      </div>
    </section>
  </main>
</template>

<style scoped>
.auth {
  min-height: 100dvh;
  display: flex;
  background: var(--default-box-color);
}
.login-left-view {
  position: relative;
  display: grid;
  place-items: center;
  width: 56%;
  overflow: hidden;
  background: color-mix(in srgb, var(--el-color-primary-light-9) 80%, var(--default-box-color));
}
.logo {
  position: absolute;
  top: 28px;
  left: 32px;
}
.logo :deep(.brand-tile) {
  background: white;
}
.intro {
  width: 100%;
  text-align: center;
  padding: 80px 16px;
}
.left-img {
  width: clamp(320px, 39vw, 630px);
  max-width: 100%;
  margin: auto;
  display: block;
}
.text-wrap h1 {
  font-size: clamp(20px, 1.75vw, 31px);
  font-weight: 600;
  color: var(--art-gray-900);
  letter-spacing: 0.02em;
}
.text-wrap p {
  font-size: 15px;
  margin-top: 14px;
  color: var(--art-gray-600);
  letter-spacing: 0.12em;
}
.auth-right {
  position: relative;
  display: grid;
  flex: 1;
  place-items: center;
  padding: 70px 42px;
}
.theme {
  position: absolute;
  top: 25px;
  right: 26px;
}
.auth-right-wrap {
  width: min(100%, 392px);
}
h2 {
  font-size: 30px;
  letter-spacing: 1px;
}
.sub {
  margin: 6px 0 25px;
  color: var(--art-gray-600);
}
.signin {
  width: 100%;
  margin-top: 17px;
  font-size: 16px;
}
.mendhaev-demo-note {
  color: var(--art-gray-600);
  margin-top: 12px;
  text-align: center;
  line-height: 1.5;
  font-size: 12px;
}
.examples {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.examples .el-button:last-child {
  grid-column: 1/-1;
}
.examples .el-button {
  padding: 0 10px;
}
.el-form-item {
  margin-bottom: 15px;
}
.el-input,
.signin {
  height: 45px;
}
.el-alert {
  margin-top: 8px;
}
.el-divider {
  margin: 28px 0 22px;
}
:deep(.el-divider__text) {
  font-weight: 400;
  font-size: 13px;
  color: var(--art-gray-600);
  white-space: nowrap;
}
:deep(.el-form-item__label) {
  margin: 0;
  font-weight: 500;
}
.mobile-wordmark {
  display: none;
}
@media (min-width: 981px) and (max-height: 740px) {
  .mendhaev-demo-note {
    margin-top: 7px;
  }
  .intro {
    padding-block: 68px 32px;
  }
  .left-img {
    max-height: 60dvh;
    object-fit: contain;
  }
  .auth-right {
    padding-block: 35px 15px;
  }
  .el-divider {
    margin: 22px 0 18px;
  }
  .sub {
    margin-bottom: 12px;
  }
  .el-form-item {
    margin-bottom: 10px;
  }
  .examples {
    gap: 6px;
  }
}
@media (max-width: 980px) {
  .login-left-view {
    display: none;
  }
  .mobile-wordmark {
    display: block;
    margin-bottom: 34px;
  }
  .auth-right {
    padding: 60px 24px;
  }
  .examples {
    gap: 6px;
  }
  .examples .el-button {
    padding: 0 6px;
    font-size: 13px;
  }
}
</style>
