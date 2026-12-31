<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import { api, can } from '@/api'
import { overview, errorText } from '@/model'
import {
  workFeed,
  workError,
  workLoading,
  refreshWork,
  readWork,
  mayReview,
  workTitles,
  stateNames,
  stateColors,
  workSummary,
  type Work,
  type RequestProduct
} from '@/workflow'
import MendhaevDecision from '@/components/MendhaevDecision.vue'
const route = useRoute(),
  router = useRouter()
const mine = computed(() => route.path === '/mine')
const inbox = computed(() => route.path === '/messages')
const keyword = ref(''),
  kind = ref(''),
  status = ref(''),
  page = ref(1),
  view = ref('all')
const picked = ref<Work>()
const products = ref<RequestProduct[]>([])
const names = computed(() =>
  Object.fromEntries(
    [...overview.value.products, ...products.value].map((p) => [p.code, p.name + ' · ' + p.spec])
  )
)
function itemName(w: Work) {
  const p = w.payload
  if (w.kind === 'stocktake')
    return p.scope === 'all'
      ? '全库盘点'
      : p.scope === 'area'
        ? p.area + ' 区盘点'
        : '单垛盘点 · ' + p.lines?.[0]?.stack
  return (p.product && names.value[p.product]) || p.product || w.id
}
const source = computed(() =>
  workFeed.value.items.filter((w) => {
    if (mine.value) return w.mine
    if (inbox.value)
      return w.canReview || (w.mine && ['approved', 'rejected'].includes(w.status) && !!w.reviewer)
    return true
  })
)
const filtered = computed(() =>
  source.value
    .filter((w) => {
      if (view.value === 'pending' && !w.canReview) return false
      if (view.value === 'unread' && !w.unread) return false
      if (view.value === 'handled' && (w.status === 'pending' || w.status === 'cancelled')) return false
      if (kind.value && kind.value !== w.kind) return false
      if (status.value && status.value !== w.status) return false
      const q = keyword.value.trim().toLowerCase()
      return (
        !q ||
        [
          w.id,
          itemName(w),
          workSummary(w),
          w.applicant,
          w.reviewer,
          JSON.stringify(w.payload),
          JSON.stringify(w.receipts)
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
    })
    .sort((a, b) => {
      if (inbox.value)
        return (
          Number(b.unread) - Number(a.unread) ||
          (b.reviewedAt || b.createdAt).localeCompare(a.reviewedAt || a.createdAt)
        )
      return Number(b.canReview) - Number(a.canReview)
    })
)
const rows = computed(() => filtered.value.slice((page.value - 1) * 10, page.value * 10))
watch([view, status, keyword, kind], () => (page.value = 1))
watch(filtered, () => (page.value = Math.min(page.value, Math.max(1, Math.ceil(filtered.value.length / 10)))))
function reset() {
  keyword.value = kind.value = status.value = ''
  view.value = 'all'
}
async function mark(list: Work[]) {
  try {
    await readWork(list)
  } catch (e) {
    ElMessage.warning(errorText(e))
  }
}
function open(item: Work) {
  picked.value = item
  if (item.unread) void mark([item])
}
function close() {
  picked.value = undefined
  if (route.query.id) {
    const { id, ...query } = route.query
    router.replace({ path: route.path, query })
  }
}
function finish(w: Work) {
  picked.value = w
  void refreshWork()
}
const current = computed(() => workFeed.value.items.find((w) => w.id === picked.value?.id))
const changed = computed(
  () =>
    picked.value?.status === 'pending' &&
    (!current.value ||
      current.value.status !== picked.value.status ||
      JSON.stringify(current.value.allocations) !== JSON.stringify(picked.value.allocations))
)
async function sync() {
  await refreshWork()
  const row = workFeed.value.items.find((i) => i.id === picked.value?.id)
  if (row) {
    picked.value = undefined
    await Promise.resolve()
    open(row)
  } else close()
}
watch(
  () => route.query.id,
  async (id) => {
    if (!id) {
      picked.value = undefined
      return
    }
    await refreshWork()
    const requested = source.value.find((w) => w.id === id)
    if (requested) open(requested)
  }
)
watch(
  () => [route.query.kind, route.query.view, route.query.q],
  () => {
    kind.value = String(route.query.kind || '')
    view.value = String(route.query.view || 'all')
    keyword.value = String(route.query.q || '')
  },
  { immediate: true }
)
onMounted(async () => {
  if (!can('stockRead') && (can('applyOutbound') || can('applyInbound'))) {
    try {
      products.value = await api<RequestProduct[]>('/request-products')
    } catch (e) {
      ElMessage.warning(errorText(e))
    }
  }
  await refreshWork()
  if (route.query.id) {
    const requested = source.value.find((w) => w.id === route.query.id)
    if (requested) open(requested)
    else if (!workError.value) ElMessage.warning('暂无可查看的申请，请刷新后重试。')
  }
})
</script>
<template>
  <div class="grid">
    <section class="art-card panel filters-row">
      <el-input
        v-model="keyword"
        clearable
        aria-label="查找协同记录"
        placeholder="搜索申请号、人员、堆垛、半成品或单据"
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <el-select v-model="kind" clearable aria-label="申请类型" placeholder="全部业务"
        ><el-option v-for="(label, code) in workTitles" :key="code" :value="code" :label="label"
      /></el-select>
      <el-select v-if="view === 'all'" v-model="status" clearable aria-label="处理状态" placeholder="全部状态"
        ><el-option v-for="(label, code) in stateNames" :key="code" :value="code" :label="label"
      /></el-select>
      <el-button @click="reset">重置</el-button>
      <el-button
        v-if="mine && (can('applyInbound') || can('applyOutbound'))"
        type="primary"
        @click="router.push('/apply')"
        ><WIcon name="add-line" />车间申请</el-button
      >
    </section>
    <section class="art-card panel">
      <header class="panel-title">
        <div class="row">
          <h2>{{ route.meta.title }}</h2>
          <el-radio-group v-if="!mine" v-model="view" size="small" @change="status = ''">
            <el-radio-button value="all">全部 {{ source.length }}</el-radio-button>
            <el-radio-button v-if="inbox" value="unread">未读 {{ workFeed.unread }}</el-radio-button>
            <el-radio-button v-else-if="mayReview" value="pending"
              >待我处理 {{ workFeed.pending }}</el-radio-button
            >
            <el-radio-button v-if="!inbox" value="handled">已处理</el-radio-button>
          </el-radio-group>
          <span class="muted" v-else
            >待处理 {{ source.filter((w) => w.status === 'pending').length }} 项</span
          >
        </div>
        <div class="row">
          <el-button v-if="inbox" :disabled="!workFeed.unread" @click="mark(source)">全部标为已读</el-button>
          <el-button v-if="!mine" @click="router.push('/mine')">我的申请</el-button>
          <el-button :loading="workLoading" aria-label="刷新申请" @click="refreshWork"
            ><WIcon v-if="!workLoading" name="refresh-line"
          /></el-button>
        </div>
      </header>
      <el-alert v-if="workError" type="error" :closable="false" :title="workError" />
      <el-table
        :data="rows"
        row-key="id"
        v-loading="workLoading && !source.length"
        @row-click="open"
        row-class-name="mendhaev-work"
      >
        <el-table-column label="申请号 / 提交时间" min-width="183"
          ><template #default="{ row }"
            ><button type="button" class="plain link" @click.stop="open(row)">{{ row.id }}</button>
            <el-tag v-if="row.unread" effect="plain" size="small">新</el-tag>
            <div class="muted">{{ row.createdAt }}</div></template
          ></el-table-column
        >
        <el-table-column label="业务类型" width="112"
          ><template #default="{ row }">{{ workTitles[(row as Work).kind] }}</template></el-table-column
        >
        <el-table-column label="内容" min-width="215" show-overflow-tooltip
          ><template #default="{ row }"
            >{{ itemName(row) }}
            <div class="muted">{{ workSummary(row) }}</div></template
          ></el-table-column
        >
        <el-table-column label="申请人" prop="applicant" min-width="93" show-overflow-tooltip />
        <el-table-column label="处理状态" width="110"
          ><template #default="{ row }"
            ><el-tag size="small" :type="stateColors[(row as Work).status]">{{
              row.canReview ? '待我处理' : stateNames[(row as Work).status]
            }}</el-tag></template
          ></el-table-column
        >
        <el-table-column label="处理人 / 处理时间" min-width="166"
          ><template #default="{ row }"
            >{{ row.reviewer || (row.status === 'approved' ? '直接登记' : '—') }}
            <div class="muted">{{ row.reviewedAt }}</div></template
          ></el-table-column
        >
        <el-table-column label="操作" fixed="right" width="86"
          ><template #default="{ row }"
            ><el-button type="primary" link @click.stop="open(row)">{{
              row.canReview ? '办理' : '详情'
            }}</el-button></template
          ></el-table-column
        >
        <template #empty
          ><el-empty
            :image-size="76"
            :description="
              view === 'pending'
                ? '暂无需要你处理的申请'
                : inbox
                  ? '暂无匹配的消息'
                  : mine
                    ? '暂无匹配的本人申请'
                    : '暂无匹配的协同记录'
            "
        /></template>
      </el-table>
      <div class="pager">
        <span class="muted"
          >{{ filtered.length }} 条 ·
          {{
            inbox
              ? '每 15 秒更新，标记已读不会审批申请。'
              : mine
                ? '提交后可查看办理进度，处理前可撤回。'
                : '按岗位显示可见记录，申请人与复核人须为不同账号。'
          }}</span
        >
        <el-pagination
          v-model:current-page="page"
          layout="prev,pager,next"
          :pager-count="5"
          :page-size="10"
          :total="filtered.length"
          background
        />
      </div>
    </section>
    <MendhaevDecision
      v-if="picked"
      :key="picked.id + picked.status"
      :work="picked"
      :names="names"
      :changed="changed"
      @close="close"
      @refresh="sync"
      @done="finish"
    />
  </div>
</template>
<style scoped>
:deep(.mendhaev-work) {
  cursor: pointer;
}
</style>
