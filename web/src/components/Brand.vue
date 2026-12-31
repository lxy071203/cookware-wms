<script setup lang="ts">
defineProps<{ compact?: boolean }>()
</script>
<template>
  <span class="brand" aria-label="Mendhaev WMS">
    <span class="brand-tile"><img src="/mendhaev.png" alt="" width="60" height="26" /></span>
    <strong v-if="!compact">Mendhaev <span>WMS</span></strong>
  </span>
</template>
<style scoped>
.brand,
.brand-tile {
  display: inline-flex;
  align-items: center;
  flex: none;
}
.brand {
  gap: 9px;
  white-space: nowrap;
  color: var(--art-gray-900);
  font:
    700 20px/1.12 'Segoe UI',
    sans-serif;
  letter-spacing: -0.6px;
}
.brand strong span {
  font-size: 0.76em;
  letter-spacing: -0.3px;
  color: var(--art-gray-700);
}
.brand-tile {
  background: #fff;
  padding: 6px;
  border-radius: 8px;
}
.brand-tile img {
  width: 60px;
  height: auto;
  display: block;
}
</style>
