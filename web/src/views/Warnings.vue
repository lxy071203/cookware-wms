<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { overview, type Warning, refreshOverview } from '@/model'
const route = useRoute(),
  router = useRouter()
const selected = ref(''),
  q = ref('')
const types = computed(() => [...new Set(overview.value.warnings.map((w) => w.alert))])
const filtered = computed(() =>
  overview.value.warnings.filter(
    (w) =>
      (!selected.value || w.alert === selected.value) &&
      [w.stack, w.product, w.name, w.batch, w.location].some((v) =>
        v?.toLowerCase().includes(q.value.trim().toLowerCase())
      )
  )
)
const severity = (a: string) =>
  a.startsWith('超') || a === '标签缺失' || a === '占道'
    ? 'danger'
    : a === '待检' || a === '暂停'
      ? 'info'
      : 'warning'
watch(
  () => route.query.alert,
  (v) => (selected.value = String(v || '')),
  { immediate: true }
)
function resetFilters() {
  selected.value = q.value = ''
  router.replace('/warnings')
}
function locate(w: Warning) {
  if (w.stack) router.push({ path: '/inventory', query: { stack: w.stack, item: w.batch } })
  else router.push({ path: '/products', query: { q: w.product } })
}
</script>
<template>
  <div class="grid">
    <section class="art-card panel filters-row">
      <el-input v-model="q" placeholder="按半成品、批次或位置查找" clearable
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <el-select
        v-model="selected"
        placeholder="全部预警"
        clearable
        aria-label="预警类型"
        @change="router.replace({ path: '/warnings', query: { alert: selected || undefined } })"
      >
        <el-option v-for="type in types" :key="type" :value="type" />
      </el-select>
      <el-button @click="resetFilters">重置</el-button>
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
        <el-table-column label="预警" width="120"
          ><template #default="{ row }"
            ><el-tag :type="severity(row.alert)">{{ row.alert }}</el-tag></template
          ></el-table-column
        >
        <el-table-column label="半成品" min-width="150"
          ><template #default="{ row }"
            >{{ row.name }}
            <div class="muted">{{ row.product }}</div></template
          ></el-table-column
        >
        <el-table-column prop="batch" label="批次" min-width="168"
          ><template #default="{ row }">{{ row.batch || '全部批次' }}</template></el-table-column
        >
        <el-table-column label="堆垛 / 位置" min-width="130"
          ><template #default="{ row }"
            >{{ row.stack || '库存汇总' }}
            <div class="muted">{{ row.location }}</div></template
          ></el-table-column
        >
        <el-table-column prop="description" label="情况与处理建议" min-width="240" />
        <el-table-column label="操作" width="136" fixed="right"
          ><template #default="{ row }"
            ><div class="row">
              <el-button type="primary" link @click="locate(row)">{{
                row.stack ? '查堆垛' : '查资料'
              }}</el-button><el-button
                v-if="row.stack"
                type="primary"
                link
                @click="router.push({ path: '/map', query: { stack: row.stack } })"
                >定位</el-button
              >
            </div></template
          ></el-table-column
        >
      </el-table>
      <p class="muted note">
        待包装满 7 天记为积压。低库存按已启用的半成品汇总，其他预警按堆垛及类型去重。处理后系统自动重新计算。
      </p>
    </section>
  </div>
</template>
<style scoped>
.note {
  margin-top: 16px;
}
</style>
