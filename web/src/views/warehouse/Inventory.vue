<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { api, can, type Stack } from '@/api'
import StackDrawer from './StackDrawer.vue'
import { canWrite, itemKey, numberText, statusColor, statuses, textOf, useData } from './warehouse'

const router = useRouter()
const route = useRoute()
const { data, loading, loadError, reload } = useData<Stack[]>([], () => api<Stack[]>('/stacks'))
const stacks = computed(() => data.value.filter((row) => row.qty > 0))
const products = computed(() => [...new Map(stacks.value.map((r) => [r.product, r.name])).entries()])
const areas = computed(() => [...new Set(stacks.value.map((r) => r.area))].sort())
const alerts = computed(() => [...new Set(stacks.value.flatMap((r) => r.alerts))])
const ageGroups = [
  { value: '0-2', label: '0 至 2 天', min: 0, max: 2 },
  { value: '3-6', label: '3 至 6 天', min: 3, max: 6 },
  { value: '7-13', label: '7 至 13 天', min: 7, max: 13 },
  { value: '14+', label: '14 天及以上', min: 14, max: Infinity }
]

const smallScreen = window.matchMedia('(max-width: 760px)')
const mobile = ref(smallScreen.matches)
const onResize = () => {
  mobile.value = smallScreen.matches
}
smallScreen.addEventListener('change', onResize)
onUnmounted(() => smallScreen.removeEventListener('change', onResize))

const fields = ['q', 'area', 'product', 'status', 'alert', 'age', 'location', 'batch'] as const
const filters = reactive<Record<(typeof fields)[number], string>>({
  q: '',
  area: '',
  product: '',
  status: '',
  alert: '',
  age: '',
  location: '',
  batch: ''
})
const page = ref(1)
const pageSize = ref(10)
type SortField = 'age' | 'inboundAt' | 'location' | 'qty'
type SortDirection = 'ascending' | 'descending' | null
const sort = reactive<{ prop: SortField; order: SortDirection }>({ prop: 'location', order: 'ascending' })
const sortKeys: SortField[] = ['age', 'inboundAt', 'location', 'qty']
const changes = ref(false)

watch(
  () => route.query,
  (query) => {
    if (route.path !== '/inventory') return
    fields.forEach((key) => {
      filters[key] = textOf(query[key])
    })
    const p = Number(query.page)
    page.value = Number.isInteger(p) && p > 0 ? p : 1
    const size = Number(query.size)
    pageSize.value = [10, 20, 50].includes(size) ? size : 10
    const prop = textOf(query.sort) as SortField
    sort.prop = sortKeys.includes(prop) ? prop : 'location'
    sort.order = query.desc === '1' ? 'descending' : query.desc === '0' ? null : 'ascending'
    changes.value = false
  },
  { immediate: true }
)

