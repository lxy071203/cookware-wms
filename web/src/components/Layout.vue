<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import { api, can, setSession, user, workflowAllowed } from '@/api'
import { demo, dark, refreshOverview, overview, overviewError, emptyOverview, errorText } from '@/model'
import { allowed, home, pages } from '@/router'
import { refreshWork, workFeed, workError, mayReview } from '@/workflow'
import Brand from './Brand.vue'
import MendhaevGuide from './MendhaevGuide.vue'
const guide = ref(false)

const route = useRoute(),
  router = useRouter()
const visible = computed(() => pages.filter((p) => allowed(p.access)))
const groups = computed(() =>
  ['工作台', '协同办公', '仓储作业', '库存查询', '基础资料', '系统管理']
    .map((name) => ({ name, items: visible.value.filter((p) => p.group === name) }))
    .filter((g) => g.items.length)
)
const search = ref(false),
  term = ref(''),
  mobileMenu = ref(false),
  expanded = ref(false)
const matching = computed(() =>
  visible.value.filter((p) => p.title.includes(term.value.trim()) || p.group.includes(term.value.trim()))
)
const revision = ref(0)
const pwdDialog = ref(false),
  oldPassword = ref(''),
  newPassword = ref(''),
  confirmPassword = ref('')
const searchInput = ref<HTMLInputElement>()
const changing = ref(false)
const inspections = computed(
  () =>
    new Set(
      overview.value.stacks.filter((row) => row.status === '待检' && row.qty > 0).map((row) => row.stack)
    ).size
)
const warnings = computed(() => overview.value.warnings.length)
const current = computed(() => visible.value.find((p) => p.path === route.path))
const quick = computed(() => {
  const links = visible.value.filter((p) => !['系统管理', '基础资料'].includes(p.group))
  if (links.length <= 10) return links
  const primary = links.filter(
    (p) => !['/apply', '/mine', '/messages', '/reports', '/warnings'].includes(p.path)
  )
  if (route.path !== '/login' && current.value && !primary.includes(current.value)) {
    return [...primary.slice(0, 9), current.value]
  }
  return primary.slice(0, 10)
})
let timer: number
let inboxTimer: number
function go(path: string) {
  mobileMenu.value = false
  search.value = false
  router.push(path)
}
function find() {
  if (matching.value.length) go(matching.value[0].path)
  else if (term.value.trim() && can('stockRead')) {
    search.value = false
    router.push({ path: '/inventory', query: { q: term.value.trim() } })
  }
}
function key(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    search.value = true
  }
  if (e.key === 'Escape') mobileMenu.value = false
}
function reloadData() {
  refreshOverview()
  refreshWork()
}
function refresh() {
  revision.value++
  reloadData()
}
async function logout() {
  try {
    await api('/logout', {})
    setSession({ user: null, csrf: '' })
    overview.value = emptyOverview
    await router.replace('/login')
  } catch (e) {
    ElMessage.error(errorText(e))
  }
}
async function changePassword() {
  if (newPassword.value.length < 10 || newPassword.value !== confirmPassword.value) {
    ElMessage.warning('新密码至少 10 位，两次输入须一致')
    return
  }
  changing.value = true
  try {
    await api('/password', { oldPassword: oldPassword.value, password: newPassword.value })
    pwdDialog.value = false
    setSession({ user: null, csrf: '' })
    overview.value = emptyOverview
    ElMessage.success('密码已修改，请重新登录')
    await router.replace('/login')
  } catch (e) {
    ElMessage.error(errorText(e))
  } finally {
    changing.value = false
  }
}
function onActive() {
  if (!document.hidden) reloadData()
}
onMounted(() => {
  window.addEventListener('keydown', key)
  window.addEventListener('wms-change', reloadData)
  window.addEventListener('wms-work', refreshWork)
  inboxTimer = window.setInterval(() => {
    if (!document.hidden) refreshWork()
  }, 15000)
  document.addEventListener('visibilitychange', onActive)
  timer = window.setInterval(onActive, 30000)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('keydown', key)
  window.removeEventListener('wms-change', reloadData)
  window.removeEventListener('wms-work', refreshWork)
  clearInterval(inboxTimer)
  document.removeEventListener('visibilitychange', onActive)
})
watch(
  () => route.path,
  () => {
    mobileMenu.value = false
    reloadData()
  },
  { immediate: true }
)
watch(search, () => {
  term.value = ''
})
</script>
<template>
  <div class="workbench" :class="{ expanded }">
    <header class="art-header-bar">
      <button class="plain icon-btn mobile-toggle" aria-label="打开导航" @click="mobileMenu = !mobileMenu">
        <WIcon name="menu-2-line" :size="21" />
      </button>
      <RouterLink class="home" :to="home()" aria-label="Mendhaev WMS 首页"><Brand /></RouterLink>
      <nav class="art-mixed-menu" aria-label="业务分组">
        <el-dropdown v-for="g in groups" :key="g.name" :show-timeout="120" @command="go">
          <button
            class="plain group-btn"
            :class="{ current: g.name === route.meta.group }"
            @click="go(g.items[0].path)"
          >
            {{ g.name }} <WIcon v-if="g.items.length > 1" name="arrow-down-s-line" :size="14" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="p in g.items" :key="p.path" :command="p.path"
                ><WIcon :name="p.icon" :size="17" />{{ p.title }}</el-dropdown-item
              >
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </nav>
      <div class="tools">
        <button
          class="plain icon-btn"
          title="搜索功能或堆垛 (Ctrl + K)"
          aria-label="搜索"
          @click="search = true"
        >
          <WIcon name="search-line" :size="20" />
        </button>
        <button
          v-if="workflowAllowed()"
          class="plain icon-btn"
          aria-label="消息通知"
          :title="workError || '消息通知 · 待办 ' + workFeed.pending + ' 项'"
          @click="go('/messages')"
        >
          <el-badge :value="workFeed.unread" :hidden="!workFeed.unread" :max="99"
            ><WIcon name="message-3-line" :size="20"
          /></el-badge>
        </button>
        <button
          v-if="can('stockRead')"
          class="plain icon-btn"
          title="预警中心"
          aria-label="预警中心"
          @click="go('/warnings')"
        >
          <el-badge :is-dot="warnings > 0" :hidden="!warnings"
            ><WIcon name="notification-3-line" :size="20"
          /></el-badge>
        </button>
        <button
          class="plain icon-btn theme-btn"
          :title="dark ? '切换浅色' : '切换深色'"
          @click="dark = !dark"
        >
          <WIcon :name="dark ? 'sun-line' : 'moon-line'" :size="19" />
        </button>
        <el-dropdown trigger="click">
          <button class="plain account" aria-label="账户菜单">
            <span class="avatar">{{ user?.displayName.slice(0, 1) }}</span>
            <span class="username">{{ user?.displayName }}</span>
            <WIcon class="chevron" name="arrow-down-s-line" :size="15" />
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item disabled>{{ user?.roleName }} · {{ user?.username }}</el-dropdown-item>
              <el-dropdown-item
                v-if="
                  !demo ||
                  !['admin', 'reader', 'keeper', 'supervisor', 'quality', 'production', 'packing'].includes(
                    user?.username || ''
                  )
                "
                @click="pwdDialog = true"
                ><WIcon name="lock-password-line" />修改密码</el-dropdown-item
              >
              <el-dropdown-item @click="dark = !dark"
                ><WIcon :name="dark ? 'sun-line' : 'moon-line'" />{{
                  dark ? '切换浅色' : '切换深色'
                }}</el-dropdown-item
              >
              <el-dropdown-item divided @click="logout"
                ><WIcon name="logout-circle-r-line" />退出登录</el-dropdown-item
              >
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>
    <MendhaevGuide v-if="guide" @close="guide = false" />
    <aside class="layout-sidebar">
      <div class="menu-left">
        <el-menu class="el-menu-design" :default-active="route.path" @select="go">
          <el-menu-item
            v-for="p of expanded ? visible : quick"
            :key="p.path"
            :index="p.path"
            :title="p.title"
          >
            <span class="menu-icon"><WIcon :name="p.icon" :size="expanded ? 19 : 22" /></span>
            <span class="menu-name"
              >{{ p.title
              }}<b class="mendhaev-pending" v-if="p.path === '/workflows' && workFeed.pending">{{
                workFeed.pending
              }}</b></span
            >
          </el-menu-item>
        </el-menu>
      </div>
      <button
        class="plain expand"
        :title="expanded ? '收起导航' : '展开全部导航'"
        @click="expanded = !expanded"
      >
        <WIcon :name="expanded ? 'menu-fold-line' : 'menu-unfold-line'" :size="20" /><span v-if="expanded"
          >收起导航</span
        >
      </button>
    </aside>
    <main class="content">
      <div class="location-bar">
        <div class="row route-label">
          <button class="plain icon-btn" aria-label="刷新页面数据" title="刷新页面数据" @click="refresh">
            <WIcon name="refresh-line" :size="16" />
          </button>
          <span>{{ route.meta.group }}</span><WIcon name="arrow-right-s-line" :size="15" />
          <h1>{{ current?.title }}</h1>
          <button
            class="plain icon-btn"
            type="button"
            title="操作说明与名词解释"
            aria-label="操作说明"
            @click="guide = true"
          >
            <WIcon name="question-line" :size="16" />
          </button>
        </div>
        <div class="row site-state">
          <button
            v-if="can('quality') && inspections"
            class="plain link mendhaev-todo"
            @click="go('/quality')"
          >
            <WIcon name="shield-check-line" :size="15" />待检 {{ inspections }} 垛
          </button>
          <button v-if="mayReview" class="plain link mendhaev-todo" @click="go('/workflows?view=pending')">
            <WIcon name="todo-line" :size="15" />待办 {{ workFeed.pending }}
          </button>
          <span class="mendhaev-role">{{ user?.roleName }}</span>
          <span v-if="demo" class="local">本机演示</span
          ><span class="place"><WIcon name="map-pin-2-line" :size="15" /> 待包装半成品暂存区</span>
        </div>
      </div>
      <el-alert
        v-if="overviewError"
        type="error"
        class="global-error"
        :title="overviewError"
        :closable="false"
        show-icon
      >
        <el-button link type="primary" @click="refresh">重新加载</el-button>
      </el-alert>
      <RouterView :key="route.path + revision" />
    </main>
    <el-drawer v-model="mobileMenu" direction="ltr" size="245px" title="全部功能" class="mobile-drawer">
      <div v-for="g in groups" :key="g.name" class="mobile-group">
        <p class="muted">{{ g.name }}</p>
        <button
          v-for="p in g.items"
          :key="p.path"
          class="plain choice"
          :class="{ selected: route.path === p.path }"
          @click="go(p.path)"
        >
          <WIcon :name="p.icon" />{{ p.title }}
        </button>
      </div>
    </el-drawer>
    <el-dialog v-model="search" width="520px" title="搜索" @opened="searchInput?.focus()">
      <el-input
        v-model="term"
        ref="searchInput"
        :placeholder="can('stockRead') ? '输入页面名称、堆垛号、批次或库位' : '搜索页面名称'"
        clearable
        @keyup.enter="find"
      >
        <template #prefix><WIcon name="search-line" /></template>
      </el-input>
      <div class="results">
        <button v-for="p in matching" :key="p.path" class="plain choice" @click="go(p.path)">
          <WIcon :name="p.icon" />{{ p.title }}<small>{{ p.group }}</small>
        </button>
        <button v-if="!matching.length && can('stockRead')" class="plain choice" @click="find">
          <WIcon name="stack-line" />在堆垛台账中查找“{{ term }}”
        </button>
      </div>
    </el-dialog>
    <el-dialog
      v-model="pwdDialog"
      width="450px"
      title="修改密码"
      @closed="oldPassword = newPassword = confirmPassword = ''"
    >
      <el-form label-position="top" @submit.prevent="changePassword">
        <el-form-item label="当前密码"
          ><el-input v-model="oldPassword" type="password" show-password autocomplete="current-password"
        /></el-form-item>
        <el-form-item label="新密码"
          ><el-input
            v-model="newPassword"
            type="password"
            show-password
            placeholder="至少 10 位"
            autocomplete="new-password"
        /></el-form-item>
        <el-form-item label="确认新密码"
          ><el-input v-model="confirmPassword" type="password" show-password autocomplete="new-password"
        /></el-form-item>
      </el-form>
      <template #footer
        ><el-button @click="pwdDialog = false">取消</el-button
        ><el-button type="primary" :loading="changing" @click="changePassword"
          >保存并重新登录</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>
