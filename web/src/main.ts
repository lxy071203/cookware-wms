import { createApp, watchEffect } from 'vue'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/dist/index.css'
import './art/tokens.css'
import './styles.scss'
import App from './App.vue'
import WIcon from './components/WIcon.vue'
import StackManage from './components/StackManage.vue'
import { api, setSession, syncMode, type Session, user } from './api'
import { demo, dark, overview, emptyOverview } from './model'
import { router } from './router'

declare module 'vue' {
  export interface GlobalComponents {
    WIcon: typeof WIcon
    StackManage: typeof StackManage
  }
}

watchEffect(() => {
  document.documentElement.classList.toggle('dark', dark.value)
  localStorage.setItem('mendhaev-wms-theme', dark.value ? 'dark' : 'light')
})
window.addEventListener('session-ended', () => {
  overview.value = emptyOverview
  router.replace({ path: '/login', query: { next: router.currentRoute.value.fullPath } })
})
async function start() {
  try {
    setSession(await api<Session>('/session'))
  } catch {
    const root = document.getElementById('app')!
    root.textContent = '无法连接库存服务，请检查服务是否启动。'
    const retry = document.createElement('button')
    retry.textContent = '重新连接'
    retry.onclick = () => location.reload()
    root.append(retry)
    return
  }
  const app = createApp(App)
  app.component('WIcon', WIcon)
  app.component('StackManage', StackManage)
  app.use(ElementPlus, { locale: zhCn }).use(router)
  await router.isReady()
  app.mount('#app')
  const refreshMode = () => {
    if (!user.value || demo.value || user.value.role === 'admin') void syncMode()
  }
  window.addEventListener('focus', refreshMode)
  document.addEventListener('visibilitychange', refreshMode)
  window.setInterval(refreshMode, 6000)
}
start()
