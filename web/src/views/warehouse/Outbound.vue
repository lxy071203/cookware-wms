<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Stack } from '@/api'
import { fifoOrder, itemKey, layersText, numberText, textOf, usePost, useStackList } from './warehouse'
import WorkPage from './WorkPage.vue'

const route = useRoute()
const router = useRouter()
const { stacks, selectedKey, selected, missing, loading, loadError, reload } = useStackList()
const { post, submitting, postError, receipt } = usePost('/outbounds')
const product = ref('')
const target = ref('')
const recipient = ref('')
const note = ref('')
const mode = ref<'件' | '层' | '全部'>('件')
const amount = ref<number>()
const available = computed(() => stacks.value.filter((s) => s.status === '待包装').sort(fifoOrder))
const products = computed(() => [...new Map(available.value.map((s) => [s.product, s.name])).entries()])
const candidates = computed(() => available.value.filter((s) => s.product === product.value))
const recommended = computed(() => candidates.value[0])
const nonFifo = computed(
  () => !!recommended.value && !!selected.value && selectedKey.value !== itemKey(recommended.value)
)
const unusual = computed(() => {
  const row = selected.value
  return !!row && row.layers !== Math.ceil(row.qty / row.piecesPerLayer)
})
const requested = computed(() => {
  const row = selected.value
  if (!row) return 0
  if (mode.value === '全部') return row.qty
  if (!amount.value) return 0
  if (mode.value === '层') {
    // 从顶部开始领用，顶层不满时先取出该层的实际件数。
    return (row.topQty || row.piecesPerLayer) + (amount.value - 1) * row.piecesPerLayer
  }
  return amount.value
})
const remainder = computed(() => (selected.value?.qty || 0) - requested.value)
const excess = computed(() =>
  remainder.value < 0 && selected.value
    ? '现有 ' + selected.value.qty + ' 件，申请 ' + requested.value + ' 件，超过可用库存。'
    : ''
)
const noMore = computed(() => !!selected.value && remainder.value === 0 && requested.value > 0)
const otherBatches = computed(() =>
  stacks.value.some((row) => row.stack === selected.value?.stack && row.batch !== selected.value?.batch)
)
const fullLabel = computed(() => (otherBatches.value ? '本批全领' : '整垛领用'))
const summary = computed<[string, string | number][]>(() => {
  const row = selected.value
  return [
    ['半成品', row?.name || ''],
    ['堆垛号', row?.stack || ''],
    ['批次号', row?.batch || ''],
    ['托盘位', row?.location || ''],
    ['领用前', row ? row.qty + ' 件' : ''],
    ['领用后', row && requested.value && remainder.value >= 0 ? remainder.value + ' 件' : ''],
    ['包装线 / 去向', textOf(target.value)],
    ['领用人', textOf(recipient.value)]
  ]
})
const problem = computed(() => {
  if (!loading.value && !available.value.length) return '当前没有待包装且有余量的堆垛。'
  if (selected.value && selected.value.status !== '待包装')
    return '该垛当前为' + selected.value.status + '，不可领用。'
  if (!product.value) return '请选择需要领用的半成品。'
  if (!selected.value || !candidates.value.some((row) => itemKey(row) === selectedKey.value))
    return '请选择可用的堆垛。'
  if (!Number.isSafeInteger(requested.value) || requested.value <= 0) return '请填写本次领用数量。'
  if (excess.value) return excess.value
  if (mode.value === '层' && unusual.value) return '当前堆垛为特殊摆放，请按件领用。'
  if (!textOf(target.value) || !textOf(recipient.value)) return '请填写包装线或去向及领用人。'
  return ''
})
const warning = computed(() => {
  const notes = []
  const best = recommended.value
  if (nonFifo.value && best && selected.value?.status === '待包装') {
    notes.push('非先进先出。推荐 ' + best.stack + '（' + best.batch + '），继续将记录本次改选。')
  }
  if (noMore.value) {
    notes.push(
      otherBatches.value
        ? '本批领完后，同垛其他批次仍保留。'
        : '领完后将释放托盘位 ' + selected.value?.location + '。'
    )
  }
  return notes.join(' ')
})
function choose(row: Stack) {
  if (submitting.value || loading.value) return
  selectedKey.value = itemKey(row)
}
function preferFirst() {
  selectedKey.value = recommended.value ? itemKey(recommended.value) : ''
}
function rowClass({ row }: { row: Stack }) {
  return itemKey(row) === selectedKey.value ? 'wh-chosen' : ''
}
watch(selectedKey, () => {
  if (selected.value) product.value = selected.value.product
  mode.value = '件'
  amount.value = undefined
  postError.value = ''
})
watch(mode, () => {
  amount.value = undefined
})
watch([products, () => route.query.product], ([list, wanted]) => {
  if (!route.query.stack && !product.value && wanted && list.some(([code]) => code === wanted)) {
    product.value = textOf(wanted)
    preferFirst()
  }
})
function reset() {
  product.value = ''
  selectedKey.value = ''
  mode.value = '件'
  amount.value = undefined
  target.value = ''
  recipient.value = ''
  note.value = ''
  postError.value = ''
  missing.value = ''
  if (Object.keys(route.query).length) router.replace('/outbound')
}
async function confirm() {
  const row = selected.value
  if (!row || problem.value) return
  const result = await post({
    stack: row.stack,
    batch: row.batch,
    version: row.version,
    qty: requested.value,
    target: textOf(target.value),
    recipient: textOf(recipient.value),
    note: textOf(note.value),
    nonFifo: nonFifo.value
  })
  if (result) {
    reset()
    await reload()
  }
}
</script>

