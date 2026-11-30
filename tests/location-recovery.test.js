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
