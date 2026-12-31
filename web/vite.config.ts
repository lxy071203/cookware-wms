import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const base = fileURLToPath(new URL('.', import.meta.url))
const src = join(base, 'src')
const requireLocal = createRequire(import.meta.url)
export default defineConfig({
  root: src,
  publicDir: join(base, 'public'),
  plugins: [
    vue(),
    {
      name: 'wms-local-remix-icons',
      resolveId(id) {
        if (id === 'virtual:wms-icons') return '\0' + id
      },
      load(id) {
        if (id !== '\0virtual:wms-icons') return
        const collection = requireLocal('@iconify-json/ri/icons.json')
        const names = new Set<string>()
        for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
          if (!/\.(ts|vue)$/.test(file)) continue
          for (const m of readFileSync(join(src, file), 'utf8').matchAll(
            /['"]([a-z0-9][a-z0-9-]*-(?:line|fill))['"]/g
          )) {
            if (collection.icons[m[1]]) names.add(m[1])
          }
        }
        const icons = Object.fromEntries(
          Array.from(names, (n) => [
            n,
            { width: collection.width, height: collection.height, ...collection.icons[n] }
          ])
        )
        return 'export default ' + JSON.stringify(icons)
      }
    }
  ],
  resolve: { alias: { '@': src, '@styles': join(src, 'art') } },
  css: { preprocessorOptions: { scss: { quietDeps: true } } },
  server: { fs: { strict: true, allow: [src, join(base, 'node_modules'), join(base, 'public')] } },
  build: {
    outDir: join(base, 'dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/echarts/') || id.includes('/node_modules/zrender/')) return 'charts'
          if (id.includes('/node_modules/element-plus/')) return 'element'
          if (id.includes('/node_modules/@vue/') || id.includes('/node_modules/vue/')) return 'vue'
        }
      }
    }
  }
})