function saveQuery(nextPage = 1, detail?: Stack) {
  const query: LocationQueryRaw = {}
  fields.forEach((key) => {
    if (textOf(filters[key])) query[key] = textOf(filters[key])
  })
  if (nextPage > 1) query.page = nextPage
  if (pageSize.value !== 10) query.size = pageSize.value
  if (sort.prop !== 'location') query.sort = sort.prop
  if (sort.order === 'descending') query.desc = '1'
  if (!sort.order) query.desc = '0'
  if (detail) {
    query.stack = detail.stack
    query.item = detail.batch
  }
  page.value = nextPage
  changes.value = false
  router.replace({ path: '/inventory', query })
}
function clearRefinement(field: 'location' | 'batch') {
  filters[field] = ''
  saveQuery()
}
function resizePage(size: number) {
  pageSize.value = size
  saveQuery()
}
function reset(batch = '') {
  fields.forEach((key) => {
    filters[key] = ''
  })
  filters.batch = batch
  saveQuery()
}
function changeSort({ prop, order }: { prop: SortField; order: SortDirection }) {
  sort.prop = sortKeys.includes(prop) ? prop : 'location'
  sort.order = order
  saveQuery()
}
const keyword = computed(() => textOf(filters.q).toLowerCase())
const ageGroup = computed(() => ageGroups.find((g) => g.value === filters.age))
const matched = computed(() => {
  const rows = stacks.value.filter((row) => {
    if (filters.area && row.area !== filters.area) return false
    if (filters.product && row.product !== filters.product) return false
    if (filters.batch && row.batch !== filters.batch) return false
    if (filters.location && row.location !== filters.location) return false
    if (filters.status && (filters.status === '部分拆垛' ? !row.partial : row.status !== filters.status))
      return false
    if (filters.alert && !row.alerts.includes(filters.alert)) return false
    if (ageGroup.value && (row.age < ageGroup.value.min || row.age > ageGroup.value.max)) return false
    if (
      keyword.value &&
      ![row.location, row.stack, row.batch, row.product, row.name, row.label].some((value) =>
        value?.toLowerCase().includes(keyword.value)
      )
    )
      return false
    return true
  })
  if (!sort.order) return rows
  const sign = sort.order === 'descending' ? -1 : 1
  return rows.sort((a, b) => {
    const left = a[sort.prop],
      right = b[sort.prop]
    return (
      sign *
      (typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), 'zh-CN', { numeric: true }))
    )
  })
})
const current = computed(() =>
  Math.min(changes.value ? 1 : page.value, Math.max(1, Math.ceil(matched.value.length / pageSize.value)))
)
const paged = computed(() =>
  matched.value.slice((current.value - 1) * pageSize.value, current.value * pageSize.value)
)
const stackCount = computed(() => new Set(matched.value.map((row) => row.stack)).size)
const totalQty = computed(() => matched.value.reduce((n, row) => n + row.qty, 0))
const detailNumber = computed(() => textOf(route.query.stack))
const detail = computed(() => {
  const batch = textOf(route.query.item)
  return stacks.value.find((row) => row.stack === detailNumber.value && (!batch || row.batch === batch))
})
const siblings = computed(() => stacks.value.filter((row) => row.stack === detailNumber.value))
function open(row: Stack) {
  saveQuery(current.value, row)
}
function close() {
  if (route.path === '/inventory') saveQuery(current.value)
}
function launch(path: string, row: Stack) {
  router.push({ path, query: { stack: row.stack, batch: row.batch } })
}
function warnings(row: Stack) {
  return row.alerts.filter((a) => a !== row.status && a !== '部分拆垛')
}
</script>

