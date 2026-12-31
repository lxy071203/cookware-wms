import { fileURLToPath } from 'node:url'
import express from 'express'
import { createServer } from 'node:http'
import { application } from './app.mjs'
import { openDb, databasePath } from './db.mjs'
import { seed, demoPeople } from './seed.mjs'

const dev = process.argv.includes('--dev')
const demo = process.argv.includes('--demo')
const publicOrigin = process.env.WMS_ORIGIN || ''
if (demo && publicOrigin) throw new Error('演示版不能配置外部访问地址')
const db = openDb(databasePath(demo))
if (demo) {
  seed(db)
  demoPeople(db)
}
if (!db.prepare('SELECT 1 FROM account').get()) throw new Error('请先执行 npm run init 初始化正式库')
const app = application(db, { demo, publicOrigin })
const http = createServer(app)
const port = Number(process.env.WMS_PORT || 5186)
if (dev) {
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({ server: { middlewareMode: true, hmr: { server: http } }, appType: 'spa' })
  app.use(vite.middlewares)
} else {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  app.use(express.static(dist, { index: false }))
  app.get(/.*/, (req, res) => res.sendFile('index.html', { root: dist }))
}

http.listen(port, '127.0.0.1', () =>
  console.log('Mendhaev WMS' + (demo ? ' 本地演示' : '') + ' http://127.0.0.1:' + port)
)
function shutdown() {
  http.close(() => {
    app.locals.closeDemo()
    db.close()
    process.exit(0)
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
