<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { type Receipt, user, can } from '@/api'
import { canWrite, numberText } from './warehouse'

const props = defineProps<{
  action: string
  orderCode: 'RK' | 'CK' | 'PD'
  total: string
  totalLabel: string
  rows: [string, string | number][]
  problem?: string
  warning?: string
  loading: boolean
  submitting: boolean
  loadError: string
  postError: string
  receipt: Receipt | null
}>()
const emit = defineEmits<{
  reload: []
  reset: []
  confirm: []
  close: []
}>()
const router = useRouter()
const checking = ref(false)
const locked = computed(() => props.loading || props.submitting || !!props.loadError)
const printable = computed(() => props.receipt && props.receipt.qty > 0)
const documentQuery = computed(() => ({
  stack: props.receipt?.stack,
  batch: props.receipt?.batch
}))
function check() {
  if (!locked.value && !props.problem) checking.value = true
}
function confirm() {
  checking.value = false
  if (!locked.value && !props.problem) emit('confirm')
}
</script>

<template>
  <div class="wh-page">
    <el-result v-if="!canWrite" icon="warning" title="当前账号仅可查询">
      <template #extra>
        <el-button type="primary" @click="router.push('/inventory')">返回堆垛台账</el-button>
      </template>
    </el-result>
    <template v-else>
      <el-alert v-if="loadError" type="error" :closable="false" show-icon>
        <template #title>
          {{ loadError }}
          <el-button type="primary" link :loading="loading" @click="emit('reload')">重新获取</el-button>
        </template>
      </el-alert>
      <div class="wh-workspace">
        <el-form class="wh-editor" label-position="top" :disabled="locked" @submit.prevent="check">
          <slot />
        </el-form>
        <aside class="art-card wh-card wh-review" aria-label="单据核对">
          <header class="wh-head">
            <h2 class="wh-title">单据核对</h2>
            <el-tag effect="plain" type="info" size="small">{{ orderCode }} · {{ action }}</el-tag>
          </header>
          <div class="wh-key-total" aria-live="polite">
            <div class="wh-dim">{{ totalLabel }}</div>
            <strong class="wh-number">{{ total }}</strong>
            <slot name="total-extra" />
          </div>
          <dl class="wh-totals">
            <template v-for="[name, value] in rows" :key="name">
              <dt>{{ name }}</dt>
              <dd>{{ value === '' ? '—' : value }}</dd>
            </template>
            <dt>操作人</dt>
            <dd>{{ user?.displayName }}</dd>
          </dl>
          <div v-if="warning || problem || postError" class="wh-notes" aria-live="polite">
            <el-alert v-if="warning" :title="warning" type="warning" :closable="false" show-icon />
            <el-alert v-if="problem" :title="problem" type="info" :closable="false" show-icon />
            <el-alert v-if="postError" type="error" :closable="false" show-icon>
              <template #title>
                {{ postError }}
                <el-button type="primary" link :disabled="locked" @click="emit('reload')">刷新库存</el-button>
              </template>
            </el-alert>
          </div>
          <div class="wh-buttons">
            <el-button :disabled="locked" @click="emit('reset')">重置</el-button>
            <el-button type="primary" :disabled="locked || !!problem" :loading="submitting" @click="check">{{
              orderCode === 'PD' ? '提交复核' : '确认' + action
            }}</el-button>
          </div>
        </aside>
      </div>
      <el-dialog
        v-model="checking"
        align-center
        :title="'确认' + action"
        width="min(460px, 92vw)"
        append-to-body
        :close-on-click-modal="false"
      >
        <div class="wh-page">
          <el-alert v-if="warning" :title="warning" type="warning" show-icon :closable="false" />
          <dl class="wh-totals">
            <template v-for="[name, value] in rows" :key="name">
              <dt>{{ name }}</dt>
              <dd>{{ value === '' ? '—' : value }}</dd>
            </template>
            <dt>{{ totalLabel }}</dt>
            <dd>
              <strong class="wh-link">{{ total }}</strong>
            </dd>
          </dl>
        </div>
        <template #footer>
          <el-button @click="checking = false">返回修改</el-button>
          <el-button type="primary" :disabled="locked || !!problem" @click="confirm">{{
            orderCode === 'PD' ? '确认提交' : '确认过账'
          }}</el-button>
        </template>
      </el-dialog>
      <el-dialog
        class="wh-receipt"
        align-center
        :model-value="!!receipt"
        :title="action + '已过账'"
        width="min(480px, 92vw)"
        append-to-body
        :close-on-click-modal="false"
        @close="emit('close')"
      >
        <div v-if="receipt" class="wh-page">
          <el-alert type="success" show-icon :closable="false" :title="'单据 ' + receipt.order + ' 已保存'" />
          <dl class="wh-totals">
            <dt>堆垛号</dt>
            <dd>{{ receipt.stack }}</dd>
            <dt>批次号</dt>
            <dd>{{ receipt.batch }}</dd>
            <dt>本批余量</dt>
            <dd>{{ numberText(receipt.qty) }} 件</dd>
          </dl>
        </div>
        <template #footer>
          <div class="wh-actions">
            <el-button v-if="printable" @click="router.push({ path: '/label', query: documentQuery })"
              >打印标签</el-button
            >
            <el-button
              v-if="can('ledger')"
              @click="router.push({ path: '/transactions', query: documentQuery })"
              >查看流水</el-button
            >
            <el-button type="primary" @click="emit('close')">继续办理</el-button>
          </div>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<style scoped>
