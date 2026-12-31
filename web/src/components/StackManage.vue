<script setup lang="ts">
import { computed, ref, reactive } from 'vue'
import { ElMessage } from 'element-plus'
import { can, api, newKey, type Stack } from '@/api'
import { overview, errorText } from '@/model'
import { today } from '@/views/warehouse/warehouse'
import MendhaevAppend from './MendhaevAppend.vue'
const append = ref<Stack>()
const snapshot = ref<Stack>()
const props = defineProps<{ row: Stack }>()
const emit = defineEmits<{ changed: [] }>()
const options = computed(() => [
  ...(can('stacks') ? ['移垛', '补码', props.row.obstructionNote ? '解除占道' : '登记占道'] : []),
  ...(can('inbound') && props.row.status !== '暂停' ? ['同批追加', '追加批次'] : [])
])
const visible = ref(false),
  action = ref(''),
  saving = ref(false),
  error = ref(''),
  key = ref('')
const empty = () => ({
  location: '',
  reason: '',
  label: '',
  newBatch: '',
  productionDate: today(),
  source: '',
  layers: 1,
  piecesPerLayer: 1,
  qty: 1,
  height: undefined as number | undefined,
  weight: undefined as number | undefined,
  note: '',
  confirmed: false
})
const form = reactive(empty())
const spaces = computed(() => overview.value.locations.filter((l) => l.active && !l.stack))
function open(command: string) {
  if (command === '同批追加') {
    append.value = { ...props.row }
    return
  }
  snapshot.value = { ...props.row }
  action.value = command
  const row = props.row
  error.value = ''
  key.value = newKey()
  Object.assign(form, empty(), {
    label: row.label || row.stack,
    source: row.source,
    piecesPerLayer: row.piecesPerLayer,
    qty: row.piecesPerLayer
  })
  visible.value = true
}
async function save() {
  if (saving.value || !snapshot.value) return
  const row = snapshot.value
  if (row.stack !== props.row.stack || row.batch !== props.row.batch || row.version !== props.row.version) {
    error.value = '原垛有变动，请关闭后重新核对。'
    return
  }
  if (
    action.value === '追加批次' &&
    (!form.height || !form.weight || form.weight <= row.weight || form.height < row.height)
  ) {
    error.value = '请填写合垛后整垛的实测高度和重量。高度不能减少，总重须大于原重量。'
    return
  }
  saving.value = true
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
  <el-dropdown v-if="options.length" trigger="click" @command="open">
    <el-button>管理堆垛<WIcon name="arrow-down-s-line" :size="16" /></el-button>
    <template #dropdown
      ><el-dropdown-menu
        ><el-dropdown-item v-for="key in options" :key="key" :command="key">{{
          key
        }}</el-dropdown-item></el-dropdown-menu
      ></template
    >
  </el-dropdown>
  <MendhaevAppend v-if="append" :row="append" @close="append = undefined" @changed="emit('changed')" />
  <el-dialog
    :close-on-click-modal="false"
    v-model="visible"
    :title="action + ' · ' + row.stack"
    width="540px"
    append-to-body
  >
    <el-form label-position="top" @submit.prevent="save">
      <el-form-item v-if="action === '移垛'" :label="'当前位置 ' + row.location + '，请选择目标空位'">
        <el-select v-model="form.location" filterable placeholder="选择目标位置">
          <el-option
            v-for="p in spaces"
            :key="p.code"
            :value="p.code"
            :label="
              p.code +
              ' · 限 ' +
              p.maxLayers +
              ' 层 / ' +
              p.maxHeight +
              ' cm / ' +
              p.capacity +
              ' 件' +
              (p.note ? ' · ' + p.note : '')
            "
          />
        </el-select>
      </el-form-item>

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
          :title="
            '将新增 ' +
            row.name +
            ' 的另一批次。须按批次分层并单独贴签。原高 ' +
            row.height +
            ' cm，原重 ' +
            row.weight +
            ' kg。'
          "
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
            ><el-input-number
              v-model="form.height"
              :min="0.01"
              :precision="2"
              placeholder="实测整垛高度"
              controls-position="right"
          /></el-form-item>
          <el-form-item label="合垛后重量（kg）"
            ><el-input-number
              v-model="form.weight"
              :min="0.01"
              :precision="2"
              placeholder="实测整垛总重"
              controls-position="right"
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