<template>
  <WorkPage
    action="包装领用"
    order-code="CK"
    total-label="本次领用"
    :total="requested ? numberText(requested) + ' 件' : '—'"
    :rows="summary"
    :loading="loading"
    :load-error="loadError"
    :post-error="postError"
    :problem="problem"
    :warning="warning"
    :submitting="submitting"
    :receipt="receipt"
    @confirm="confirm"
    @reset="reset"
    @reload="reload"
    @close="receipt = null"
  >
    <template #total-extra>
      <div v-if="selected && requested && remainder >= 0" class="wh-dim">
        领用后{{ layersText(remainder, selected.piecesPerLayer) }}
      </div>
    </template>
    <section v-loading="loading" class="art-card wh-card">
      <header class="wh-head">
        <h2 class="wh-title">包装领用</h2>
        <el-tag type="primary" effect="plain" size="small">先进先出</el-tag>
      </header>
      <el-alert v-if="missing" class="wh-block" :closable="false" show-icon type="warning" :title="missing" />
      <el-alert
        v-if="selected && selected.status !== '待包装'"
        class="wh-block"
        :closable="false"
        show-icon
        type="warning"
        :title="selected.stack + ' 当前为' + selected.status + '，请改选待包装堆垛。'"
      />
      <el-form-item label="半成品" required>
        <el-select v-model="product" placeholder="选择可领用的半成品" filterable @change="preferFirst">
          <el-option
            v-for="[code, name] in products"
            :key="code"
            :label="name + ' · ' + code"
            :value="code"
          />
        </el-select>
      </el-form-item>
      <div class="wh-head">
        <span class="wh-bold">可领堆垛{{ product ? '（' + candidates.length + '）' : '' }}</span>
        <span class="wh-dim">先按生产日期，再按转入时间排序</span>
      </div>
      <el-table
        :data="candidates"
        :row-key="itemKey"
        :row-class-name="rowClass"
        class="candidate-table"
        :max-height="340"
        :empty-text="product ? '暂无可领用堆垛' : '选择半成品后显示可领堆垛'"
        @row-click="choose"
      >
        <el-table-column label="选择" width="56" align="center">
          <template #default="{ row }">
            <el-radio
              v-model="selectedKey"
              :value="itemKey(row)"
              :aria-label="'选择 ' + row.stack + ' ' + row.batch"
              name="pick-stack"
              ><span
            /></el-radio>
          </template>
        </el-table-column>
        <el-table-column label="堆垛号 / 托盘位" min-width="145">
          <template #default="{ row, $index }">
            <div class="wh-lines">
              <div class="wh-actions">
                <span class="wh-bold">{{ row.stack }}</span>
                <el-tag v-if="$index === 0" size="small" type="success">推荐</el-tag>
              </div>
              <span class="wh-dim">{{ row.location }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="批次 / 生产日期" min-width="156">
          <template #default="{ row }">
            <div class="wh-lines">
              <span>{{ row.batch }}</span>
              <span class="wh-dim">{{ row.productionDate }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="转入时间" min-width="119">
          <template #default="{ row }">
            <div class="wh-lines">
              <span>{{ row.inboundAt.slice(0, 10) }}</span>
              <span class="wh-dim">{{ row.inboundAt.slice(11) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="可用量" min-width="100" align="right">
          <template #default="{ row }">
            <div class="wh-lines">
              <span class="wh-number wh-bold">{{ row.qty }} 件</span>
              <span class="wh-dim">{{ row.layers }} 层</span>
            </div>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="nonFifo && selected?.status === '待包装'" class="restore">
        <el-button link type="primary" @click="preferFirst">恢复推荐堆垛 {{ recommended?.stack }}</el-button>
      </div>
    </section>

    <section class="art-card wh-card">
      <header class="wh-head">
        <h2 class="wh-title">领用明细</h2>
        <span v-if="selected" class="wh-dim"
          >{{ selected.stack }} · 每满层 {{ selected.piecesPerLayer }} 件</span
        >
      </header>
      <div class="wh-form-grid">
        <el-form-item label="领用方式" class="wh-wide">
          <el-radio-group v-model="mode" :disabled="!selected">
            <el-radio-button value="件">按件</el-radio-button>
            <el-radio-button value="层" :disabled="unusual">按层</el-radio-button>
            <el-radio-button value="全部">{{ fullLabel }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="mode === '层' ? '领用层数' : '领用件数'" required>
          <el-input v-if="mode === '全部'" :model-value="selected?.qty" readonly />
          <el-input-number
            v-else
            v-model="amount"
            :precision="0"
            :min="1"
            controls-position="right"
            :disabled="!selected"
            :placeholder="mode === '层' ? '填写本次领取层数' : '填写本次领取件数'"
          />
        </el-form-item>
        <el-form-item label="领用后余量">
          <el-input
            :model-value="selected && requested && remainder >= 0 ? remainder + ' 件' : '—'"
            readonly
          />
        </el-form-item>
        <div v-if="selected" class="wh-box wh-wide wh-block" aria-live="polite">
          <div v-if="excess" role="alert" class="wh-error">{{ excess }}</div>
          <template v-else>
            <div v-if="unusual">特殊摆放，请按实际件数领用。</div>
            <div v-else>
              当前{{ layersText(selected.qty, selected.piecesPerLayer)
              }}{{ selected.topQty && mode === '层' ? '，先取出不满的顶层。' : '' }}
            </div>
            <div v-if="requested && remainder > 0">
              领用后余 {{ remainder }} 件，{{ layersText(remainder, selected.piecesPerLayer) }}。
            </div>
            <div v-if="otherBatches">混垛仅扣减 {{ selected.batch }} 的库存。</div>
          </template>
        </div>
        <el-form-item label="包装线 / 去向" required>
          <el-input v-model="target" placeholder="填写包装线或领用去向" maxlength="80" clearable />
        </el-form-item>
        <el-form-item label="领用人" required>
          <el-input v-model="recipient" placeholder="填写领用人姓名" maxlength="60" clearable />
        </el-form-item>
        <el-form-item class="wh-wide" label="备注">
          <el-input
            v-model="note"
            type="textarea"
            :rows="2"
            maxlength="300"
            show-word-limit
            placeholder="选填，记录领用用途或改选原因"
          />
        </el-form-item>
      </div>
    </section>
  </WorkPage>
</template>

<style scoped>
.candidate-table :deep(.el-table__row) {
  cursor: pointer;
}
.candidate-table :deep(.wh-chosen > .el-table__cell) {
  background: var(--el-color-primary-light-9);
}
.candidate-table :deep(.el-radio__label) {
  padding: 0;
}
.restore {
  margin-top: 12px;
}
.wh-wide:last-child {
  margin-bottom: 0;
}
@media (min-width: 1200px) {
  .wh-page .wh-form-grid {
    grid-template-columns: 1.3fr 1fr 1fr;
    column-gap: 14px;
  }
  .wh-form-grid .wh-wide:first-child,
  .wh-form-grid .wh-wide:last-child {
    grid-column: auto;
  }
  .wh-form-grid .wh-box {
    display: flex;
    gap: 4px 16px;
    flex-wrap: wrap;
  }
}
</style>
