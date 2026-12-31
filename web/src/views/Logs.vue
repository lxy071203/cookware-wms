<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useList } from '@/model'

interface Log {
  id: number
  userId: number | null
  operator: string
  createdAt: string
  action: string
  subject: string
  detail: string
  ip: string
}

const { rows, reload, loading, error } = useList<Log>('/logs')
const keyword = ref('')
const operator = ref('')
const action = ref('')
const dates = ref<[string, string] | null>(null)
const page = ref(1)
const size = ref(20)
const selected = ref<Log>()
const visible = ref(false)
const operators = computed(() => [...new Set(rows.value.map((row) => row.operator))].filter(Boolean))
const actions = computed(() => [...new Set(rows.value.map((row) => row.action))].filter(Boolean))
const filtered = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  return rows.value.filter((row) => {
    if (operator.value && row.operator !== operator.value) return false
    if (action.value && row.action !== action.value) return false
    const day = row.createdAt.slice(0, 10)
    if (dates.value && (day < dates.value[0] || day > dates.value[1])) return false
    return (
      !text ||
      [row.subject, row.detail, row.operator, row.action, row.ip].some((s) => s.toLowerCase().includes(text))
    )
  })
})
const displayed = computed(() => filtered.value.slice((page.value - 1) * size.value, page.value * size.value))
watch([keyword, operator, action, dates, size], () => {
  page.value = 1
})
watch(filtered, (list) => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(list.length / size.value)))
})
function reset() {
  keyword.value = ''
  action.value = ''
  operator.value = ''
  dates.value = null
  page.value = 1
}
function show(row: Log) {
  selected.value = row
  visible.value = true
}
function color(label: string) {
  if (label === '单据红冲') return 'danger'
  if (label === '生产转入') return 'success'
  if (['盘点调整', '修改密码', '重置密码', '开启演示模式', '关闭演示模式'].includes(label)) return 'warning'
  if (label === '登录' || label === '退出') return 'info'
  return 'primary'
}
</script>

<template>
  <div class="grid">
    <form class="art-card panel filters-row" role="search" @submit.prevent="page = 1">
      <el-input
        v-model="keyword"
        clearable
        aria-label="操作对象或内容"
        placeholder="搜索操作对象、内容或来源 IP"
      >
        <template #prefix><WIcon name="search-line" :size="16" /></template>
      </el-input>
      <el-select v-model="operator" placeholder="全部操作人" aria-label="操作人" filterable clearable>
        <el-option v-for="name in operators" :key="name" :value="name" :label="name" />
      </el-select>
      <el-select v-model="action" placeholder="全部操作类型" aria-label="操作类型" filterable clearable>
        <el-option v-for="value in actions" :key="value" :value="value" :label="value" />
      </el-select>
      <el-date-picker
        v-model="dates"
        type="daterange"
        class="log-dates"
        value-format="YYYY-MM-DD"
        format="YYYY-MM-DD"
        range-separator="至"
        start-placeholder="开始日期"
        end-placeholder="结束日期"
        aria-label="操作日期范围"
        clearable
      />
      <div class="row">
        <el-button type="primary" native-type="submit">查询</el-button>
        <el-button @click="reset">重置</el-button>
      </div>
    </form>

    <section class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>操作日志</h2>
          <span class="muted">查询范围为最近 1,000 条记录</span>
        </div>
        <el-button :loading="loading" @click="reload">
          <WIcon v-if="!loading" name="refresh-line" :size="16" /><span>刷新</span>
        </el-button>
      </header>
      <el-alert v-if="error" type="error" :title="error" show-icon :closable="false" />
      <el-table v-loading="loading" :data="displayed" row-key="id" empty-text="没有符合条件的操作记录">
        <el-table-column label="操作时间" prop="createdAt" width="177" />
        <el-table-column label="操作人" prop="operator" min-width="112" show-overflow-tooltip />
        <el-table-column label="操作类型" min-width="117">
          <template #default="{ row }">
            <el-tag :type="color(row.action)" size="small">{{ row.action }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作对象" min-width="171" show-overflow-tooltip>
          <template #default="{ row }">{{ row.subject || '—' }}</template>
        </el-table-column>
        <el-table-column label="操作内容" min-width="235" show-overflow-tooltip>
          <template #default="{ row }">{{ row.detail || '—' }}</template>
        </el-table-column>
        <el-table-column label="来源 IP" min-width="134" show-overflow-tooltip
          ><template #default="{ row }">{{ row.ip || '—' }}</template></el-table-column
        >
        <el-table-column label="操作" fixed="right" width="76">
          <template #default="{ row }">
            <el-button type="primary" link :aria-label="'查看日志 ' + row.id + ' 详情'" @click="show(row)"
              >详情</el-button
            >
          </template>
        </el-table-column>
      </el-table>
      <footer v-if="filtered.length" class="pager">
        <span class="muted" aria-live="polite">共 {{ filtered.length }} 条记录</span>
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="size"
          :page-sizes="[10, 20, 50, 100]"
          :total="filtered.length"
          layout="sizes, prev, pager, next"
          :pager-count="5"
          background
        />
      </footer>
    </section>

    <el-dialog v-model="visible" title="操作日志详情" width="510px" append-to-body>
      <dl v-if="selected" class="entry">
        <dt>记录编号</dt>
        <dd>{{ selected.id }}</dd>
        <dt>操作时间</dt>
        <dd>{{ selected.createdAt }}</dd>
        <dt>操作人</dt>
        <dd>{{ selected.operator }}</dd>
        <dt>操作类型</dt>
        <dd>
          <el-tag :type="color(selected.action)" size="small">{{ selected.action }}</el-tag>
        </dd>
        <dt>操作对象</dt>
        <dd>{{ selected.subject || '—' }}</dd>
        <dt>来源 IP</dt>
        <dd>{{ selected.ip || '未记录' }}</dd>
        <dt>操作内容</dt>
        <dd>{{ selected.detail || '—' }}</dd>
      </dl>
      <template #footer>
        <el-button @click="visible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.filters-row :deep(.el-range-editor) {
  width: min(276px, 100%);
  flex: 0 1 276px;
  min-width: 0;
}
.el-alert {
  margin-bottom: 12px;
}
.entry {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
  margin: 0;
  line-height: 1.6;
}
.entry dt {
  color: var(--el-text-color-secondary);
}
.entry dd {
  margin: 0;
  color: var(--el-text-color-primary);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
@media (max-width: 680px) {
  .filters-row :deep(.el-range-editor) {
    flex-basis: 100%;
  }
}
</style>
