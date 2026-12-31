<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRouter } from 'vue-router'
import { user, api, type Stack } from '@/api'
import { useSubmission, type Work } from '@/workflow'
import { useData, itemKey } from './warehouse'
import WorkPage from './WorkPage.vue'

const props = defineProps<{ scope: 'area' | 'all'; initialArea: string }>()
const emit = defineEmits<{ switch: [scope: 'single' | 'area' | 'all'] }>()
const router = useRouter()
const { data, loading, loadError, reload } = useData<Stack[]>([], () => api('/stacks'))
const { submit, error, saving, reset } = useSubmission<Work>()
const note = ref(''),
  area = ref(props.initialArea),
  onlyChanges = ref(false)
const areas = computed(() => [...new Set(data.value.map((r) => r.area))].sort())
const draft = ref<{ row: Stack; qty?: number; layers?: number; note: string }[]>([])
const list = computed(() =>
  data.value
    .filter((r) => props.scope === 'all' || r.area === area.value)
    .sort((a, b) => a.location.localeCompare(b.location) || a.batch.localeCompare(b.batch))
)
function setup() {
  draft.value = list.value.map((row) => ({ row, note: '' }))
  note.value = ''
  onlyChanges.value = false
  reset()
}
watch(data, () => {
  if (!areas.value.includes(area.value)) area.value = areas.value[0] || ''
})
watch(list, setup, { immediate: true })
type Line = (typeof draft.value)[number]
const difference = (l: Line) => (l.qty !== undefined && l.qty !== null ? l.qty - l.row.qty : null)
const filled = (l: Line) => l.qty != null && l.layers != null
const changed = (l: Line) => filled(l) && (l.qty !== l.row.qty || l.layers !== l.row.layers)
const different = computed(() => draft.value.filter(changed))
const counted = computed(() => draft.value.filter(filled).length)
const net = computed(() => different.value.reduce((n, r) => n + (difference(r) || 0), 0))
const up = computed(() => different.value.reduce((n, r) => n + Math.max(difference(r) || 0, 0), 0))
const rows = computed<[string, string | number][]>(() => [
  ['盘点范围', props.scope === 'area' ? area.value + ' 区' : '全库'],
  ['实盘进度', counted.value + ' / ' + draft.value.length + ' 条'],
  ['存在差异', different.value.length + ' 条'],
  ['盘盈', up.value + ' 件'],
  ['盘亏', up.value - net.value + ' 件']
])
function qtyChanged(l: Line) {
  l.layers =
    l.qty == null ? undefined : l.qty === l.row.qty ? l.row.layers : Math.ceil(l.qty / l.row.piecesPerLayer)
}
function unchanged(l: Line) {
  l.qty = l.row.qty
  l.layers = l.row.layers
}
async function fillRest() {
  try {
    await ElMessageBox.confirm(
      '请确认已经逐一清点剩余行，现场件数和层数与账面完全一致。已录入的值会保留。',
      '核对未录入行',
      { confirmButtonText: '已核对，一致', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  for (const l of draft.value) if (l.qty == null && l.layers == null) unchanged(l)
}
async function switchRange(scope: 'single' | 'area' | 'all', selectedArea = area.value) {
  if (scope === props.scope && selectedArea === area.value) return
  if (counted.value || note.value || draft.value.some((r) => r.note || r.qty != null || r.layers != null)) {
    try {
      await ElMessageBox.confirm('切换范围后需要重新清点，当前未提交的内容会清空。', '更换盘点范围', {
        confirmButtonText: '切换',
        cancelButtonText: '取消'
      })
    } catch {
      return
    }
  }
  area.value = selectedArea
  emit('switch', scope)
}
const problem = computed(() => {
  if (!draft.value.length) return '所选范围暂无在库堆垛。'
  if (counted.value !== draft.value.length)
    return '还有 ' + (draft.value.length - counted.value) + ' 条未完成，请逐条核对。'
  for (const l of draft.value) {
    if ((l.qty === 0) !== (l.layers === 0)) return l.row.stack + ' 的件数与层数须同时为零或同时为正。'
    if (
      (changed(l) || l.layers !== Math.ceil(l.qty! / l.row.piecesPerLayer)) &&
      !l.note.trim() &&
      !note.value.trim()
    )
      return l.row.stack + ' 需要差异或特殊摆放说明。'
  }
  const bytes = new TextEncoder().encode(JSON.stringify(body())).length
  if (bytes > 64500) return '本次数据量较大，请精简说明或按更小范围盘点。'
  return ''
})
function body() {
  return {
    scope: props.scope,
    area: props.scope === 'area' ? area.value : undefined,
    note: note.value,
    lines: draft.value.map(({ row, qty, layers, note }) => ({
      stack: row.stack,
      batch: row.batch,
      version: row.version,
      qty,
      layers,
      note
    }))
  }
}
async function confirm() {
  if (problem.value) return
  const work = await submit('/stocktakes', body())
  if (work) {
    ElMessage.success('批量盘点已提交，等待复核')
    await router.push({ path: '/mine', query: { id: work.id } })
  }
}
</script>
<template>
  <WorkPage
    action="盘点申请"
    order-code="PD"
    total-label="盘点净差异"
    :total="(net > 0 ? '+' : '') + net + ' 件'"
    :rows="rows"
    :loading="loading"
    :load-error="loadError"
    :post-error="error"
    :problem="problem"
    warning="复核前不改变库存。任一堆垛有变动时整单停止，须重新核对。"
    :submitting="saving"
    :receipt="null"
    @confirm="confirm"
    @reload="reload"
    @reset="setup"
  >
    <section class="art-card wh-card">
      <div class="wh-head">
        <h2>库存盘点</h2>
        <div class="row">
          <span class="muted">盘点人 {{ user?.displayName }}</span>
          <el-radio-group
            :model-value="scope"
            size="small"
            aria-label="盘点范围"
            @change="switchRange($event as 'single' | 'area' | 'all')"
          >
            <el-radio-button value="single">单垛盘点</el-radio-button
            ><el-radio-button value="area">分区盘点</el-radio-button
            ><el-radio-button value="all">全库盘点</el-radio-button>
          </el-radio-group>
        </div>
      </div>
      <div class="panel-title">
        <div class="row">
          <el-select
            v-if="scope === 'area'"
            :model-value="area"
            style="width: 115px"
            aria-label="盘点区域"
            @change="switchRange('area', $event)"
            ><el-option v-for="a in areas" :key="a" :label="a + ' 区'" :value="a"
          /></el-select>
          <el-checkbox v-model="onlyChanges">只看差异（{{ different.length }}）</el-checkbox>
        </div>
        <el-button :disabled="counted === draft.length" @click="fillRest">剩余行均已核对一致</el-button>
      </div>
      <el-table
        :data="onlyChanges ? different : draft"
        :row-key="(l: Line) => itemKey(l.row)"
        max-height="max(240px,calc(100dvh - 359px))"
        size="small"
        empty-text="没有匹配的盘点明细"
      >
        <el-table-column label="位置 / 堆垛" min-width="108"
          ><template #default="{ row: l }"
            >{{ l.row.location }}
            <div class="muted">{{ l.row.stack }}</div></template
          ></el-table-column
        >
        <el-table-column label="半成品 / 批次" min-width="149"
          ><template #default="{ row: l }"
            >{{ l.row.name }}
            <div class="muted">{{ l.row.batch }}</div></template
          ></el-table-column
        >
        <el-table-column label="账面 / 每层" width="100"
          ><template #default="{ row: l }"
            >{{ l.row.qty }} 件 · {{ l.row.layers }} 层
            <div class="muted">每层 {{ l.row.piecesPerLayer }} 件</div></template
          ></el-table-column
        >
        <el-table-column label="实盘件数" width="100"
          ><template #default="{ row: l }"
            ><el-input-number
              v-model="l.qty"
              :aria-label="l.row.stack + ' 实盘件数'"
              :precision="0"
              :min="0"
              :max="1000000"
              :controls="false"
              @change="qtyChanged(l)" /></template
        ></el-table-column>
        <el-table-column label="实盘层数" width="88"
          ><template #default="{ row: l }"
            ><el-input-number
              v-model="l.layers"
              :aria-label="l.row.stack + ' 实盘层数'"
              :precision="0"
              :min="0"
              :max="1000"
              :controls="false" /></template
        ></el-table-column>
        <el-table-column label="差异" width="68"
          ><template #default="{ row: l }"
            ><span :class="{ 'mendhaev-delta': changed(l) }">{{
              !filled(l) ? '—' : difference(l) === 0 && changed(l) ? '层变动' : difference(l)
            }}</span></template
          ></el-table-column
        >
        <el-table-column label="逐行说明" min-width="106"
          ><template #default="{ row: l }"
            ><el-input v-model.trim="l.note" maxlength="180" placeholder="原因" /></template
        ></el-table-column>
        <el-table-column label="操作" width="60"
          ><template #default="{ row: l }"
            ><el-button type="primary" link @click="unchanged(l)">一致</el-button></template
          ></el-table-column
        >
      </el-table>
      <el-input
        v-model.trim="note"
        style="margin-top: 14px"
        maxlength="200"
        show-word-limit
        placeholder="整单盘点说明，可统一填写差异原因"
      />
    </section>
  </WorkPage>
</template>
<style scoped>
.mendhaev-delta {
  color: var(--el-color-warning);
  font-weight: 600;
}
</style>
