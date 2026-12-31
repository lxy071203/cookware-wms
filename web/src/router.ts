import { createRouter, createWebHistory } from 'vue-router'
import { can, user, workflowAllowed } from './api'

export const pages = [
  {
    path: '/overview',
    title: '库区看板',
    group: '工作台',
    icon: 'dashboard-line',
    access: 'stockRead',
    component: () => import('./views/Overview.vue')
  },
  {
    path: '/map',
    title: '库区地图',
    group: '工作台',
    icon: 'map-2-line',
    access: 'stockRead',
    component: () => import('./views/WarehouseMap.vue')
  },
  {
    path: '/insights',
    title: '智能分析',
    group: '工作台',
    icon: 'line-chart-line',
    access: 'stockRead',
    component: () => import('./views/MendhaevInsights.vue')
  },
  {
    path: '/apply',
    title: '车间申请',
    group: '协同办公',
    icon: 'file-add-line',
    access: 'apply',
    component: () => import('./views/MendhaevRequest.vue')
  },
  {
    path: '/workflows',
    title: '审批中心',
    group: '协同办公',
    icon: 'todo-line',
    access: 'review',
    component: () => import('./views/MendhaevWorkflow.vue')
  },
  {
    path: '/mine',
    title: '我的申请',
    group: '协同办公',
    icon: 'file-user-line',
    access: 'work',
    component: () => import('./views/MendhaevWorkflow.vue')
  },
  {
    path: '/messages',
    title: '消息通知',
    group: '协同办公',
    icon: 'message-3-line',
    access: 'work',
    component: () => import('./views/MendhaevWorkflow.vue')
  },
  {
    path: '/inventory',
    title: '堆垛台账',
    group: '库存查询',
    icon: 'stack-line',
    access: 'stockRead',
    component: () => import('./views/warehouse/Inventory.vue')
  },
  {
    path: '/transactions',
    title: '库存流水',
    group: '库存查询',
    icon: 'file-list-3-line',
    access: 'ledger',
    component: () => import('./views/Transactions.vue')
  },
  {
    path: '/warnings',
    title: '预警中心',
    group: '库存查询',
    icon: 'alarm-warning-line',
    access: 'stockRead',
    component: () => import('./views/Warnings.vue')
  },
  {
    path: '/inbound',
    title: '生产转入',
    group: '仓储作业',
    icon: 'inbox-archive-line',
    access: 'inbound',
    component: () => import('./views/warehouse/Inbound.vue')
  },
  {
    path: '/outbound',
    title: '包装领用',
    group: '仓储作业',
    icon: 'inbox-unarchive-line',
    access: 'outbound',
    component: () => import('./views/warehouse/Outbound.vue')
  },
  {
    path: '/stocktake',
    title: '库存盘点',
    group: '仓储作业',
    icon: 'survey-line',
    access: 'stocktake',
    component: () => import('./views/warehouse/Stocktake.vue')
  },
  {
    path: '/quality',
    title: '质量检验',
    group: '仓储作业',
    icon: 'shield-check-line',
    access: 'quality',
    component: () => import('./views/MendhaevQuality.vue')
  },
  {
    path: '/reports',
    title: '库存报表',
    group: '库存查询',
    icon: 'bar-chart-box-line',
    access: 'reports',
    component: () => import('./views/Reports.vue')
  },
  {
    path: '/products',
    title: '半成品资料',
    group: '基础资料',
    icon: 'box-3-line',
    access: 'stockRead',
    component: () => import('./views/Catalog.vue')
  },
  {
    path: '/locations',
    title: '托盘位管理',
    group: '基础资料',
    icon: 'layout-grid-line',
    access: 'stockRead',
    component: () => import('./views/Catalog.vue')
  },
  {
    path: '/users',
    title: '用户管理',
    group: '系统管理',
    icon: 'group-line',
    access: 'admin',
    component: () => import('./views/Users.vue')
  },
  {
    path: '/roles',
    title: '角色权限',
    group: '系统管理',
    icon: 'user-settings-line',
    access: 'admin',
    component: () => import('./views/MendhaevRoles.vue')
  },
  {
    path: '/logs',
    title: '操作日志',
    group: '系统管理',
    icon: 'history-line',
    access: 'admin',
    component: () => import('./views/Logs.vue')
  }
]
export function allowed(access: string) {
  if (!user.value) return false
  if (access === 'admin') return user.value.role === 'admin'
  if (access === 'apply') return can('applyInbound') || can('applyOutbound')
  if (access === 'review') return ['inbound', 'outbound', 'review', 'workflowRead'].some(can)
  if (access === 'work') return workflowAllowed()
  return can(access)
}
export function home() {
  if (user.value?.role === 'quality' && can('quality')) return '/quality'
  if (can('stockRead')) return '/overview'
  if (allowed('apply')) return '/apply'
  return '/workflows'
}
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: () => import('./views/Login.vue'), meta: { title: '登录' } },
    {
      path: '/label',
      component: () => import('./views/Label.vue'),
      meta: { title: '标签打印', access: 'stockRead' }
    },
    ...pages.map(({ path, title, group, icon, component, access }) => ({
      path,
      component,
      meta: { title, group, icon, access }
    })),
    { path: '/:pathMatch(.*)*', redirect: () => (user.value ? home() : '/overview') }
  ],
  scrollBehavior(to, from, saved) {
    if (to.path !== from.path) return saved || { top: 0 }
  }
})
export function safeDestination(value: unknown) {
  const path = typeof value === 'string' ? value.split('?')[0] : ''
  const access = path === '/label' ? 'stockRead' : pages.find((p) => p.path === path)?.access
  return typeof value === 'string' && access && allowed(access) ? value : home()
}
router.beforeEach((to) => {
  if (!user.value && to.path !== '/login')
    return { path: '/login', query: to.path === '/overview' ? {} : { next: to.fullPath } }
  if (user.value && (to.path === '/login' || !allowed(String(to.meta.access)))) return home()
})
router.afterEach((to) => {
  document.title = String(to.meta.title) + ' · Mendhaev WMS'
})
