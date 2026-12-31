<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { can } from '@/api'
import { overview, inventoryLink, useList, fmt, demo } from '@/model'
import {
  health,
  movements,
  capacityByArea,
  productMix,
  signed,
  warningImpacts,
  type Metric
} from '@/insights'
import InsightActivity from '@/components/InsightActivity.vue'

const span = ref(7)
const { rows: metrics, error, reload, loading } = useList<Metric>('/metrics')
watch(
  () => overview.value.generatedAt,
  () => reload()
)
const result = computed(() => health(overview.value))
const age = computed(() => result.value.age)
const areas = computed(() => capacityByArea(overview.value))
const activity = computed(() => movements(metrics.value, overview.value.generatedAt, span.value))
const products = computed(() => productMix(overview.value, activity.value))
const impacts = computed(() => warningImpacts(overview.value))
const levels = computed(() => [
  {
    title: '在库批次',
    value: fmt(age.value.batches),
    unit: '批',
    description: fmt(age.value.total) + ' 件，按批次去重',
    link: '/inventory'
  },
  {
    title: '在库平均库龄',
    value: age.value.meanAll == null ? '—' : age.value.meanAll,
    unit: '天',
    description: '按件数加权计算',
    link: '/inventory?sort=age&desc=1'
  },
  {
    title: '积压占在库量',
    value: age.value.total ? age.value.share : '—',
    unit: '%',
    description: age.value.stacks + ' 垛 · ' + fmt(age.value.qty) + ' 件',
    link: '/inventory?alert=积压'
  },
  {
    title: '安全库存缺口',
    value: fmt(result.value.shortfall),
    unit: '件',
    description: products.value.filter((p) => p.shortage).length + ' 种低于安全库存',
    link: '/warnings?alert=低库存'
  }
])
const shortage = computed(() =>
  products.value
    .filter((p) => p.risk)
    .sort(
      (a, b) =>
        Number(!b.ready) - Number(!a.ready) ||
        (a.coverage ?? Infinity) - (b.coverage ?? Infinity) ||
        b.shortage - a.shortage
    )
)
const scoreTone = computed(() => {
  const score = result.value.score
  if (score == null) return 'var(--el-text-color-secondary)'
  return score >= 90
    ? 'var(--el-color-success)'
    : score >= 80
      ? 'var(--el-color-primary)'
      : score >= 60
        ? 'var(--el-color-warning)'
        : 'var(--el-color-danger)'
})
const activityReady = computed(() => !error.value && (!loading.value || metrics.value.length > 0))
const suggestions = computed(() => {
  const list: { title: string; detail: string; href: string }[] = []
  const r = result.value
  const oldest = age.value.oldest
  const target = shortage.value[0]
  const busy = areas.value[0]
  const movement = activity.value
  if (r.safety)
    list.push({
      title: '优先复核现场安全',
      detail: r.safety + ' 垛存在占道或堆放超限，先核对位置和实测值。',
      href: '/warnings?level=紧急'
    })
  if (r.unlabeled)
    list.push({
      title: '补齐堆垛标签',
      detail: r.unlabeled + ' 垛缺少标识，请核实批次和件数后补签。',
      href: '/warnings?alert=标签缺失'
    })
  if (target && activityReady.value)
    list.push({
      title: '核对领用余量',
      detail:
        target.name +
        ' 可领 ' +
        fmt(target.ready) +
        ' 件，近 ' +
        span.value +
        ' 天领用 ' +
        fmt(target.consumed) +
        ' 件。' +
        (target.held
          ? '另有 ' + fmt(target.held) + ' 件待检或暂停，请核对状态。'
          : '请结合包装计划确认转入需求。'),
      href: '/inventory?product=' + encodeURIComponent(target.code)
    })
  if (oldest)
    list.push({
      title: '核对积压批次',
      detail:
        oldest.stack + ' 的 ' + oldest.batch + ' 已暂存 ' + oldest.age + ' 天，领用时核对先进先出顺序。',
      href: '/inventory?alert=积压&sort=age&desc=1'
    })
  if (r.hold)
    list.push({
      title: '跟进质检与暂停',
      detail: fmt(r.hold) + ' 件暂不可领，请确认检验进度及暂停原因。',
      href: '/warnings?level=质检'
    })
  if (busy?.total && busy.occupancy >= 80)
    list.push({
      title: '核对转入空间',
      detail:
        busy.area +
        ' 区已占 ' +
        busy.occupied +
        ' / ' +
        busy.total +
        ' 位，余 ' +
        busy.free +
        ' 个空位。请核对分区容量及限高。',
      href: '/map?area=' + encodeURIComponent(busy.area)
    })
  if (activityReady.value && movement.posted && movement.actual !== 0)
    list.push({
      title: movement.actual > 0 ? '关注库位余量' : '核对库存消耗',
      detail:
        '近 ' +
        span.value +
        ' 天库存净变化 ' +
        signed(movement.actual) +
        ' 件。' +
        (movement.actual > 0 ? '安排转入前请核对空位。' : '请结合可领量确认下一批需求。'),
      href: can('reports')
        ? '/reports?tab=changes&from=' + movement.from + '&to=' + movement.to
        : '/inventory'
    })
  return list
})
function trace(code: string) {
  return { path: '/inventory', query: { product: code } }
}
function cover(value: number | null) {
  if (value == null) return '无领用记录'
  if (value > 0 && value < 0.1) return '不足 0.1 天'
  return value.toFixed(1) + ' 天'
}
</script>
<template>
  <div class="grid insights">
    <header class="intro">
      <div class="row">
        <h2>智能分析</h2>
        <el-tag v-if="demo" type="info" size="small">演示数据</el-tag>
        <span class="muted" v-if="overview.generatedAt">更新于 {{ overview.generatedAt }}</span>
      </div>
      <el-segmented
        v-model="span"
        aria-label="近期收发周期"
        :options="[
          { label: '近 7 天', value: 7 },
          { label: '近 14 天', value: 14 }
        ]"
      />
    </header>
    <el-alert v-if="result.safety" type="error" :closable="false" show-icon>
      <template #title>
        {{ result.safety }} 垛存在超限或占道风险，请先处理安全预警。综合评分不能替代现场检查。
        <RouterLink class="link" to="/warnings?level=紧急"
          >查看紧急预警<WIcon name="arrow-right-s-line" :size="16"
        /></RouterLink>
      </template>
    </el-alert>
    <el-alert v-if="error" type="error" :closable="false" show-icon>
      <template #title
        >近期收发数据暂不可用，{{ error }}
        <el-button link type="primary" @click="reload">重新加载</el-button></template
      >
    </el-alert>

    <div class="pair">
      <section class="art-card panel health">
        <header class="panel-title">
          <h2>库存健康度</h2>
          <span class="muted">按当前库存评分</span>
        </header>
        <div class="score-layout">
          <div class="dial">
            <el-progress
              type="circle"
              :percentage="result.score ?? 0"
              :width="128"
              :stroke-width="9"
              :color="scoreTone"
            >
              <div class="grade" :style="{ color: scoreTone }">
                <b>{{ result.score ?? '—' }}</b>{{ result.grade }}
              </div>
            </el-progress>
            <span class="muted">满分 100 分</span>
          </div>
          <div class="dimensions">
            <RouterLink v-for="d in result.dimensions" :key="d.name" :to="d.href" class="factor">
              <span>{{ d.name }}</span>
              <div class="track"><i :style="{ width: (100 * d.value) / d.max + '%' }" /></div>
              <span class="amount">{{ d.base ? d.value : '—' }} / {{ d.max }}</span>
              <span class="loss" :class="{ deduct: d.loss }">{{
                d.loss ? '−' + d.loss : d.base ? '未扣分' : '无样本'
              }}</span>
            </RouterLink>
          </div>
        </div>
        <details class="formula">
          <summary>评分规则与扣分明细</summary>
          <p class="muted">
            每项扣分等于权重乘以对应占比，保留一位小数。无样本的项目不扣分。无在库堆垛时不评总分。
          </p>
          <div v-for="d in result.dimensions" :key="d.name" class="rule">
            <span>{{ d.rule }}</span><span
              >{{ fmt(d.count) }} / {{ fmt(d.base) }} {{ d.unit }} × {{ d.max }} 分</span
            >
          </div>
          <p class="muted">
            90 分及以上优秀，80 至不足 90 分良好，60 至不足 80 分需要关注，低于 60
            分存在较大风险。分值仅供排查参考。
          </p>
        </details>
      </section>
      <section class="art-card panel">
        <header class="panel-title">
          <h2>行动建议</h2>
          <RouterLink class="link" to="/warnings"
            >预警中心<WIcon name="arrow-right-s-line" :size="16"
          /></RouterLink>
        </header>
        <div v-if="suggestions.length" class="actions">
          <RouterLink v-for="(s, i) in suggestions" :key="s.title" :to="s.href" class="advice">
            <span class="ordinal">{{ i + 1 }}</span>
            <div>
              <b>{{ s.title }}</b>
              <p class="muted">{{ s.detail }}</p>
            </div>
            <WIcon name="arrow-right-s-line" :size="17" />
          </RouterLink>
        </div>
        <el-empty
          v-else
          :image-size="70"
          :description="result.score == null ? '暂无在库堆垛' : '当前未触发行动建议'"
        />
      </section>
    </div>
    <div class="indicators">
      <RouterLink v-for="item in levels" :key="item.title" :to="item.link" class="art-card panel indicator">
        <span>{{ item.title }}</span>
        <div>
          <b>{{ item.value }}</b> {{ item.unit }}
        </div>
        <p class="muted">{{ item.description }}</p>
      </RouterLink>
    </div>

    <div class="pair equal">
      <section class="art-card panel">
        <header class="panel-title">
          <h2>分区利用率</h2>
          <RouterLink to="/map" class="link"
            >库区地图<WIcon name="arrow-right-s-line" :size="16"
          /></RouterLink>
        </header>
        <div v-if="areas.length">
          <RouterLink
            v-for="a in areas"
            :key="a.area"
            class="area"
            :to="{ path: '/map', query: { area: a.area } }"
          >
            <b>{{ a.area }} 区</b>
            <div>
              <div class="measure">
                <span>占位 {{ a.occupied }} / {{ a.total }}</span
                ><b>{{ a.total ? a.occupancy + '%' : '—' }}</b>
              </div>
              <el-progress :show-text="false" :percentage="a.occupancy" :stroke-width="6" />
            </div>
            <div>
              <div class="measure">
                <span>{{ fmt(a.qty) }} / {{ fmt(a.capacity) }} 件</span
                ><b>{{ a.capacity ? a.utilization + '%' : '—' }}</b>
              </div>
              <el-progress
                :show-text="false"
                :percentage="Math.min(100, a.utilization)"
                :stroke-width="6"
                :color="a.qty > a.capacity ? 'var(--el-color-danger)' : 'var(--el-color-success)'"
              />
            </div>
          </RouterLink>
          <p class="muted note">蓝色为托盘位占用率，绿色为件数容量利用率。停用的空位不计入容量。</p>
        </div>
        <el-empty v-else description="暂无托盘位" :image-size="76" />
      </section>
      <section class="art-card panel">
        <header class="panel-title">
          <h2>积压分析</h2>
          <RouterLink to="/inventory?alert=积压" class="link"
            >积压明细<WIcon name="arrow-right-s-line" :size="16"
          /></RouterLink>
        </header>
        <div class="aging-numbers">
          <div>
            <span class="muted">积压平均库龄</span><b>{{ age.mean ?? '—' }} 天</b>
          </div>
          <div>
            <span class="muted">最长积压库龄</span><b>{{ age.oldest?.age ?? '—' }} 天</b>
          </div>
          <div>
            <span class="muted">占待包装量</span><b>{{ age.waiting ? age.shareWaiting + '%' : '—' }}</b>
          </div>
        </div>
        <div class="row bands">
          <RouterLink to="/inventory?age=7-13&alert=积压"
            >7 至 13 天 · {{ fmt(age.qty - age.late) }} 件</RouterLink
          >
          <RouterLink to="/inventory?age=14%2B&alert=积压">14 天及以上 · {{ fmt(age.late) }} 件</RouterLink>
        </div>
        <p class="muted">待包装满 7 天计入积压。共 {{ age.agedBatches }} 批，以下按库龄从长到短展示。</p>
        <RouterLink
          v-for="r in age.aged.slice(0, 3)"
          :key="r.stack + '/' + r.batch"
          class="aged"
          :to="inventoryLink(r)"
        >
          <span>{{ r.stack }} · {{ r.name }}</span
          ><span>{{ fmt(r.qty) }} 件</span><b>{{ r.age }} 天</b>
        </RouterLink>
      </section>
    </div>

    <InsightActivity v-if="activityReady" :activity="activity" :products="products" />
    <section v-if="activityReady" class="art-card panel">
      <header class="panel-title">
        <h2>领用与缺货风险</h2>
        <span class="muted">按待包装可领量和近 {{ span }} 天有效领用量估算</span>
      </header>
      <el-table :data="shortage" empty-text="未发现可领量偏低或低库存风险">
        <el-table-column label="半成品" min-width="168">
          <template #default="{ row }">
            <RouterLink :to="trace(row.code)">{{ row.name }}</RouterLink>
            <div class="muted">{{ row.code }}</div>
          </template>
        </el-table-column>
        <el-table-column label="可领 / 受限" min-width="114" align="right"
          ><template #default="{ row }">{{ fmt(row.ready) }} / {{ fmt(row.held) }}</template></el-table-column
        >
        <el-table-column label="安全库存缺口" min-width="108" align="right" prop="shortage" />
        <el-table-column label="近期领用" min-width="102" align="right" prop="consumed" />
        <el-table-column label="可领天数" min-width="136" align="right">
          <template #default="{ row }">
            {{ cover(row.coverage) }}
            <div v-if="row.sample > 0 && row.sample < 3" class="muted">仅 {{ row.sample }} 天有领用</div>
          </template>
        </el-table-column>
        <el-table-column label="提示" min-width="134" align="center">
          <template #default="{ row }"
            ><el-tag :type="row.ready ? 'warning' : 'danger'" size="small">{{ row.risk }}</el-tag></template
          >
        </el-table-column>
        <el-table-column label="查看" min-width="120" align="right">
          <template #default="{ row }">
            <RouterLink :to="trace(row.code)">库存</RouterLink>
            <RouterLink
              v-if="can('inbound')"
              class="inbound"
              :to="{ path: '/inbound', query: { product: row.code } }"
              >转入</RouterLink
            >
          </template>
        </el-table-column>
      </el-table>
      <p class="muted note">
        可领天数 = 待包装件数 ÷（有效领用件数 ÷ {{ span }} 个自然日）。受限量为待检和暂停库存。预计不足 3
        天时提示复核。无领用记录时不推算，样本少或当日尚未结束时仅供参考。安全库存缺口按总库存核算。
      </p>
    </section>

    <section class="art-card panel">
      <header class="panel-title">
        <h2>库存结构</h2>
        <span class="muted">按半成品在库件数排序</span>
      </header>
      <el-table :data="products" empty-text="暂无半成品">
        <el-table-column label="半成品" min-width="168">
          <template #default="{ row }">
            <RouterLink :to="trace(row.code)">{{ row.name }}</RouterLink>
            <div class="muted">{{ row.code }}{{ row.active ? '' : ' · 已停用' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="在库件数" prop="qty" align="right" min-width="95" />
        <el-table-column label="在库占比" min-width="165">
          <template #default="{ row }"
            ><el-progress :percentage="Math.min(100, row.share)" :stroke-width="7"
          /></template>
        </el-table-column>
        <el-table-column label="在库批次" prop="batches" align="right" min-width="97" />
        <el-table-column label="可领件数" prop="ready" align="right" min-width="97" />
        <el-table-column label="受限件数" prop="held" align="right" min-width="97" />
        <el-table-column label="积压件数" align="right" min-width="97">
          <template #default="{ row }">
            <RouterLink
              v-if="row.aged"
              :to="{ path: '/inventory', query: { alert: '积压', product: row.code } }"
              >{{ fmt(row.aged) }}</RouterLink
            >
            <span v-else>0</span>
          </template>
        </el-table-column>
      </el-table>
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <h2>预警影响</h2>
        <RouterLink to="/warnings" class="link"
          >全部预警<WIcon name="arrow-right-s-line" :size="16"
        /></RouterLink>
      </header>
      <div v-if="impacts.length" class="warning-list">
        <RouterLink
          v-for="w in impacts"
          :key="w.alert"
          :to="{ path: '/warnings', query: { alert: w.alert } }"
          class="warning"
        >
          <el-tag
            size="small"
            :type="w.level === '紧急' ? 'danger' : w.level === '优先' ? 'warning' : 'info'"
            >{{ w.level }}</el-tag
          >
          <span>{{ w.alert }} {{ w.count }} {{ w.low ? '种' : '垛' }}</span>
          <b>{{ w.low ? '缺口' : '涉及' }} {{ fmt(w.qty) }} 件</b>
        </RouterLink>
      </div>
      <el-empty v-else description="暂无预警" :image-size="56" />
    </section>
  </div>
</template>

<style scoped>
.intro,
.rule,
.measure,
.factor,
.aged,
.warning,
.advice {
  display: flex;
  align-items: center;
  gap: 10px;
}
.intro,
.rule,
.measure {
  justify-content: space-between;
  flex-wrap: wrap;
}
.insights {
  line-height: 1.5;
}
.insights b {
  color: var(--art-gray-900);
  font-weight: 600;
}
.pair,
.indicators,
.score-layout,
.area,
.aging-numbers,
.warning-list {
  display: grid;
  gap: var(--gap);
}
.pair {
  grid-template-columns: minmax(0, 1.14fr) minmax(0, 1fr);
  align-items: start;
}
.equal {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
}
.score-layout {
  grid-template-columns: 132px minmax(0, 1fr);
  align-items: center;
  gap: 22px;
}
.dial,
.grade {
  display: grid;
  align-items: center;
  justify-items: center;
  gap: 6px;
}
.grade {
  font-size: 13px;
}
.grade b {
  color: inherit;
  font-size: 29px;
}
.factor,
.aged,
.advice,
.area,
.warning,
.indicator {
  color: var(--art-gray-700);
}
.factor:hover,
.aged:hover,
.advice:hover,
.area:hover,
.warning:hover,
.indicator:hover {
  color: var(--el-color-primary);
}
.factor {
  min-height: 33px;
  font-size: 13px;
}
.factor > span:first-child {
  width: 74px;
}
.track {
  flex: 1;
  background: var(--art-gray-200);
  height: 6px;
  border-radius: 6px;
}
.track i {
  display: block;
  height: 100%;
  background: var(--el-color-primary);
  border-radius: inherit;
}
.amount,
.loss {
  text-align: right;
  min-width: 58px;
}
.loss {
  min-width: 42px;
  color: var(--art-gray-600);
  font-size: 12px;
}
.deduct {
  color: var(--el-color-danger);
}
.formula {
  font-size: 13px;
  margin-top: 16px;
}
.formula summary {
  color: var(--el-color-primary);
  cursor: pointer;
}
.formula p {
  margin: 8px 0;
}
.rule {
  padding-block: 4px;
  color: var(--art-gray-700);
}
.actions {
  max-height: 220px;
  overflow: auto;
  padding-right: 4px;
}
.advice,
.aged,
.warning,
.area {
  padding-block: 9px;
  border-bottom: 1px solid var(--art-card-border);
}
.advice:last-child,
.aged:last-child,
.area:last-of-type {
  border-bottom: none;
}
.advice:first-child {
  padding-top: 0;
}
.ordinal {
  background: var(--art-gray-100);
  border-radius: 5px;
  padding: 3px 8px;
  font-size: 13px;
}
.advice svg,
.warning b {
  margin-left: auto;
}
.indicators {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.indicator b {
  font-size: 25px;
}
.indicator div {
  margin: 3px 0;
}
.area {
  align-items: center;
  grid-template-columns: 49px minmax(0, 1fr) minmax(0, 1fr);
}
.measure {
  font-size: 13px;
  margin-bottom: 5px;
  gap: 4px;
}
.note {
  margin-top: 12px;
}
.aging-numbers {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.aging-numbers b {
  display: block;
  font-size: 19px;
}
.bands {
  font-size: 13px;
  margin: 14px 0;
}
.aged {
  font-size: 13px;
}
.aged span:nth-child(2) {
  margin-left: auto;
  white-space: nowrap;
}
.aged b {
  min-width: 43px;
  text-align: right;
}
.warning-list {
  grid-template-columns: repeat(auto-fit, minmax(min(250px, 100%), 1fr));
  row-gap: 0;
}
.warning {
  font-size: 13px;
}
.inbound {
  margin-left: 12px;
}
@media (max-width: 1180px) {
  .score-layout {
    grid-template-columns: 118px minmax(0, 1fr);
    gap: 12px;
  }
  .factor {
    gap: 5px;
  }
}
@media (max-width: 1040px) {
  .pair,
  .equal {
    grid-template-columns: minmax(0, 1fr);
  }
  .indicators {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 580px) {
  .score-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .area {
    grid-template-columns: 41px minmax(0, 1fr);
  }
  .area > div:nth-child(3) {
    grid-column: 2;
  }
  .indicator b {
    font-size: 22px;
  }
  .aging-numbers {
    gap: 6px;
  }
  .aging-numbers .muted {
    font-size: 12px;
  }
}
</style>
