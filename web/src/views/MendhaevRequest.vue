<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
import { can, user } from '@/api'
import { useList } from '@/model'
import {
  workFeed,
  workTitles,
  workSummary,
  stateNames,
  stateColors,
  useSubmission,
  type Work,
  type RequestProduct
} from '@/workflow'
import { today } from './warehouse/warehouse'
const router = useRouter()
const inbound = ref(can('applyInbound'))
const { rows, loading, error: loadError, reload } = useList<RequestProduct>('/request-products')
const { saving, error, submit, reset } = useSubmission<Work>()
const form = reactive({
  product: '',
  qty: undefined as number | undefined,
  batch: '',
  source: '',
  productionDate: today(),
  target: '',
  note: ''
})
const selected = computed(() => rows.value.find((p) => p.code === form.product))
const mine = computed(() =>
  workFeed.value.items.filter((i) => i.mine && (i.kind === 'inbound' || i.kind === 'outbound'))
)
const pending = computed(() => mine.value.filter((i) => i.status === 'pending').length)
const title = computed(() => (inbound.value ? '生产转入申请' : '包装领用申请'))
const problem = computed(() => {
  if (!selected.value) return '请选择半成品。'
  if (!form.qty || !Number.isInteger(form.qty)) return '请填写正整数件数。'
  if (inbound.value) {
    if (!selected.value.active) return '已停用的半成品无法申请转入。'
    if (!form.source) return '请填写来源工序或车间。'
    if (!form.productionDate || form.productionDate > today()) return '生产日期不能晚于今天。'
  } else {
    if (form.qty > (selected.value.available || 0)) return '本次申请超过可领数量，请核实。'
    if (!form.target) return '请填写领用去向。'
  }
  return ''
})
function clear() {
  reset()
  Object.assign(form, {
    product: '',
    qty: undefined,
    batch: '',
    source: '',
    productionDate: today(),
    target: '',
    note: ''
  })
}
function detail(id: string) {
  router.push({ path: '/mine', query: { id } })
}
async function send() {
  if (problem.value || saving.value) return
  const data = await submit('/applications', {
    product: form.product,
    qty: form.qty,
    note: form.note,
    ...(inbound.value
      ? { kind: 'inbound', source: form.source, productionDate: form.productionDate, batch: form.batch }
      : { kind: 'outbound', target: form.target })
  })
  if (data) {
    ElMessage.success('申请已提交，请等待仓库人员确认')
    detail(data.id)
  } else await reload()
}
</script>
<template>
  <div class="mendhaev-request grid">
    <section class="art-card panel">
      <header class="panel-title">
        <h2>{{ title }}</h2>
        <el-radio-group v-if="can('applyInbound') && can('applyOutbound')" v-model="inbound" @change="clear">
          <el-radio-button :value="true">生产转入</el-radio-button
          ><el-radio-button :value="false">包装领用</el-radio-button>
        </el-radio-group>
        <span class="muted" v-else>申请人 {{ user?.displayName }}</span>
        <el-button v-if="!inbound" :loading="loading" :disabled="saving" link type="primary" @click="reload"
          ><WIcon name="refresh-line" :size="16" />更新可领数量</el-button
        >
      </header>
      <el-alert v-if="loadError" type="error" :closable="false"
        >{{ loadError }} <el-button link @click="reload">重新获取</el-button></el-alert
      >
      <el-form
        class="form-pair"
        label-position="top"
        :disabled="saving"
        @submit.prevent="send"
        v-loading="loading"
      >
        <el-form-item label="半成品" class="span-two" required>
          <el-select v-model="form.product" filterable placeholder="按编码、名称或规格搜索">
            <el-option
              v-for="p in rows.filter((p) => !inbound || p.active)"
              :key="p.code"
              :value="p.code"
              :label="[p.name, p.form, p.spec, p.code].join(' · ')"
              :disabled="!inbound && !p.available"
            >
              <div class="mendhaev-product-choice">
                <span>{{ p.name }} · {{ p.form }} · {{ p.spec }} · {{ p.code }}</span
                ><span v-if="!inbound" class="muted">可领 {{ p.available }} 件</span>
              </div>
            </el-option>
          </el-select>
        </el-form-item>
        <div v-if="selected" class="span-two mendhaev-request-info">
          <strong>{{ selected.name }} · {{ selected.form }}</strong>
          <span>{{ selected.spec }} · {{ selected.color }}</span>
          <span v-if="!inbound"
            >当前可领 <b>{{ selected.available }}</b> 件</span
          >
        </div>
        <el-form-item label="申请件数" required>
          <el-input-number
            v-model="form.qty"
            :min="1"
            :max="1000000"
            :precision="0"
            controls-position="right"
            placeholder="请输入本次件数"
          />
        </el-form-item>
        <template v-if="inbound">
          <el-form-item label="生产日期" required
            ><el-date-picker v-model="form.productionDate" value-format="YYYY-MM-DD" :clearable="false"
          /></el-form-item>
          <el-form-item label="来源工序" required
            ><el-input v-model.trim="form.source" maxlength="80" placeholder="例如涂装一线"
          /></el-form-item>
          <el-form-item label="批次号"
            ><el-input v-model.trim="form.batch" maxlength="40" placeholder="留空由仓库收货时生成"
          /></el-form-item>
        </template>
        <el-form-item v-else label="包装线 / 去向" required
          ><el-input v-model.trim="form.target" maxlength="80" placeholder="例如包装二线"
        /></el-form-item>
        <el-form-item label="申请说明" class="span-two"
          ><el-input
            type="textarea"
            :rows="3"
            placeholder="选填，可说明用途或现场交接情况"
            v-model.trim="form.note"
            maxlength="300"
            show-word-limit
        /></el-form-item>
        <el-alert v-if="error" type="error" :closable="false" :title="error" class="span-two" />
        <div class="span-two pager">
          <span class="muted" aria-live="polite">{{ problem || '信息已齐全，可提交给仓库。' }}</span>
          <div class="row">
            <el-button @click="clear">重置</el-button
            ><el-button
              native-type="submit"
              type="primary"
              :loading="saving"
              :disabled="!!problem || !!loadError"
              >提交申请</el-button
            >
          </div>
        </div>
      </el-form>
    </section>
    <aside class="grid">
      <section class="art-card panel">
        <header class="panel-title">
          <h2>办理流程</h2>
          <el-tag type="info" size="small">{{ user?.roleName }}</el-tag>
        </header>
        <el-steps :active="0" direction="vertical" :space="72">
          <el-step title="车间提交申请" description="等待仓库处理时，可在我的申请中撤回。" />
          <el-step
            :title="inbound ? '仓库收货' : '仓库发料'"
            :description="
              inbound ? '库管员核对件数和托盘位，收货后进入待检。' : '库管员核对去向，按先进先出分配实物。'
            "
          />
          <el-step
            :title="inbound ? '整垛检验' : '领用完成'"
            :description="
              inbound ? '质检放行后，包装线可以领用。' : '确认发料后才扣库存，处理结果将发送到消息通知。'
            "
          />
        </el-steps>
      </section>
      <section class="art-card panel">
        <header class="panel-title">
          <h2>最近申请 · 待处理 {{ pending }}</h2>
          <RouterLink to="/mine">查看全部</RouterLink>
        </header>
        <el-empty v-if="!mine.length" description="还没有提交申请" :image-size="54" />
        <button class="plain mendhaev-record" v-for="w in mine.slice(0, 4)" :key="w.id" @click="detail(w.id)">
          <span
            ><b>{{ workTitles[w.kind] }}</b> · {{ workSummary(w) }}<br /><span class="muted">{{
              w.createdAt
            }}</span></span
          >
          <el-tag :type="stateColors[w.status]" size="small">{{ stateNames[w.status] }}</el-tag>
        </button>
      </section>
    </aside>
  </div>
