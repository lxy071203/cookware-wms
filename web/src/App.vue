<script setup lang="ts">
import Layout from './components/Layout.vue'
import { user } from './api'
</script>
<template>
  <RouterView v-if="$route.path === '/login' || (user && $route.path === '/label')" />
  <Layout v-else-if="user" />
</template>
