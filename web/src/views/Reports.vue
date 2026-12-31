<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { can } from '@/api'
import { fmt, inventoryLink, overview, useList } from '@/model'
import { periodColumns, periodReport, recentDates, type Metric } from '@/insights'

const route = useRoute()
const router = useRouter()
const { rows: metrics, loading, error, reload } = useList<Metric>('/metrics')
watch(
  () => overview.value.generatedAt,
  () => reload()
)
const tab = computed({
  get: () => (['stacks', 'changes'].includes(String(route.query.tab)) ? String(route.query.tab) : 'products'),
  set: (tab: string) => {
    router.replace({ query: { ...route.query, tab } })
  }
})
const valid = (s: unknown): s is string =>
  typeof s === 'string' &&
  /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s
const dates = computed<string[] | null>({
  get() {
    const { from, to } = route.query
    return valid(from) && valid(to) && from <= to ? [from, to] : null
  },
  set(range) {
    router.replace({ query: { tab: tab.value, from: range?.[0], to: range?.[1] } })
  }
})
const from = computed(() => dates.value?.[0] || '')
const to = computed(() => dates.value?.[1] || '')
const params = computed(() => (from.value && to.value ? { from: from.value, to: to.value } : {}))
const periodUrl = computed(
  () => '/api/exports/period.csv' + (from.value && to.value ? '?from=' + from.value + '&to=' + to.value : '')
)
const report = computed(() => periodReport(overview.value.products, metrics.value, from.value, to.value))
const periodTable = computed(() => [...report.value.rows, { code: '合计', name: '', ...report.value.total }])
function last(days: number) {
  const list = recentDates(overview.value.generatedAt, days)
  dates.value = list.length ? [list[0], list[list.length - 1]] : null
}
</script>

<template>
  <section class="art-card panel">
    <header class="panel-title">
      <h2>库存报表</h2>
      <div v-if="can('export')" class="row">
        <a v-if="can('ledger')" class="link" href="/api/exports/warehouse" download
          ><WIcon name="file-code-line" />综合看板 JSON</a
        >
        <el-dropdown trigger="click">
          <el-button type="primary"
            ><WIcon name="download-2-line" :size="16" /><span>导出 CSV</span></el-button
          >
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item><a href="/api/exports/products.csv" download>库存汇总</a></el-dropdown-item>
              <el-dropdown-item><a href="/api/exports/stacks.csv" download>堆垛明细</a></el-dropdown-item>
              <el-dropdown-item v-if="can('ledger')"
                ><a href="/api/exports/transactions.csv" download>库存流水</a></el-dropdown-item
              >
              <el-dropdown-item
                ><a :href="periodUrl" download
                  >收发存{{ from ? '（所选期间）' : '（全部期间）' }}</a
                ></el-dropdown-item
              >
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>
    <el-tabs v-model="tab">
      <el-tab-pane label="库存汇总" name="products" />
      <el-tab-pane label="堆垛明细" name="stacks" />
      <el-tab-pane label="收发存" name="changes" />
    </el-tabs>
    <template v-if="tab === 'changes'">
      <div class="row period">
        <el-date-picker
          type="daterange"
          v-model="dates"
          value-format="YYYY-MM-DD"
          range-separator="至"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="max-width: 330px; min-width: 0"
          aria-label="收发存统计期间"
        />
        <el-button @click="last(7)">近 7 天</el-button>
        <el-button @click="last(14)">近 14 天</el-button>
        <el-button @click="dates = null">全部期间</el-button>
        <a v-if="can('export')" :href="periodUrl" class="link export-period" download>
          <WIcon name="download-2-line" :size="16" />导出当前收发存
        </a>
      </div>
      <el-alert v-if="error" type="error" :closable="false" show-icon>
        <template #title>
          {{ error }} <el-button type="primary" link @click="reload">重试</el-button>
        </template>
      </el-alert>
      <template v-else>
        <p class="muted period">
          {{ from ? from + ' 至 ' + to + '，含首尾两天' : '全部期间' }}。期末 = 期初 + 生产转入 − 包装领用 +
          调整。按过账日期统计，盘点及红冲计入调整，原单保留在原过账日。
        </p>
        <el-table v-loading="loading && !metrics.length" :data="periodTable" class="period-table">
          <el-table-column label="半成品编码" min-width="145">
            <template #default="{ row }">
              <RouterLink
                v-if="can('ledger') && row.code !== '合计'"
                :to="{ path: '/transactions', query: { ...params, product: row.code } }"
              >
                {{ row.code }}
              </RouterLink>
              <span v-else>{{ row.code }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="name" label="名称" min-width="125" />
          <el-table-column
            v-for="(label, k) in periodColumns"
            :key="k"
            :prop="k"
            :label="label"
            min-width="96"
            align="right"
          >
            <template #default="{ row }">{{ fmt(row[k]) }}</template>
          </el-table-column>
        </el-table>
      </template>
    </template>
    <el-table v-else-if="tab === 'products'" :data="overview.products">
      <el-table-column prop="code" label="半成品编码" min-width="150" />
      <el-table-column prop="name" label="名称" min-width="130" />
      <el-table-column prop="form" label="形态" min-width="85" />
      <el-table-column prop="spec" label="规格" min-width="85" />
      <el-table-column prop="qty" label="库存量" align="right" min-width="96" />
      <el-table-column prop="safetyStock" label="安全库存" align="right" min-width="105" />
      <el-table-column label="缺口" min-width="85" align="right">
        <template #default="{ row }">
          <span :class="{ shortage: row.active && row.qty < row.safetyStock }">
            {{ row.active ? Math.max(0, row.safetyStock - row.qty) : '已停用' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column v-if="can('stockRead')" label="操作" fixed="right" width="110">
        <template #default="{ row }">
          <RouterLink :to="{ path: '/inventory', query: { product: row.code } }">堆垛明细</RouterLink>
        </template>
      </el-table-column>
    </el-table>
    <el-table v-else :data="overview.stacks">
      <el-table-column label="堆垛号" min-width="112">
        <template #default="{ row }">
          <RouterLink v-if="can('stockRead')" :to="inventoryLink(row)">{{ row.stack }}</RouterLink>
          <span v-else>{{ row.stack }}</span>
        </template>
      </el-table-column>
      <el-table-column
        v-for="(label, key) in {
          location: '位置',
          name: '半成品',
          batch: '批次',
          status: '状态',
          layers: '层数',
          piecesPerLayer: '每层件数',
          qty: '余量',
          age: '库龄（天）'
        }"
        :key="key"
        :label="label"
        :prop="key"
        :min-width="key === 'batch' ? 172 : key === 'location' ? 136 : 112"
      />
    </el-table>
    <p class="muted note">
      库存与收发量均按件计。库存快照生成于 {{ overview.generatedAt }}。<template v-if="can('export')"
        >导出时重新读取数据，日期筛选仅适用于收发存。</template
      >
    </p>
  </section>
</template>
<style scoped>
.shortage {
  color: var(--el-color-danger);
}
.note {
  margin-top: 18px;
}
.period {
  margin-bottom: 16px;
}
.export-period {
  margin-left: auto;
}
.period-table :deep(.el-table__body tr:last-child .el-table__cell) {
  background: var(--el-color-primary-light-9);
  color: var(--el-text-color-primary);
  font-weight: 600;
}
</style>
