// 只打包前端产物、服务端代码与锁文件确定的 Express 运行依赖，不带开发环境、数据库或账号。
import { existsSync, mkdirSync, readFileSync, readdirSync, lstatSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
const dirs = new Set()
function collect(dep, from = '') {
  if (!/^(@[\w-]+\/)?[\w.-]+$/.test(dep) || dep.includes('..')) throw new Error('依赖名无效')
  let path = from + '/node_modules/' + dep
  if (!lock[path]) path = 'node_modules/' + dep
  if (dirs.has(path)) return
  const entry = lock[path]
  if (!entry || entry.dev || !entry.integrity) throw new Error('请检查生产依赖 ' + dep)
  const pkg = JSON.parse(readFileSync(path + '/package.json', 'utf8'))
  if (pkg.name !== dep || pkg.version !== entry.version) throw new Error('依赖与锁文件不符 ' + path)
  dirs.add(path)
  for (const child of Object.keys(entry.dependencies || {})) collect(child, path)
}
collect('express')
const files = [
  'dist',
  'server',
  'tests/http.test.mjs',
  'tests/http-client.mjs',
  'tests/stock.test.mjs',
  'tests/persistence.test.mjs',
  'tests/workflow.test.mjs',
  'tests/access.test.mjs',
  'tests/account.test.mjs',
  ...dirs
]
for (const required of [
  'dist/index.html',
  'dist/licenses/THIRD_PARTY_NOTICES.txt',
  'server/index.mjs',
  'server/schema.sql'
]) {
  if (!existsSync(required)) throw new Error('请先构建再打包 ' + required)
}
function inspect(path) {
  const stat = lstatSync(path)
  if (
    stat.isSymbolicLink() ||
    /(^|\/)(\.env[^/]*|\.git|\.npmrc|\.data|\.private|\.keys|.*\.(pem|key|sqlite.*|db|bak|log|node|exe))$/i.test(
      path
    )
  )
    throw new Error('请复核发布包文件 ' + path)
  if (stat.isDirectory()) for (const name of readdirSync(path)) inspect(path + '/' + name)
}
for (const file of files) inspect(file)
mkdirSync('.data/releases', { recursive: true })
const output = '.data/releases/wms.tar.gz'
const result = spawnSync('tar', ['-czf', output, ...files], { stdio: 'inherit' })
if (result.status !== 0) throw result.error || new Error('打包失败，请检查 tar 命令')
const bytes = readFileSync(output)
console.log(output, dirs.size + ' 个运行依赖', bytes.length + ' B')
console.log('SHA256', createHash('sha256').update(bytes).digest('hex'))
