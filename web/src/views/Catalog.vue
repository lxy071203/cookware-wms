<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { api, type Product, type Location } from '@/api'
import { overview, editor, errorText, refreshOverview } from '@/model'
const route = useRoute(),
  router = useRouter()
const productPage = route.path === '/products'
const resource = productPage ? '半成品' : '托盘位'
const emptyProduct = (): Product => ({
  id: 0,
  code: '',
  name: '',
  category: '',
  form: '锅体',
  series: '',
  spec: '',
  material: '',
  color: '',
  unit: '件',
  stdLayers: 1,
  piecesPerLayer: 1,
  safetyStock: 0,
  active: true,
  qty: 0
})
const emptyLocation = (): Location => ({
  code: '',
  area: '',
  maxLayers: 8,
  maxHeight: 165,
  capacity: 180,
  maxWeight: 360,
  active: true,
  note: '',
  stack: null
})
const p = reactive(emptyProduct()),
  loc = reactive(emptyLocation())
const q = ref(''),
  state = ref(''),
  editing = ref(false),
  visible = ref(false),
  problem = ref(''),
  saving = ref(false)
watch(
  () => route.query.q,
  (v) => {
    q.value = String(v || '')
  },
  { immediate: true }
)
const list = computed(() =>
  (productPage ? overview.value.products : overview.value.locations).filter((r) => {
    if ((state.value === '启用' && !r.active) || (state.value === '停用' && r.active)) return false
    if (
      'stack' in r &&
      ((state.value === '空位' && (!r.active || r.stack)) || (state.value === '占用' && !r.stack))
    )
      return false
    const fields =
      'name' in r
        ? [r.name, r.code, r.spec, r.series, r.form, r.color, r.category]
        : [r.code, r.area, r.stack || '', r.note]
    return fields.some((v) => v.toLowerCase().includes(q.value.toLowerCase().trim()))
  })
)
const current = ref(1)
watch([q, state], () => (current.value = 1))
const rows = computed(() => list.value.slice((current.value - 1) * 12, current.value * 12))
function resetFilters() {
  q.value = state.value = ''
  router.replace(route.path)
}
function open(row?: Product | Location) {
  editing.value = !!row
  problem.value = ''
  if (productPage) Object.assign(p, row || emptyProduct())
  else Object.assign(loc, row || emptyLocation())
  visible.value = true
}
async function save() {
  if (saving.value) return
  saving.value = true
  try {
    await api(route.path, productPage ? p : { ...loc, edit: editing.value })
    await refreshOverview()
    ElMessage.success(resource + '已保存')
    visible.value = false
  } catch (e) {
    problem.value = errorText(e)
  } finally {
    saving.value = false
  }
}
const fields = {
  category: '产品类别',
  form: '半成品形态',
  name: '名称 / 型号',
  series: '系列',
  spec: '口径或容量',
  material: '材质',
  color: '产品颜色 / 涂层',
  unit: '计量单位'
} as const
const limits = {
  maxLayers: '最大层数',
  maxHeight: '限高（cm）',
  capacity: '托盘位容量（件）',
  maxWeight: '最大承重（kg）'
} as const
</script>
<template>
  <div class="grid">
    <section class="art-card panel filters-row">
      <el-input
        v-model="q"
        clearable
        :placeholder="productPage ? '搜索编码、名称、类别或规格' : '搜索位置、分区、堆垛号或备注'"
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <el-select v-model="state" clearable placeholder="全部状态" aria-label="启用状态"
        ><el-option
          v-for="s in productPage ? ['启用', '停用'] : ['启用', '停用', '空位', '占用']"
          :key="s"
          :value="s"
      /></el-select>
      <el-button @click="resetFilters">重置</el-button>
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>{{ route.meta.title }}</h2>
          <span class="muted">{{ list.length }} 条</span>
        </div>
        <el-button v-if="editor" type="primary" @click="open()"
          ><WIcon name="add-line" /><span>新增{{ resource }}</span></el-button
        >
      </header>
      <el-table :data="rows" row-key="code" empty-text="暂无匹配记录">
        <el-table-column prop="code" :label="resource + '编码'" min-width="154" />
        <template v-if="productPage">
          <el-table-column label="名称 / 型号" min-width="150"
            ><template #default="{ row }"
              >{{ row.name }}
              <div class="muted">{{ row.series }} · {{ row.form }}</div></template
            ></el-table-column
          >
          <el-table-column prop="spec" label="规格" width="96" />
          <el-table-column label="材质 / 颜色" min-width="126"
            ><template #default="{ row }"
              >{{ row.material }}
              <div class="muted">{{ row.color }}</div></template
            ></el-table-column
          >
          <el-table-column label="标准堆垛" min-width="135"
            ><template #default="{ row }"
              >{{ row.stdLayers }} 层 × {{ row.piecesPerLayer }} 件</template
            ></el-table-column
          >
          <el-table-column label="在库 / 安全库存" align="right" min-width="142"
            ><template #default="{ row }"
              ><span :class="{ warning: row.active && row.qty < row.safetyStock }">{{ row.qty }}</span> /
              {{ row.safetyStock }} {{ row.unit }}</template
            ></el-table-column
          >
        </template>
        <template v-else>
          <el-table-column prop="area" label="分区" width="70" /><el-table-column
            prop="note"
            label="位置备注"
            min-width="125"
            show-overflow-tooltip
            ><template #default="{ row }">{{ row.note || '—' }}</template></el-table-column
          >
          <el-table-column label="占用情况" min-width="120"
            ><template #default="{ row }">{{
              row.stack || (row.active ? '空位' : '—')
            }}</template></el-table-column
          >
          <el-table-column
            v-for="(label, key) in limits"
            :key="key"
            :label="label"
            :prop="key"
            min-width="117"
            align="center"
          />
        </template>
        <el-table-column label="状态" min-width="88" align="center"
          ><template #default="{ row }"
            ><el-tag size="small" :type="row.active ? 'success' : 'info'">{{
              row.active ? '启用' : '停用'
            }}</el-tag></template
          ></el-table-column
        >
        <el-table-column fixed="right" label="操作" :width="editor ? 126 : 78"
          ><template #default="{ row }">
            <div class="row">
              <el-button v-if="editor" type="primary" link @click="open(row)">编辑</el-button>
              <RouterLink
                :to="
                  productPage
                    ? { path: '/inventory', query: { product: row.code } }
                    : { path: '/map', query: { location: row.code } }
                "
                >{{ productPage ? '查库存' : '定位' }}</RouterLink
              >
            </div>
          </template></el-table-column
        >
      </el-table>
      <footer class="pager">
        <span class="muted">{{
          productPage ? '停用后禁止新转入，历史库存仍可领用与追溯。' : '空位指已启用且未被堆垛占用的位置。'
        }}</span><el-pagination
          background
          v-model:current-page="current"
          :page-size="12"
          :total="list.length"
          layout="prev,pager,next"
          :pager-count="5"
        />
      </footer>
    </section>
    <el-dialog
      v-model="visible"
      :title="(editing ? '编辑' : '新增') + resource"
      width="625px"
      top="7vh"
      align-center
    >
      <el-form label-position="top" @submit.prevent="save">
        <div v-if="productPage" class="form-pair">
          <el-form-item label="半成品编码"
            ><el-input v-model.trim="p.code" :disabled="editing" placeholder="BZP-JG-0001"
          /></el-form-item>
          <el-form-item label="状态"
            ><el-switch v-model="p.active" active-text="启用" inactive-text="停用"
          /></el-form-item>
          <el-form-item v-for="(title, k) in fields" :key="k" :label="title"
            ><el-input v-model.trim="p[k]" maxlength="64" :disabled="k === 'unit'"
          /></el-form-item>
          <el-form-item
            v-for="(title, k) in {
              stdLayers: '标准层数',
              piecesPerLayer: '每层标准件数',
              safetyStock: '安全库存（件）'
            }"
            :key="k"
            :label="title"
          >
            <el-input-number
              v-model="p[k]"
              :min="k === 'safetyStock' ? 0 : 1"
              :precision="0"
              controls-position="right"
            />
          </el-form-item>
        </div>
        <div v-else class="form-pair">
          <el-form-item label="区域-排-列-位"
            ><el-input v-model.trim="loc.code" :disabled="editing" placeholder="A1-01-01-01"
          /></el-form-item>
          <el-form-item label="状态"
            ><el-switch v-model="loc.active" :disabled="!!loc.stack" active-text="启用" inactive-text="停用"
          /></el-form-item>
          <el-form-item v-for="(label, key) in limits" :key="key" :label="label"
            ><el-input-number
              v-model="loc[key]"
              :min="1"
              :precision="key === 'capacity' || key === 'maxLayers' ? 0 : 2"
              controls-position="right"
          /></el-form-item>
          <el-form-item label="托盘位备注" class="span-two"
            ><el-input
              v-model.trim="loc.note"
              maxlength="150"
              show-word-limit
              placeholder="例如靠近包装线出口、仅存放轻型锅盖"
          /></el-form-item>
        </div>
        <el-alert v-if="problem" type="error" :closable="false" :title="problem" />
      </el-form>
      <template #footer
        ><el-button @click="visible = false">取消</el-button
        ><el-button type="primary" :loading="saving" @click="save">保存</el-button></template
      >
    </el-dialog>
  </div>
</template>
<style scoped>
.warning {
  color: var(--el-color-danger);
}
</style>
