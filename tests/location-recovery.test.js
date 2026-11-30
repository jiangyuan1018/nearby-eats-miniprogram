const test = require('node:test')
const assert = require('node:assert/strict')

const selected = { id: 'east', name: '中心广场', address: '东门', latitude: 31.1, longitude: 121.2 }
const restaurant = { ...selected, id: 'meal', name: '东巷面馆', category: '面馆', distance: 80 }
const tap = dataset => ({ currentTarget: { dataset } })

function launch(t, apis) {
  const stats = { requests: [], locations: 0, settings: 0 }
  const wx = {
    getStorageSync() { return '' },
    setStorageSync() {},
    request(options) {
      stats.requests.push(options)
      const data = options.url.endsWith('/api/landmarks') ? { landmarks: [selected] } : { restaurants: [restaurant] }
      options.success({ statusCode: 200, data })
    }
  }
  for (const [key, fn] of Object.entries(apis)) {
    wx[key] = (...args) => {
      if (key === 'getLocation') stats.locations++
      else stats.settings++
      return fn(...args)
    }
  }
  global.wx = wx
  let definition
  global.Page = value => { definition = value }
  const pagePath = require.resolve('../miniprogram/pages/home/index')
  delete require.cache[pagePath]
  require(pagePath)
  t.after(() => { delete global.wx; delete global.Page; delete require.cache[pagePath] })
  const page = { ...definition, data: structuredClone(definition.data), setData(data) { Object.assign(this.data, data) } }
  page.onLoad()
  page.switchMode(tap({ mode: 'real' }))
  assert.deepEqual(stats, { requests: [], locations: 0, settings: 0 }, '启动、切模式不读取设备位置和权限')
  return { page, stats }
}

test('用户首次主动抽店，连续点击只发起一次定位；成功时无需检查设备开关', async t => {
  let approve
  const { page, stats } = launch(t, {
    getLocation(options) { assert.equal(options.type, 'gcj02'); approve = options.success },
    getAppAuthorizeSetting() { return { locationAuthorized: 'authorized' } },
    getSystemSetting() { return { locationEnabled: true } }
  })
  const first = page.draw()
  await page.draw()
  assert.equal(stats.locations, 1)
  approve({ latitude: 30, longitude: 120 })
  await first
  assert.equal(page.data.stage, 'card')
  assert.equal(stats.settings, 0)
  assert.equal(stats.requests.length, 1)
})

const denied = options => options.fail({ errMsg: 'getLocation:fail auth deny' })
const failed = options => options.fail({ errMsg: 'getLocation:fail' })
for (const [scenario, apis, expected] of [
  ['用户拒绝定位', { getLocation: denied }, /授权未开启/],
  ['用户拒绝隐私指引', { getLocation: options => options.fail({ errMsg: 'getLocation:fail privacy permission is not authorized' }) }, /隐私保护指引.*输入附近地标/],
  ['手机定位关闭', { getLocation: failed, getSystemSetting: () => ({ locationEnabled: false }) }, /手机的定位服务已关闭/],
  ['系统禁止微信定位', { getLocation: failed, getAppAuthorizeSetting: () => ({ locationAuthorized: 'denied' }) }, /系统未允许微信使用定位/],
  ['微信未提供此接口', {}, /当前微信环境未提供定位接口/],
  ['只读设置接口抛错', { getLocation: denied, getSystemSetting() { throw Error('unavailable') } }, /授权未开启/]
]) {
  test(scenario + '有中文原因，可直接输入地标完成抽店', async t => {
    const { page, stats } = launch(t, apis)
    await page.draw()
    assert.equal(page.data.stage, 'error')
    assert.equal(page.data.locationFailed, true)
    assert.match(page.data.errorMessage, expected)
    assert.equal(stats.requests.length, 0)
    page.openLandmarks()
    page.inputCity({ detail: { value: '上海' } })
    page.inputKeyword({ detail: { value: '中心广场' } })
    await page.searchLandmarks()
    await page.chooseLandmark(tap({ id: 'east' }))
    assert.equal(page.data.stage, 'card')
    assert.equal(page.data.current.name, restaurant.name)
    assert.equal(stats.locations, apis.getLocation ? 1 : 0)
    assert.equal(stats.requests.length, 2)
    assert.deepEqual(stats.requests[1].data, { latitude: 31.1, longitude: 121.2 })
  })
}

test('原生隐私错误 101102 单独提示，用户主动重试前不再次定位或搜索', async t => {
  let accepted = false
  const { page, stats } = launch(t, {
    getLocation(options) {
      if (accepted) options.success({ latitude: 31.1, longitude: 121.2 })
      else options.fail({ errno: 101102, errMsg: 'getLocation:fail' })
    },
    getSystemSetting: () => ({ locationEnabled: true }),
    getAppAuthorizeSetting: () => ({ locationAuthorized: 'authorized' })
  })
  await page.draw()
  assert.equal(page.data.stage, 'error')
  assert.equal(page.data.locationFailed, true)
  assert.match(page.data.errorMessage, /隐私保护指引.*重新定位.*微信弹窗/)
  assert.doesNotMatch(page.data.errorMessage, /在微信设置里允许定位/)
  accepted = true
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(stats, { locations: 1, settings: 0, requests: [] })
  await page.retry()
  assert.equal(page.data.stage, 'card')
  assert.equal(stats.locations, 2)
  assert.equal(stats.requests.length, 1)
})

