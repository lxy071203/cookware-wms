<script setup lang="ts">
import { computed, ref, reactive } from 'vue'
import { ElMessage } from 'element-plus'
import { api, newKey, type Stack } from '@/api'
import { overview, editor, errorText } from '@/model'
import { today } from '@/views/warehouse/warehouse'
const props = defineProps<{ row: Stack }>()
const emit = defineEmits<{ changed: [] }>()
const options = computed(() => [
  '移垛',
  '调整状态',
  '补码',
  '追加批次',
  props.row.obstructionNote ? '解除占道' : '登记占道'
])
const visible = ref(false),
  action = ref(''),
  saving = ref(false),
  error = ref(''),
  key = ref('')
const empty = () => ({
  location: '',
  status: '',
  reason: '',
  label: '',
  newBatch: '',
  productionDate: today(),
  source: '',
  layers: 1,
  piecesPerLayer: 1,
  qty: 1,
  height: 0,
  weight: 0,
  note: '',
  confirmed: false
})
const form = reactive(empty())
const spaces = computed(() => overview.value.locations.filter((l) => l.active && !l.stack))
function open(command: string) {
  action.value = command
  const row = props.row
  error.value = ''
  key.value = newKey()
  Object.assign(form, empty(), {
    status: row.status,
    label: row.label || row.stack,
    source: row.source,
    piecesPerLayer: row.piecesPerLayer,
    qty: row.piecesPerLayer,
    height: row.height,
    weight: row.weight
  })
  visible.value = true
}
async function save() {
  if (saving.value) return
  saving.value = true
  const row = props.row
  try {
    await api(
      action.value === '追加批次' ? '/mix' : '/stacks',
      { stack: row.stack, batch: row.batch, version: row.version, action: action.value, ...form },
      key.value
    )
    ElMessage.success(action.value + '成功')
    visible.value = false
    emit('changed')
  } catch (e) {
    error.value = errorText(e)
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <el-dropdown v-if="editor" trigger="click" @command="open">
    <el-button>管理堆垛<WIcon name="arrow-down-s-line" :size="16" /></el-button>
    <template #dropdown
      ><el-dropdown-menu
        ><el-dropdown-item v-for="key in options" :key="key" :command="key">{{
          key
        }}</el-dropdown-item></el-dropdown-menu
      ></template
    >
  </el-dropdown>
  <el-dialog v-model="visible" :title="action + ' · ' + row.stack" width="540px" append-to-body>
    <el-form label-position="top" @submit.prevent="save">
      <el-form-item v-if="action === '移垛'" :label="'当前位置 ' + row.location + '，请选择目标空位'">
        <el-select v-model="form.location" filterable placeholder="选择目标位置">
          <el-option
            v-for="p in spaces"
            :key="p.code"
            :value="p.code"
            :label="p.code + ' · 限 ' + p.maxLayers + ' 层 / ' + p.maxHeight + ' cm / ' + p.capacity + ' 件'"
          />
        </el-select>
      </el-form-item>
      <template v-else-if="action === '调整状态'">
        <el-form-item label="堆垛状态"
          ><el-radio-group v-model="form.status"
            ><el-radio-button v-for="s in ['待包装', '待检', '暂停']" :key="s" :value="s">{{
              s
            }}</el-radio-button></el-radio-group
          ></el-form-item
        >
        <el-form-item label="变更说明"
          ><el-input v-model.trim="form.reason" placeholder="请填写实物复核结果或暂停原因" maxlength="200"
        /></el-form-item>
      </template>
      <template v-else-if="action === '登记占道' || action === '解除占道'">
        <el-alert
          :title="row.location + ' · ' + (row.obstructionNote || '请记录现场可见的通道占用情况')"
          type="warning"
          :closable="false"
        />
        <el-form-item :label="row.obstructionNote ? '清障复核说明' : '占道情况'" required>
          <el-input v-model.trim="form.reason" type="textarea" maxlength="200" show-word-limit />
        </el-form-item>
      </template>
      <el-form-item v-else-if="action === '补码'" label="标签编号"
        ><el-input v-model.trim="form.label" maxlength="80"
      /></el-form-item>
      <template v-else-if="action === '追加批次'">
        <el-alert
          type="warning"
          show-icon
          :closable="false"
          :title="'将新增 ' + row.name + ' 的另一批次。须按批次分层并单独贴签。'"
        />
        <div class="form-pair">
          <el-form-item label="追加批次号"
            ><el-input v-model.trim="form.newBatch" placeholder="留空自动生成"
          /></el-form-item>
          <el-form-item label="生产日期"
            ><el-date-picker v-model="form.productionDate" value-format="YYYY-MM-DD" :clearable="false"
          /></el-form-item>
          <el-form-item label="来源工序"><el-input v-model.trim="form.source" /></el-form-item>
          <el-form-item label="追加层数"
            ><el-input-number v-model="form.layers" :min="1" :precision="0" controls-position="right"
          /></el-form-item>
          <el-form-item label="每层件数"
            ><el-input-number v-model="form.piecesPerLayer" :min="1" :precision="0" controls-position="right"
          /></el-form-item>
          <el-form-item label="实际追加数量（件）"
            ><el-input-number v-model="form.qty" :min="1" :precision="0" controls-position="right"
          /></el-form-item>
          <el-form-item label="合垛后高度（cm）"
            ><el-input-number v-model="form.height" :min="row.height" controls-position="right"
          /></el-form-item>
          <el-form-item label="合垛后重量（kg）"
            ><el-input-number v-model="form.weight" :min="row.weight" controls-position="right"
          /></el-form-item>
        </div>
        <el-input v-model.trim="form.note" maxlength="200" placeholder="记录混垛原因与批次隔层位置" />
        <el-checkbox v-model="form.confirmed">已在现场核对批次和合垛后实测值</el-checkbox>
      </template>
      <el-alert v-if="error" :closable="false" type="error" :title="error" />
    </el-form>
    <template #footer
      ><el-button @click="visible = false">取消</el-button
      ><el-button :loading="saving" type="primary" @click="save">{{
        action === '追加批次' ? '确认转入' : '保存'
      }}</el-button></template
    >
  </el-dialog>
</template>