<template>
  <div class="wh-page">
    <form class="art-card wh-card search-card" role="search" @submit.prevent="saveQuery()">
      <div class="filters">
        <el-input
          v-model="filters.q"
          class="keyword"
          placeholder="搜索堆垛号、批次、托盘位或名称"
          aria-label="搜索堆垛号、批次、托盘位或名称"
          clearable
          @input="changes = true"
          @change="saveQuery()"
          @clear="saveQuery()"
        >
          <template #prefix><WIcon name="search-line" :size="16" /></template>
        </el-input>
        <el-select
          v-model="filters.area"
          aria-label="区域"
          placeholder="全部区域"
          clearable
          @change="saveQuery()"
        >
          <el-option v-for="area in areas" :key="area" :label="area + ' 区'" :value="area" />
        </el-select>
        <el-select
          v-model="filters.product"
          aria-label="半成品"
          placeholder="全部半成品"
          clearable
          filterable
          @change="saveQuery()"
        >
          <el-option v-for="[code, name] in products" :key="code" :label="name" :value="code" />
        </el-select>
        <el-select
          v-model="filters.status"
          aria-label="状态"
          placeholder="全部状态"
          clearable
          @change="saveQuery()"
        >
          <el-option v-for="value in statuses" :key="value" :label="value" :value="value" />
          <el-option label="部分拆垛" value="部分拆垛" />
        </el-select>
        <el-select
          v-model="filters.alert"
          aria-label="预警"
          placeholder="全部预警"
          clearable
          @change="saveQuery()"
        >
          <el-option v-for="value in alerts" :key="value" :label="value" :value="value" />
        </el-select>
        <el-select
          v-model="filters.age"
          aria-label="库龄"
          placeholder="全部库龄"
          clearable
          @change="saveQuery()"
        >
          <el-option v-for="g in ageGroups" :key="g.value" :label="g.label" :value="g.value" />
        </el-select>
        <div class="wh-actions">
          <el-button type="primary" native-type="submit">查询</el-button>
          <el-button @click="reset()">重置</el-button>
        </div>
      </div>
      <div v-if="filters.location || filters.batch" class="wh-actions refinements">
        <el-tag v-if="filters.location" closable @close="clearRefinement('location')">
          托盘位 {{ filters.location }}
        </el-tag>
        <el-tag v-if="filters.batch" closable @close="clearRefinement('batch')">
          批次 {{ filters.batch }}
        </el-tag>
      </div>
    </form>

    <section class="art-card wh-card inventory-table">
      <header class="wh-head">
        <div class="wh-actions">
          <h2 class="wh-title">堆垛台账</h2>
          <span class="wh-dim wh-number" aria-live="polite"
            >{{ stackCount }} 垛 · {{ numberText(totalQty) }} 件</span
          >
        </div>
        <div class="wh-actions">
          <el-button v-if="can('inbound')" type="primary" @click="router.push('/inbound')">
            <span class="wh-btn-icon"><WIcon name="add-line" :size="16" /></span>生产转入
          </el-button>
          <el-button @click="router.push('/map')">
            <span class="wh-btn-icon"><WIcon name="map-2-line" :size="16" /></span>库区平面图
          </el-button>
          <el-tooltip content="刷新台账" placement="top">
            <el-button class="wh-icon-btn" aria-label="刷新台账" :loading="loading" @click="reload">
              <WIcon v-if="!loading" name="refresh-line" :size="16" />
            </el-button>
          </el-tooltip>
        </div>
      </header>
      <el-alert v-if="loadError" class="wh-block" type="error" show-icon :closable="false">
        <template #title>
          {{ loadError }} <el-button type="primary" link @click="reload">重试</el-button>
        </template>
      </el-alert>
      <el-alert
        v-else-if="detailNumber && !detail && !loading"
        class="wh-block"
        type="warning"
        show-icon
        @close="close"
      >
        <template #title>
          未找到在库堆垛 {{ detailNumber }}。
          <el-button
            v-if="can('ledger')"
            type="primary"
            link
            @click="router.push({ path: '/transactions', query: { stack: detailNumber } })"
          >
            查询历史流水
          </el-button>
        </template>
      </el-alert>
      <el-table
        v-if="!mobile"
        :max-height="'max(268px, calc(100dvh - var(--ledger-reserve, 365px)))'"
        v-loading="loading"
        :data="paged"
        :row-key="itemKey"
        :default-sort="{ prop: sort.prop, order: sort.order || undefined }"
        empty-text="暂无符合条件的堆垛"
        @sort-change="changeSort"
      >
        <el-table-column label="托盘位 / 堆垛号" prop="location" min-width="148" sortable="custom">
          <template #default="{ row }">
            <div class="wh-lines">
              <el-button class="wh-table-link" type="primary" link @click="open(row)">{{
                row.location
              }}</el-button>
              <span class="wh-dim">{{ row.stack }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="半成品" min-width="155">
          <template #default="{ row }">
            <div class="wh-lines">
              <span class="wh-bold">{{ row.name }} · {{ row.form }}</span>
              <span class="wh-dim">{{ row.product }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="批次 / 转入日期" prop="inboundAt" min-width="163" sortable="custom">
          <template #default="{ row }">
            <div class="wh-lines">
              <span>{{ row.batch }}</span>
              <span class="wh-dim">{{ row.inboundAt.slice(0, 10) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="现存量" prop="qty" min-width="130" align="right" sortable="custom">
          <template #default="{ row }">
            <div class="wh-lines">
              <span class="wh-bold wh-number">{{ numberText(row.qty) }} {{ row.unit }}</span>
              <span class="wh-dim"
                >{{ row.layers }} 层 ·
                {{ row.topQty ? '顶层 ' + row.topQty + ' 件' : '每层 ' + row.piecesPerLayer + ' 件' }}</span
              >
            </div>
          </template>
        </el-table-column>
        <el-table-column label="库龄" prop="age" min-width="92" sortable="custom" align="center">
          <template #default="{ row }">
            <span class="wh-number" :class="{ 'wh-error': row.alerts.includes('积压') }"
              >{{ row.age }} 天</span
            >
          </template>
        </el-table-column>
        <el-table-column label="状态 / 预警" min-width="146">
          <template #default="{ row }">
            <div class="wh-actions">
              <el-tag :type="statusColor(row.status)" size="small">{{ row.status }}</el-tag>
              <el-tag v-if="row.partial" type="primary" size="small">部分拆垛</el-tag>
              <el-tooltip v-if="warnings(row).length" :content="warnings(row).join('、')" placement="top">
                <el-tag type="warning" size="small">
                  {{ warnings(row)[0]
                  }}{{ warnings(row).length > 1 ? ' +' + (warnings(row).length - 1) : '' }}
                </el-tag>
              </el-tooltip>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" fixed="right" :width="canWrite ? 119 : 75">
          <template #default="{ row }">
            <div class="wh-actions">
              <el-button type="primary" link @click="open(row)">详情</el-button>
              <el-button
                v-if="can('outbound') && row.status === '待包装'"
                type="primary"
                link
                @click="launch('/outbound', row)"
                >领用</el-button
              >
              <el-button v-else-if="can('stocktake')" type="primary" link @click="launch('/stocktake', row)"
                >盘点</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>
      <div v-else v-loading="loading">
        <article v-for="row in paged" :key="itemKey(row)" class="mobile-row">
          <div class="wh-head">
            <span class="wh-bold">{{ row.name }} · {{ row.form }}</span>
            <span class="wh-number">{{ numberText(row.qty) }} {{ row.unit }}</span>
          </div>
          <div class="wh-lines">
            <span>{{ row.location }} · {{ row.stack }}</span>
            <span class="wh-dim">{{ row.batch }} · {{ row.age }} 天 · {{ row.layers }} 层</span>
          </div>
          <div class="mobile-foot">
            <div class="wh-actions">
              <el-tag size="small" :type="statusColor(row.status)">{{ row.status }}</el-tag>
              <el-tag v-if="row.partial" type="primary" size="small">部分拆垛</el-tag>
              <el-tag v-for="alert in warnings(row)" :key="alert" type="warning" size="small">{{
                alert
              }}</el-tag>
            </div>
            <el-button type="primary" link @click="open(row)">详情</el-button>
          </div>
        </article>
        <el-empty v-if="!paged.length && !loading" description="暂无符合条件的堆垛" :image-size="75" />
      </div>
      <footer v-if="matched.length" class="pages">
        <span class="wh-dim">共 {{ matched.length }} 条明细</span>
        <el-pagination
          :current-page="current"
          :page-size="pageSize"
          :page-sizes="[10, 20, 50]"
          :pager-count="5"
          :layout="mobile ? 'prev, pager, next' : 'sizes, prev, pager, next'"
          :size="mobile ? 'small' : 'default'"
          :total="matched.length"
          background
          @update:page-size="resizePage"
          @update:current-page="saveQuery($event)"
        />
      </footer>
    </section>
    <StackDrawer
      v-if="detail"
      :row="detail"
      :siblings="siblings"
      @close="close"
      @show="open"
      @batch="reset"
      @changed="reload"
    />
  </div>
</template>

<style scoped>
.filters {
  display: grid;
  grid-template-columns:
    minmax(236px, 2fr) minmax(105px, 1fr) minmax(130px, 1.2fr)
    repeat(3, minmax(106px, 1fr)) auto;
  gap: 12px;
}
.refinements {
  margin-top: 12px;
}
.pages,
.mobile-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}
.pages {
  margin-top: 18px;
}
.inventory-table {
  --ledger-reserve: 395px;
}
@media (min-width: 1240px) and (max-height: 925px) {
  .inventory-table {
    --ledger-reserve: 319px;
  }
  .pages {
    margin-top: 12px;
  }
}
.mobile-row {
  padding: 14px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}
@media (min-width: 1081px) and (max-height: 700px) {
  .inventory-table {
    --ledger-reserve: 265px;
  }
  .pages {
    margin-top: 10px;
  }
}
@media (min-width: 1081px) and (max-width: 1239px) and (max-height: 700px) {
  .inventory-table {
    --ledger-reserve: 309px;
  }
}
.mobile-row .wh-head {
  margin-bottom: 6px;
}
.mobile-foot {
  margin-top: 8px;
}
@media (max-width: 1239px) {
  .filters {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .keyword {
    grid-column: span 2;
  }
}
@media (max-width: 920px) {
  .filters {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .filters .wh-actions {
    grid-column: span 2;
  }
}
@media (max-width: 680px) {
  .filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .filters .wh-actions {
    grid-column: span 1;
  }
  .filters .wh-actions .el-button {
    padding-inline: 9px;
  }
  .pages {
    justify-content: center;
  }
}
</style>