</template>
<style scoped>
@media (min-width: 1081px) and (max-height: 700px) {
  .mendhaev-request .panel {
    padding: 13px 16px;
  }
  .mendhaev-request .panel-title {
    margin-bottom: 11px;
  }
  .mendhaev-request :deep(.el-form-item) {
    margin-bottom: 11px;
  }
  .mendhaev-request :deep(.el-form-item__label) {
    margin-bottom: 3px;
    line-height: 20px;
  }
  .mendhaev-request .mendhaev-request-info {
    padding: 9px 12px;
    margin-bottom: 9px;
  }
  .mendhaev-request .pager {
    margin-top: 5px;
  }
}

.mendhaev-request {
  grid-template-columns: minmax(0, 1fr) minmax(340px, 35%);
  align-items: start;
}
.mendhaev-product-choice,
.mendhaev-record,
.mendhaev-request-info {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  align-items: center;
}
.mendhaev-request-info {
  padding: 12px 14px;
  flex-wrap: wrap;
  border-radius: 8px;
  margin-bottom: 12px;
  background: var(--el-fill-color-light);
}
.mendhaev-request-info b {
  color: var(--el-color-primary);
}
.mendhaev-record {
  text-align: left;
  width: 100%;
  padding: 10px 0;
  border-top: 1px solid var(--art-card-border);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.mendhaev-record:hover {
  color: var(--el-color-primary);
}
.mendhaev-request :deep(.el-step__title) {
  font-size: 14px;
}
@media (max-width: 960px) {
  .mendhaev-request {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
