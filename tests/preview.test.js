const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const { preview } = require('../tools/preview')

const appid = 'wx0123456789abcdef'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==', 'base64')

function fixture(t, behavior) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nearby-preview-test-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const projectRoot = path.join(base, 'repo')
  const outputDir = path.join(base, 'Downloads', '附近吃啥预览')
  const project = path.join(base, 'Library', 'Application Support', '附近吃啥', '私人预览项目')
  fs.mkdirSync(path.join(projectRoot, 'miniprogram'), { recursive: true })
  fs.mkdirSync(path.join(projectRoot, 'server'))
  fs.writeFileSync(path.join(projectRoot, 'server', '.env'), 'SERVER_ONLY_TEST_VALUE=should-stay-local')
  fs.writeFileSync(path.join(projectRoot, 'miniprogram', 'app.js'), 'App({})')
  fs.writeFileSync(path.join(projectRoot, 'miniprogram/config.js'), "module.exports = { apiBase: 'http://127.0.0.1:3000' }")
  fs.mkdirSync(path.join(projectRoot, 'miniprogram/lib'))
  fs.copyFileSync(require.resolve('../miniprogram/lib/connection'), path.join(projectRoot, 'miniprogram/lib/connection.js'))
  fs.writeFileSync(path.join(projectRoot, 'project.config.json'), JSON.stringify({
    appid: 'touristappid', projectname: '测试', setting: { es6: true }
  }))
  fs.writeFileSync(path.join(projectRoot, 'project.private.config.json'), JSON.stringify({ appid }))
  const cli = path.join(base, 'fake-wechat-cli')
  fs.writeFileSync(cli, `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const [command, option, project, formatArg, format, outputArg, pending, ...extra] = process.argv.slice(2)
assert.deepEqual([command, option, formatArg, format, outputArg, ...extra], ['preview', '--project', '--qr-format', 'image', '--qr-output'])
assert.equal(fs.existsSync(path.join(project, 'server')), false)
assert.equal(fs.existsSync(path.join(project, '.env')), false)
const cfg = JSON.parse(fs.readFileSync(path.join(project, 'project.config.json')))
assert.equal(cfg.appid, '${appid}')
assert.equal(cfg.projectname, '测试（手机预览）')
assert.deepEqual(cfg.setting, { es6: true })
assert.equal(fs.readFileSync(path.join(project, 'miniprogram/app.js'), 'utf8'), 'App({})')
const png = Buffer.from('${png.toString('base64')}', 'base64')
${behavior}
`, { mode: 0o700 })
  return { base, projectRoot, outputDir, project, cli, interfaces: () => ({}) }
}

test('npm run preview 使用私有 AppID 打包独立客户端，生成新 PNG 并清理临时二维码', t => {
  const f = fixture(t, "fs.writeFileSync(pending, png); console.log('TOTAL 41002 bytes\\nunshared-qr-output')")
  // 在测试仓库里用原样的入口和 npm script 执行，下载目录映射到本次临时目录。
  fs.mkdirSync(path.join(f.projectRoot, 'tools'))
  fs.copyFileSync(require.resolve('../tools/preview'), path.join(f.projectRoot, 'tools', 'preview.js'))
  fs.copyFileSync(require.resolve('../package.json'), path.join(f.projectRoot, 'package.json'))
  fs.symlinkSync(require.resolve('../server'), path.join(f.projectRoot, 'server/index.js'))
  const homeShim = path.join(f.base, 'test-home.cjs')
  fs.writeFileSync(homeShim, "require('node:os').homedir = () => " + JSON.stringify(f.base) + "\nrequire('node:os').networkInterfaces = () => ({})")
  const result = spawnSync('npm', ['run', 'preview', '--silent'], {
    cwd: f.projectRoot, encoding: 'utf8',
    env: { ...process.env, WECHAT_DEVTOOLS_CLI: f.cli, NODE_OPTIONS: '--require ' + JSON.stringify(homeShim) }
  })
  assert.equal(result.status, 0, result.stderr)
  const file = path.join(f.outputDir, '附近吃啥-开发预览.png')
  assert.ok(result.stdout.includes(file))
  assert.doesNotMatch(result.stdout + result.stderr, /unshared-qr-output|iVBOR|wx0123456789abcdef/)
  assert.deepEqual(fs.readFileSync(file), png)
  assert.deepEqual(fs.readdirSync(f.outputDir), [path.basename(file)])
})

