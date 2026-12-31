// 使用本地锁文件和安装包，不在构建时连接外部服务。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => readFileSync(join(base, file), 'utf8').trim()
const lock = JSON.parse(read('package-lock.json'))
const remix = JSON.parse(read('node_modules/@iconify-json/ri/info.json'))
const vendor = 'public/licenses/'
const collected = [
  [
    'Art Design Pro v3.0.2 · MIT · https://github.com/Daymychen/art-design-pro/tree/v3.0.2',
    'Selected SCSS styles, theme tokens, menu styles and login illustration. Adapted to the Mendhaev WMS application.',
    read(vendor + 'art-design-pro.txt')
  ].join('\n\n')
]
const exceptions = {
  '@vue/devtools-api': { version: '6.6.4', license: read(vendor + 'vue-devtools-api.txt') },
  'lodash-unified': {
    version: '1.0.3',
    license:
      'Author: Jack Works (package metadata)\n\nMIT License\n\n' +
      read('node_modules/vue/LICENSE').replace(/^[\s\S]*?(?=Permission is hereby granted)/, '')
  },
  '@iconify-json/ri': {
    version: '1.2.10',
    license: [
      remix.name + ' ' + remix.version + ' by ' + remix.author.name,
      'https://github.com/Remix-Design/RemixIcon/tree/v4.8.0',
      read(vendor + 'remix-icon.txt')
    ].join('\n\n')
  }
}
for (const [dir, entry] of Object.entries(lock.packages).sort(([a], [b]) => a.localeCompare(b, 'en'))) {
  if (!dir || (entry.dev && dir !== 'node_modules/@iconify-json/ri')) continue
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  if (pkg.version !== entry.version) throw new Error('版本与锁文件不一致 ' + dir)
  const files = readdirSync(join(base, dir))
    .filter((f) => /^(licen[sc]e|notice|copying)(\..*)?$/i.test(f))
    .sort()
  if (pkg.name === 'echarts') files.push('licenses/LICENSE-d3')
  const texts = files.map((file) => read(join(dir, file)))
  if (!texts.length && exceptions[pkg.name]?.version === pkg.version) texts.push(exceptions[pkg.name].license)
  if (!texts.length || texts.some((text) => !text)) throw new Error('需要核实许可 ' + pkg.name)
  collected.push(
    [pkg.name + '@' + pkg.version + ' · ' + entry.license, entry.resolved, ...texts].join('\n\n')
  )
}
const filename = join(base, 'dist/licenses/THIRD_PARTY_NOTICES.txt')
writeFileSync(
  filename,
  'Mendhaev WMS · Third-party notices\n\n' + collected.join('\n\n' + '='.repeat(72) + '\n\n') + '\n'
)
console.log('已收集 ' + collected.length + ' 份第三方组件声明')
