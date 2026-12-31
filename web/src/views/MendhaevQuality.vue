<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { type Stack, type StackStatus } from '@/api'
import { overview, inventoryLink, refreshOverview } from '@/model'
import {
  type Work,
  workFeed,
  useSubmission,
  refreshWork,
  stateNames,
  stateColors,
  workError
} from '@/workflow'
import { statusColor } from './warehouse/warehouse'
import MendhaevDecision from '@/components/MendhaevDecision.vue'
type Group = Stack & { batches: Stack[]; total: number }
const route = useRoute(),
  router = useRouter()
const tabs = ['待检', '暂停', '待包装', '全部'] as const
const statuses = ['待包装', '待检', '暂停'] as const
const search = ref(''),
  tab = ref<string>('待检'),
  page = ref(1),
  history = ref(false)
const selected = ref<Group>(),
  status = ref<StackStatus>('待包装'),
  note = ref('')
const detail = ref<Work>()
const { saving, submit, error, reset } = useSubmission<Work>()
const grouped = computed(() => {
  const m = new Map<string, Group>()
  for (const row of overview.value.stacks) {
    if (!row.qty) continue
    if (!m.has(row.stack)) m.set(row.stack, { ...row, batches: [], total: 0 })
    const item = m.get(row.stack)!
    item.batches.push(row)
    item.total += row.qty
  }
  return [...m.values()].sort(
    (a, b) =>
      tabs.indexOf(a.status) - tabs.indexOf(b.status) || b.age - a.age || a.location.localeCompare(b.location)
  )
})
const names = computed(() =>
  Object.fromEntries(overview.value.products.map((p) => [p.code, p.name + ' · ' + p.spec]))
)
const records = computed(() => workFeed.value.items.filter((w) => w.kind === 'quality'))
function pending(row: Group) {
  return records.value.find(
    (w) => w.status === 'pending' && w.payload.stack === row.stack && w.payload.version === row.version
  )
}
const filtered = computed(() =>
  grouped.value.filter(
    (row) =>
      (tab.value === '全部' || tab.value === row.status) &&
      row.batches.some((item) =>
        [item.stack, item.label, item.batch, item.location, item.product, item.name, item.color, item.spec]
          .join(' ')
          .toLowerCase()
          .includes(search.value.toLowerCase().trim())
      )
  )
)
const historyRows = computed(() =>
  records.value.filter((w) =>
    [
      w.id,
      w.payload.stack,
      w.payload.location,
      w.payload.product,
      w.payload.note,
      w.applicant,
      w.reviewer,
      names.value[w.payload.product || ''],
      ...(w.payload.batches?.map((b) => b.batch) || [])
    ]
      .join(' ')
      .toLowerCase()
      .includes(search.value.toLowerCase().trim())
  )
)
const count = computed(() => (history.value ? historyRows.value.length : filtered.value.length))
watch([search, tab, history], () => (page.value = 1))
watch(count, () => (page.value = Math.min(page.value, Math.max(1, Math.ceil(count.value / 10)))))
const review = computed(() => selected.value?.status === '暂停' && status.value !== '暂停')
const changed = computed(
  () =>
    !!selected.value &&
    grouped.value.find((g) => g.stack === selected.value?.stack)?.version !== selected.value.version
)
function open(row: Group) {
  const work = pending(row)
  if (work) {
    detail.value = work
    return
  }
  reset()
  selected.value = row
  status.value = row.status === '待包装' ? '暂停' : '待包装'
  note.value = ''
}
function close() {
  selected.value = undefined
  if (route.query.stack) router.replace('/quality')
}
watch(
  () => [route.query.stack, overview.value.generatedAt],
  () => {
    if (!route.query.stack || !overview.value.generatedAt || selected.value || detail.value) return
    const row = grouped.value.find(
      (i) =>
        i.stack === route.query.stack &&
        (!route.query.batch || i.batches.some((b) => b.batch === route.query.batch))
    )
    if (row) {
      tab.value = row.status
      open(row)
    } else {
      ElMessage.warning('该堆垛或批次已经结清，请重新选择。')
      close()
    }
  },
  { immediate: true }
)
async function save() {
  const row = selected.value
  if (!row || changed.value || !note.value.trim() || saving.value) return
  try {
    await ElMessageBox.confirm(
      row.stack +
        ' 共 ' +
        row.batches.length +
        ' 个批次、' +
        row.total +
        ' 件。' +
        (review.value ? '由主管复核后改为' + status.value + '。' : '整垛将登记为' + status.value + '。'),
      '核对检验结果',
      {
        type: 'warning',
        confirmButtonText: review.value ? '确认提交' : '确认登记',
        cancelButtonText: '返回核对'
      }
    )
  } catch {
    return
  }
  if (changed.value) return
  const result = await submit('/inspections', {
    stack: row.stack,
    batch: row.batch,
    version: row.version,
    status: status.value,
    note: note.value.trim()
  })
  if (result) {
    ElMessage.success(
      result.id +
        (result.status === 'pending'
          ? ' 已提交主管复核，当前仍为暂停。'
          : ' 已登记，整垛状态为' + status.value + '。')
    )
    close()
    await reload()
  }
}
async function reload() {
  await Promise.all([refreshOverview(), refreshWork()])
  if (detail.value) detail.value = records.value.find((w) => w.id === detail.value?.id)
}
function clearFilters() {
  search.value = ''
  tab.value = '待检'
}
function afterDecision(item: Work) {
  detail.value = item
  void refreshWork()
}
function closeDetail() {
  detail.value = undefined
  close()
}
</script>
<template>
  <div class="grid">
    <section class="art-card panel filters-row">
      <el-input
        v-model="search"
        clearable
        :placeholder="history ? '搜索检验单、堆垛、批次或人员' : '搜索堆垛号、标签、批次、半成品或位置'"
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <el-button @click="clearFilters">重置</el-button>
      <el-button @click="reload"><WIcon name="refresh-line" />刷新</el-button>
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>质量检验</h2>
          <span class="muted">同一堆垛的全部批次共用一个检验结论</span>
        </div>
        <el-radio-group v-model="history"
          ><el-radio-button :value="false">现场检验</el-radio-button
          ><el-radio-button :value="true">检验记录</el-radio-button></el-radio-group
        >
      </header>
      <el-alert v-if="workError" type="error" :title="workError" :closable="false" />
      <template v-if="!history">
        <el-radio-group v-model="tab" class="status-filter" size="small"
          ><el-radio-button v-for="v in tabs" :key="v" :value="v"
            >{{ v }} {{ grouped.filter((i) => v === '全部' || i.status === v).length }}</el-radio-button
          ></el-radio-group
        >
        <el-table :data="filtered.slice((page - 1) * 10, page * 10)" row-key="stack">
          <el-table-column label="堆垛 / 托盘位" min-width="139"
            ><template #default="{ row }"
              ><router-link class="link" :to="inventoryLink(row)">{{ row.stack }}</router-link>
              <div class="muted">{{ row.location }} · {{ row.area }} 区</div></template
            ></el-table-column
          >
          <el-table-column label="半成品 / 规格" min-width="150" show-overflow-tooltip
            ><template #default="{ row }"
              >{{ row.name }}
              <div class="muted">{{ row.spec }} · {{ row.color }}</div></template
            ></el-table-column
          >
          <el-table-column label="批次 / 生产日期" min-width="160"
            ><template #default="{ row }"
              >{{ row.batch }} <el-tag v-if="row.mixed" size="small">共 {{ row.batches.length }} 批</el-tag>
              <div class="muted">{{ row.productionDate }}</div></template
            ></el-table-column
          >
          <el-table-column label="整垛件数" prop="total" align="right" width="96" />
          <el-table-column label="库龄" width="80" align="right"
            ><template #default="{ row }">{{ row.age }} 天</template></el-table-column
          >
          <el-table-column label="检验状态" min-width="110"
            ><template #default="{ row }"
              ><el-tag :type="statusColor(row.status)" size="small">{{ row.status }}</el-tag>
              <div v-if="pending(row)" class="muted">解除待复核</div></template
            ></el-table-column
          >
          <el-table-column label="操作" width="104" fixed="right"
            ><template #default="{ row }"
              ><el-button type="primary" link @click="open(row)">{{
                pending(row) ? '查看进度' : '登记检验'
              }}</el-button></template
            ></el-table-column
          >
          <template #empty
            ><el-empty
              :image-size="80"
              :description="tab === '待检' && !search ? '暂无待检堆垛' : '没有匹配的堆垛'"
          /></template>
        </el-table>
      </template>
      <el-table v-else :data="historyRows.slice((page - 1) * 10, page * 10)" row-key="id">
        <el-table-column label="检验单 / 时间" min-width="169"
          ><template #default="{ row }"
            ><button type="button" class="plain link" @click="detail = row">{{ row.id }}</button>
            <div class="muted">{{ row.createdAt }}</div></template
          ></el-table-column
        >
        <el-table-column label="堆垛 / 半成品" min-width="157" show-overflow-tooltip
          ><template #default="{ row }"
            >{{ row.payload.stack }} · {{ row.payload.location }}
            <div class="muted">{{ names[row.payload.product] || row.payload.product }}</div></template
          ></el-table-column
        >
        <el-table-column label="检验结论" min-width="145"
          ><template #default="{ row }"
            >{{ row.payload.beforeStatus }} → {{ row.payload.status }}</template
          ></el-table-column
        >
        <el-table-column label="检验人" prop="applicant" min-width="90" show-overflow-tooltip />
        <el-table-column label="检验说明" min-width="146" show-overflow-tooltip
          ><template #default="{ row }">{{ row.payload.note }}</template></el-table-column
        >
        <el-table-column label="状态" width="100"
          ><template #default="{ row }"
            ><el-tag size="small" :type="stateColors[(row as Work).status]">{{
              row.status === 'approved' && !row.reviewer ? '已登记' : stateNames[(row as Work).status]
            }}</el-tag></template
          ></el-table-column
        >
        <el-table-column label="操作" width="72" fixed="right"
          ><template #default="{ row }"
            ><el-button type="primary" link @click="detail = row">详情</el-button></template
          ></el-table-column
        >
      </el-table>
      <div class="pager">
        <span class="muted"
          >共 {{ count }} {{ history ? '条记录' : '垛' }} ·
          仅待包装状态可领用，解除暂停须由其他主管或管理员复核。</span
        >
        <el-pagination
          v-model:current-page="page"
          background
          :total="count"
          :page-size="10"
          layout="prev,pager,next"
          :pager-count="5"
        />
      </div>
    </section>
    <el-dialog
      v-if="selected"
      :model-value="true"
      :title="'登记检验 · ' + selected.stack"
      width="580px"
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="!saving"
      :show-close="!saving"
      @close="close"
    >
      <div class="grid">
        <div class="row">
          <strong>{{ selected.name }} · {{ selected.spec }}</strong
          ><el-tag size="small" :type="statusColor(selected.status)">{{ selected.status }}</el-tag
          ><span class="muted">{{ selected.location }} · 整垛 {{ selected.total }} 件</span>
        </div>
        <el-table :data="selected.batches" max-height="160"
          ><el-table-column label="批次号" prop="batch" min-width="148" /><el-table-column
            label="生产日期"
            prop="productionDate"
            min-width="120" /><el-table-column label="数量（件）" prop="qty" align="right" width="112"
        /></el-table>
        <el-radio-group v-model="status" aria-label="检验结论"
          ><el-radio-button v-for="s in statuses" :key="s" :value="s">{{
            s === '待包装' ? '合格 · 待包装' : s === '待检' ? '待检' : '异常 · 暂停'
          }}</el-radio-button></el-radio-group
        >
        <el-input
          v-model="note"
          type="textarea"
          maxlength="300"
          :rows="3"
          show-word-limit
          placeholder="填写检验项目、发现的问题和处理意见"
          @input="error = ''"
        />
        <el-alert
          :type="error || changed ? 'error' : review ? 'warning' : 'info'"
          :closable="false"
          :title="
            error ||
            (changed
              ? '堆垛已变动，请关闭后重新核对。'
              : review
                ? '解除暂停需要另一人复核，通过前仍不可领用。'
                : '检验结果立即作用于整垛，系统保留检验记录。')
          "
        />
      </div>
      <template #footer
        ><el-button :disabled="saving" @click="close">取消</el-button
        ><el-button type="primary" :disabled="changed || !note.trim()" :loading="saving" @click="save">{{
          review ? '提交复核' : '登记结果'
        }}</el-button></template
      >
    </el-dialog>
    <MendhaevDecision
      v-if="detail"
      :key="detail.id + detail.status"
      :work="detail"
      :names="names"
      :changed="records.find((r) => r.id === detail?.id)?.status !== detail.status"
      @close="closeDetail"
      @done="afterDecision"
      @refresh="reload"
    />
  </div>
</template>
<style scoped>
.status-filter {
  margin-bottom: 16px;
}
</style>