test('Mac 微信 CLI 用 png 文件名写出 JPEG 时，生成尺寸一致的真实 PNG', { skip: process.platform !== 'darwin' }, async t => {
  const f = fixture(t, `
const result = require('node:child_process').spawnSync('/usr/bin/sips', [
  '-s', 'format', 'jpeg', path.join(__dirname, 'sample.png'), '--out', pending
])
assert.equal(result.status, 0)
assert.equal(fs.readFileSync(pending).readUInt16BE(0), 0xffd8)
`)
  fs.writeFileSync(path.join(f.base, 'sample.png'), png)
  const file = await preview(f)
  const bytes = fs.readFileSync(file)
  assert.equal(path.basename(file), '附近吃啥-开发预览.png')
  assert.deepEqual(bytes.subarray(0, 8), png.subarray(0, 8))
  assert.deepEqual(bytes.subarray(16, 24), png.subarray(16, 24))
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(fs.readdirSync(f.outputDir), [path.basename(file)])
})

for (const [label, behavior, message] of [
  ['CLI 凭证过期却退出 0', "fs.writeFileSync(pending, png); console.error('[error] code: 10 INVALID_LOGIN,access_token expired')", /本人微信扫码登录/],
  ['无 PNG 产物', "console.log('done')", /有效的 PNG/],
  ['截断的 JPEG 产物', "fs.writeFileSync(pending, Buffer.from('ffd8ffe00001', 'hex'))", /有效的 PNG 或 JPEG/],
  ['损坏的 PNG 产物', "fs.writeFileSync(pending, 'invalid')", /有效的 PNG/],
  ['普通错误退出', "console.error('[error] code: 75'); process.exit(1)", /错误码 75/]
]) {
  test('私人预览失败清理旧二维码和临时文件：' + label, async t => {
    const f = fixture(t, behavior)
    fs.mkdirSync(f.outputDir, { recursive: true })
    fs.writeFileSync(path.join(f.outputDir, '附近吃啥-开发预览.png'), png)
    fs.writeFileSync(path.join(f.outputDir, '保留.txt'), '用户文件')
    await assert.rejects(preview(f), message)
    assert.deepEqual(fs.readdirSync(f.outputDir), ['保留.txt'])
  })
}

test('缺少有效 AppID 时提示本地绑定，且不启动微信 CLI', async t => {
  const f = fixture(t, "throw new Error('CLI should not run')")
  fs.unlinkSync(path.join(f.projectRoot, 'project.private.config.json'))
  await assert.rejects(preview(f), /project\.private\.config\.json.*appid/)
  assert.deepEqual(fs.readdirSync(f.outputDir), [])
})

for (const [label, diagnostic] of [
  ['只有错误码', '[error] {"errcode":41002,"openid":"test-openid","session":"test-session"}'],
  ['错误 JSON 没有错误标记', '{"errcode":41002,"errmsg":"appid missing","openid":"test-openid"}'],
  ['中文错误码', '预览 Error: 系统错误，错误码：41002'],
  ['只有文字说明', 'appid missing; session=test-session']
]) {
  test('微信未收到 AppID 时提示打开专用项目并检查顶层配置：' + label, async t => {
    const f = fixture(t, 'fs.writeFileSync(pending, png); console.log(' + JSON.stringify(diagnostic) + ')')
    await assert.rejects(preview(f), error => {
      assert.match(error.message, /未收到.*AppID/)
      assert.ok(error.message.includes(fs.realpathSync(f.project)))
      assert.match(error.message, /project\.config\.json.*顶层.*appid/i)
      assert.doesNotMatch(error.message, /test-openid|test-session|扫码登录|凭证过期/)
      return true
    })
    assert.deepEqual(fs.readdirSync(f.outputDir), [])
  })
}

const ipv4 = address => ({ address, family: 'IPv4', internal: false })
const exampleNetwork = () => ({
  en0: [ipv4('192.168.1.17')],
  utun0: [ipv4('10.0.0.1')],
  lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }]
})
const defaultBase = 'http://127.0.0.1:3000'
const foundBase = 'http://192.168.1.17:3000'

function checkPreviewDefault(expected) {
  return `
const miniDir = path.join(project, 'miniprogram')
assert.equal(require(path.join(miniDir, 'config.js')).apiBase, ${JSON.stringify(expected)})
const { currentAddress } = require(path.join(miniDir, 'lib/connection.js'))
global.wx = { getStorageSync: () => '' }
assert.equal(currentAddress(), ${JSON.stringify(expected)})
global.wx = { getStorageSync: () => 'http://192.168.3.55:8765' }
assert.equal(currentAddress(), 'http://192.168.3.55:8765')
fs.writeFileSync(pending, png)
`
}

test('预览只在唯一 LAN 地址的状态标识正确时注入，手填存储优先且工作区未改', async t => {
  const f = fixture(t, checkPreviewDefault(foundBase))
  const sourcePath = path.join(f.projectRoot, 'miniprogram/config.js')
  const source = fs.readFileSync(sourcePath)
  let probes = 0
  await preview({ ...f, interfaces: exampleNetwork, fetchStatus: async (url, options) => {
    probes++
    assert.equal(url, foundBase + '/api/status')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json({ service: 'nearby-meals', keyConfigured: false })
  } })
  assert.equal(probes, 1)
  assert.deepEqual(fs.readFileSync(sourcePath), source)
})

