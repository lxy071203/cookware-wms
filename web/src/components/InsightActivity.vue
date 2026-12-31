<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import Chart from './Chart.vue'
import { can } from '@/api'
import { dark, fmt } from '@/model'
import { type movements, type productMix, percent, signed } from '@/insights'

const props = defineProps<{
  activity: ReturnType<typeof movements>
  products: ReturnType<typeof productMix>
}>()
const router = useRouter()
const ranking = computed(() =>
  props.products
    .filter((p) => p.consumed)
    .sort((a, b) => b.consumed - a.consumed || a.code.localeCompare(b.code))
)
const period = computed(() => ({ from: props.activity.from, to: props.activity.to }))
const series = computed(() => {
  const text = dark.value ? '#a6b4cc' : '#718198'
  const target = can('ledger') ? 'pointer' : 'default'
  return {
    color: ['#386ef2', '#18b59e', '#e19226'],
    animationDuration: 350,
    tooltip: { trigger: 'axis', confine: true },
    legend: { top: 0, left: 0, itemGap: 14, itemWidth: 14, itemHeight: 8, textStyle: { color: text } },
    grid: { left: 10, right: 12, top: 42, bottom: 10, containLabel: true },
    xAxis: {
      type: 'category',
      data: props.activity.days.map((d) => d.date.slice(5).replace('-', '/')),
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: { color: text }
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      splitNumber: 4,
      axisLabel: { color: text },
      splitLine: { lineStyle: { type: 'dashed', color: dark.value ? '#344055' : '#e8edf5' } }
    },
    series: [
      {
        name: '有效转入',
        type: 'bar',
        cursor: target,
        barMaxWidth: 24,
        data: props.activity.days.map((d) => d.incoming)
      },
      {
        name: '有效领用',
        type: 'bar',
        cursor: target,
        barMaxWidth: 24,
        data: props.activity.days.map((d) => d.outgoing)
      },
      {
        name: '库存净变化',
        type: 'line',
        cursor: target,
        symbol: 'circle',
        symbolSize: 6,
        data: props.activity.days.map((d) => d.actual)
      }
    ]
  }
})
function openDay(i: number, j: number) {
  const day = props.activity.days[i]
  if (!can('ledger') || !day) return
  const filters = j === 2 ? {} : { kind: j === 1 ? 'CK' : 'RK', valid: '1' }
  router.push({ path: '/transactions', query: { date: day.date, ...filters } })
}
</script>
<template>
  <div class="operations">
    <section class="art-card panel">
      <header class="panel-title">
        <h2>近 {{ activity.length }} 天收发与库存净变化</h2>
        <RouterLink
          v-if="can('reports')"
          :to="{ path: '/reports', query: { tab: 'changes', ...period } }"
          class="link"
          >收发存报表<WIcon name="arrow-right-s-line" :size="16"
        /></RouterLink>
      </header>
      <div class="totals">
        <div>
          <span class="muted">有效转入</span><b>{{ fmt(activity.incoming) }}</b>
        </div>
        <div>
          <span class="muted">有效领用</span><b>{{ fmt(activity.outgoing) }}</b>
        </div>
        <div>
          <span class="muted">收发净量</span><b>{{ signed(activity.net) }}</b>
        </div>
        <div>
          <span class="muted">库存净变化</span><b>{{ signed(activity.actual) }}</b>
        </div>
      </div>
      <div v-if="activity.posted" class="history">
        <Chart :option="series" label="每日有效转入、有效领用及库存净变化" @select="openDay" />
      </div>
      <el-empty v-else description="本期没有已过账单据" :image-size="76" />
      <p class="muted">
        {{ activity.from }} 至
        {{
          activity.to
        }}，按件计。收发净量为有效转入减有效领用，剔除已红冲原单。库存净变化按实际过账日统计全部流水，含盘点与红冲。
      </p>
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <h2>领用排行</h2>
        <span class="muted">近 {{ activity.length }} 天 · 按有效领用量</span>
      </header>
      <div v-if="ranking.length" class="ranking">
        <RouterLink
          v-for="(p, index) in ranking"
          :key="p.code"
          class="rank"
          :to="
            can('ledger')
              ? { path: '/transactions', query: { ...period, product: p.code, kind: 'CK', valid: '1' } }
              : { path: '/inventory', query: { product: p.code } }
          "
        >
          <span class="index">{{ index + 1 }}</span>
          <div>
            <div class="title">
              <span>{{ p.name }}</span><b>{{ fmt(p.consumed) }} 件</b>
            </div>
            <el-progress
              :percentage="percent(p.consumed, activity.outgoing)"
              :stroke-width="6"
              :show-text="false"
            />
          </div>
          <span class="muted">{{ percent(p.consumed, activity.outgoing) }}%</span>
        </RouterLink>
      </div>
      <el-empty v-else description="本期没有有效领用" :image-size="76" />
    </section>
  </div>
</template>
<style scoped>
.operations,
.totals,
.rank {
  display: grid;
  gap: var(--gap);
}
.operations {
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
}
.totals {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.totals b {
  display: block;
  font-size: 20px;
  font-weight: 600;
}
.history {
  height: 218px;
  min-width: 0;
  margin: 14px 0;
}
.ranking {
  max-height: 352px;
  overflow: auto;
  padding-right: 6px;
}
.rank {
  grid-template-columns: 24px minmax(0, 1fr) 52px;
  gap: 10px;
  align-items: center;
  padding: 7px 0;
  color: var(--art-gray-800);
}
.rank:hover .title {
  color: var(--el-color-primary);
}
.index {
  background: var(--art-gray-100);
  border-radius: 6px;
  text-align: center;
  color: var(--art-gray-600);
  font-size: 13px;
  padding-block: 2px;
}
.rank .muted {
  text-align: right;
}
.title {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  margin-bottom: 6px;
}
.title b {
  font-weight: 600;
  white-space: nowrap;
}
@media (max-width: 1040px) {
  .operations {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 580px) {
  .totals {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
}
</style>
