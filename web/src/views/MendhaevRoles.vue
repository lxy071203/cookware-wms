<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { api } from '@/api'
import { useRoles, type RoleInfo } from '@/access'
import { demo, localDemo, errorText } from '@/model'
const { list, grantNames, loading, error, reload } = useRoles()
const editing = ref<RoleInfo>()
const draft = reactive({ code: '', name: '', permissions: [] as string[] })
const visible = ref(false),
  saving = ref(false),
  problem = ref('')
const locked = computed(() => editing.value?.locked)
function open(row?: RoleInfo, clone = false) {
  editing.value = clone ? undefined : row
  draft.code = editing.value?.code || ''
  draft.name = editing.value?.name || ''
  draft.permissions = [...(row?.permissions || ['stockRead'])]
  problem.value = ''
  visible.value = true
}
function flip(code: string, on: boolean) {
  const set = new Set(draft.permissions)
  function add(key: string) {
    set.add(key)
    const parent = list.value.grants.find((g) => g.code === key)?.requires
    if (parent) add(parent)
  }
  function remove(key: string) {
    set.delete(key)
    list.value.grants.filter((g) => g.requires === key).forEach((g) => remove(g.code))
  }
  if (on) add(code)
  else remove(code)
  draft.permissions = Array.from(set)
}
async function save() {
  if (saving.value || locked.value) return
  if (!draft.name.trim() || !draft.code || !draft.permissions.length) {
    problem.value = '请填写角色名称、编码，并选择至少一项权限。'
    return
  }
  saving.value = true
  try {
    if (editing.value?.members)
      await ElMessageBox.confirm(
        '当前角色已分配给 ' + editing.value.members + ' 个账号。保存后这些账号需要重新登录。',
        '更新角色权限',
        { confirmButtonText: '保存更改', cancelButtonText: '取消' }
      )
    await api('/roles', { ...draft, version: editing.value?.version, create: !editing.value })
    visible.value = false
    ElMessage.success('角色权限已保存')
    await reload()
  } catch (e) {
    if (e !== 'cancel' && e !== 'close') problem.value = errorText(e)
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <section class="art-card panel">
    <header class="panel-title">
      <div class="row">
        <h2>角色权限</h2>
        <span class="muted">{{ list.roles.length }} 个角色</span>
      </div>
      <div class="row">
        <RouterLink to="/users">分配用户</RouterLink
        ><el-button type="primary" @click="open()"><WIcon name="add-line" />新增角色</el-button>
      </div>
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <el-table :data="list.roles" row-key="code" v-loading="loading">
      <el-table-column label="角色 / 编码" min-width="148"
        ><template #default="{ row }"
          ><strong>{{ row.name }}</strong>
          <div class="muted">{{ row.code }}</div></template
        ></el-table-column
      >
      <el-table-column label="类型" width="94"
        ><template #default="{ row }"
          ><el-tag size="small" :type="row.builtin ? 'info' : 'primary'">{{
            row.builtin ? '预设' : '自定义'
          }}</el-tag></template
        ></el-table-column
      >
      <el-table-column prop="members" label="账号数" width="88" align="center" />
      <el-table-column label="权限范围" min-width="260"
        ><template #default="{ row }">
          <div v-if="row.code === 'admin'">全部仓储、审批和系统管理权限</div>
          <div v-else class="mendhaev-permissions">
            <el-tag size="small" v-for="code in row.permissions" :key="code" type="info" effect="plain">{{
              grantNames[code]
            }}</el-tag>
          </div>
        </template></el-table-column
      >
      <el-table-column label="操作" width="150" fixed="right"
        ><template #default="{ row }"
          ><div class="row">
            <el-button link type="primary" @click="open(row)">{{ row.locked ? '查看' : '编辑' }}</el-button>
            <el-button v-if="row.code !== 'admin'" link type="primary" @click="open(row, true)"
              >复制新建</el-button
            >
          </div></template
        ></el-table-column
      >
    </el-table>
    <p class="muted mendhaev-foot">
      <template v-if="demo && !localDemo"
        >七个演示岗位的权限受保护。可通过“复制新建”练习配置自定义角色。</template
      >
      <template v-else
        >每个账号分配一个角色。系统管理员和只读用户受保护。账号管理、角色配置、操作日志与最终红冲仅限系统管理员。</template
      >
    </p>
  </section>
  <el-drawer
    v-model="visible"
    :title="locked ? '查看角色' : editing ? '编辑角色' : '新增角色'"
    size="min(660px,100vw)"
    :close-on-click-modal="!saving"
    :show-close="!saving"
  >
    <el-form label-position="top" :disabled="locked || saving" @submit.prevent="save">
      <div class="form-pair">
        <el-form-item label="角色名称" required
          ><el-input
            v-model.trim="draft.name"
            placeholder="例如夜班库管"
            maxlength="20"
            :disabled="editing?.builtin"
        /></el-form-item>
        <el-form-item label="角色编码" required
          ><el-input
            v-model.trim="draft.code"
            placeholder="例如 night_keeper"
            maxlength="32"
            :disabled="!!editing"
        /></el-form-item>
      </div>
      <div class="panel-title">
        <h2>业务权限 · {{ draft.permissions.length }} 项</h2>
        <el-button
          v-if="editing?.defaults && !locked"
          link
          type="primary"
          @click="draft.permissions = [...editing.defaults]"
          >恢复预设</el-button
        >
      </div>
      <p class="muted">勾选作业会同时启用所需的查询权限。取消查询权限会一并移除依赖它的作业。</p>
      <div v-for="g in list.grants" :key="g.code" class="mendhaev-grant">
        <el-checkbox :model-value="draft.permissions.includes(g.code)" @change="flip(g.code, !!$event)">{{
          g.name
        }}</el-checkbox>
        <span class="muted">{{ g.description }}</span>
      </div>
    </el-form>
    <template #footer
      ><el-alert v-if="problem" type="error" :title="problem" :closable="false" style="margin-bottom: 10px" />
      <div class="row" style="justify-content: flex-end">
        <el-button :disabled="saving" @click="visible = false">{{
          locked ? '关闭' : '取消'
        }}</el-button><el-button v-if="!locked" type="primary" :loading="saving" @click="save"
          >保存权限</el-button
        >
      </div></template
    >
  </el-drawer>
</template>
<style scoped>
.mendhaev-permissions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.mendhaev-foot {
  margin-top: 16px;
}
.mendhaev-grant {
  display: grid;
  grid-template-columns: 150px 1fr;
  align-items: center;
  padding: 6px 0;
  border-bottom: 1px solid var(--art-card-border);
}
@media (max-width: 580px) {
  .mendhaev-grant {
    grid-template-columns: 1fr;
  }
}
</style>
