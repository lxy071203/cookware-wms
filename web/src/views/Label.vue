<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import QrcodeVue from 'qrcode.vue'
import { type Stack } from '@/api'
import { useList } from '@/model'
const route = useRoute()
const { rows, loading, error, reload } = useList<Stack>('/stacks')
const matches = computed(() => rows.value.filter((s) => s.stack === route.query.stack))
const type = ref(route.query.batch ? '批次标签' : '堆垛标签')
const chosen = computed(() =>
  type.value === '批次标签' && route.query.batch
    ? matches.value.filter((s) => s.batch === route.query.batch)
    : matches.value
)
const url = (s: Stack) =>
  location.origin + '/inventory?stack=' + encodeURIComponent(s.stack) + '&item=' + encodeURIComponent(s.batch)
function printTag() {
  window.print()
}
</script>
<template>
  <main class="label-page" v-loading="loading">
    <header class="row tools">
      <RouterLink
        class="link"
        :to="{ path: '/inventory', query: { stack: route.query.stack, item: route.query.batch } }"
        ><WIcon name="arrow-left-line" />返回台账</RouterLink
      >
      <el-radio-group v-model="type"
        ><el-radio-button value="堆垛标签" /><el-radio-button value="批次标签"
      /></el-radio-group>
      <el-button @click="reload">刷新数量</el-button>
      <el-button type="primary" :disabled="!chosen.length || chosen.some((r) => !r.label)" @click="printTag"
        ><WIcon name="printer-line" /><span>打印</span></el-button
      >
    </header>
    <el-alert v-if="error" type="error" :title="error" />
    <el-empty v-if="!loading && !chosen.length" description="当前未查到在库堆垛" />
    <p v-if="chosen.some((r) => !r.label)" class="tools">请先在堆垛详情的“管理堆垛”中补码。</p>
    <article class="label" v-for="s in chosen" :key="s.batch">
      <div class="head">
        <h1>半成品{{ type }}</h1>
        <strong>{{ s.status }}</strong>
      </div>
      <div class="body">
        <div>
          <h2>{{ s.stack }} · {{ s.location }}</h2>
          <p>{{ s.name }} · {{ s.form }} {{ s.spec }}　{{ s.product }}</p>
          <p>批次　{{ s.batch }}</p>
          <p>生产日期　{{ s.productionDate }}</p>
          <p>
            <b>本批 {{ s.qty }} 件</b>　{{ s.layers }} 层 · 每满层 {{ s.piecesPerLayer }} 件
          </p>
          <p>隔层　{{ s.separator }}　{{ s.mixed ? '混垛分批' : '' }}</p>
        </div>
        <div class="code">
          <QrcodeVue :value="url(s)" :size="106" level="M" render-as="svg" /><small>{{
            s.label || '尚未补码'
          }}</small>
        </div>
      </div>
    </article>
    <p v-if="chosen.length" class="tools muted">
      数量为本次读取时的余额。混垛按批次分别贴签，拆垛后请重新打印。二维码指向当前站点，需登录后查看。
    </p>
  </main>
</template>
<style scoped>
.label-page {
  max-width: 770px;
  margin: 40px auto;
  padding: 18px;
}
.tools {
  justify-content: center;
  margin-bottom: 26px;
  text-align: center;
}
.label {
  background: white;
  color: #111;
  padding: 6mm;
  width: 145mm;
  max-width: 100%;
  margin: 0 auto 20px;
  border: 1px solid #222;
  font:
    15px/1.8 'Microsoft YaHei',
    sans-serif;
  break-inside: avoid;
}
.head,
.body {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.head {
  border-bottom: 2px solid #111;
  margin-bottom: 9px;
  padding-bottom: 4px;
}
h1 {
  font-size: 20px;
  letter-spacing: 2px;
}
h2 {
  font-size: 18px;
}
.body div {
  min-width: 0;
  overflow-wrap: anywhere;
}
.code {
  text-align: center;
  width: 112px;
  flex: none;
}
.code small {
  display: block;
}
@media screen and (max-width: 540px) {
  .body {
    flex-wrap: wrap;
  }
  .label-page {
    margin: 0 auto;
    padding: 14px;
  }
}
@media print {
  .tools {
    display: none;
  }
  .label-page {
    padding: 0;
    margin: 0;
  }
  .label {
    margin: 0;
    break-after: page;
  }
  .label:last-of-type {
    break-after: auto;
  }
  :global(html) {
    background: white !important;
    color-scheme: light;
  }
}
</style>