for (const scenario of [
  { label: '多个私网网卡', network: () => ({ ...exampleNetwork(), en1: [ipv4('192.168.2.18')] }), probes: 0 },
  { label: '端口未启动', respond: () => { throw new Error('ECONNREFUSED') }, probes: 1 },
  { label: '其他 HTTP 服务', respond: () => Response.json({ service: 'other', keyConfigured: true }), probes: 1 },
  { label: '服务状态缺字段', respond: () => Response.json({ service: 'nearby-meals' }), probes: 1 },
  { label: '已手动配置 LAN 地址', configured: 'http://10.0.10.10:4800', probes: 0 }
]) {
  test('预览保留原默认地址且仍可生成二维码：' + scenario.label, async t => {
    const expected = scenario.configured || defaultBase
    const f = fixture(t, checkPreviewDefault(expected))
    fs.writeFileSync(path.join(f.projectRoot, 'miniprogram/config.js'), 'module.exports = ' + JSON.stringify({ apiBase: expected }))
    let probes = 0
    await preview({ ...f, interfaces: scenario.network || exampleNetwork, fetchStatus: async () => {
      probes++
      if (scenario.respond) return scenario.respond()
      throw new Error('不应探测多个网卡或替换手动地址')
    } })
    assert.equal(probes, scenario.probes)
  })
}

test('连续两次让 CLI 使用同一目录，客户端新增、修改、删除均生效且保留专用目录的其他文件', async t => {
  const f = fixture(t, `
const file = name => path.join(project, 'miniprogram', name)
const record = {
  project, current: fs.readFileSync(file('revision.txt'), 'utf8'),
  old: fs.existsSync(file('old.js')), added: fs.existsSync(file('added.js'))
}
fs.appendFileSync(path.join(__dirname, 'runs.jsonl'), JSON.stringify(record) + '\\n')
fs.writeFileSync(pending, png)
`)
  const src = path.join(f.projectRoot, 'miniprogram')
  fs.writeFileSync(path.join(src, 'old.js'), '// 旧模块')
  fs.writeFileSync(path.join(src, 'revision.txt'), 'first')
  await preview(f)
  const project = fs.realpathSync(f.project)
  fs.writeFileSync(path.join(project, 'notes.txt'), '用户笔记')
  fs.writeFileSync(path.join(project, 'project.private.config.json'), '{"localSettings":true}')
  fs.unlinkSync(path.join(src, 'old.js'))
  fs.writeFileSync(path.join(src, 'revision.txt'), 'second')
  fs.writeFileSync(path.join(src, 'added.js'), '// 新模块')
  await preview(f)
  const runs = fs.readFileSync(path.join(f.base, 'runs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(runs, [
    { project, current: 'first', old: true, added: false },
    { project, current: 'second', old: false, added: true }
  ])
  assert.equal(fs.readFileSync(path.join(project, 'notes.txt'), 'utf8'), '用户笔记')
  assert.equal(fs.readFileSync(path.join(project, 'project.private.config.json'), 'utf8'), '{"localSettings":true}')
  assert.deepEqual(fs.readdirSync(f.outputDir), ['附近吃啥-开发预览.png'])
})

test('并发生成不会在另一条命令使用专用目录时改写项目', async t => {
  const f = fixture(t, 'fs.writeFileSync(pending, png)')
  let finishProbe
  const first = preview({ ...f, interfaces: exampleNetwork, fetchStatus: () => new Promise(resolve => { finishProbe = resolve }) })
  try {
    assert.equal(typeof finishProbe, 'function')
    await assert.rejects(preview(f), /项目正在使用中/)
  } finally {
    finishProbe?.(Response.json({ service: 'nearby-meals', keyConfigured: true }))
    await first
  }
  assert.deepEqual(fs.readdirSync(f.outputDir), ['附近吃啥-开发预览.png'])
})

test('CLI 等待超时提示打开稳定目录并确认项目信任', async t => {
  const f = fixture(t, 'setTimeout(() => {}, 10000)')
  await assert.rejects(preview({ ...f, timeout: 100 }), error => {
    assert.match(error.message, /信任并运行/)
    assert.match(error.message, /npm run preview/)
    assert.ok(error.message.includes(fs.realpathSync(f.project)))
    assert.doesNotMatch(error.message, /凭证|失效/)
    return true
  })
  assert.deepEqual(fs.readdirSync(f.outputDir), [])
  assert.ok(fs.existsSync(path.join(f.project, 'miniprogram/app.js')))
})
