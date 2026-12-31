<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { can, type Location } from '@/api'
import { overview, refreshOverview } from '@/model'
import { stateNames, stateColors, workTitles, countSummary, useSubmission, type Work } from '@/workflow'
const props = defineProps<{ work: Work; names: Record<string, string>; changed: boolean }>()
const emit = defineEmits<{ close: []; refresh: []; done: [value: Work] }>()
const w = props.work,
  p = w.payload
const { saving, error, submit } = useSubmission<Work>()
const comment = ref('')
const product = computed(() => overview.value.products.find((i) => i.code === p.product))
const places = computed(() => overview.value.locations.filter((i) => i.active && !i.stack))
const form = reactive({
  location: '',
  piecesPerLayer: undefined as number | undefined,
  layers: undefined as number | undefined,
  height: undefined as number | undefined,
  weight: undefined as number | undefined,
  separator: '',
  label: '',
  stack: '',
  note: ''
})
const location = computed(() => places.value.find((i) => i.code === form.location))
const receiving = w.kind === 'inbound' && w.canReview
watch(
  product,
  (row) => {
    if (receiving && row && !form.piecesPerLayer) form.piecesPerLayer = row.piecesPerLayer
  },
  { immediate: true }
)
watch(
  () => form.piecesPerLayer,
  (n) => {
    if (n && p.qty) form.layers = Math.ceil(p.qty / n)
  },
  { immediate: true }
)
const irregular = computed(
  () => !!(form.piecesPerLayer && form.layers && form.layers * form.piecesPerLayer !== p.qty)
)
function exceeds(l: Location) {
  if ((p.qty || 0) > l.capacity) return '超过托盘位容量'
  if ((form.layers || 0) > l.maxLayers) return '超过层数上限'
  if ((form.height || 0) > l.maxHeight) return '超过堆高上限'
  if ((form.weight || 0) > l.maxWeight) return '超过承重上限'
  return ''
}
const supply = computed(() => (w.allocations || []).reduce((a, i) => a + i.qty, 0))
const problem = computed(() => {
  if (!w.canReview) return ''
  if (props.changed) return '记录或领用分配有变化，请重新核对。'
  if (w.kind === 'outbound' && supply.value !== p.qty)
    return '目前仅可领 ' + supply.value + ' 件，暂时无法发足。可等补货后重新核对，或填写原因驳回。'
  if (!receiving) return ''
  if (!product.value?.active) return '请核对半成品是否可用'
  if (!places.value.length) return '当前没有可用空位。'
  if (!form.piecesPerLayer || !form.layers) return '请填每层件数和实放层数。'
  if (!form.location) return '请选择收货托盘位。'
  if (!location.value) return '所选位置已不可用，请重新选择。'
  if (exceeds(location.value)) return exceeds(location.value)
  if (!form.height || !form.weight || !form.separator.trim()) return '请核对实测堆高、总重和隔层材料。'
  if (irregular.value && !form.note.trim()) return '数量与满层计算不同，请注明原因。'
  return ''
})
const lines = p.lines || []
const changedLines = lines.filter((l) => l.qty !== l.beforeQty || l.layers !== l.beforeLayers)
const onlyChanges = ref(false)
const effect = computed(() => {
  switch (w.kind) {
    case 'inbound':
      return '确认在 ' + form.location + ' 收货 ' + p.qty + ' 件，整垛将设为待检。'
    case 'outbound':
      return '按清单发往 ' + p.target + '，库存合计减少 ' + p.qty + ' 件。'
    case 'quality':
      return '整垛 ' + p.stack + ' 将由' + p.beforeStatus + '改为' + p.status + '。'
    case 'stocktake':
      return changedLines.length
        ? '按实际盘点结果调整 ' + changedLines.length + ' 条库存。' + countSummary(lines)
        : '本次账实一致，生成盘点单，库存保持不变。'
    case 'reversal':
      return '冲销原单 ' + p.order + '，本批库存由 ' + p.afterQty + ' 件恢复到 ' + p.beforeQty + ' 件。'
  }
})
const orderLinks = computed(() => Array.from(new Set(w.receipts.map((r) => r.order))))
const hasRows = computed(() => w.receipts.some((r) => r.stack))
const labels = {
  inbound: '确认收货',
  outbound: '确认发料',
  stocktake: '通过盘点',
  quality: '同意解除暂停',
  reversal: '确认红冲'
}
const confirming = ref(false)
async function decide(action: 'approve' | 'reject' | 'cancel') {
  if (saving.value || confirming.value || props.changed || (action === 'approve' && problem.value)) return
  if (action === 'reject' && !comment.value.trim()) {
    error.value = '请在处理意见中填写驳回原因。'
    return
  }
  const title = action === 'approve' ? labels[w.kind] : action === 'reject' ? '驳回申请' : '撤回申请'
  confirming.value = true
  try {
    await ElMessageBox.confirm(
      action === 'approve' ? effect.value : '确认' + title + ' ' + w.id + '？本次申请将结束，库存保持不变。',
      title,
      {
        type: 'warning',
        confirmButtonText: '确认' + (action === 'approve' ? '办理' : action === 'reject' ? '驳回' : '撤回'),
        cancelButtonText: '返回核对'
      }
    )
  } catch {
    return
  } finally {
    confirming.value = false
  }
  if (props.changed) return
  const result = await submit('/decisions', {
    id: w.id,
    action,
    comment: comment.value.trim(),
    ...(action === 'approve' && receiving ? { placement: { ...form } } : {}),
    ...(action === 'approve' && w.kind === 'outbound' ? { allocations: w.allocations } : {})
  })
  if (result) {
    ElMessage.success(workTitles[w.kind] + ' · ' + stateNames[result.status])
    emit('done', result)
  }
}
function sync() {
  void refreshOverview()
  emit('refresh')
}
</script>
<template>
  <el-drawer
    :model-value="true"
    append-to-body
    size="min(730px, 100vw)"
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    @close="emit('close')"
  >
    <template #header
      ><div class="row">
        <strong>{{ workTitles[w.kind] }}</strong><el-tag :type="stateColors[w.status]">{{
          w.canReview ? '待我处理' : stateNames[w.status]
        }}</el-tag
        ><span class="muted">{{ w.id }}</span>
      </div></template
    >
    <div class="grid decision">
      <el-alert
        v-if="changed"
        type="warning"
        :closable="false"
        title="记录或领用分配已更新。请重新核对后再办理。"
      />
      <el-descriptions border :column="2" label-width="92px">
        <el-descriptions-item label="提交人">{{ w.applicant }}</el-descriptions-item>
        <el-descriptions-item label="提交时间">{{ w.createdAt }}</el-descriptions-item>
        <el-descriptions-item v-if="p.product" label="半成品" :span="2"
          >{{ names[p.product] || '' }} {{ p.product }}</el-descriptions-item
        >
        <el-descriptions-item v-if="p.stack" label="堆垛号"
          >{{ p.stack }} · {{ p.location }}</el-descriptions-item
        >
        <el-descriptions-item v-if="p.qty" label="数量">{{ p.qty }} 件</el-descriptions-item>
        <el-descriptions-item v-if="p.source" label="来源工序">{{ p.source }}</el-descriptions-item>
        <el-descriptions-item v-if="p.target" label="领用去向">{{ p.target }}</el-descriptions-item>
        <el-descriptions-item v-if="p.productionDate" label="生产日期">{{
          p.productionDate
        }}</el-descriptions-item>
        <el-descriptions-item v-if="w.kind === 'inbound' || w.kind === 'reversal'" label="批次号">{{
          p.batch || w.receipts[0]?.batch || '收货时自动生成'
        }}</el-descriptions-item>
        <el-descriptions-item v-if="p.scope" label="范围" :span="2"
          >{{ p.scope === 'all' ? '全库' : p.scope === 'area' ? p.area + ' 区' : '单垛' }} ·
          {{ countSummary(lines) }}</el-descriptions-item
        >
        <el-descriptions-item v-if="p.order" label="原单号">
          <router-link
            v-if="can('ledger')"
            class="link"
            :to="{ path: '/transactions', query: { q: p.order } }"
            >{{ p.order }}</router-link><span v-else>{{ p.order }}</span>
        </el-descriptions-item>
        <el-descriptions-item v-if="p.order" label="冲销影响" :span="2"
          >{{ p.afterQty }} → {{ p.beforeQty }} 件 · 保留原始单据和反向流水</el-descriptions-item
        >
        <el-descriptions-item v-if="p.beforeStatus" label="整垛状态" :span="2"
          >{{ p.beforeStatus }} → {{ p.status }}</el-descriptions-item
        >
        <el-descriptions-item v-if="p.batches" label="涉及批次" :span="2">{{
          p.batches.map((b) => b.batch + ' × ' + b.qty + ' 件').join('、')
        }}</el-descriptions-item>
        <el-descriptions-item v-if="p.note || p.reason" label="提交说明" :span="2">{{
          p.note || p.reason
        }}</el-descriptions-item>
        <el-descriptions-item v-if="w.reviewedAt" label="处理人">{{
          w.reviewer || '直接登记'
        }}</el-descriptions-item>
        <el-descriptions-item v-if="w.reviewedAt" label="处理时间">{{ w.reviewedAt }}</el-descriptions-item>
        <el-descriptions-item v-if="w.comment" label="处理意见" :span="2">{{
          w.comment
        }}</el-descriptions-item>
      </el-descriptions>
      <section v-if="receiving">
        <header class="panel-title">
          <h2>收货摆放</h2>
          <el-tag type="warning">整垛待检</el-tag>
        </header>
        <el-form class="placement" size="default" label-position="top" :model="form">
          <el-form-item label="每层件数" required
            ><el-input-number v-model="form.piecesPerLayer" :min="1" :precision="0" controls-position="right"
          /></el-form-item>
          <el-form-item label="实放层数" required
            ><el-input-number
              v-model="form.layers"
              :min="1"
              :max="1000"
              :precision="0"
              controls-position="right"
          /></el-form-item>
          <el-form-item label="托盘位" required
            ><el-select v-model="form.location" filterable placeholder="选择可用空位"
              ><el-option
                v-for="l in places"
                :key="l.code"
                :value="l.code"
                :label="l.code + ' · ' + l.capacity + ' 件'"
                :disabled="!!exceeds(l)" /></el-select
          ></el-form-item>
          <el-form-item label="堆高（cm）" required
            ><el-input-number
              v-model="form.height"
              :min="0.01"
              :max="10000"
              :precision="2"
              controls-position="right"
              placeholder="实测堆高"
          /></el-form-item>
          <el-form-item label="总重（kg）" required
            ><el-input-number
              v-model="form.weight"
              :min="0.01"
              :max="100000"
              :precision="2"
              controls-position="right"
              placeholder="实测总重"
          /></el-form-item>
          <el-form-item label="隔层材料" required
            ><el-select
              v-model="form.separator"
              allow-create
              filterable
              default-first-option
              placeholder="选择或输入材料"
              ><el-option
                v-for="s in ['纸板', '泡棉', '蓝色保护布', '红色保护布', '纸板 + 保护布']"
                :key="s"
                :label="s"
                :value="s" /></el-select
          ></el-form-item>
          <p v-if="location" class="wide muted">
            {{ location.code }} 最多 {{ location.capacity }} 件，限 {{ location.maxLayers }} 层、{{
              location.maxHeight
            }}
            cm，承重 {{ location.maxWeight }} kg。{{ location.note }}
          </p>
          <el-form-item label="堆垛号"
            ><el-input v-model="form.stack" maxlength="40" placeholder="留空自动生成"
          /></el-form-item>
          <el-form-item label="标签编号"
            ><el-input v-model="form.label" maxlength="80" placeholder="留空沿用堆垛号"
          /></el-form-item>
          <el-form-item label="收货备注" :required="irregular"
            ><el-input
              v-model="form.note"
              maxlength="300"
              :placeholder="irregular ? '请说明不满层等原因' : '选填'"
          /></el-form-item>
        </el-form>
      </section>
      <section v-if="w.allocations">
        <header class="panel-title">
          <h2>按生产日期先进先出</h2>
          <span class="muted">本次发料 {{ supply }} / {{ p.qty }} 件</span>
        </header>
        <el-table :data="w.allocations" max-height="320">
          <el-table-column label="堆垛 / 批次" min-width="153"
            ><template #default="{ row }"
              >{{ row.stack }}
              <div class="muted">{{ row.batch }}</div></template
            ></el-table-column
          >
          <el-table-column prop="location" label="托盘位" width="125" /><el-table-column
            prop="productionDate"
            label="生产日期"
            min-width="120"
          />
          <el-table-column prop="available" label="可领" align="right" width="75" /><el-table-column
            prop="qty"
            label="本次领用"
            align="right"
            width="99"
          />
        </el-table>
      </section>
      <section v-if="lines.length">
        <header class="panel-title">
          <h2>盘点明细</h2>
          <el-checkbox v-model="onlyChanges" :disabled="!changedLines.length"
            >仅看差异（{{ changedLines.length }}）</el-checkbox
          >
        </header>
        <el-table :data="onlyChanges ? changedLines : lines" max-height="350">
          <el-table-column label="托盘位 / 堆垛 / 批次" min-width="165"
            ><template #default="{ row }"
              >{{ row.location }} · {{ row.stack }}
              <div class="muted">{{ row.batch }}</div>
              <div class="muted">{{ names[row.product] || row.product }}</div></template
            ></el-table-column
          >
          <el-table-column label="账面 → 实盘" min-width="130"
            ><template #default="{ row }"
              >{{ row.beforeQty }} → {{ row.qty }} 件
              <div class="muted">{{ row.beforeLayers }} → {{ row.layers }} 层</div></template
            ></el-table-column
          >
          <el-table-column label="差异" width="85" align="right"
            ><template #default="{ row }"
              ><el-text
                :type="row.qty === row.beforeQty ? 'info' : row.qty > row.beforeQty ? 'success' : 'danger'"
                >{{ row.qty > row.beforeQty ? '+' : '' }}{{ row.qty - row.beforeQty }}</el-text
              ></template
            ></el-table-column
          >
          <el-table-column label="说明" min-width="130"
            ><template #default="{ row }">{{ row.note || '—' }}</template></el-table-column
          >
        </el-table>
      </section>
      <section v-if="w.receipts.length">
        <header class="panel-title">
          <h2>关联单据</h2>
          <span class="muted">{{ hasRows ? '数量为办理后本批结存' : '盘点账实一致，无库存变动' }}</span>
        </header>
        <div v-for="order in orderLinks" :key="order" class="row receipt">
          <router-link
            v-if="can('ledger') && hasRows"
            class="link"
            :to="{ path: '/transactions', query: { q: order } }"
            >{{ order }}</router-link><strong v-else>{{ order }}</strong>
          <span v-for="r in w.receipts.filter((r) => r.order === order && r.stack)" :key="r.stack + r.batch"
            >{{ r.stack }} · {{ r.batch }} · {{ r.qty }} 件</span
          >
        </div>
      </section>
      <el-input
        aria-label="处理意见"
        v-if="w.canReview"
        v-model="comment"
        type="textarea"
        :rows="2"
        maxlength="300"
        show-word-limit
        placeholder="处理意见，驳回时请填写原因"
        @input="error = ''"
      />
      <el-alert
        v-if="w.mine && w.status === 'pending'"
        type="info"
        :closable="false"
        title="申请已提交，等待其他有权限的人员办理。"
      />
    </div>
    <template #footer>
      <div v-if="error || problem" class="hint" role="alert">{{ error || problem }}</div>
      <div class="decision-actions">
        <el-button v-if="changed || error" :disabled="saving" @click="sync">重新核对</el-button>
        <el-button :disabled="saving" @click="emit('close')">关闭</el-button>
        <el-button
          v-if="w.mine && w.status === 'pending'"
          :loading="saving"
          :disabled="changed"
          @click="decide('cancel')"
          >撤回申请</el-button
        >
        <template v-if="w.canReview">
          <el-button type="danger" plain :disabled="changed || saving" @click="decide('reject')"
            >驳回</el-button
          >
          <el-button type="primary" :loading="saving" :disabled="!!problem" @click="decide('approve')">{{
            labels[w.kind]
          }}</el-button>
        </template>
      </div>
    </template>
  </el-drawer>
</template>
<style scoped>
.decision {
  overflow-wrap: anywhere;
}
.decision :deep(.el-descriptions__table) {
  table-layout: fixed;
}
.placement {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 14px;
}
.wide {
  grid-column: 1/-1;
  margin: 0 0 12px;
}
.receipt {
  padding: 7px 0;
  flex-wrap: wrap;
}
.hint {
  font-size: 13px;
  color: var(--el-color-danger);
  margin-bottom: 10px;
  text-align: left;
}
.decision-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.decision-actions .el-button {
  margin: 0;
}
@media (min-width: 1001px) and (max-height: 700px) {
  .decision {
    gap: 12px;
  }
  .placement :deep(.el-form-item) {
    margin-bottom: 10px;
  }
  .placement :deep(.el-form-item__label) {
    margin-bottom: 3px;
    line-height: 20px;
  }
  .placement .wide {
    margin-bottom: 6px;
  }
  .decision .panel-title {
    margin-bottom: 9px;
  }
  .decision :deep(.el-descriptions__cell) {
    padding: 5px 10px !important;
  }
}
@media (max-width: 620px) {
  .placement {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
