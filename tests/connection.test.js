const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('../server')
const { currentAddress, localAddress } = require('../miniprogram/lib/connection')
const { landmarks } = require('../miniprogram/lib/map-api')

function openSettings(t, platform) {
  const modulePath = require.resolve('../miniprogram/pages/connection')
  let definition
  global.Page = options => { definition = options }
  global.wx = platform
  delete require.cache[modulePath]
  require(modulePath)
  const page = { ...definition, data: { ...definition.data }, setData(values) { Object.assign(this.data, values) } }
  page.onLoad()
  t.after(() => {
    delete global.wx
    delete global.Page
    delete require.cache[modulePath]
  })
  return page
}

const edit = (page, text) => page.editAddress({ detail: { value: text } })

test('手机和模拟器地址支持终端复制和手工输入，排除歧义地址', () => {
  for (const host of ['192.168.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255', '127.0.0.1', 'localhost']) {
    assert.equal(localAddress(' ' + host + ':3400/ '), 'http://' + host + ':3400')
  }
  for (const text of ['192.168.0.999', '10.00.0.1', 'http://10.0.0.1/path', '172.32.1.1', '0.0.0.0', '8.8.8.8', '10.1.1.1:65536', '10.1.1.1:0', {}, '']) {
    assert.equal(localAddress(text), '')
  }
})

