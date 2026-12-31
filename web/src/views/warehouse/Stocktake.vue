<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { user, type Stack } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import { type Work, useSubmission } from '@/workflow'
import MendhaevBatch from './MendhaevBatch.vue'
import { itemKey, layersText, numberText, statusColor, textOf, useStackList } from './warehouse'
import WorkPage from './WorkPage.vue'

const route = useRoute()
const router = useRouter()
const { stacks, selectedKey, selected, missing, loading, loadError, reload } = useStackList()
const { submit, saving: submitting, error: postError } = useSubmission<Work>()
const scope = ref<'single' | 'area' | 'all'>('single')
const area = ref(textOf(route.query.area))
const quantity = ref<number>()
const layers = ref<number>()

const note = ref('')
const areas = computed(() => [...new Set(stacks.value.map((r) => r.area))].sort())
const choices = computed(() =>
  stacks.value
    .filter((row) => !area.value || row.area === area.value)
    .sort((a, b) => a.location.localeCompare(b.location) || a.batch.localeCompare(b.batch))
)
const expectedLayers = computed(() =>
  selected.value && quantity.value != null
    ? Math.ceil(quantity.value / selected.value.piecesPerLayer)
    : undefined
)
const difference = computed(() =>
  quantity.value != null && selected.value ? quantity.value - selected.value.qty : undefined
)
const special = computed(
  () =>
    !!selected.value &&
    layers.value != null &&
    expectedLayers.value != null &&
    layers.value !== expectedLayers.value
)
const otherBatches = computed(() =>
  stacks.value.some((r) => r.stack === selected.value?.stack && r.batch !== selected.value?.batch)
)
const problem = computed(() => {
  if (!stacks.value.length && !loading.value) return '当前暂无在库堆垛。'
  if (!selected.value) return '请选择待盘点的堆垛及批次。'
  if (quantity.value == null || layers.value == null) return '请录入实盘数量和实盘层数。'
  if ((quantity.value === 0) !== (layers.value === 0)) return '实盘数量和层数应同时为零或同时为正。'
  if (special.value && !textOf(note.value)) return '实盘层数与标准层数不一致，请在备注说明摆放情况。'
  if ((difference.value || layers.value !== selected.value.layers) && !textOf(note.value))
    return '请填写盘点差异说明。'
  return ''
})
const warning = computed(() => {
  if (quantity.value === 0 && selected.value) {
    return otherBatches.value
      ? '本批将清零。同垛其他批次仍保留。'
      : '本垛将清零并释放托盘位 ' + selected.value.location + '。'
  }
  if (difference.value) return '另一名主管或管理员复核通过后才会调整库存。'
  return ''
})
const result = computed(() => {
  const n = difference.value
  if (n === undefined) return '—'
  if (!n) return '账实相符'
  return (n > 0 ? '盘盈 ' : '盘亏 ') + numberText(Math.abs(n)) + ' 件'
})
const summary = computed<[string, string | number][]>(() => {
  const row = selected.value
  return [
    ['半成品', row?.name || ''],
    ['堆垛号', row?.stack || ''],
    ['批次号', row?.batch || ''],
    ['托盘位', row?.location || ''],
    ['账面数量', row ? row.qty + ' 件' : ''],
    ['实盘数量', quantity.value != null ? quantity.value + ' 件' : ''],
    ['实盘层数', layers.value != null ? layers.value + ' 层' : ''],
    ['复核方式', '主管或管理员复核']
  ]
})
function describe(row: Stack) {
  return [row.stack, row.location, row.batch, row.name].join(' · ')
}
function suggestLayers() {
  layers.value = expectedLayers.value
}
function clearCount() {
  quantity.value = undefined
  layers.value = undefined
  note.value = ''
  postError.value = ''
}
async function changeScope(value: 'single' | 'area' | 'all') {
  if (
    scope.value === 'single' &&
    value !== 'single' &&
    (quantity.value != null || layers.value != null || note.value)
  ) {
    try {
      await ElMessageBox.confirm('当前单垛的清点结果还未提交。切换后将清空本次填写的内容。', '更换盘点范围', {
        confirmButtonText: '切换',
        cancelButtonText: '取消'
      })
    } catch {
      return
    }
    clearCount()
  }
  scope.value = value
  if (value === 'single') await reload()
}
function reset() {
  area.value = ''
  selectedKey.value = ''

  missing.value = ''
  clearCount()
  if (Object.keys(route.query).length) router.replace('/stocktake')
}
watch(selectedKey, () => {
  if (selected.value) area.value = selected.value.area
  clearCount()
})
watch(
  () => route.query.area,
  (value) => {
    if (!selected.value) area.value = textOf(value)
  }
)
async function confirm() {
  const row = selected.value
  if (!row || problem.value) return
  const saved = await submit('/stocktakes', {
    scope: 'single',
    lines: [
      {
        stack: row.stack,
        batch: row.batch,
        version: row.version,
        qty: quantity.value,
        layers: layers.value,
        note: textOf(note.value)
      }
    ]
  })
  if (saved) {
    ElMessage.success('已提交复核，库存暂未变动')
    await router.push({ path: '/mine', query: { id: saved.id } })
  }
}
</script>

