<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { type Txn, api, can, newKey } from '@/api'
import { overview, useList, errorText, inventoryLink } from '@/model'
import { txLabel } from './warehouse/warehouse'
const route = useRoute(),
  router = useRouter()
const { rows, loading, reload, error } = useList<Txn>('/transactions')
const types = { RK: 'success', CK: 'primary', PD: 'warning', HC: 'danger' } as const
const q = ref(''),
  kind = ref(''),
  date = ref(''),
  current = ref(1),
  detail = ref<Txn>(),
  saving = ref(false)
const pageSize = 12
watch(
  () => route.query,
  (v) => {
    q.value = String(v.q || '')
    kind.value = String(v.kind || '')
    date.value = String(v.date || '')
  },
  { immediate: true }
)
const matched = computed(() =>
  rows.value.filter(
    (r) =>
      (!route.query.product || r.product === route.query.product) &&
      (!route.query.from || r.createdAt.slice(0, 10) >= String(route.query.from)) &&
      (!route.query.to || r.createdAt.slice(0, 10) <= String(route.query.to)) &&
      (!route.query.stack || r.stack === route.query.stack) &&
      (!route.query.batch || r.batch === route.query.batch) &&
      (!route.query.valid || !r.reversed) &&
      (!kind.value || kind.value === r.kind) &&
      (!date.value || r.createdAt.startsWith(date.value)) &&
      [r.txn, r.order, r.stack, r.batch, r.product, r.name, r.location, r.note, r.operator].some((v) =>
        v.toLowerCase().includes(q.value.toLowerCase().trim())
      )
  )
)
watch(matched, () => (current.value = 1))
const page = computed(() => matched.value.slice((current.value - 1) * pageSize, current.value * pageSize))
const inStock = computed(() =>
  overview.value.stacks.some((s) => s.stack === detail.value?.stack && s.batch === detail.value.batch)
)
function showBatch(batch: string) {
  router.replace({ path: '/transactions', query: { batch } })
  detail.value = undefined
}
function reset() {
  q.value = kind.value = date.value = ''
  router.replace('/transactions')
}
function clearPeriod() {
  const { from, to, ...rest } = route.query
  router.replace({ path: '/transactions', query: rest })
}
async function reverse(row: Txn) {
  try {
    const { value } = await ElMessageBox.prompt(
      '申请冲销 ' + row.order + '，由另一名系统管理员复核。通过后才会反向调整库存。',
      '单据红冲',
      {
        confirmButtonText: '提交申请',
        cancelButtonText: '取消',
        inputPattern: /\S/,
        inputErrorMessage: '请说明原因',
        inputPlaceholder: '红冲原因',
        type: 'warning'
      }
    )
    saving.value = true
    const work = await api<{ id: string }>('/reversals', { order: row.order, reason: value }, newKey())
    detail.value = undefined
    ElMessage.success('红冲申请 ' + work.id + ' 已提交，可在我的申请中追踪。')
    await reload()
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') ElMessage.error(errorText(e))
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <div class="grid">
    <section class="art-card panel filters-row">
      <el-input v-model="q" clearable aria-label="流水搜索" placeholder="单据、批次、堆垛、产品或操作人"
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <el-select v-model="kind" clearable placeholder="全部类型" aria-label="单据类型">
        <el-option v-for="(title, key) in txLabel" :key="key" :value="key" :label="title" />
      </el-select>
      <el-date-picker
        v-model="date"
        value-format="YYYY-MM-DD"
        placeholder="过账日期"
        style="flex-grow: 0; width: 175px"
      />
      <el-tag v-if="route.query.product">{{ route.query.product }}</el-tag>
      <el-tag v-if="route.query.from || route.query.to" closable @close="clearPeriod"
        >{{ route.query.from || '开始' }} 至 {{ route.query.to || '今天' }}</el-tag
      >
      <el-tag v-if="route.query.stack">{{ route.query.stack }}</el-tag>
      <el-tag v-if="route.query.batch">{{ route.query.batch }}</el-tag>
      <el-tag v-if="route.query.valid">仅有效单据</el-tag>
      <el-button @click="reset">重置</el-button>
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>库存流水</h2>
          <span class="muted">{{ matched.length }} 条</span>
        </div>
        <div class="row">
          <button class="plain icon-btn" aria-label="刷新流水" @click="reload">
            <WIcon name="refresh-line" /></button
          ><a v-if="can('export')" class="link" href="/api/exports/transactions.csv" download
            ><WIcon name="download-2-line" />导出全部流水</a
          >
        </div>
      </header>
      <el-alert v-if="error" type="error" :title="error" />
      <el-table
        v-loading="loading"
        :data="page"
        row-key="txn"
        @row-click="detail = $event"
        row-class-name="click-row"
        empty-text="没有匹配的库存流水"
      >
        <el-table-column label="单据号 / 时间" min-width="185">
          <template #default="{ row }"
            ><button class="plain link" @click.stop="detail = row">{{ row.order }}</button>
            <div class="muted">{{ row.createdAt }}</div></template
          >
        </el-table-column>
        <el-table-column label="类型" width="118"
          ><template #default="{ row }">
            <el-tag :type="row.reversed ? 'info' : types[(row as Txn).kind]" size="small">{{
              row.reversed ? '已红冲' : txLabel[(row as Txn).kind]
            }}</el-tag>
          </template></el-table-column
        >
        <el-table-column label="半成品 / 批次" min-width="180"
          ><template #default="{ row }"
            >{{ row.name }}
            <div class="muted">{{ row.batch }}</div></template
          ></el-table-column
        >
        <el-table-column label="堆垛 / 位置" min-width="135"
          ><template #default="{ row }"
            >{{ row.stack }}
            <div class="muted">{{ row.location }}</div></template
          ></el-table-column
        >
        <el-table-column prop="beforeQty" label="变动前" align="right" width="86" />
        <el-table-column label="变动量" align="right" width="86"
          ><template #default="{ row }"
            ><b :class="row.change > 0 ? 'plus' : row.change < 0 ? 'minus' : ''"
              >{{ row.change > 0 ? '+' : '' }}{{ row.change }}</b
            ></template
          ></el-table-column
        >
        <el-table-column prop="afterQty" label="结存" align="right" width="84" />
        <el-table-column prop="operator" label="操作人" min-width="98" show-overflow-tooltip />
        <el-table-column prop="note" label="备注" min-width="145" show-overflow-tooltip
          ><template #default="{ row }">{{ row.note || '—' }}</template></el-table-column
        >
        <el-table-column label="操作" width="75" fixed="right"
          ><template #default="{ row }"
            ><el-button type="primary" link @click.stop="detail = row">详情</el-button></template
          ></el-table-column
        >
      </el-table>
      <footer class="pager">
        <span class="muted">数量按堆垛内的批次记录，单位为件。</span
        ><el-pagination
          v-model:current-page="current"
          background
          :page-size="pageSize"
          :total="matched.length"
          :pager-count="5"
          layout="prev,pager,next"
        />
      </footer>
    </section>
    <el-drawer
      :model-value="!!detail"
      title="单据详情"
      size="min(480px,100vw)"
      @closed="detail = undefined"
      @update:model-value="detail = undefined"
    >
      <template v-if="detail">
        <div class="panel-title">
          <h2>{{ detail.order }}</h2>
          <el-tag>{{ txLabel[detail.kind] }}</el-tag>
        </div>
        <el-descriptions border :column="1" label-width="115">
          <el-descriptions-item
            v-for="(v, k) in {
              流水号: detail.txn,
              单据状态: detail.reversed ? '已红冲' : '已过账',
              过账时间: detail.createdAt,
              操作人: detail.operator,
              半成品: detail.name + ' · ' + detail.product,
              批次: detail.batch,
              来源工序: detail.source,
              生产日期: detail.productionDate,
              堆垛号: detail.stack,
              过账位置: detail.location,
              件数变化: detail.beforeQty + ' → ' + detail.afterQty,
              层数变化: detail.beforeLayers + ' → ' + detail.afterLayers,
              每满层件数: detail.piecesPerLayer,
              去向: detail.target,
              领用人: detail.recipient,
              复核人: detail.reviewer,
              备注: detail.note
            }"
            :key="k"
            :label="String(k)"
            >{{ v || '—' }}</el-descriptions-item
          >
        </el-descriptions>
      </template>
      <template #footer
        ><div class="row" v-if="detail">
          <el-button v-if="inStock" @click="router.push(inventoryLink(detail))">查看堆垛</el-button>
          <el-button @click="showBatch(detail.batch)">同批次流水</el-button>
          <el-button
            v-if="can('reverse') && !detail.reversed && ['RK', 'CK'].includes(detail.kind)"
            plain
            type="danger"
            :loading="saving"
            @click="reverse(detail)"
            >申请红冲</el-button
          >
        </div></template
      >
    </el-drawer>
  </div>
</template>
<style scoped>
.plus {
  color: var(--el-color-success);
}
.minus {
  color: var(--el-color-danger);
}
:deep(.click-row) {
  cursor: pointer;
}
</style>
