<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { can } from '@/api'
import { health, movements, warningImpacts, type Metric } from '@/insights'
import { overview as data, fmt, areaInfo, dark, useList } from '@/model'
import Chart from '@/components/Chart.vue'
const router = useRouter()
const { rows: tx, reload, error } = useList<Metric>('/metrics')
const score = computed(() => health(data.value))
watch(
  () => data.value.generatedAt,
  () => reload()
)
const areas = computed(() => areaInfo(data.value))
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const total = computed(() => sum(data.value.stacks.map((s) => s.qty)))
const count = computed(() => sum(areas.value.map((a) => a.occupied)))
const capacity = computed(() => sum(areas.value.map((a) => a.total)))
const ageBands = [
  { key: '0-2', name: '0–2 天', min: 0, max: 2, color: '#386ef2' },
  { key: '3-6', name: '3–6 天', min: 3, max: 6, color: '#20b7a4' },
  { key: '7-13', name: '7–13 天', min: 7, max: 13, color: '#f2ab43' },
  { key: '14+', name: '14 天及以上', min: 14, max: Infinity, color: '#f06b65' }
]
const age = computed(() =>
  ageBands.map((b) => ({
    ...b,
    value: sum(data.value.stacks.filter((r) => r.age >= b.min && r.age <= b.max).map((s) => s.qty))
  }))
)
const donut = computed(() => ({
  animationDuration: 500,
  tooltip: { trigger: 'item', formatter: '{b}<br/>{c} 件 · {d}%' },
  series: [
    {
      name: '库存量',
      type: 'pie',
      radius: ['69%', '90%'],
      center: ['50%', '50%'],
      padAngle: 2,
      avoidLabelOverlap: true,
      label: { show: false },
      emphasis: { scaleSize: 3 },
      itemStyle: { borderRadius: 4 },
      data: age.value.map((b) => ({ value: b.value, name: b.name, itemStyle: { color: b.color } }))
    }
  ]
}))
function showAge(index: number) {
  router.push({ path: '/inventory', query: { age: ageBands[index].key } })
}
const cards = computed(() => {
  const s = data.value.stacks,
    w = data.value.warnings
  const waiting = s.filter((i) => i.status === '待包装')
  const low = w.filter((i) => i.alert === '低库存').length
  const deficit = w.filter((i) => i.alert === '积压').length
  return [
    {
      name: '在库半成品',
      num: fmt(total.value),
      unit: '件',
      meta: new Set(s.map((r) => r.product)).size + ' 种半成品 · ' + count.value + ' 个堆垛',
      icon: 'archive-stack-line',
      color: '#346fee',
      path: '/inventory'
    },
    {
      name: '待包装数量',
      num: fmt(sum(waiting.map((r) => r.qty))),
      unit: '件',
      meta:
        '待检 ' +
        new Set(s.filter((i) => i.status === '待检').map((i) => i.stack)).size +
        ' 垛 · 暂停 ' +
        new Set(s.filter((i) => i.status === '暂停').map((i) => i.stack)).size +
        ' 垛',
      icon: 'box-3-line',
      color: '#0ba486',
      path: '/inventory?status=待包装'
    },
    {
      name: '托盘位占用率',
      num: capacity.value ? ((100 * count.value) / capacity.value).toFixed(1) : '0',
      unit: '%',
      meta: '已用 ' + count.value + ' 位 · 空闲 ' + (capacity.value - count.value) + ' 位',
      icon: 'layout-grid-line',
      color: '#795cdd',
      path: '/map'
    },
    {
      name: '当前预警',
      num: String(w.length),
      unit: '项',
      meta: score.value.safety
        ? '紧急 ' + score.value.safety + ' 垛 · 积压 ' + deficit + ' 垛'
        : '积压 ' + deficit + ' 垛 · 低库存 ' + low + ' 种',
      icon: 'alarm-warning-line',
      color: '#e58b2d',
      path: '/warnings'
    }
  ]
})
const span = ref(7)
const activity = computed(() => movements(tx.value, data.value.generatedAt, span.value))
const dates = computed(() => activity.value.days.map((d) => d.date))
const trend = computed(() => {
  const text = dark.value ? '#a6b4cc' : '#718198'
  return {
    color: ['#386ef2', '#18b59e'],
    animationDuration: 450,
    tooltip: { trigger: 'axis', confine: true },
    grid: { left: 38, right: 17, top: 35, bottom: 26 },
    legend: { top: 0, left: 0, itemGap: 18, itemWidth: 14, itemHeight: 8, textStyle: { color: text } },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: dates.value.map((d) => d.slice(5).replace('-', '/')),
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: { color: text, margin: 12 }
    },
    yAxis: {
      type: 'value',
      splitNumber: 4,
      minInterval: 1,
      axisLabel: { color: text },
      splitLine: { lineStyle: { type: 'dashed', color: dark.value ? '#344055' : '#e8edf5' } }
    },
    series: ['RK', 'CK'].map((kind, i) => ({
      name: i ? '包装领用' : '生产转入',
      type: 'line',
      smooth: 0.25,
      symbol: 'circle',
      symbolSize: 6,
      lineStyle: { width: 2.5 },
      areaStyle: { opacity: 0.055 },
      cursor: can('ledger') ? 'pointer' : 'default',
      data: activity.value.days.map((day) => (kind === 'RK' ? day.incoming : day.outgoing))
    }))
  }
})
function showDay(i: number, j: number) {
  if (can('ledger'))
    router.push({ path: '/transactions', query: { date: dates.value[i], kind: j ? 'CK' : 'RK', valid: '1' } })
}
const alerts = computed(() =>
  warningImpacts(data.value).map((item) => ({ name: item.alert, total: item.count }))
)
const stateByLocation = computed(() => {
  const index = new Map<string, string>()
  for (const s of data.value.stacks) {
    const state = s.alerts.some((a) => a === '占道' || a.startsWith('超'))
      ? 'danger'
      : s.status === '暂停'
        ? 'held'
        : s.status === '待检'
          ? 'check'
          : s.alerts.includes('积压')
            ? 'old'
            : s.partial
              ? 'partial'
              : 'used'
    if (!index.has(s.location) || state === 'danger' || state === 'old') index.set(s.location, state)
  }
  return index
})
</script>
<template>
  <div class="grid desktop-overview">
    <section class="stats" aria-label="库区概况">
      <RouterLink
        class="art-card stat"
        v-for="card of cards"
        :key="card.name"
        :to="card.path"
        :style="{ '--tone': card.color }"
      >
        <div class="stat-icon"><WIcon :name="card.icon" :size="23" /></div>
        <h2>{{ card.name }}</h2>
        <div class="value">
          {{ card.num }}<span>{{ card.unit }}</span>
        </div>
        <p class="muted" :class="{ emergency: card.path === '/warnings' && score.safety }">{{ card.meta }}</p>
      </RouterLink>
    </section>
    <div class="columns">
      <section class="art-card panel region-panel">
        <header class="panel-title">
          <h2>托盘位分布</h2>
          <RouterLink to="/map" class="link"
            >查看平面图<WIcon name="arrow-right-s-line" :size="16"
          /></RouterLink>
        </header>
        <div v-if="areas.length" class="mini">
          <section class="zone" v-for="a in areas" :key="a.area">
            <div>
              <button class="plain area" @click="router.push({ path: '/map', query: { area: a.area } })">
                {{ a.area }} 区</button
              ><span class="muted">已用 {{ a.occupied }} / {{ a.total }}</span>
            </div>
            <div class="mini-grid">
              <button
                v-for="l in a.positions"
                :key="l.code"
                class="plain cell"
                :class="!l.active ? 'held' : stateByLocation.get(l.code) || 'free'"
                :title="l.code + ' · ' + (l.stack || (l.active ? '空位' : '停用'))"
                :aria-label="l.code + ' ' + (l.stack || (l.active ? '空位' : '停用'))"
                @click="router.push({ path: '/map', query: { location: l.code } })"
              >
                {{ l.stack ? l.stack.replace('TP-', '') : l.active ? '空' : '停用' }}
              </button>
            </div>
          </section>
        </div>
        <el-empty v-else description="暂无托盘位" :image-size="76" />
        <div class="legend">
          <span
            v-for="[key, text] in [
              ['free', '空位'],
              ['used', '占用'],
              ['partial', '部分拆垛'],
              ['check', '待检'],
              ['held', '暂停'],
              ['old', '积压'],
              ['danger', '超限或占道']
            ]"
            :key="key"
            ><i :class="key"></i>{{ text }}</span
          >
        </div>
      </section>
      <section class="art-card panel age">
        <header class="panel-title">
          <h2>库龄分布</h2>
          <span class="muted">按在库件数</span>
        </header>
        <div v-if="total" class="distribution">
          <div class="donut">
            <Chart :option="donut" label="在库数量按库龄分布" @select="showAge" />
            <div class="center">
              <b>{{ fmt(total) }}</b><span class="muted">在库件数</span>
            </div>
          </div>
          <div class="distribution-info">
            <button v-for="(a, i) in age" :key="a.key" class="plain band" @click="showAge(i)">
              <i :style="{ background: a.color }"></i>{{ a.name }}<b>{{ fmt(a.value) }}</b>
            </button>
          </div>
        </div>
        <el-empty v-else description="暂无库存" :image-size="90" />
        <RouterLink class="aging-tip" to="/inventory?alert=积压"
          ><WIcon name="time-line" :size="16" />待包装满 7 天标为积压<WIcon
            name="arrow-right-s-line"
            :size="16"
        /></RouterLink>
      </section>
      <section class="art-card panel">
        <header class="panel-title">
          <h2>收发趋势 <small>件</small></h2>
          <el-segmented
            v-model="span"
            size="small"
            :options="[
              { label: '近 7 天', value: 7 },
              { label: '近 14 天', value: 14 }
            ]"
          />
        </header>
        <el-alert v-if="error" :title="error" type="error" />
        <div v-else class="trend">
          <Chart :option="trend" label="有效生产转入、包装领用件数趋势" @select="showDay" />
        </div>
      </section>
      <section class="art-card panel">
        <header class="panel-title">
          <h2>预警概览</h2>
          <RouterLink
            class="link insight-score"
            to="/insights"
            :title="'查看库存健康度及行动建议 · ' + score.grade"
          >
            <WIcon name="pulse-line" :size="16" />智能分析
            <strong>{{ score.score == null ? '暂无评分' : score.score + ' 分' }}</strong>
          </RouterLink>
          <RouterLink class="link" to="/warnings"
            >全部预警<WIcon name="arrow-right-s-line" :size="16"
          /></RouterLink>
        </header>
        <el-empty v-if="!alerts.length" description="暂无预警" :image-size="88" />
        <div v-else class="warnings" :class="{ 'many-warnings': alerts.length > 6 }">
          <button
            v-for="a in alerts"
            :key="a.name"
            class="plain warning"
            @click="router.push({ path: '/warnings', query: { alert: a.name } })"
          >
            <span
              :class="[
                'bullet',
                { red: ['占道', '标签缺失', '超层', '超高', '超重', '超容量'].includes(a.name) }
              ]"
            ></span
            >{{ a.name }} <b>{{ a.total }} 项</b><WIcon name="arrow-right-s-line" :size="15" />
          </button>
        </div>
      </section>
    </div>
    <div v-if="data.generatedAt" class="muted timestamp">
      数据更新于 {{ data.generatedAt }} · 每 30 秒刷新
    </div>
  </div>
