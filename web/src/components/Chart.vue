<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue'
import { init, use, type ECharts, type EChartsCoreOption } from 'echarts/core'
import { PieChart, LineChart, BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
use([PieChart, LineChart, BarChart, GridComponent, TooltipComponent, LegendComponent, SVGRenderer])
const props = defineProps<{ option: EChartsCoreOption; label: string }>()
const emit = defineEmits<{ select: [index: number, series: number] }>()
const el = ref<HTMLDivElement>()
let chart: ECharts | undefined
const draw = () => chart?.setOption(props.option, true)
const observer = new ResizeObserver(() => chart?.resize())
onMounted(() => {
  chart = init(el.value!, undefined, { renderer: 'svg' })
  chart.on('click', (params) => emit('select', params.dataIndex, params.seriesIndex ?? 0))
  observer.observe(el.value!)
  draw()
})
watch(() => props.option, draw)
onUnmounted(() => {
  observer.disconnect()
  chart?.dispose()
})
</script>
<template><div ref="el" role="img" :aria-label="label" class="chart"></div></template>
<style scoped>
.chart {
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
}
</style>
