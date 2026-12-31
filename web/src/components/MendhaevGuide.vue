<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { user } from '@/api'
import { pages, allowed } from '@/router'
const route = useRoute()
const search = ref('')
const emit = defineEmits<{ close: [] }>()
const instructions: Record<string, string[]> = {
  '/overview': [
    '先看在库总数和其中能直接领用的数量。待检、暂停的垛仍在仓库里。',
    '点托盘位查实物，点预警查原因。趋势图可以切换最近 7 天和 14 天。'
  ],
  '/map': [
    '先选分区，再点具体托盘位。一个颜色块代表地面一个托盘位。',
    '空位可以安排生产转入。占用中的位置可查看批次、托盘标签及容量。多批混垛只占一个位置。'
  ],
  '/insights': [
    '先处理超高、超层、超重、超容量和占道，再检查积压与缺货。',
    '展开评分规则可看每项扣分。建议按当前数据和演示阈值计算，不能代替现场检查。'
  ],
  '/apply': [
    '按来源或去向选半成品，填写件数，提交给仓库。',
    '收货后整垛先待检。包装线申请的件数不会提前锁定，以仓库实际发料为准。'
  ],
  '/workflows': [
    '打开“待我处理”，点“办理”核对人员、批次、数量与位置。',
    '确认前核对现场。发料时按最早生产的可用批次分配，可能涉及多垛。有误请写明原因再驳回。申请人不能审批自己的单。'
  ],
  '/mine': [
    '在这里看自己提交的所有记录。还没处理时可以撤回，已驳回的申请要看处理意见后重新提交。',
    '已办结申请里的关联单号可以用来查库存流水。有权限的账号可点单号查看。'
  ],
  '/messages': [
    '点开消息可读内容。仓库人员看到待办，申请人看到处理结果。',
    '标为已读只会消除消息提示，仍需在待办里确认或驳回。检验待办另看“待检”垛数。'
  ],
  '/inventory': [
    '输入堆垛号、批次或托盘位，点开一行看余量和来去记录。',
    '在“管理堆垛”里可移垛、补码或登记占道。新来的是同一批货就选“同批追加”，不同批号要分层、分签。'
  ],
  '/transactions': [
    '用单号、批次号或堆垛号查询，点“详情”看谁在何时把多少件从哪里转到哪里。',
    '转入或领用单记错了，若该垛没有后续流水，可申请红冲。管理员复核后会生成反向记录。'
  ],
  '/warnings': [
    '先处理紧急项，点具体记录定位到堆垛或半成品。',
    '现场清障后在堆垛管理中登记解除占道。待检和暂停需由质检人员处理。'
  ],
  '/inbound': [
    '新建一垛时填产品、批次、来源和层数，核对实测高度、重量与可用空位。未检的货请选择待检。',
    '例如每层 12 件、共 6 层，最后一层只有 7 件，应勾选手工合计，填 67 件并说明顶层不满。'
  ],
  '/outbound': [
    '先选要领用的半成品，再看推荐垛，按件、层或整垛填写领取数和去向。',
    '只有待包装的批次可领。若有包装车间申请，请在审批中心办理同一张申请，避免重复扣库存。'
  ],
  '/stocktake': [
    '按堆垛和批次对照实物。输入现场实际件数和层数，遇到差异写明原因。',
    '提交后还要由另一人复核。比如账上 55 件、实际 53 件，提交后仍记 55 件，通过后才减去 2 件。'
  ],
  '/quality': [
    '核对标签和批次后按整垛登记。合格选待包装，有问题选暂停，尚需检查选待检。',
    '混垛的所有批次共用检验结果。解除暂停要由另一名有复核权限的人确认。'
  ],
  '/reports': [
    '汇总按品种看，明细按堆垛和批次看。收发存可选起止日期，查看期初、转入、领用、调整与期末。',
    '期末等于期初加转入、减领用、再加调整。盘点与红冲在实际过账日计入调整。'
  ],
  '/products': [
    '每个规格单独编码，例如同一款锅身的 26 cm 和 28 cm 可分开统计。',
    '安全库存是提醒补充数量的界线。停用品种保留原有流水，不能新转入。'
  ],
  '/locations': [
    '托盘位是地面上留给一垛半成品的固定位置。每个位置分别设件数、层数、堆高和承重上限。',
    '已有实物时请先移垛再停用位置。修改上限后如发现超限，请按预警安排现场处理。'
  ],
  '/users': [
    '为每人建立独立账号，先选择角色再设置初始密码。需要新岗位时先到角色权限里配置。',
    '从右上角的“账户设置”选择账号。修改本人密码需输入当前密码，管理员可直接为其他人设置新密码。修改后该账号需要重新登录。',
    '正式管理员可以在同一处开启全站演示。访客点选岗位进入共享练习库。结束时用正式管理员账号登录，关闭开关并清空本轮练习。'
  ],
  '/roles': [
    '可以从现有岗位复制一份，填写名称和英文编码，按岗位需要选权限，再去用户管理分配。',
    '例如仅查库存只勾选库存查询。变更权限后该角色下的人员需要重新登录。管理员与只读角色受保护。'
  ],
  '/logs': [
    '按时间、人员、操作类型或对象查记录，点详情核对操作内容和来源地址。',
    '日志用于查谁做了什么。要核对实际增加或减少的件数，请查库存流水。'
  ]
}
const glossary = [
  [
    '演示模式',
    '登录页有七个免密岗位，供大家一起练习。演示中填写的资料对同场人员可见。输入正式账号和密码会进入正式仓库。'
  ],
  ['半成品 / SKU', '例如还没包装的煎锅锅体。SKU 是区分品种、规格的编码，同款不同规格可分别管理。'],
  ['分区 / 托盘位', 'A1 是一块区域。A1-01-04-01 是该区一个可以放一垛货的位置。'],
  ['堆垛 / TP', '一层锅、一层隔板堆起来的那一垛实物。TP 开头的编号跟着这一垛走，移到另一位置也不变。'],
  ['批次 / LOT', '用于追溯同一次生产的半成品。一批可以分成多垛，同款多批也能分层放在一垛。'],
  ['台账 / 流水', '台账回答现在在哪里、还有多少件。流水逐笔记录什么时间、谁、增加或减少了多少件。'],
  ['满层 / 顶层', '每层能放 12 件时，55 件就是 4 个满层加顶层 7 件，共占 5 层。'],
  ['待检 / 暂停 / 待包装', '待检表示还要检查，暂停表示暂时不能放行。只有待包装的半成品能领走。'],
  ['先进先出 / FIFO', '先领生产日期更早的可用批次。同一天生产时优先领先转入的。'],
  ['库龄 / 积压', '库龄从转入当天算起。演示规则把待包装满 7 天的半成品标为积压。'],
  ['申请 / SQ', 'SQ 是请求办理的编号。提交申请后要等对应岗位确认，仓库才会实际收货或发料。'],
  ['过账 / RK / CK', '过账是正式记入库存。RK 表示生产转入，CK 表示包装领用。'],
  ['盘点 / PD', '把实物与系统数量核对。实物更多叫盘盈，更少叫盘亏，复核通过后才调账。'],
  ['红冲 / HC', '保留原单，再记一笔相反方向的流水。例如误领 5 件，红冲后会补回 5 件。']
]
const matches = computed(() =>
  glossary.filter((item) => item.join(' ').toLowerCase().includes(search.value.trim().toLowerCase()))
)
const related = computed(() =>
  pages.filter((p) => p.group === route.meta.group && p.path !== route.path && allowed(p.access))
)
</script>
<template>
  <el-drawer
    :model-value="true"
    size="min(510px,100vw)"
    append-to-body
    title="操作说明"
    @close="emit('close')"
  >
    <div class="grid guide">
      <div class="row">
        <strong>{{ route.meta.title }}</strong><el-tag size="small">{{ user?.roleName }}</el-tag>
      </div>
      <ol>
        <li v-for="line in instructions[route.path]" :key="line">{{ line }}</li>
      </ol>
      <div v-if="related.length" class="row">
        <span class="muted">同组页面</span
        ><router-link v-for="p of related" :key="p.path" :to="p.path" class="link" @click="emit('close')">{{
          p.title
        }}</router-link>
      </div>
      <el-input
        v-model="search"
        clearable
        placeholder="搜索名词，例如盘点、红冲、FIFO"
        aria-label="搜索仓储名词"
        ><template #prefix><WIcon name="search-line" /></template
      ></el-input>
      <dl>
        <template v-for="[name, explanation] of matches" :key="name"
          ><dt>{{ name }}</dt>
          <dd>{{ explanation }}</dd></template
        >
      </dl>
      <el-empty v-if="!matches.length" description="暂无匹配名词，试试输入单号前缀" :image-size="65" />
    </div>
  </el-drawer>
</template>
<style scoped>
.guide {
  font-size: 14px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.guide ol {
  padding: 12px 15px 12px 32px;
  margin: 0;
  background: var(--el-fill-color-light);
  border-radius: 8px;
}
.guide li + li {
  margin-top: 10px;
}
.guide dl {
  margin: 0;
}
.guide dt {
  font-weight: 600;
  color: var(--art-gray-900);
}
.guide dd {
  margin: 3px 0 15px;
  color: var(--art-gray-700);
}
</style>
