<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { areaInfo, fmt, inventoryLink, overview as data, refreshOverview } from '@/model'
import { can, type Location, type Stack } from '@/api'
import { positionUsage } from '@/insights'
import StackDrawer from './warehouse/StackDrawer.vue'
const route = useRoute(),
  router = useRouter()
const search = ref(''),
  status = ref(''),
  area = ref(''),
  drawer = ref('')
const legend = [
  { key: '空位', color: '#94a3b8' },
  { key: '占用', color: '#396ddf' },
  { key: '部分拆垛', color: '#0a9985' },
  { key: '待检', color: '#c58315' },
  { key: '暂停', color: '#8762cf' },
  { key: '积压', color: '#de5757' },
  { key: '超限', color: '#c12f40' },
  { key: '标签缺失', color: '#bb5a13' },
  { key: '低库存', color: '#b57a25' },
  { key: '混垛', color: '#577088' },
  { key: '占道', color: '#bd2542' },
  { key: '停用', color: '#69778e' }
]
const areas = computed(() => areaInfo(data.value))
const positions = computed(() =>
  data.value.locations.map((loc) => {
    const items = data.value.stacks.filter((r) => r.location === loc.code)
    const head = items[0]
    const all = Array.from(new Set(items.flatMap((i) => i.alerts)))
    const key = !loc.active
      ? '停用'
      : !head
        ? '空位'
        : all.includes('占道')
          ? '占道'
          : all.some((a) => a.startsWith('超'))
            ? '超限'
            : head.status !== '待包装'
              ? head.status
              : all.includes('积压')
                ? '积压'
                : head.partial
                  ? '部分拆垛'
                  : '占用'
    const tone = legend.find((s) => s.key === key)!.color
    const count = items.reduce((n, i) => n + i.qty, 0)
    const layers = items.reduce((n, i) => n + i.layers, 0)
    const age = Math.max(0, ...items.map((i) => i.age))
    const matches =
      (!area.value || loc.area === area.value) &&
      (!status.value ||
        key === status.value ||
        all.includes(status.value) ||
        (status.value === '超限' && all.some((a) => a.startsWith('超'))) ||
        (status.value === '占用' && !!head) ||
        (status.value === '部分拆垛' && head?.partial)) &&
      (!search.value ||
        [
          loc.code,
          loc.note || '',
          ...items.flatMap((i) => [i.product, i.stack, i.batch, i.name, i.label])
        ].some((f) => f.toLowerCase().includes(search.value.toLowerCase().trim())))
    return { loc, items, head, key, tone, all, count, layers, age, matches }
  })
)
const current = computed(() =>
  positions.value.find(
    (p) => p.loc.code === route.query.location || (route.query.stack && p.loc.stack === route.query.stack)
  )
)
const detail = computed(() => current.value?.items.find((i) => i.batch === drawer.value))
const usage = computed(() => (current.value ? positionUsage(current.value.loc, current.value.items) : []))
const hitCount = computed(() => positions.value.filter((p) => p.matches).length)
function stackSize(items: Stack[], layers: number, count: number) {
  if (items.length > 1) return layers + ' 层 · ' + items.length + ' 批 · ' + count + ' 件'
  const row = items[0]
  if (layers !== Math.ceil(count / row.piecesPerLayer)) return layers + ' 层 · ' + count + ' 件（实测）'
  if (!row.topQty) return layers + ' 层 × ' + row.piecesPerLayer + ' · ' + count + ' 件'
  const full = layers - 1
  return (full ? full + '×' + row.piecesPerLayer + ' + ' + row.topQty + ' · ' : '顶层 ') + count + ' 件'
}
const secondaryAlert = (alerts: string[]) => alerts.find((x) => ['标签缺失', '低库存', '混垛'].includes(x))
function open(l: Location) {
  drawer.value = ''
  router.replace({ path: '/map', query: { location: l.code } })
}
function transfer(row: Stack) {
  router.push({ path: '/outbound', query: { stack: row.stack, batch: row.batch } })
}
function clear() {
  area.value = search.value = status.value = drawer.value = ''
  router.replace('/map')
}
watch(
  () => route.query.area,
  (v) => {
    if (v) area.value = String(v)
  },
  { immediate: true }
)
watch(
  () => current.value?.loc.code,
  async (code) => {
    if (!code) return
    await nextTick()
    document.getElementById('slot-' + code)?.scrollIntoView({ block: 'nearest', inline: 'center' })
  },
  { immediate: true }
)
</script>
<template>
  <div class="grid">
    <section class="art-card panel filters-row">
      <el-input v-model="search" clearable aria-label="地图搜索" placeholder="按半成品、批次、堆垛或位置定位">
        <template #prefix><WIcon name="search-line" /></template>
      </el-input>
      <el-select v-model="area" clearable placeholder="所有分区" aria-label="分区">
        <el-option v-for="a in areas" :key="a.area" :value="a.area" :label="a.area + ' 区'" />
      </el-select>
      <el-select v-model="status" clearable placeholder="状态或预警" aria-label="状态或预警">
        <el-option v-for="l in legend" :key="l.key" :value="l.key" />
      </el-select>
      <el-button @click="clear">重置</el-button>
      <span class="muted">匹配 {{ hitCount }} 个托盘位</span>
      <el-button class="jump" @click="router.push({ path: '/inventory', query: { area, q: search } })"
        ><WIcon name="stack-line" />堆垛台账</el-button
      >
    </section>
    <section class="art-card panel plan-panel">
      <header class="panel-title">
        <div class="row">
          <h2>待包装半成品暂存区</h2>
          <el-tag type="info" effect="plain">布局示意</el-tag>
        </div>
        <span class="muted">地面托盘 · 单击位置查看明细</span>
      </header>
      <div class="legend">
        <button
          v-for="l in legend"
          class="plain key"
          :key="l.key"
          :aria-pressed="status === l.key"
          @click="status = status === l.key ? '' : l.key"
        >
          <i :style="{ background: l.color }"></i>{{ l.key }}
        </button>
      </div>
      <div v-if="positions.length" class="plan-scroll">
        <div class="plan">
          <div class="aisle">
            <span class="hydrant"><WIcon name="fire-line" :size="15" /> 消防栓</span>
            <span>前道转入 <WIcon name="arrow-down-line" :size="15" /> 入口</span>
            <span>消防通道 · 禁止堆放</span>
          </div>
          <div class="blocks">
            <div class="aisle-center"><span>主通道</span></div>
            <section v-for="a in areas" :key="a.area" class="zone">
              <header>
                <h3>{{ a.area }} 区</h3>
                <span class="muted">{{ a.occupied }} / {{ a.total }} 位已用</span>
                <span class="muted limit"
                  >限高 {{ Math.min(...a.positions.map((p) => p.maxHeight)) }} cm 起</span
                >
              </header>
              <div class="slot-grid">
                <button
                  v-for="p in positions.filter((s) => s.loc.area === a.area)"
                  :key="p.loc.code"
                  class="plain slot"
                  :id="'slot-' + p.loc.code"
                  :class="{ faded: !p.matches, selected: current?.loc.code === p.loc.code, free: !p.head }"
                  :title="
                    p.loc.code +
                    ' · ' +
                    (p.head ? [p.head.name, p.head.batch, p.head.separator, ...p.all].join(' · ') : p.key)
                  "
                  :aria-label="p.loc.code + ' ' + (p.loc.stack || p.key)"
                  :style="{ '--tone': p.tone }"
                  @click="open(p.loc)"
                >
                  <span class="slot-code"
                    >{{ p.loc.code.substring(a.area.length + 1) }}
                    <b v-if="secondaryAlert(p.all)" class="mini-alert">{{ secondaryAlert(p.all) }}</b><i
                      v-else
                    ></i
                  ></span>
                  <template v-if="p.head">
                    <b>{{ p.head.stack }}</b>
                    <span :title="stackSize(p.items, p.layers, p.count)">{{
                      stackSize(p.items, p.layers, p.count)
                    }}</span>
                    <span class="slot-status">{{ p.key }} · {{ p.age }} 天</span>
                  </template>
                  <span v-else class="empty">{{ p.key }}</span>
                </button>
              </div>
            </section>
          </div>
          <div class="aisle">
            <span>■ 承重柱　▧ 围栏禁入区</span>
            <span>出口 <WIcon name="arrow-down-line" :size="15" /> 包装领用</span>
            <span class="hydrant"><WIcon name="fire-line" :size="15" /> 消防栓</span>
          </div>
        </div>
      </div>
      <el-empty v-else description="请先新增托盘位" />
      <p class="muted disclaimer">
        分区、通道及消防设施位置仅供演示。点击托盘位可核对完整编码、限高及各批次实际件数。
      </p>
    </section>
    <el-drawer
      :model-value="!!current && !detail"
      :title="current?.loc.code"
      size="min(425px,100vw)"
      @update:model-value="
        (v: boolean) => {
          if (!v && !drawer) router.replace('/map')
        }
      "
    >
      <div v-if="current" class="grid">
        <div class="row">
          <el-tag>{{ current.key }}</el-tag><b>{{ current.loc.stack }}</b>
        </div>
        <section class="limits">
          <h2>托盘位容量利用</h2>
          <div v-for="u in usage" :key="u.name" class="dimension" :class="{ exceeded: u.exceeded }">
            <div class="measure">
              <span>{{ u.name }}<small v-if="u.estimated">（估算）</small></span>
              <span>{{ fmt(u.value) }} / {{ fmt(u.max) }} {{ u.unit }}</span>
              <b>{{ u.ratio }}%</b>
            </div>
            <el-progress
              :percentage="Math.min(100, u.ratio)"
              :show-text="false"
              :stroke-width="6"
              :color="u.exceeded ? 'var(--el-color-danger)' : 'var(--el-color-primary)'"
            />
            <p v-if="u.exceeded" class="excess">超出上限 {{ fmt(u.value - u.max) }} {{ u.unit }}</p>
          </div>
          <p v-if="current.head?.estimated" class="muted">堆高、重量为变动后的估算值，请现场复核。</p>
          <p v-if="current.items.length > 1" class="muted">
            混垛按批次累加件数与层数，堆高、重量按整垛计算。
          </p>
          <p v-if="current.loc.note" class="position-note">位置备注　{{ current.loc.note }}</p>
          <el-alert
            v-if="current.head?.obstructionNote"
            type="error"
            show-icon
            :closable="false"
            :title="'占道记录　' + current.head.obstructionNote"
          />
        </section>
        <template v-if="current.head">
          <div v-for="row in current.items" :key="row.batch" class="art-card panel grid">
            <div>
              <h2>{{ row.name }} · {{ row.form }} · {{ row.spec }}</h2>
              <p class="muted">{{ row.batch }}</p>
            </div>
            <p>当前 {{ row.qty }} 件 · {{ row.layers }} 层 · 库龄 {{ row.age }} 天</p>
            <p v-if="row.layers !== Math.ceil(row.qty / row.piecesPerLayer)">
              特殊摆放 · 每层参考 {{ row.piecesPerLayer }} 件，以实盘合计为准
            </p>
            <p v-else-if="row.topQty">
              满层 {{ row.layers - 1 }} 层 × {{ row.piecesPerLayer }} 件，顶层 {{ row.topQty }} 件
            </p>
            <p v-else>每层 {{ row.piecesPerLayer }} 件</p>
            <p class="muted">
              {{ row.source }} · {{ row.separator }}<br />标签 {{ row.label || '缺失' }} · {{ row.status }}
            </p>
            <el-alert
              v-if="row.alerts.length"
              type="warning"
              :closable="false"
              :title="row.alerts.join('、')"
            />
            <div class="row">
              <el-button @click="drawer = row.batch">追溯详情</el-button
              ><el-button
                v-if="can('outbound') && row.status === '待包装'"
                type="primary"
                @click="transfer(row)"
                >包装领用</el-button
              >
            </div>
            <RouterLink :to="inventoryLink(row)">在台账中查看</RouterLink>
          </div>
        </template>
        <el-button
          v-else-if="current.loc.active && can('inbound')"
          type="primary"
          @click="router.push({ path: '/inbound', query: { location: current.loc.code } })"
          >转入此位置</el-button
        >
      </div>
    </el-drawer>
    <StackDrawer
      v-if="detail && current"
      :row="detail"
      :siblings="current.items"
      @show="drawer = $event.batch"
      @close="drawer = ''"
      @changed="refreshOverview"
      @batch="router.push({ path: '/inventory', query: { batch: $event } })"
    />
  </div>
