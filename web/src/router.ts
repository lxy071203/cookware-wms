import { createRouter, createWebHistory } from 'vue-router'
import { user } from './api'

export const pages = [
  {
    path: '/overview',
    title: '库区看板',
    group: '工作台',
    icon: 'dashboard-line',
    component: () => import('./views/Overview.vue')
  },
  {
    path: '/map',
    title: '库区地图',
    group: '工作台',
    icon: 'map-2-line',
    component: () => import('./views/WarehouseMap.vue')
  },
  {
    path: '/inventory',
    title: '堆垛台账',
    group: '库存查询',
    icon: 'stack-line',
    component: () => import('./views/warehouse/Inventory.vue')
  },
  {
    path: '/transactions',
    title: '库存流水',
    group: '库存查询',
    icon: 'file-list-3-line',
    component: () => import('./views/Transactions.vue')
  },
  {
    path: '/warnings',
    title: '预警中心',
    group: '库存查询',
    icon: 'alarm-warning-line',
    component: () => import('./views/Warnings.vue')
  },
  {
    path: '/inbound',
    title: '生产转入',
    group: '仓储作业',
    icon: 'inbox-archive-line',
    component: () => import('./views/warehouse/Inbound.vue'),
    write: true
  },
  {
    path: '/outbound',
    title: '包装领用',
    group: '仓储作业',
    icon: 'inbox-unarchive-line',
    component: () => import('./views/warehouse/Outbound.vue'),
    write: true
  },
  {
    path: '/stocktake',
    title: '库存盘点',
    group: '仓储作业',
    icon: 'survey-line',
    component: () => import('./views/warehouse/Stocktake.vue'),
    write: true
  },
  {
    path: '/reports',
    title: '库存报表',
    group: '库存查询',
    icon: 'bar-chart-box-line',
    component: () => import('./views/Reports.vue')
  },
  {
    path: '/products',
    title: '半成品资料',
    group: '基础资料',
    icon: 'box-3-line',
    component: () => import('./views/Catalog.vue')
  },
  {
    path: '/locations',
    title: '托盘位管理',
    group: '基础资料',
    icon: 'layout-grid-line',
    component: () => import('./views/Catalog.vue')
  },
  {
    path: '/users',
    title: '用户管理',
    group: '系统管理',
    icon: 'group-line',
    component: () => import('./views/Users.vue'),
    admin: true
  },
  {
    path: '/logs',
    title: '操作日志',
    group: '系统管理',
    icon: 'history-line',
    component: () => import('./views/Logs.vue'),
    admin: true
  }
]
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: () => import('./views/Login.vue'), meta: { title: '登录' } },
    { path: '/label', component: () => import('./views/Label.vue'), meta: { title: '标签打印' } },
    ...pages.map(({ path, title, group, icon, component, admin, write }) => ({
      path,
      component,
      meta: { title, group, icon, admin, write }
    })),
    { path: '/:pathMatch(.*)*', redirect: '/overview' }
  ],
  scrollBehavior(to, from, saved) {
    if (to.path !== from.path) return saved || { top: 0 }
  }
})
export function safeDestination(value: unknown) {
  return typeof value === 'string' && [...pages.map((p) => p.path), '/label'].includes(value.split('?')[0])
    ? value
    : '/overview'
}
router.beforeEach((to) => {
  if (!user.value && to.path !== '/login')
    return { path: '/login', query: to.path === '/overview' ? {} : { next: to.fullPath } }
  if (
    user.value &&
    (to.path === '/login' ||
      (to.meta.admin && user.value.role !== 'admin') ||
      (to.meta.write && user.value.role === 'reader'))
  )
    return '/overview'
})
router.afterEach((to) => {
  document.title = String(to.meta.title) + ' · Mendhaev WMS'
})
