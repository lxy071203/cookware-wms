<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { can } from '@/api'
import { overview, type Warning, fmt, refreshOverview } from '@/model'
import { byUrgency, urgency, warningImpacts } from '@/insights'

const route = useRoute()
const router = useRouter()
const selected = ref('')
const q = ref('')
const level = ref('')
const impacts = computed(() => warningImpacts(overview.value))
const levels = ['紧急', '优先', '关注']
const ordered = computed(() => [...overview.value.warnings].sort(byUrgency))
const severity = (alert: string) =>
  urgency(alert) === '紧急' ? 'danger' : urgency(alert) === '优先' ? 'warning' : 'info'
const stats = computed(() =>
  levels.map((name) => ({
    name,
    count: ordered.value.filter((w) => urgency(w.alert) === name).length
  }))
)
const filtered = computed(() => {
  const needle = q.value.trim().toLowerCase()
  return ordered.value.filter(
    (w) =>
      (!selected.value || w.alert === selected.value) &&
      (!level.value ||
        (level.value === '质检' ? ['待检', '暂停'].includes(w.alert) : urgency(w.alert) === level.value)) &&
      (!needle ||
        [w.stack, w.product, w.name, w.batch, w.location].some((v) => v?.toLowerCase().includes(needle)))
  )
})
watch(
  () => route.query,
  (query) => {
    selected.value = String(query.alert || '')
    level.value = String(query.level || '')
    q.value = String(query.q || '')
  },
  { immediate: true }
)
function apply(alert?: string, priority?: string) {
  router.replace({
    path: '/warnings',
    query: { alert: alert || undefined, level: priority || undefined, q: q.value.trim() || undefined }
  })
}
function resetFilters() {
  selected.value = q.value = level.value = ''
  router.replace('/warnings')
}
function locate(w: Warning) {
  if (w.stack) router.push({ path: '/inventory', query: { stack: w.stack, item: w.batch } })
  else if (can('catalog')) router.push({ path: '/products', query: { q: w.product } })
  else router.push({ path: '/inventory', query: { product: w.product } })
}
</script>

<template>
  <div class="grid">
    <section v-if="impacts.length" class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>预警影响</h2>
          <span class="muted">按处置优先级排序，涉及件数可能重叠</span>
        </div>
        <RouterLink to="/insights" class="link"
          >查看智能分析<WIcon name="arrow-right-s-line" :size="16"
        /></RouterLink>
      </header>
      <div class="impact-grid">
        <button
          v-for="item in impacts"
          :key="item.alert"
          class="plain impact"
          :aria-pressed="selected === item.alert"
          :class="severity(item.alert)"
          @click="apply(selected === item.alert ? '' : item.alert)"
        >
          <span class="caption"
            ><i></i>{{ item.alert }}<b>{{ item.count }} {{ item.low ? '种' : '垛' }}</b></span
          >
          <span class="muted">{{ item.low ? '短缺' : '涉及' }} {{ fmt(item.qty) }} 件</span>
        </button>
      </div>
    </section>
    <section class="art-card panel filters-row">
      <el-input
        v-model="q"
        placeholder="按半成品、批次或位置查找"
        aria-label="按半成品、批次或位置查找"
        clearable
        @change="apply(selected, level)"
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <el-select
        v-model="selected"
        placeholder="全部预警"
        clearable
        aria-label="预警类型"
        @change="apply(selected)"
      >
        <el-option v-for="item in impacts" :key="item.alert" :value="item.alert" />
      </el-select>
      <el-button @click="resetFilters">重置</el-button>
      <div class="row priorities">
        <el-button
          v-for="item in stats"
          :key="item.name"
          :type="item.name === level ? 'primary' : 'default'"
          :aria-pressed="level === item.name"
          size="small"
          @click="apply('', level === item.name ? '' : item.name)"
        >
          {{ item.name }} {{ item.count }}
        </el-button>
        <el-tag v-if="level === '质检'" closable @close="apply()">待检及暂停</el-tag>
      </div>
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>预警中心</h2>
          <span class="muted">{{ filtered.length }} 项</span>
        </div>
        <button class="plain icon-btn" aria-label="刷新预警" @click="refreshOverview">
          <WIcon name="refresh-line" />
        </button>
      </header>
      <el-table :data="filtered" empty-text="没有匹配的预警">
        <el-table-column label="预警 / 优先级" width="116">
          <template #default="{ row }">
            <el-tag :type="severity(row.alert)" size="small">{{ row.alert }}</el-tag>
            <div class="muted">{{ urgency(row.alert) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="半成品" min-width="146">
          <template #default="{ row }">
            {{ row.name }}
            <div class="muted">{{ row.product }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="batch" label="批次" min-width="161">
          <template #default="{ row }">{{ row.batch || '全部批次' }}</template>
        </el-table-column>
        <el-table-column label="堆垛 / 位置" min-width="130">
          <template #default="{ row }">
            {{ row.stack || '库存汇总' }}
            <div class="muted">{{ row.location }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="description" label="情况与处理建议" min-width="213" />
        <el-table-column label="操作" width="135" fixed="right">
          <template #default="{ row }">
            <div class="row">
              <el-button type="primary" link @click="locate(row)">
                {{ row.stack ? '查堆垛' : can('catalog') ? '查资料' : '查库存' }}
              </el-button>
              <el-button
                v-if="row.stack"
                type="primary"
                link
                @click="router.push({ path: '/map', query: { stack: row.stack } })"
                >定位</el-button
              >
              <el-button
                v-else-if="can('inbound')"
                type="primary"
                link
                @click="router.push({ path: '/inbound', query: { product: row.product } })"
                >转入</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>
      <p class="muted note">
        待包装满 7
        天记为积压。低库存按启用半成品汇总，其他预警按堆垛及类型去重，混垛的积压量只计入达到库龄阈值的批次。处理后系统自动重新计算。
      </p>
    </section>
  </div>
</template>
<style scoped>
.impact-grid {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(auto-fit, minmax(min(144px, 100%), 1fr));
}
.impact {
  padding: 9px 12px;
  border: 1px solid var(--art-card-border);
  border-radius: 8px;
  display: grid;
  gap: 3px;
  text-align: left;
}
.impact:hover,
.impact[aria-pressed='true'] {
  border-color: var(--el-color-primary-light-5);
  background: var(--el-color-primary-light-9);
}
.caption {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.caption b {
  margin-left: auto;
  font-weight: 600;
}
.caption i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--el-color-info);
}
.danger i {
  background: var(--el-color-danger);
}
.warning i {
  background: var(--el-color-warning);
}
.priorities {
  margin-left: auto;
  gap: 6px;
}
.note {
  margin-top: 16px;
}
@media (max-width: 680px) {
  .impact-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .impact {
    padding: 7px;
  }
  .caption {
    gap: 4px;
    font-size: 12px;
  }
}
</style>
