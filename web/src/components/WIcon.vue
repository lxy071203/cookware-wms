<script setup lang="ts">
import { Icon } from '@iconify/vue'
import icons from 'virtual:wms-icons'
withDefaults(defineProps<{ name: string; size?: number | string }>(), { size: 18 })
</script>
<template>
  <Icon
    class="art-svg-icon"
    :icon="icons[name] || icons['question-line']"
    :width="size"
    :height="size"
    aria-hidden="true"
  />
</template>
<style>
.art-svg-icon {
  flex-shrink: 0;
  vertical-align: middle;
  display: inline-block;
}
</style>