.wh-workspace {
  display: grid;
  gap: var(--wh-space);
  grid-template-columns: minmax(0, 1fr) clamp(300px, 25vw, 360px);
  align-items: start;
}
.wh-editor {
  display: grid;
  gap: var(--wh-space);
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.wh-review {
  position: sticky;
  top: calc(var(--bar, 66px) + 12px);
  max-height: calc(100dvh - var(--bar, 66px) - 68px);
  overflow: auto;
  scrollbar-width: thin;
}
.wh-key-total {
  margin-bottom: 20px;
  padding: 14px 16px;
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-lighter);
}
.wh-key-total strong {
  display: block;
  font-size: 26px;
  font-weight: 600;
  color: var(--el-color-primary);
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.wh-notes,
.wh-buttons {
  margin-top: 18px;
  display: grid;
  gap: 10px;
}
.wh-buttons {
  grid-template-columns: 1fr 1.8fr;
  position: sticky;
  bottom: calc(-1 * var(--wh-space));
  background: var(--default-box-color);
  z-index: 2;
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 18px;
}
.wh-buttons .el-button {
  margin: 0;
  min-height: 38px;
}
.wh-receipt .wh-actions {
  justify-content: flex-end;
}
@media (min-width: 1081px) and (max-height: 900px) {
  .wh-review .wh-totals {
    gap: 9px 12px;
  }
  .wh-key-total {
    margin-bottom: 12px;
    padding: 9px 12px;
  }
  .wh-buttons,
  .wh-notes {
    margin-top: 12px;
  }
  .wh-buttons {
    padding-top: 12px;
  }
}
@media (min-width: 1081px) and (max-height: 820px) {
  .wh-review .wh-totals {
    gap: 6px 12px;
  }
  .wh-review .wh-head {
    margin-bottom: 10px;
  }
  .wh-notes {
    gap: 6px;
  }
  .wh-notes :deep(.el-alert) {
    padding: 6px 10px;
  }
  .wh-notes :deep(.el-alert__title) {
    line-height: 19px;
  }
  .wh-key-total strong {
    line-height: 1.25;
  }
}
@media (min-width: 1081px) and (max-height: 700px) {
  .wh-review {
    max-height: calc(100dvh - var(--bar) - 32px - var(--wh-space));
  }
  .wh-key-total {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0 12px;
    margin-bottom: 8px;
    padding: 6px 10px;
  }
  .wh-key-total strong {
    margin-left: auto;
    font-size: 23px;
  }
  .wh-review .wh-totals {
    row-gap: 4px;
  }
  .wh-notes,
  .wh-buttons {
    margin-top: 8px;
  }
  .wh-buttons {
    padding-top: 8px;
  }
}
@media (max-width: 1080px) {
  .wh-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .wh-review {
    position: static;
    max-height: none;
    overflow: visible;
  }
  .wh-buttons {
    position: static;
  }
}
</style>