test('连接设置实际访问本地后端，保存后地标请求使用该地址，无 Key 的服务仍可区分', async t => {
  const server = createServer({ key: '', fetchImpl: () => assert.fail('连接检查应有零次腾讯调用') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  const requests = []
  let saved
  const page = openSettings(t, {
    getStorageSync: () => saved,
    setStorageSync: (_, value) => { saved = value },
    async request(options) {
      requests.push(options.url)
      const url = new URL(options.url)
      url.search = new URLSearchParams(options.data)
      const response = await fetch(url)
      options.success({ statusCode: response.status, data: await response.json() })
    }
  })
  assert.deepEqual(requests, [])
  edit(page, base)
  await page.checkAndSave()
  assert.equal(page.data.connected, true)
  assert.equal(saved, base)
  assert.equal(page.data.activeAddress, base)
  assert.match(page.data.message, /填写腾讯地图 Key/)
  await assert.rejects(landmarks('上海', '人民广场'), /配置腾讯地图 Key/)
  assert.deepEqual(requests, [base + '/api/status', base + '/api/landmarks'])
})

test('旧检测迟到、误连其他服务、断网或存储异常时，原地址仍然生效', async t => {
  const original = 'http://192.168.0.4:3000'
  const pending = []
  let writes = 0
  const page = openSettings(t, {
    getStorageSync: () => original,
    setStorageSync() { writes++; throw new Error('存储空间不足') },
    request: request => pending.push(request)
  })
  edit(page, '192.168.0.5:3000')
  const first = page.checkAndSave()
  edit(page, '192.168.0.6:3000')
  const second = page.checkAndSave()
  await page.checkAndSave()
  assert.equal(pending.length, 2)
  pending[0].success({ statusCode: 200, data: { service: 'nearby-meals', keyConfigured: true } })
  await first
  assert.equal(page.data.checking, true)
  pending[1].success({ statusCode: 200, data: { service: 'another-service', keyConfigured: true } })
  await second
  assert.match(page.data.message, /核对/)
  assert.equal(writes, 0)
  const retry = page.checkAndSave()
  pending[2].fail({ errMsg: 'request:fail timeout' })
  await retry
  assert.match(page.data.message, /超时/)
  const storageError = page.checkAndSave()
  pending[3].success({ statusCode: 200, data: { service: 'nearby-meals', keyConfigured: false } })
  await storageError
  assert.equal(page.data.connected, false)
  assert.match(page.data.message, /存储/)
  assert.equal(page.data.activeAddress, original)
  assert.equal(currentAddress(), original)
  assert.equal(writes, 1)
})

test('损坏的本机设置回到默认地址，离开页面后不会保存迟到的检测结果', async t => {
  let pending
  const page = openSettings(t, {
    getStorageSync: () => ({}),
    setStorageSync: () => assert.fail('离开后不能写入'),
    request: call => { pending = call }
  })
  assert.equal(page.data.activeAddress, 'http://127.0.0.1:3000')
  edit(page, 'not an address')
  await page.checkAndSave()
  assert.match(page.data.message, /请填写/)
  assert.equal(pending, undefined)
  edit(page, '192.168.1.4:3000')
  const check = page.checkAndSave()
  page.onUnload()
  pending.success({ statusCode: 200, data: { service: 'nearby-meals', keyConfigured: true } })
  await check
  assert.equal(page.data.connected, false)
})

test('手机连回环地址或请求被域名校验拦截时能找到正确的电脑地址并重试', async t => {
  let saved
  const pending = []
  const page = openSettings(t, {
    getStorageSync: () => saved,
    setStorageSync: (_, value) => { saved = value },
    request: request => pending.push(request)
  })
  const first = page.checkAndSave()
  pending.shift().fail({ errMsg: 'request:fail timeout' })
  await first
  assert.match(page.data.message, /超时/)
  assert.match(page.data.message, /npm run phone/)
  assert.equal(saved, undefined)

  edit(page, '192.168.1.25:3000')
  const blocked = page.checkAndSave()
  pending.shift().fail({ errMsg: 'request:fail url not in domain list' })
  await blocked
  assert.match(page.data.message, /电脑模拟器.*本地设置/)
  assert.match(page.data.message, /手机.*同一网段/)
  assert.equal(saved, undefined)

  const disconnected = page.checkAndSave()
  pending.shift().fail()
  await disconnected
  assert.match(page.data.message, /连不上本地服务/)
  assert.equal(page.data.checking, false)

  const retry = page.checkAndSave()
  pending.shift().success({ statusCode: 200, data: { service: 'nearby-meals', keyConfigured: true } })
  await retry
  assert.equal(saved, 'http://192.168.1.25:3000')
  assert.equal(page.data.connected, true)
})

test('换 Wi-Fi 后能试用新预览包预填的电脑地址，检测成功前继续用旧地址', async t => {
  const config = require('../miniprogram/config')
  const defaultBase = config.apiBase
  const previous = 'http://192.168.1.9:3000'
  const updated = 'http://192.168.2.8:3000'
  config.apiBase = updated
  t.after(() => { config.apiBase = defaultBase })
  let saved = previous
  const requests = []
  const page = openSettings(t, {
    getStorageSync: () => saved,
    setStorageSync: (_, value) => { saved = value },
    request: options => requests.push(options)
  })
  assert.equal(page.data.address, previous)
  assert.equal(page.data.prefilledAddress, updated)
  assert.equal(requests.length, 0)

  const fail = page.checkPrefilledAddress()
  page.checkPrefilledAddress()
  assert.deepEqual(requests.map(r => r.url), [updated + '/api/status'])
  requests[0].fail({ errMsg: 'request:fail timeout' })
  await fail
  assert.equal(saved, previous)
  assert.equal(page.data.activeAddress, previous)

  const retry = page.checkPrefilledAddress()
  requests[1].success({ statusCode: 200, data: { service: 'nearby-meals', keyConfigured: true } })
  await retry
  assert.equal(saved, updated)
  assert.equal(page.data.activeAddress, updated)
  assert.equal(page.data.connected, true)
  page.checkPrefilledAddress()
  assert.equal(requests.length, 2)
})

test('公共源码的默认回环地址不会作为手机预填地址发起检测', t => {
  const page = openSettings(t, {
    getStorageSync: () => 'http://192.168.1.5:3000',
    request: () => assert.fail('手机不应探测项目的回环地址')
  })
  assert.equal(page.data.prefilledAddress, '')
  page.checkPrefilledAddress()
})
