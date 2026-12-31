<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { api, can, type Stack, type Txn } from '@/api'
import { layersText, numberText, statusColor, txLabel, useData } from './warehouse'

const props = defineProps<{ row: Stack; siblings: Stack[] }>()
const emit = defineEmits<{ close: []; show: [row: Stack]; batch: [value: string]; changed: [] }>()
const router = useRouter()
const { data, loading, loadError, reload } = useData<Txn[]>([], () =>
  can('ledger') ? api<Txn[]>('/transactions') : Promise.resolve([])
)
const history = computed(() =>
  data.value
    .filter((t) => t.stack === props.row.stack && t.batch === props.row.batch)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.txn.localeCompare(a.txn))
)
function onChanged() {
  emit('changed')
  reload()
}
function open(path: string) {
  const { stack, batch } = props.row
  router.push({ path, query: path === '/map' ? { stack } : { stack, batch } })
}
</script>

<template>
  <el-drawer
    class="wh-drawer"
    :model-value="true"
    :size="can('quality') && can('stocktake') ? 'min(580px,100vw)' : 'min(520px,100vw)'"
    append-to-body
    @update:model-value="!$event && emit('close')"
  >
    <template #header>
      <div class="wh-actions">
        <h2 class="wh-title">堆垛详情</h2>
        <span class="wh-dim">{{ row.stack }}</span>
        <el-tag size="small" :type="statusColor(row.status)">{{ row.status }}</el-tag>
        <el-tag v-if="row.partial" type="primary" size="small">部分拆垛</el-tag>
      </div>
    </template>
    <div class="details">
      <section>
        <div class="wh-head">
          <div class="wh-lines">
            <h3 class="wh-title">{{ row.name }} · {{ row.form }}</h3>
            <span class="wh-dim">{{ row.product }} · {{ row.spec }} · {{ row.color }}</span>
          </div>
          <el-button text bg type="primary" @click="open('/map')">
            <WIcon name="map-pin-line" :size="16" />&nbsp;平面图定位
          </el-button>
        </div>
        <div class="summary">
          <div class="wh-lines">
            <span class="wh-dim">本批余量</span>
            <strong class="wh-number">{{ numberText(row.qty) }} {{ row.unit }}</strong>
          </div>
          <div class="wh-lines">
            <span class="wh-dim">堆垛层数</span>
            <strong class="wh-number">{{ row.layers }} 层</strong>
          </div>
          <div class="wh-lines">
            <span class="wh-dim">当前库龄</span>
            <strong class="wh-number">{{ row.age }} 天</strong>
          </div>
        </div>
        <el-alert
          v-if="row.alerts.length"
          class="alert"
          type="warning"
          :title="row.alerts.join('、')"
          show-icon
          :closable="false"
        />
      </section>
      <section v-if="siblings.length > 1">
        <h3 class="subhead">同垛批次</h3>
        <div class="wh-actions">
          <el-button
            v-for="item in siblings"
            :key="item.batch"
            size="small"
            :type="item.batch === row.batch ? 'primary' : 'default'"
            :aria-pressed="item.batch === row.batch"
            @click="emit('show', item)"
            >{{ item.batch }} · {{ item.qty }} 件</el-button
          >
        </div>
      </section>
      <section>
        <h3 class="subhead">存放信息</h3>
        <dl class="fields">
          <dt>托盘位</dt>
          <dd>{{ row.location }}</dd>
          <dt>堆垛构成</dt>
          <dd v-if="row.layers !== Math.ceil(row.qty / row.piecesPerLayer)">
            特殊摆放 · 共 {{ row.layers }} 层，每满层参考 {{ row.piecesPerLayer }} 件
          </dd>
          <dd v-else>{{ layersText(row.qty, row.piecesPerLayer) }}，每满层 {{ row.piecesPerLayer }} 件</dd>
          <dt>堆高 / 重量</dt>
          <dd>{{ row.height }} cm / {{ row.weight }} kg{{ row.estimated ? '（估算）' : '' }}</dd>
          <dt>隔层材料</dt>
          <dd>{{ row.separator || '未登记' }}</dd>
          <template v-if="row.obstructionNote"
            ><dt>占道情况</dt>
            <dd class="wh-error">{{ row.obstructionNote }}</dd></template
          >
          <dt>标签编号</dt>
          <dd>{{ row.label || '待补签' }}</dd>
          <dt>备注</dt>
          <dd>{{ row.note || '—' }}</dd>
        </dl>
      </section>
      <section>
        <div class="wh-head">
          <h3 class="subhead">批次追溯</h3>
          <el-button link type="primary" @click="emit('batch', row.batch)">查询同批堆垛</el-button>
        </div>
        <dl class="fields">
          <dt>批次号</dt>
          <dd>{{ row.batch }}</dd>
          <dt>来源工序</dt>
          <dd>{{ row.source }}</dd>
          <dt>生产日期</dt>
          <dd>{{ row.productionDate }}</dd>
          <dt>转入时间</dt>
          <dd>{{ row.inboundAt }}</dd>
        </dl>
      </section>
      <section v-if="can('ledger')">
        <div class="wh-head">
          <h3 class="subhead">库存流水</h3>
          <el-button link type="primary" @click="open('/transactions')">查看全部流水</el-button>
        </div>
        <el-skeleton v-if="loading" :rows="3" animated />
        <div v-else-if="loadError" role="alert">
          {{ loadError }} <el-button type="primary" link @click="reload">重试</el-button>
        </div>
        <el-timeline v-else-if="history.length" class="history">
          <el-timeline-item
            v-for="item in history.slice(0, 6)"
            :key="item.txn"
            :type="item.reversed ? 'info' : item.change < 0 ? 'warning' : 'primary'"
            :timestamp="item.createdAt + ' · ' + item.operator"
          >
            <div class="wh-lines">
              <div class="history-title">
                <span class="wh-bold">{{ txLabel[item.kind] }}{{ item.reversed ? '（已红冲）' : '' }}</span>
                <span class="wh-number">
                  {{ item.change > 0 ? '+' : '' }}{{ item.change }} 件 · 余 {{ item.afterQty }} 件
                </span>
              </div>
              <span>{{ item.order }}</span>
              <span v-if="item.target || item.recipient" class="wh-dim">
                {{ [item.target, item.recipient].filter(Boolean).join(' · ') }}
              </span>
              <span v-if="item.reviewer" class="wh-dim">复核人 {{ item.reviewer }}</span>
              <span v-if="item.note" class="wh-dim">{{ item.note }}</span>
            </div>
          </el-timeline-item>
        </el-timeline>
        <span v-else class="wh-dim">该批次暂无流水记录</span>
      </section>
    </div>
    <template #footer>
      <div class="wh-actions drawer-footer">
        <StackManage :row="row" @changed="onChanged" />
        <el-button @click="open('/label')">打印标签</el-button>
        <el-button v-if="can('quality')" @click="open('/quality')">质检</el-button
        ><el-button v-if="can('stocktake')" @click="open('/stocktake')">盘点</el-button>
        <el-button
          v-if="can('outbound') && row.status === '待包装'"
          type="primary"
          @click="open('/outbound')"
        >
          包装领用
        </el-button>
        <el-button v-else @click="emit('close')">关闭</el-button>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.details {
  display: grid;
  gap: 22px;
  grid-template-columns: minmax(0, 1fr);
  font-size: 14px;
  line-height: 1.55;
}
.summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  background: var(--el-fill-color-lighter);
  padding: 14px;
  border-radius: var(--el-border-radius-base);
}
.summary strong {
  font-size: 18px;
}
.alert {
  margin-top: 12px;
}
.subhead {
  margin: 0 0 12px;
  color: var(--el-text-color-primary);
  font-size: 15px;
  line-height: 1.6;
  font-weight: 600;
}
.wh-head .subhead {
  margin: 0;
}
.fields {
  display: grid;
  grid-template-columns: 95px minmax(0, 1fr);
  align-items: baseline;
  margin: 0;
  gap: 9px;
}
.fields dt {
  color: var(--el-text-color-secondary);
}
.fields dd {
  margin: 0;
  color: var(--el-text-color-regular);
  overflow-wrap: anywhere;
}
.history {
  padding-left: 6px;
}
.history-title {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: space-between;
  align-items: center;
}
.drawer-footer {
  flex-wrap: wrap;
  justify-content: flex-end;
}
@media (max-width: 420px) {
  .summary {
    padding: 10px;
  }
  .summary strong {
    font-size: 16px;
  }
  .fields {
    grid-template-columns: 76px minmax(0, 1fr);
  }
}
</style>
