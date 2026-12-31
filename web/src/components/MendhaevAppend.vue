<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { can, type Receipt, type Stack } from '@/api'
import { overview } from '@/model'
import { useSubmission } from '@/workflow'
// 打开时冻结原垛版本。后台刷新不能把旧的实测结果套到新库存上。
const props = defineProps<{ row: Stack }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const row = { ...props.row }
const { saving, error, submit } = useSubmission<Receipt>()
const receipt = ref<Receipt>()
const form = reactive({
  qty: undefined as number | undefined,
  layers: row.layers,
  height: undefined as number | undefined,
  weight: undefined as number | undefined,
  note: ''
})
const total = computed(() => row.qty + (form.qty || 0))
const expected = computed(() => Math.ceil(total.value / row.piecesPerLayer))
watch(expected, (n) => (form.layers = Math.max(row.layers, n)))
const location = computed(() => overview.value.locations.find((l) => l.code === row.location))
const others = computed(() =>
  overview.value.stacks.filter((i) => i.stack === row.stack && i.batch !== row.batch)
)
const allQty = computed(() => others.value.reduce((n, r) => n + r.qty, total.value))
const allLayers = computed(() => others.value.reduce((n, r) => n + r.layers, form.layers || 0))
const problem = computed(() => {
  const current = overview.value.stacks.find((i) => i.stack === row.stack && i.batch === row.batch)
  if (!current || current.version !== row.version) return '原垛有变动，请关闭并刷新后重新核对。'
  if (row.status === '暂停') return '暂停中的堆垛不可追加。'
  if (!form.qty) return '请输入本次实际追加的件数。'
  if (!form.layers || form.layers < expected.value) return '本批至少需要 ' + expected.value + ' 层。'
  const pos = location.value
  if (
    pos &&
    (allQty.value > pos.capacity ||
      allLayers.value > pos.maxLayers ||
      (form.height || 0) > pos.maxHeight ||
      (form.weight || 0) > pos.maxWeight)
  )
    return '追加后整垛超出托盘位限制，请分垛转入。'
  if (!form.height || form.height < row.height || !form.weight || form.weight <= row.weight)
    return '请填写追加后整垛实测值。高度不能减少，总重须大于原重量。'
  if (form.layers !== expected.value && !form.note.trim()) return '实际层数与按件计算的层数不同，请注明原因。'
  return ''
})
async function save() {
  if (receipt.value || problem.value) return
  const result = await submit('/appends', {
    stack: row.stack,
    batch: row.batch,
    version: row.version,
    ...form
  })
  if (result) {
    receipt.value = result
    emit('changed')
  }
}
</script>
<template>
  <el-dialog
    :model-value="true"
    :title="'同批追加 · ' + row.stack"
    width="570px"
    append-to-body
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    @close="emit('close')"
  >
    <div v-if="receipt" class="grid">
      <el-alert
        type="success"
        show-icon
        :closable="false"
        :title="'追加成功，本批结存 ' + receipt.qty + ' 件'"
      />
      <div class="row">
        转入单
        <router-link
          v-if="can('ledger')"
          class="link"
          :to="{ path: '/transactions', query: { q: receipt.order } }"
          >{{ receipt.order }}</router-link
        >
        <strong v-else>{{ receipt.order }}</strong> · {{ receipt.stack }} / {{ receipt.batch }}
      </div>
    </div>
    <template v-else>
      <div class="summary">
        <div>
          <strong>{{ row.name }} · {{ row.spec }}</strong
          >　{{ row.batch }} · {{ row.location }}
        </div>
        <div>
          本批 {{ row.qty }} 件，{{ row.layers }} 层，每满层 {{ row.piecesPerLayer }} 件。整垛原高
          {{ row.height }} cm，重 {{ row.weight }} kg{{ row.estimated ? '（估算）' : '' }}。
        </div>
        <div v-if="location" class="muted">
          限 {{ location.capacity }} 件、{{ location.maxLayers }} 层、{{ location.maxHeight }} cm、{{
            location.maxWeight
          }}
          kg。{{ location.note }}
        </div>
      </div>
      <el-form label-position="top" :model="form" @submit.prevent="save">
        <div class="form-pair">
          <el-form-item label="本次追加件数" required
            ><el-input-number
              v-model="form.qty"
              :min="1"
              :precision="0"
              controls-position="right"
              placeholder="只填新增加的件数"
          /></el-form-item>
          <el-form-item label="追加后本批总层数" required
            ><el-input-number
              v-model="form.layers"
              :min="row.layers"
              :max="1000"
              :precision="0"
              controls-position="right"
          /></el-form-item>
          <el-form-item label="追加后整垛高度（cm）" required
            ><el-input-number
              v-model="form.height"
              :min="0.01"
              :precision="2"
              controls-position="right"
              placeholder="实测整垛高度"
          /></el-form-item>
          <el-form-item label="追加后整垛重量（kg）" required
            ><el-input-number
              v-model="form.weight"
              :min="0.01"
              :precision="2"
              controls-position="right"
              placeholder="实测整垛重量"
          /></el-form-item>
        </div>
        <el-form-item label="追加说明" :required="expected !== form.layers"
          ><el-input v-model.trim="form.note" maxlength="300" placeholder="可记录补满顶层或特殊摆放情况"
        /></el-form-item>
      </el-form>
      <p v-if="form.qty">
        本批 {{ row.qty }} → <strong>{{ total }} 件</strong>，整垛合计 {{ allQty }} 件、{{
          allLayers
        }}
        层，状态保持{{ row.status }}。
      </p>
      <el-alert
        v-if="error || problem"
        :type="error ? 'error' : 'info'"
        :closable="false"
        :title="error || problem"
      />
    </template>
    <template #footer
      ><el-button :disabled="saving" @click="emit('close')">{{ receipt ? '完成' : '取消' }}</el-button
      ><el-button v-if="!receipt" type="primary" :loading="saving" :disabled="!!problem" @click="save"
        >确认追加</el-button
      ></template
    >
  </el-dialog>
</template>
<style scoped>
.summary {
  padding: 12px 16px;
  background: var(--el-fill-color-light);
  border-radius: 8px;
  margin-bottom: 16px;
  line-height: 1.9;
  overflow-wrap: anywhere;
}
</style>