</template>
<style scoped>
.jump {
  margin-left: auto !important;
}
.legend,
.key,
.aisle,
.zone header,
.slot-code {
  display: flex;
  align-items: center;
}
.legend {
  flex-wrap: wrap;
  gap: 6px 14px;
  margin-bottom: 12px;
}
.key {
  gap: 6px;
  padding: 4px 7px;
  font-size: 13px;
  color: var(--art-gray-700);
  border-radius: 5px;
}
.key[aria-pressed='true'],
.key:hover {
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
i {
  display: inline-block;
  width: 8px;
  height: 8px;
  background: var(--tone);
  border-radius: 2px;
}
.plan-scroll {
  overflow: auto;
  border-radius: 10px;
  border: 1px solid var(--art-card-border);
  background: var(--art-gray-100);
}
.plan {
  min-width: 990px;
  padding: 0 17px;
}
.aisle {
  justify-content: space-between;
  color: var(--art-gray-600);
  height: 40px;
  padding: 0 12px;
  font-size: 13px;
}
.hydrant {
  color: var(--el-color-danger);
}
.blocks {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 29px 42px;
}
.aisle-center {
  position: absolute;
  top: 0;
  bottom: 0;
  left: calc(50% - 14px);
  width: 28px;
  display: grid;
  place-items: center;
  writing-mode: vertical-rl;
  letter-spacing: 6px;
  color: var(--art-gray-600);
  font-size: 12px;
  border-block: 1px dashed var(--art-gray-400);
}
.zone {
  border: 1px solid var(--art-gray-300);
  border-radius: 6px;
  padding: 9px 11px 13px;
  position: relative;
  background: var(--default-box-color);
}
.zone:before {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 3px;
  height: 4px;
  background: repeating-linear-gradient(-50deg, #48545e, #48545e 6px, #f6c349 6px, #f6c349 12px);
}
.zone:after {
  content: '';
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 2px;
  right: -7px;
  bottom: -7px;
  background: #8591a2;
}
.zone header {
  gap: 12px;
  margin-bottom: 7px;
}
h3 {
  font-size: 15px;
}
.limit {
  margin-left: auto;
}
.slot-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 7px;
}
.slot {
  position: relative;
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  padding: 7px 9px;
  gap: 3px;
  text-align: left;
  min-height: 97px;
  overflow: hidden;
  background: color-mix(in srgb, var(--tone) 7%, var(--default-box-color));
  border: 1px solid color-mix(in srgb, var(--tone) 30%, transparent);
  font-size: 12px;
  color: var(--art-gray-700);
}
.slot > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.slot-code {
  justify-content: space-between;
  width: 100%;
  color: var(--art-gray-600);
}
.slot b {
  font-size: 14px;
  color: var(--art-gray-900);
}
.slot.free {
  background: transparent;
  border-style: dashed;
}
.slot.faded {
  opacity: 0.36;
}
.slot:hover,
.slot.selected {
  opacity: 1;
  outline: 2px solid var(--tone);
  outline-offset: 1px;
}
.slot-status {
  color: color-mix(in srgb, var(--tone) 80%, var(--art-gray-900));
  font-weight: 600;
}
.slot .mini-alert {
  color: var(--el-color-warning);
  font-size: 12px;
  font-weight: 500;
}
.empty {
  margin: auto;
}
.disclaimer {
  margin-top: 12px;
}
.limits {
  line-height: 1.9;
  color: var(--art-gray-700);
  display: grid;
  gap: 10px;
}
.measure {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 12px;
  align-items: center;
}
.measure span:nth-child(2) {
  text-align: right;
}
.measure b {
  min-width: 56px;
  text-align: right;
  color: var(--art-gray-900);
}
.exceeded .measure b,
.excess {
  color: var(--el-color-danger);
}
.position-note {
  padding: 8px 12px;
  border-radius: 6px;
  background: var(--art-gray-100);
  overflow-wrap: anywhere;
}
@media (min-width: 1001px) and (max-height: 1020px) {
  .legend {
    margin-bottom: 8px;
  }
  .panel-title {
    margin-bottom: 8px;
  }
  .aisle {
    height: 32px;
  }
  .blocks {
    gap: 18px 36px;
  }
  .zone {
    padding: 7px 9px 11px;
  }
  .zone header {
    margin-bottom: 6px;
  }
  .slot {
    padding: 6px 8px;
    gap: 2px;
    min-height: 88px;
  }
  .disclaimer {
    margin-top: 8px;
  }
}
@media (min-width: 1001px) and (max-height: 840px) {
  .filters-row {
    padding: 9px 12px;
  }
  .panel-title {
    margin-bottom: 4px;
  }
  .key {
    padding-block: 3px;
  }
  .legend {
    margin-bottom: 6px;
  }
  .aisle {
    height: 26px;
  }
  .blocks {
    gap: 14px 34px;
  }
  .zone {
    padding: 4px 7px 10px;
  }
  .zone header {
    margin-bottom: 4px;
  }
  .slot-grid {
    gap: 5px;
  }
  .slot {
    gap: 1px;
    min-height: 76px;
    padding: 4px 7px;
    line-height: 15px;
  }
  .slot b {
    line-height: 17px;
  }
  .slot-code {
    height: 15px;
  }
  .disclaimer {
    margin-top: 5px;
  }
}
@media (min-width: 1001px) and (max-width: 1239px) {
  .plan {
    padding-inline: 9px;
  }
  .slot {
    padding-inline: 4px;
  }
  .filters-row > .el-input {
    width: 270px;
  }
  .filters-row > .el-select {
    width: 135px;
  }
}
@media (min-width: 1001px) and (max-height: 700px) {
  .filters-row {
    padding-block: 5px;
  }
  .plan-panel {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 6px 12px;
  }
  .panel-title,
  .legend,
  .disclaimer {
    margin: 0;
  }
  .panel-title > .muted {
    display: none;
  }
  .legend {
    justify-content: flex-end;
    gap: 4px clamp(4px, 0.65vw, 12px);
  }
  .key {
    padding-inline: 4px;
  }
  .plan-scroll,
  .disclaimer,
  .plan-panel > :deep(.el-empty) {
    grid-column: 1 / -1;
  }
  .aisle {
    height: 22px;
  }
  .blocks {
    row-gap: 12px;
  }
  .zone {
    padding-block: 3px 9px;
  }
  .zone header {
    margin-bottom: 2px;
  }
  .slot-grid {
    gap: 4px;
  }
  .slot {
    padding-block: 2px;
    min-height: clamp(66px, calc((100dvh - 320px) / 4), 76px);
    gap: 0;
    justify-content: space-evenly;
  }
  .slot b {
    line-height: 16px;
  }
}
</style>