test('用户开启系统定位并主动重试后，可以按新坐标继续抽店', async t => {
  let enabled = false
  const { page, stats } = launch(t, {
    getSystemSetting: () => ({ locationEnabled: enabled }),
    getLocation(options) {
      if (!enabled) return failed(options)
      options.success({ latitude: 32, longitude: 122 })
    }
  })
  await page.draw()
  assert.equal(page.data.stage, 'error')
  enabled = true
  assert.equal(stats.locations, 1)
  await page.retry()
  assert.equal(page.data.stage, 'card')
  assert.equal(stats.locations, 2)
  assert.equal(stats.requests.length, 1)
  assert.deepEqual(stats.requests[0].data, { latitude: 32, longitude: 122 })
})

test('只在明确拒绝且 scope.userLocation 为 false 时提供原生设置入口，设置返回不会自行定位', async t => {
  let accepted = false
  const { page, stats } = launch(t, {
    getLocation(options) {
      if (accepted) options.success({ latitude: 31, longitude: 121 })
      else options.fail({ errno: 103, errMsg: 'getLocation:fail' })
    },
    getSetting: options => options.success({ authSetting: { 'scope.userLocation': false } }),
    canIUse: capability => capability === 'button.open-type.openSetting'
  })
  await page.draw()
  assert.equal(page.data.showLocationSettings, true)
  assert.equal(page.data.locationFailed, true)
  const template = require('node:fs').readFileSync(require('node:path').join(__dirname, '../miniprogram/pages/home/index.wxml'), 'utf8')
  const button = template.match(/<button\b[^>]*open-type="openSetting"[^>]*>更改定位授权<\/button>/)?.[0]
  assert.ok(button)
  assert.match(button, /wx:if="{{showLocationSettings}}"/)
  assert.doesNotMatch(button, /bind|catch/, '设置按钮只触发原生设置页')
  accepted = true
  page.onShow?.()
  assert.equal(stats.locations, 1)
  assert.equal(stats.requests.length, 0)
  await page.retry()
  assert.equal(stats.locations, 2)
  assert.equal(page.data.stage, 'card')
  assert.equal(page.data.showLocationSettings, false)
})

test('系统、隐私、接口资格、未确认 scope 或不支持原生按钮时保留已有地标与重试路径', async t => {
  const reported = (errno, errMsg) => options => options.fail({ errno, errMsg })
  const confirmed = options => options.success({ authSetting: { 'scope.userLocation': false } })
  for (const options of [
    { getLocation: reported(101102, 'getLocation:fail') },
    { getLocation: reported(3, 'getLocation:fail') },
    { getLocation: reported(102, 'getLocation:fail auth deny') },
    { getLocation: reported(104, 'getLocation:fail jsapi user authorize canceled') },
    { getLocation: denied, getSystemSetting: () => ({ locationEnabled: false }) },
    { getLocation: denied, getAppAuthorizeSetting: () => ({ locationAuthorized: 'denied' }) },
    { getLocation: denied, getSetting: options => options.success({ authSetting: {} }) },
    { getLocation: denied, getSetting: options => options.success({ authSetting: { 'scope.userLocation': true } }) },
    { getLocation: denied, getSetting: options => options.fail({ errMsg: 'getSetting:fail' }) },
    { getLocation: denied, canIUse: () => false }
  ]) {
    const { page, stats } = launch(t, { getSetting: confirmed, canIUse: () => true, ...options })
    await page.draw()
    assert.equal(page.data.showLocationSettings, false)
    assert.equal(page.data.stage, 'error')
    page.openLandmarks()
    assert.equal(page.data.stage, 'landmarks')
    assert.equal(stats.locations, 1)
  }
})

test('用户已离开定位错误页时，迟到的 scope 确认不再显示设置', async t => {
  let deliver
  const { page } = launch(t, {
    getLocation: denied, canIUse: () => true,
    getSetting(options) { deliver = () => options.success({ authSetting: { 'scope.userLocation': false } }) }
  })
  const first = page.draw()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(page.data.stage, 'error', '读取设置期间地标入口立即可用')
  page.openLandmarks()
  deliver()
  await first
  assert.equal(page.data.stage, 'landmarks')
  assert.equal(page.data.showLocationSettings, false)
})

test('精度提示只接受设备有限数值 horizontalAccuracy 且严格超过 800，不转发或写入本机', async t => {
  for (const [report, expected] of [
    [{ horizontalAccuracy: 1250 }, 1250], [{ horizontalAccuracy: 800.1 }, 801],
    ...[800, 799.9, 0, -1, NaN, Infinity, '1250', undefined].map(value => [{ horizontalAccuracy: value }, null]),
    [{ accuracy: 1250, verticalAccuracy: 2000 }, null]
  ]) {
    const { page, stats } = launch(t, { getLocation: options => options.success({ latitude: 30, longitude: 120, ...report }) })
    const writes = t.mock.method(global.wx, 'setStorageSync')
    await page.draw()
    assert.equal(page.data.stage, 'card')
    if (expected === null) assert.equal(page.data.accuracyNote, '')
    else assert.ok(page.data.accuracyNote.includes('约 ' + expected + ' 米'))
    assert.equal(page.data.current.distance, restaurant.distance)
    assert.equal(stats.locations, 1)
    assert.equal(stats.requests.length, 1)
    assert.deepEqual(stats.requests[0].data, { latitude: 30, longitude: 120 })
    assert.equal(writes.mock.callCount(), 0)
  }
})
