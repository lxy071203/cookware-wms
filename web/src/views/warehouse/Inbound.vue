<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, type Location, type Product, type Stack, type StackStatus } from '@/api'
import { layersText, numberText, statuses, textOf, today, useData, usePost } from './warehouse'
import MendhaevAppend from '@/components/MendhaevAppend.vue'
import WorkPage from './WorkPage.vue'

const route = useRoute()
const router = useRouter()
const { data, loading, loadError, reload } = useData(
  { products: [] as Product[], locations: [] as Location[], stacks: [] as Stack[] },
  async () => {
    const [products, locations, stacks] = await Promise.all([
      api<Product[]>('/products'),
      api<Location[]>('/locations'),
      api<Stack[]>('/stacks')
    ])
    return { products, locations, stacks }
  }
)
const { post, submitting, postError, receipt } = usePost('/inbounds')
const empty = () => ({
  product: '',
  batch: '',
  productionDate: today(),
  source: '',
  stack: '',
  location: '',
  status: '待包装' as StackStatus,
  label: '',
  separator: '',
  note: '',
  manual: false,
  layers: undefined as number | undefined,
  piecesPerLayer: undefined as number | undefined,
  height: undefined as number | undefined,
  weight: undefined as number | undefined,
  total: undefined as number | undefined
})
const form = reactive(empty())
const products = computed(() => data.value.products.filter((row) => row.active))
const product = computed(() => products.value.find((row) => row.code === form.product))
const vacancies = computed(() => data.value.locations.filter((p) => p.active && !p.stack))
const position = computed(() => vacancies.value.find((p) => p.code === form.location))
const standard = computed(() => (form.layers || 0) * (form.piecesPerLayer || 0))
const total = computed(() => (form.manual ? form.total || 0 : standard.value))
const altered = computed(() => total.value !== standard.value)
const knownLot = computed(() =>
  data.value.stacks.find((row) => row.batch === textOf(form.batch).toUpperCase())
)
const append = ref<Stack>()
const matches = computed(() =>
  data.value.stacks.filter(
    (i) => i.batch === knownLot.value?.batch && i.product === form.product && i.status !== '暂停' && i.qty > 0
  )
)
const separatorOptions = ['纸板', '泡棉', '蓝色保护布', '红色保护布', '纸板 + 保护布']
const codePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/
const dateDisabled = (date: Date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-') > today()

function setProduct() {
  form.piecesPerLayer = product.value?.piecesPerLayer
  form.layers = product.value?.stdLayers
  form.manual = false
  form.total = undefined
  form.batch = ''
}
function changeManual() {
  form.total = form.manual ? standard.value || undefined : undefined
}
function batchOptions(input: string, done: (rows: { value: string }[]) => void) {
  const list = data.value.stacks
    .filter((r) => r.product === form.product && r.batch.toLowerCase().includes(input.toLowerCase().trim()))
    .map((r) => r.batch)
  done([...new Set(list)].slice(0, 12).map((value) => ({ value })))
}
function selectLot() {
  const lot = knownLot.value
  if (!lot) return
  form.productionDate = lot.productionDate
  form.source = lot.source
}
function exceeds(p: Location) {
  if (total.value > p.capacity) return '超出托盘位容量，最多可放 ' + p.capacity + ' 件。'
  if ((form.layers || 0) > p.maxLayers) return '堆垛超层，最多允许 ' + p.maxLayers + ' 层。'
  if ((form.height || 0) > p.maxHeight) return '堆垛超高，限高 ' + p.maxHeight + ' cm。'
  if ((form.weight || 0) > p.maxWeight) return '堆垛超重，承重上限 ' + p.maxWeight + ' kg。'
  return ''
}

const suggestion = computed(() => {
  if (!product.value) return
  const available = vacancies.value
    .filter((p) => !exceeds(p))
    .sort((a, b) => a.code.localeCompare(b.code, 'zh-CN', { numeric: true }))
  const sku = data.value.stacks.filter((r) => r.product === form.product && r.qty > 0)
  const batch = knownLot.value?.batch
  const withLot = batch && available.find((p) => sku.some((r) => r.batch === batch && r.area === p.area))
  if (withLot) return { code: withLot.code, reason: '与同批次堆垛同区' }
  const withSku = available.find((p) => sku.some((r) => r.area === p.area))
  if (withSku) return { code: withSku.code, reason: '与同款半成品同区' }
  if (available[0]) return { code: available[0].code, reason: '符合已填条件的首个空位' }
})
const problem = computed(() => {
  if (!loading.value && !vacancies.value.length) return '暂无可用空位，请先核对托盘位。'
  if (!product.value) return '请选择转入的半成品。'
  if (!form.productionDate || form.productionDate > today()) return '生产日期不能为空或晚于今天。'
  if (!textOf(form.source)) return '请填写来源工序。'
  if ([form.batch, form.stack].some((value) => textOf(value) && !codePattern.test(textOf(value)))) {
    return '批次号与堆垛号应以字母或数字开头，可包含点、短横线及下划线。'
  }
  const lot = knownLot.value
  if (
    lot &&
    (lot.product !== form.product ||
      lot.productionDate !== form.productionDate ||
      lot.source !== textOf(form.source))
  ) {
    return '所填批次已存在，请核对半成品、生产日期和来源工序。'
  }
  if (!form.layers || !form.piecesPerLayer || !total.value) return '层数、每层件数与合计数量均须为正整数。'
  if (altered.value && !textOf(form.note)) return '手工合计与满层件数不符，请在备注说明原因。'
  if (!textOf(form.separator)) return '请选择或填写隔层材料。'
  if (!form.height || !form.weight) return '请填写实际堆高和重量。'
  if (!position.value) return form.location ? '该托盘位已不可用，请重新选择。' : '请选择可用的托盘位。'
  return exceeds(position.value)
})
const summary = computed<[string, string | number][]>(() => [
  ['半成品', product.value?.name || ''],
  ['批次号', textOf(form.batch).toUpperCase() || '自动生成'],
  ['堆垛号', textOf(form.stack).toUpperCase() || '自动生成'],
  ['托盘位', position.value?.code || ''],
  ['层数与件数', standard.value ? form.layers + ' 层 × ' + form.piecesPerLayer + ' 件' : ''],
  ['状态', form.status]
])
const warning = computed(() => {
  if (position.value && exceeds(position.value)) return exceeds(position.value)
  if (altered.value && total.value) return '已按手工合计登记。满层计算结果为 ' + standard.value + ' 件。'
  if (form.status !== '待包装') return '该垛在转为待包装前不可领用。'
  return ''
})
function reset() {
  Object.assign(form, empty())
  postError.value = ''
  if (route.query.location || route.query.product) router.replace('/inbound')
}
watch(
  () => route.query.location,
  (value) => {
    form.location = textOf(value)
  },
  { immediate: true }
)
watch([products, () => route.query.product], ([active, requested]) => {
  if (!form.product && requested && active.some((p) => p.code === requested)) {
    form.product = textOf(requested)
    setProduct()
  }
})
function afterAppend() {
  reset()
  void reload()
}
async function confirm() {
  if (problem.value) return
  const result = await post({
    product: form.product,
    batch: textOf(form.batch),
    productionDate: form.productionDate,
    source: textOf(form.source),
    stack: textOf(form.stack),
    location: form.location,
    separator: textOf(form.separator),
    layers: form.layers,
    piecesPerLayer: form.piecesPerLayer,
    qty: total.value,
    height: form.height,
    weight: form.weight,
    status: form.status,
    note: textOf(form.note),
    label: textOf(form.label)
  })
  if (result) {
    reset()
    await reload()
  }
}
</script>

<template>
  <WorkPage
    action="生产转入"
    order-code="RK"
    total-label="转入数量"
    :total="total ? numberText(total) + ' 件' : '—'"
    :rows="summary"
    :loading="loading"
    :load-error="loadError"
    :post-error="postError"
    :problem="problem"
    :warning="warning === problem ? '' : warning"
    :submitting="submitting"
    :receipt="receipt"
    @confirm="confirm"
    @reset="reset"
    @reload="reload"
    @close="receipt = null"
  >
    <template #total-extra>
      <div v-if="total && form.piecesPerLayer" class="wh-dim">
        {{
          form.layers === Math.ceil(total / form.piecesPerLayer)
            ? layersText(total, form.piecesPerLayer)
            : '特殊摆放 · 手工合计'
        }}
      </div>
    </template>
    <section v-loading="loading" class="art-card wh-card">
      <header class="wh-head">
        <h2 class="wh-title">生产转入</h2>
        <span class="wh-dim">转入日期 {{ today() }}</span>
      </header>
      <div class="wh-form-grid inbound-fields">
        <el-form-item label="半成品" required>
          <el-select v-model="form.product" placeholder="搜索名称或编码" filterable @change="setProduct">
            <el-option v-for="p in products" :key="p.code" :value="p.code" :label="p.name + ' · ' + p.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="批次号">
          <el-autocomplete
            v-model="form.batch"
            :fetch-suggestions="batchOptions"
            :maxlength="40"
            placeholder="选择已有批次，留空自动生成"
            clearable
            style="width: 100%"
            @select="selectLot"
          />
        </el-form-item>
        <el-form-item label="生产日期" required>
          <el-date-picker
            v-model="form.productionDate"
            type="date"
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            placeholder="选择生产日期"
            :disabled-date="dateDisabled"
            :clearable="false"
          />
        </el-form-item>
        <el-form-item label="来源工序" required>
          <el-input v-model="form.source" placeholder="填写前道工序或车间" maxlength="80" clearable />
        </el-form-item>
      </div>
      <div v-if="product" class="wh-box product-info">
        <span class="wh-bold">{{ product.name }}</span>
        <span>{{ product.form }} · {{ product.spec }} · {{ product.material }} · {{ product.color }}</span>
        <span>标准 {{ product.stdLayers }} 层，每层 {{ product.piecesPerLayer }} 件</span>
      </div>
      <div v-if="matches.length" class="wh-box wh-actions">
        <span>已有同批库存，可直接追加到原垛</span>
        <el-button v-for="m of matches" :key="m.stack" link type="primary" @click="append = m"
          >同批追加 · {{ m.stack }}（{{ m.location }}，{{ m.qty }} 件）</el-button
        >
      </div>
    </section>
    <section class="art-card wh-card">
      <header class="wh-head">
        <h2 class="wh-title">堆垛与摆放</h2>
        <span class="wh-dim">可用空位 {{ vacancies.length }} 个</span>
      </header>
      <div class="wh-form-grid placement-fields">
        <el-form-item label="层数（含顶层）" required>
          <el-input-number
            v-model="form.layers"
            :min="1"
            :max="1000"
            :precision="0"
            controls-position="right"
            placeholder="填写层数"
          />
        </el-form-item>
        <el-form-item label="每层件数" required>
          <el-input-number
            v-model="form.piecesPerLayer"
            :min="1"
            :precision="0"
            controls-position="right"
            placeholder="填写每满层的件数"
          />
        </el-form-item>
        <el-form-item label="合计数量" required>
          <div class="quantity">
            <el-input-number
              v-if="form.manual"
              v-model="form.total"
              :min="1"
              :precision="0"
              controls-position="right"
              placeholder="实际合计"
            />
            <el-input v-else :model-value="standard ? standard + ' 件' : '按层数和每层件数计算'" readonly />
            <el-checkbox v-model="form.manual" @change="changeManual">手工合计</el-checkbox>
          </div>
        </el-form-item>
        <el-form-item label="隔层材料" required>
          <el-select
            v-model="form.separator"
            placeholder="选择或输入材料和颜色"
            filterable
            allow-create
            default-first-option
          >
            <el-option v-for="s in separatorOptions" :key="s" :value="s" :label="s" />
          </el-select>
        </el-form-item>
        <el-form-item label="堆高（cm）" required>
          <el-input-number
            v-model="form.height"
            :min="0.01"
            :max="10000"
            :precision="2"
            controls-position="right"
            placeholder="实际堆高"
          />
        </el-form-item>
        <el-form-item label="重量（kg）" required>
          <el-input-number
            v-model="form.weight"
            :min="0.01"
            :max="100000"
            :precision="2"
            controls-position="right"
            placeholder="实际重量"
          />
        </el-form-item>
        <el-form-item label="托盘位" required>
          <el-select v-model="form.location" placeholder="选择可用空位" filterable clearable>
            <el-option
              v-for="p in vacancies"
              :key="p.code"
              :value="p.code"
              :label="p.code + ' · ' + p.capacity + ' 件'"
              :disabled="!!exceeds(p)"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="堆垛状态" required>
          <el-select v-model="form.status" aria-label="堆垛状态">
            <el-option v-for="status in statuses" :key="status" :value="status" :label="status" />
          </el-select>
        </el-form-item>
      </div>
      <div v-if="position || product" class="wh-box wh-block">
        <div v-if="suggestion && suggestion.code !== form.location" class="wh-actions">
          <span>建议 {{ suggestion.code }}，{{ suggestion.reason }}</span>
          <el-button link type="primary" @click="form.location = suggestion.code">使用该空位</el-button>
        </div>
        <div v-else-if="!suggestion && product && !position" class="wh-error">
          没有满足当前条件的空位，请核对堆垛参数。
        </div>
        <div v-if="position">
          {{ position.code }} 可放 {{ position.capacity }} 件，限 {{ position.maxLayers }} 层、
          {{ position.maxHeight }} cm，承重 {{ position.maxWeight }} kg。{{ position.note }}
        </div>
        <div v-if="position && exceeds(position)" class="wh-error">{{ exceeds(position) }}</div>
      </div>
      <div class="wh-form-grid label-fields">
        <el-form-item label="堆垛号">
          <el-input v-model="form.stack" placeholder="留空自动生成" maxlength="40" clearable />
        </el-form-item>
        <el-form-item label="标签编号">
          <el-input v-model="form.label" placeholder="留空沿用堆垛号" maxlength="80" clearable />
        </el-form-item>
        <el-form-item class="wh-wide" label="备注" :required="altered">
          <el-input
            v-model="form.note"
            type="textarea"
            :rows="2"
            maxlength="300"
            show-word-limit
            :placeholder="altered ? '请说明顶层不满或特殊摆放原因' : '选填，记录本次转入的特殊情况'"
          />
        </el-form-item>
      </div>
    </section>
  </WorkPage>
  <MendhaevAppend v-if="append" :row="append" @close="append = undefined" @changed="afterAppend" />
</template>

<style scoped>
.product-info {
  display: flex;
  gap: 6px 16px;
  flex-wrap: wrap;
}
.quantity {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto;
  width: 100%;
  gap: 10px;
}
.wh-wide:last-child {
  margin-bottom: 0;
}
@media (min-width: 1240px) {
  .wh-page .inbound-fields {
    grid-template-columns: 1.32fr 1.28fr 1fr 1fr;
    column-gap: 12px;
  }
  .wh-page .placement-fields {
    grid-template-columns: 1fr 1fr 1.55fr 1.22fr;
    column-gap: 12px;
  }
  .wh-page .label-fields {
    grid-template-columns: 1fr 1fr 2fr;
    column-gap: 12px;
  }
  .label-fields .wh-wide {
    grid-column: auto;
  }
  .quantity {
    gap: 6px;
  }
}
</style>