</template>
<style scoped>
.stats,
.columns,
.mini,
.mini-grid {
  display: grid;
  gap: var(--gap);
}
.stats {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.emergency {
  color: var(--el-color-danger);
  font-weight: 600;
}
.insight-score {
  margin-right: auto;
  padding: 0 7px;
  border-radius: 5px;
  background: var(--el-color-primary-light-9);
  font-size: 13px;
  line-height: 24px;
}
.insight-score strong {
  font-weight: 600;
}
.stat {
  position: relative;
  display: block;
  color: inherit;
  padding: 18px 22px;
  transition: transform 0.18s;
  min-width: 0;
}
.stat:hover {
  transform: translateY(-2px);
}
.stat h2 {
  font-weight: 500;
  color: var(--art-gray-700);
  font-size: 14px;
}
.stat-icon {
  position: absolute;
  top: 18px;
  right: 20px;
  border-radius: 11px;
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  color: var(--tone);
  background: color-mix(in srgb, var(--tone) 11%, transparent);
}
.value {
  font:
    600 clamp(28px, 2.1vw, 38px)/1.2 'Segoe UI',
    sans-serif;
  letter-spacing: -0.02em;
  color: var(--art-gray-900);
  margin: 6px 0;
}
.value span,
small {
  font:
    400 13px/1.2 'Microsoft YaHei',
    sans-serif;
  color: var(--art-gray-600);
  margin-left: 7px;
}
.columns {
  grid-template-columns: minmax(0, 1.46fr) minmax(0, 1fr);
}
.mini {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.zone {
  padding: 10px 14px 14px;
  background: var(--art-gray-100);
  border: 1px solid var(--art-card-border);
  border-radius: 9px;
}
.zone > div:first-child {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 9px;
}
.area {
  font-size: 14px;
  font-weight: 600;
}
.area:hover {
  color: var(--el-color-primary);
}
.mini-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.cell {
  font:
    600 12px/1.1 'Segoe UI',
    sans-serif;
  border-radius: 5px;
  padding: 7px 0;
  color: var(--ink);
  background: var(--tint);
  border: 1px solid color-mix(in srgb, var(--ink) 19%, transparent);
  overflow: hidden;
  text-overflow: ellipsis;
}
.cell:hover {
  outline: 2px solid var(--ink);
}
.used {
  --ink: #305ed5;
  --tint: #e2ebff;
}
.free {
  --ink: #7c899f;
  --tint: #fff;
}
.free.cell {
  border: 1px dashed #bdc8d8;
  font-weight: 400;
}
.held {
  --ink: #7c5cc1;
  --tint: #efe8fa;
}
.partial {
  --ink: #088271;
  --tint: #d6f4ee;
}
.check {
  --ink: #b8730b;
  --tint: #fff1ce;
}
.old {
  --ink: #c84646;
  --tint: #fee6e6;
}
.danger {
  --ink: #a31338;
  --tint: #ffc1d1;
}
html.dark .cell {
  background: color-mix(in srgb, var(--ink) 25%, var(--default-box-color));
  color: color-mix(in srgb, var(--ink) 45%, white);
}
.legend {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px 18px;
  flex-wrap: wrap;
  margin-top: 16px;
  font-size: 12px;
  color: var(--art-gray-700);
}
.legend span {
  display: flex;
  align-items: center;
  gap: 6px;
}
.legend i,
.band i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 3px;
  background: var(--ink);
}
.legend i.free {
  border: 1px dashed var(--ink);
  background: transparent;
}
.age {
  display: flex;
  flex-direction: column;
}
.distribution {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(145px, 1fr);
  gap: 10px;
  align-items: center;
  flex: 1;
}
.donut {
  position: relative;
  min-width: 0;
  height: clamp(180px, 15vw, 265px);
}
.center {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  pointer-events: none;
}
.center b {
  font-size: clamp(21px, 1.8vw, 30px);
  font-weight: 600;
  line-height: 1.4;
}
.band,
.warning {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 38px;
  line-height: 1.4;
  color: var(--art-gray-700);
  width: 100%;
  text-align: left;
  font-size: 13px;
}
.band b,
.warning b {
  margin-left: auto;
  font-size: 14px;
  color: var(--art-gray-900);
  font-weight: 600;
}
.band:hover,
.warning:hover {
  color: var(--el-color-primary);
}
.aging-tip {
  color: var(--art-gray-600);
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 11px 14px;
  background: var(--art-gray-100);
  border-radius: 7px;
}
.aging-tip:hover {
  color: var(--el-color-primary);
}
.aging-tip svg:last-child {
  margin-left: auto;
}
.trend {
  height: 236px;
}
.warning {
  min-height: 39px;
  border-bottom: 1px solid var(--art-card-border);
  padding: 2px 4px;
  font-size: 14px;
}
.warning:last-child {
  border: 0;
}
@media (min-width: 1001px) {
  .many-warnings {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 16px;
  }
}
.bullet {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #f2a238;
}
.bullet.red {
  background: #e95655;
}
.timestamp {
  text-align: right;
  font-size: 12px;
}
@media (min-width: 1001px) and (max-height: 1020px) {
  .desktop-overview {
    --gap: clamp(12px, 1.45vh, 15px);
  }
  .stat {
    padding: 13px 18px;
  }
  .value {
    margin: 4px 0;
    font-size: 30px;
  }
  .panel-title {
    margin-bottom: 10px;
  }
  .zone {
    padding: 7px 12px 10px;
  }
  .zone > div:first-child {
    margin-bottom: 6px;
  }
  .cell {
    padding: 5px 0;
  }
  .mini {
    gap: 9px;
  }
  .legend {
    margin-top: 10px;
  }
  .donut {
    height: clamp(150px, 21vh, 220px);
  }
  .aging-tip {
    padding: 8px 12px;
  }
  .warning {
    min-height: clamp(30px, 3.85vh, 39px);
  }
  .trend {
    height: clamp(180px, 23.1vh, 236px);
  }
}
@media (min-width: 1001px) and (max-height: 850px) {
  .desktop-overview {
    --gap: 10px;
  }
  .stat {
    padding: 9px 16px;
  }
  .stat-icon {
    width: 34px;
    height: 34px;
    top: 12px;
    right: 14px;
  }
  .value {
    font-size: 27px;
    margin: 2px 0;
  }
  .mini {
    gap: 7px;
  }
  .zone {
    padding: 5px 10px 7px;
  }
  .zone > div:first-child {
    margin-bottom: 4px;
  }
  .mini-grid {
    gap: 4px;
  }
  .cell {
    padding: 4px 0;
  }
  .legend {
    margin-top: 7px;
  }
  .panel-title {
    margin-bottom: 6px;
  }
  .donut {
    height: clamp(140px, 20vh, 170px);
  }
  .band {
    min-height: 32px;
  }
  .aging-tip {
    padding: 6px 12px;
  }
  .warning {
    min-height: clamp(26px, 3.7vh, 32px);
  }
  .trend {
    height: clamp(156px, 22.2vh, 192px);
  }
}
@media (max-width: 1200px) {
  .stat {
    padding: 16px;
  }
  .stat-icon {
    width: 35px;
    height: 35px;
    right: 14px;
    top: 14px;
  }
  .columns {
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  }
  .zone {
    padding: 8px;
  }
  .legend {
    gap: 6px 12px;
  }
  .distribution {
    grid-template-columns: minmax(0, 1fr) minmax(130px, 0.9fr);
  }
}
@media (min-width: 1001px) and (max-height: 700px) {
  .desktop-overview {
    --gap: 8px;
  }
  .stat {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    column-gap: 6px;
    padding: 9px 14px;
  }
  .stat-icon {
    display: none;
  }
  .value {
    grid-area: 1 / 2 / 3 / 3;
    font-size: 25px;
    margin: 0;
  }
  .panel-title {
    margin-bottom: 4px;
  }
  .zone {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 10px;
    padding: 8px;
  }
  .zone > div:first-child {
    flex-direction: column;
    align-items: flex-start;
    margin-bottom: 0;
    gap: 4px;
  }
  .cell {
    padding-block: 5px;
  }
  .legend {
    margin-top: 6px;
  }
  .donut {
    height: clamp(124px, 21vh, 145px);
  }
  .center b {
    font-size: 21px;
  }
  .band {
    min-height: 29px;
  }
  .aging-tip {
    padding: 4px 10px;
  }
  .trend {
    height: clamp(150px, 25vh, 174px);
  }
}
@media (min-width: 1001px) and (max-height: 624px) {
  .stat {
    padding-block: 6px;
  }
  .zone {
    padding-block: 5px;
  }
  .warning {
    min-height: 24px;
    padding-block: 1px;
  }
  .timestamp {
    line-height: 1.25;
  }
}
@media (max-width: 980px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .distribution {
    grid-template-columns: 1fr 1fr;
  }
  .donut {
    height: 206px;
  }
}
@media (max-width: 570px) {
  .mini {
    grid-template-columns: minmax(0, 1fr);
  }
  .stat {
    padding: 12px;
  }
  .stat h2,
  .stat .muted {
    font-size: 12px;
  }
  .value {
    font-size: 25px;
  }
  .stat-icon {
    position: static;
    float: right;
    width: 26px;
    height: 26px;
    border-radius: 6px;
  }
  .stat-icon svg {
    width: 16px;
  }
  .distribution {
    gap: 8px;
  }
  .center .muted {
    font-size: 11px;
  }
  .donut {
    height: 160px;
  }
  .band {
    font-size: 12px;
    gap: 4px;
  }
  .stat .muted {
    font-size: 11px;
  }
  .area {
    padding: 4px;
  }
  .legend {
    justify-content: flex-start;
  }
  .trend {
    height: 195px;
  }
}
</style>