<style scoped lang="scss">
.workbench {
  --rail: 92px;
  --bar: 66px;
  min-height: 100dvh;
}
.workbench.expanded {
  --rail: 184px;
}
.art-header-bar {
  height: var(--bar);
  background: var(--default-box-color);
  border-bottom: 1px solid var(--art-card-border);
  display: flex;
  align-items: center;
  gap: clamp(14px, 2.8vw, 54px);
  position: sticky;
  top: 0;
  z-index: 200;
  padding: 0 24px 0 18px;
}
.home,
.tools,
.account,
.art-mixed-menu,
.group-btn,
.expand,
.place {
  display: flex;
  align-items: center;
}
.art-mixed-menu {
  height: 100%;
  gap: clamp(12px, 2.2vw, 40px);
}
.group-btn {
  font-size: 15px;
  gap: 5px;
  letter-spacing: 0.01em;
  height: var(--bar);
  position: relative;
  color: var(--art-gray-800);
  white-space: nowrap;
}
.group-btn:hover,
.group-btn.current {
  color: var(--el-color-primary);
}
.group-btn.current {
  font-weight: 600;
}
.group-btn.current:after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 17px;
  height: 3px;
  background: currentColor;
  border-radius: 4px;
}
.tools {
  margin-left: auto;
  gap: 8px;
}
.account {
  gap: 9px;
  margin-left: 5px;
  color: var(--art-gray-800);
}
.username {
  max-width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
  font-weight: 600;
  display: grid;
  place-items: center;
}
.layout-sidebar {
  position: fixed;
  left: 0;
  top: var(--bar);
  width: var(--rail);
  bottom: 0;
  display: flex;
  flex-direction: column;
  background: var(--default-box-color);
  border-right: 1px solid var(--art-card-border);
  z-index: 100;
}
.menu-left {
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  padding: 10px 0;
}
.el-menu {
  border-right: none;
  --el-menu-bg-color: var(--default-box-color);
  --el-menu-text-color: var(--art-gray-700);
}
.workbench:not(.expanded) .layout-sidebar .el-menu-design .el-menu-item {
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 9px;
  height: 66px !important;
  line-height: 1.25 !important;
  padding: 0 !important;
  .menu-icon {
    margin: 0;
    line-height: 1;
  }
  .menu-name {
    font-size: 13px !important;
    line-height: 18px;
  }
}
.expand {
  height: 48px;
  justify-content: center;
  gap: 8px;
  color: var(--art-gray-600);
  border-top: 1px solid var(--art-card-border);
}
.expand:hover {
  color: var(--el-color-primary);
}
.content {
  margin-left: var(--rail);
  padding: 0 var(--gap) var(--gap);
  max-width: 2200px;
}
.location-bar {
  height: 51px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--art-gray-600);
  font-size: 13px;
}
.route-label {
  gap: 8px;
  flex-wrap: nowrap;
}
.route-label .icon-btn {
  width: 25px;
  height: 25px;
  margin-left: -3px;
}
h1 {
  font-size: 13px;
  font-weight: 500;
  color: var(--art-gray-800);
}
.local {
  border: 1px solid var(--el-border-color);
  color: var(--art-gray-600);
  padding: 2px 7px;
  font-size: 12px;
  border-radius: 5px;
}
.place {
  gap: 4px;
}
.mobile-toggle {
  display: none;
}
.choice {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--art-gray-800);
  border-radius: 7px;
  width: 100%;
  padding: 12px;
  text-align: left;
  overflow-wrap: anywhere;
}
.choice:hover,
.choice.selected {
  background: var(--el-color-primary-light-9);
  color: var(--el-color-primary);
}
.choice small {
  margin-left: auto;
  color: var(--art-gray-600);
}
.results {
  max-height: 45vh;
  overflow: auto;
  margin-top: 14px;
}
.mobile-group + .mobile-group {
  margin-top: 18px;
}
.global-error {
  margin-bottom: var(--gap);
}
@media (min-width: 1560px) {
  .workbench:not(.expanded) {
    --rail: 102px;
  }
}
@media (min-width: 1001px) and (max-height: 1000px) {
  .workbench {
    --gap: clamp(12px, 1.5vh, 16px);
    --bar: 62px;
  }
  .location-bar {
    height: 44px;
  }
}
@media (min-width: 1001px) and (max-height: 840px) {
  .workbench {
    --gap: 12px;
    --bar: 56px;
  }
  .location-bar {
    height: 39px;
  }
  .workbench:not(.expanded) .layout-sidebar .el-menu-design .el-menu-item {
    height: 58px !important;
  }
  .expand {
    height: 42px;
  }
}
/* 笔记本浏览器保留地址栏、标签栏和任务栏时，可用高度通常小于屏幕高度。 */
@media (min-width: 1001px) and (max-height: 700px) {
  .workbench {
    --bar: 50px;
    --gap: 9px;
  }
  .location-bar {
    height: 32px;
  }
  .menu-left {
    padding-block: 6px;
  }
  .workbench:not(.expanded) .layout-sidebar .el-menu-design .el-menu-item {
    height: clamp(46px, calc((100dvh - 100px) / 9 - 4px), 58px) !important;
    gap: 2px;
  }
  .expand {
    height: 36px;
  }
}
@media (max-width: 1180px) {
  .art-header-bar {
    gap: 24px;
    padding-right: 14px;
  }
  .art-mixed-menu {
    gap: 17px;
  }
  .group-btn {
    font-size: 14px;
  }
  .tools {
    gap: 3px;
  }
  .username {
    display: none;
  }
}
@media (max-width: 1000px) {
  .workbench,
  .workbench.expanded {
    --rail: 0px;
    --bar: 58px;
  }
  .layout-sidebar,
  .art-mixed-menu {
    display: none;
  }
  .mobile-toggle {
    display: inline-flex;
  }
  .art-header-bar {
    gap: 10px;
    padding: 0 14px;
  }
  .home :deep(.brand) {
    font-size: 18px;
  }
  .home :deep(img) {
    width: 50px;
  }
}
@media (max-width: 580px) {
  .workbench {
    --gap: 12px;
  }
  .art-header-bar {
    gap: 3px;
    padding: 0 8px;
  }
  .tools {
    gap: 0;
  }
  .chevron,
  .theme-btn,
  .place {
    display: none;
  }
  .home :deep(.brand) {
    font-size: 16px;
    gap: 4px;
  }
  .home :deep(img) {
    width: 44px;
  }
  .location-bar {
    height: 46px;
  }
  .account {
    margin-left: 4px;
  }
  .avatar {
    width: 29px;
    height: 29px;
  }
  .icon-btn {
    width: 31px;
  }
}
@media (max-width: 370px) {
  .home :deep(.brand strong span) {
    display: none;
  }
}
.mendhaev-todo {
  font-size: 13px;
}
.workbench:not(.expanded) .mendhaev-pending {
  position: absolute;
  top: 3px;
  right: 4px;
}
.mendhaev-pending {
  display: inline-block;
  background: var(--el-color-danger);
  border-radius: 10px;
  color: white;
  padding: 0 5px;
  font-size: 11px;
  line-height: 16px;
  margin-left: 3px;
}
@media (min-width: 1001px) {
  .workbench:not(.expanded) .layout-sidebar .el-menu-design {
    display: flex;
    height: 100%;
    flex-direction: column;
    .el-menu-item {
      flex: 0 1 66px;
      min-height: 44px;
    }
  }
}
@media (min-width: 1001px) and (max-width: 1280px) {
  .art-header-bar {
    gap: 15px;
  }
  .art-mixed-menu {
    gap: 14px;
  }
}
@media (max-width: 680px) {
  .mendhaev-role,
  .mendhaev-todo {
    display: none;
  }
}
</style>
