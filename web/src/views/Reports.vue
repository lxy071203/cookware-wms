<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Txn } from '@/api'
import { overview, useList } from '@/model'
const { rows: tx, error, reload } = useList<Txn>('/transactions')
watch(
  () => overview.value.generatedAt,
  () => reload()
)
const tab = ref('products'),
  dates = ref<string[]>([])
const report = computed(() =>
  overview.value.products.map((p) => {
    const list = tx.value.filter((r) => r.product === p.code)
    const first = dates.value?.[0] || '0000',
      last = dates.value?.[1] || '9999'
    const inRange = list.filter((t) => t.createdAt.slice(0, 10) >= first && t.createdAt.slice(0, 10) <= last)
    const sum = (rows: Txn[]) => rows.reduce((n, t) => n + t.change, 0)
    const opening = sum(list.filter((t) => t.createdAt.slice(0, 10) < first))
    const incoming = sum(inRange.filter((t) => t.kind === 'RK'))
    const outgoing = -sum(inRange.filter((t) => t.kind === 'CK'))
    const adjustment = sum(inRange.filter((t) => t.kind === 'PD' || t.kind === 'HC'))
    return {
      ...p,
      opening,
      incoming,
      outgoing,
      adjustment,
      closing: opening + incoming - outgoing + adjustment
    }
  })
)
</script>
<template>
  <section class="art-card panel">
    <header class="panel-title">
      <h2>库存报表</h2>
      <div class="row">
        <a class="link" href="/api/exports/warehouse" download
          ><WIcon name="file-code-line" />综合看板 JSON</a
        >
        <el-dropdown trigger="click">
          <el-button type="primary"
            ><WIcon name="download-2-line" :size="16" /><span>导出 CSV</span></el-button
          >
          <template #dropdown
            ><el-dropdown-menu>
              <el-dropdown-item
                v-for="(label, key) in { products: '库存汇总', stacks: '堆垛明细', transactions: '库存流水' }"
                :key="key"
                ><a :href="'/api/exports/' + key + '.csv'" download>{{ label }}</a></el-dropdown-item
              >
            </el-dropdown-menu></template
          >
        </el-dropdown>
      </div>
    </header>
    <el-tabs v-model="tab"
      ><el-tab-pane label="库存汇总" name="products" /><el-tab-pane
        label="堆垛明细"
        name="stacks" /><el-tab-pane label="收发存" name="changes"
    /></el-tabs>
    <el-alert v-if="error" type="error" :title="error" />
    <template v-if="tab === 'changes'">
      <div class="row period">
        <el-date-picker
          type="daterange"
          v-model="dates"
          value-format="YYYY-MM-DD"
          range-separator="至"
          start-placeholder="开始日期"
          end-placeholder="结束日期"
          style="max-width: 330px"
        /><span class="muted">默认统计全部期间，调整量包含盘点和红冲。</span>
      </div>
      <el-table :data="report">
        <el-table-column prop="code" label="半成品编码" min-width="145" />
        <el-table-column prop="name" label="名称" min-width="125" />
        <el-table-column
          v-for="(label, k) in {
            opening: '期初',
            incoming: '生产转入',
            outgoing: '包装领用',
            adjustment: '调整',
            closing: '期末'
          }"
          :key="k"
          :prop="k"
          :label="label"
          min-width="105"
          align="right"
        />
      </el-table>
    </template>
    <el-table v-else-if="tab === 'products'" :data="overview.products">
      <el-table-column prop="code" label="半成品编码" min-width="150" />
      <el-table-column prop="name" label="名称" min-width="130" />
      <el-table-column prop="form" label="形态" min-width="85" />
      <el-table-column prop="spec" label="规格" min-width="85" />
      <el-table-column prop="qty" label="库存量" align="right" min-width="96" />
      <el-table-column prop="safetyStock" label="安全库存" align="right" min-width="105" />
      <el-table-column label="缺口" min-width="85" align="right"
        ><template #default="{ row }"
          ><span :class="{ shortage: row.active && row.qty < row.safetyStock }">{{
            row.active ? Math.max(0, row.safetyStock - row.qty) : '已停用'
          }}</span></template
        ></el-table-column
      >
      <el-table-column label="操作" fixed="right" width="110"
        ><template #default="{ row }"
          ><RouterLink :to="{ path: '/inventory', query: { product: row.code } }"
            >堆垛明细</RouterLink
          ></template
        ></el-table-column
      >
    </el-table>
    <el-table v-else :data="overview.stacks">
      <el-table-column
        v-for="(label, key) in {
          stack: '堆垛号',
          location: '位置',
          name: '半成品',
          batch: '批次',
          status: '状态',
          layers: '层数',
          piecesPerLayer: '每层件数',
          qty: '余量',
          age: '库龄（天）'
        }"
        :key="key"
        :label="label"
        :prop="key"
        :min-width="key === 'batch' ? 172 : key === 'location' ? 136 : 112"
      />
    </el-table>
    <p class="muted note">
      库存与收发量均按件计。报表快照生成于 {{ overview.generatedAt }}，导出时重新读取全量数据。
    </p>
  </section>
</template>
<style scoped>
.shortage {
  color: var(--el-color-danger);
}
.note {
  margin-top: 18px;
}
.period {
  margin-bottom: 16px;
}
</style>