<template>
  <MendhaevBatch v-if="scope !== 'single'" :scope="scope" :initial-area="area" @switch="changeScope" />
  <WorkPage
    v-else
    action="盘点申请"
    order-code="PD"
    total-label="盘点差异"
    :total="result"
    :rows="summary"
    :loading="loading"
    :load-error="loadError"
    :post-error="postError"
    :problem="problem"
    :warning="warning"
    :submitting="submitting"
    :receipt="null"
    @confirm="confirm"
    @reset="reset"
    @reload="reload"
  >
    <template #total-extra>
      <span v-if="difference != null && selected" class="wh-dim">
        实盘 {{ quantity }} 件 − 账面 {{ selected.qty }} 件
      </span>
    </template>
    <section v-loading="loading" class="art-card wh-card">
      <header class="wh-head">
        <h2 class="wh-title">库存盘点</h2>
        <div class="row">
          <span class="wh-dim">盘点人 {{ user?.displayName }}</span
          ><el-radio-group
            :model-value="scope"
            @update:model-value="changeScope($event as typeof scope)"
            size="small"
            aria-label="盘点范围"
            ><el-radio-button value="single">单垛盘点</el-radio-button
            ><el-radio-button value="area">分区盘点</el-radio-button
            ><el-radio-button value="all">全库盘点</el-radio-button></el-radio-group
          >
        </div>
      </header>
      <el-alert v-if="missing" class="wh-block" :closable="false" type="warning" :title="missing" show-icon />
      <div class="wh-form-grid wh-find">
        <el-form-item label="区域">
          <el-select v-model="area" placeholder="全部区域" clearable @change="selectedKey = ''">
            <el-option v-for="value in areas" :key="value" :label="value + ' 区'" :value="value" />
          </el-select>
        </el-form-item>
        <el-form-item label="堆垛与批次" required>
          <el-select
            v-model="selectedKey"
            placeholder="搜索堆垛号、托盘位、批次或名称"
            filterable
            clearable
            :fit-input-width="true"
          >
            <el-option
              v-for="row in choices"
              :key="itemKey(row)"
              :value="itemKey(row)"
              :label="describe(row)"
              :title="describe(row)"
            />
          </el-select>
        </el-form-item>
      </div>
      <div v-if="selected" class="wh-box">
        <div class="wh-head">
          <div class="wh-actions">
            <span class="wh-bold">{{ selected.name }}</span>
            <el-tag size="small" :type="statusColor(selected.status)">{{ selected.status }}</el-tag>
          </div>
          <el-button
            link
            type="primary"
            @click="router.push({ path: '/map', query: { stack: selected.stack } })"
          >
            平面图定位
          </el-button>
        </div>
        <div class="book">
          <div class="wh-lines">
            <span class="wh-dim">账面数量</span>
            <strong>{{ numberText(selected.qty) }} 件</strong>
          </div>
          <div class="wh-lines">
            <span class="wh-dim">账面层数</span>
            <strong>{{ selected.layers }} 层</strong>
          </div>
          <div class="wh-lines">
            <span class="wh-dim">每满层</span>
            <strong>{{ selected.piecesPerLayer }} 件</strong>
          </div>
        </div>
        <div v-if="otherBatches" class="mixed">混垛请分批清点。本次只调整 {{ selected.batch }}。</div>
      </div>
      <el-empty v-else description="选定堆垛后显示账面信息" :image-size="70" />
    </section>
    <section class="art-card wh-card">
      <header class="wh-head">
        <h2 class="wh-title">实盘记录</h2>
      </header>
      <div class="wh-form-grid">
        <el-form-item label="实盘数量（件）" required>
          <el-input-number
            v-model="quantity"
            :min="0"
            :precision="0"
            :disabled="!selected"
            controls-position="right"
            placeholder="输入实际件数"
            @change="suggestLayers"
          />
        </el-form-item>
        <el-form-item label="实盘层数（含顶层）" required>
          <el-input-number
            v-model="layers"
            :min="0"
            :max="1000"
            :precision="0"
            :disabled="!selected"
            controls-position="right"
            placeholder="核对实际层数"
          />
        </el-form-item>
        <div v-if="selected && quantity != null" class="wh-wide wh-box wh-block">
          <template v-if="special">
            按每层 {{ selected.piecesPerLayer }} 件计算应为
            {{ expectedLayers }} 层。请核对实盘层数并说明差异。
          </template>
          <template v-else>
            {{ layersText(quantity, selected.piecesPerLayer) }}。层数按每满层
            {{ selected.piecesPerLayer }} 件计算，可按现场修改。
          </template>
        </div>
        <el-form-item
          label="盘点说明"
          :required="special || !!difference || !!(selected && layers != null && selected.layers !== layers)"
          class="wh-wide"
        >
          <el-input
            v-model="note"
            type="textarea"
            :rows="2"
            maxlength="300"
            show-word-limit
            :placeholder="special ? '请说明实际层数不一致的原因' : '有差异时请说明原因，复核人由系统记录'"
          />
        </el-form-item>
      </div>
    </section>
  </WorkPage>
</template>

<style scoped>
.wh-page .wh-find {
  grid-template-columns: minmax(130px, 1fr) minmax(0, 3fr);
}
.book {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.book strong {
  font-size: 16px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.mixed {
  margin-top: 12px;
}
.wh-wide:last-child {
  margin-bottom: 0;
}
@media (max-width: 680px) {
  .wh-page .wh-find {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
