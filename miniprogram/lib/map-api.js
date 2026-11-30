const { currentAddress } = require('./connection')

async function request(path, data, apiBase = currentAddress()) {
  let response
  try {
    response = await new Promise((resolve, reject) => {
      wx.request({
        url: apiBase + path,
        method: 'GET',
        timeout: 12000,
        data,
        success: resolve,
        fail: reject
      })
    })
  } catch (error) {
    const reason = String(error && (error.errMsg || error.message) || '')
    if (/domain|url not in/i.test(reason)) {
      throw new Error('请求被微信的域名校验拦截。电脑模拟器请检查「详情 → 本地设置」中的域名校验。手机端请填写同一网段内电脑的局域网地址。')
    }
    const message = /timeout/i.test(reason) ? '连接本地服务超时。' : '连不上本地服务。'
    const advice = /^http:\/\/(?:localhost(?=[:/]|$)|127\.)/i.test(apiBase)
      ? '电脑模拟器请确认 npm start 已启动。这个地址在手机上指向手机本身，请在「连接设置」填入 npm run phone 显示的电脑地址。'
      : '请确认电脑后端已启动、地址正确，并让手机和电脑连接同一 Wi-Fi。'
    throw new Error(message + advice)
  }
  if (!response || !Number.isInteger(response.statusCode)) {
    throw new Error('本地服务返回的数据格式有误，请检查连接设置后重试。')
  }
  if (response.statusCode === 200) return response.data
  const message = response.data && response.data.error && response.data.error.message
  throw new Error(message || ('本地服务返回异常（HTTP ' + response.statusCode + '），请检查服务地址后重试。'))
}

// 仅在定位失败后识别系统级原因。较旧客户端可能没有这些只读接口。
function readLocationSetting(method, field) {
  try {
    return typeof wx[method] === 'function' ? wx[method]()[field] : undefined
  } catch {
    return undefined
  }
}

function locationFailure(error) {
  const reason = String(error && (error.errMsg || error.message) || '')
  const errno = Number(error && error.errno)
  if (errno === 101102 || /\bprivacy permission is not authorized\b/i.test(reason)) {
    return new Error('尚未同意小程序隐私保护指引。可以直接输入附近地标，也可以在 10 秒后点「重新定位」，在微信弹窗中阅读并选择是否同意。')
  }
  if (readLocationSetting('getSystemSetting', 'locationEnabled') === false) {
    return new Error('手机的定位服务已关闭。可以在系统设置中开启定位服务后重试，或直接输入附近地标。')
  }
  if (errno === 3 || readLocationSetting('getAppAuthorizeSetting', 'locationAuthorized') === 'denied') {
    return new Error('系统未允许微信使用定位。可以在手机系统设置中允许微信访问位置，或直接输入附近地标。')
  }
  if (errno === 103 || /auth deny|auth denied|user deny|denied by user/i.test(reason)) {
    const failure = new Error('位置授权未开启。可以直接输入地标，或在微信设置里允许定位后重试。')
    const legacyDenial = error && error.errno == null && /^getLocation:fail[:\s]+(?:auth deny|auth denied|user deny|denied by user)$/i.test(reason.trim())
    if (errno === 103 || legacyDenial) failure.code = 'LOCATION_SCOPE_DENIED'
    return failure
  }
  if (/permission|authorize|auth|scope|declare|privacy|requiredPrivateInfos|api scope/i.test(reason)) {
    return new Error('当前小程序暂时无法使用定位接口。可以输入附近地标继续。')
  }
  if (/gps|system|location service/i.test(reason)) {
    return new Error('设备定位服务不可用。请检查系统定位设置，或输入附近地标。')
  }
  return new Error('微信未能取得当前位置。可以重试，或输入附近地标继续。')
}

function canChangeLocationScope() {
  return new Promise(resolve => {
    if (typeof wx.canIUse !== 'function' || !wx.canIUse('button.open-type.openSetting') ||
        typeof wx.getSetting !== 'function') return resolve(false)
    wx.getSetting({
      success: result => resolve(Boolean(result && result.authSetting && result.authSetting['scope.userLocation'] === false)),
      fail: () => resolve(false)
    })
  }).catch(() => false)
}

function hasCoordinates(point) {
  return point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
}

async function locate() {
  if (typeof wx.getLocation !== 'function') {
    throw new Error('当前微信环境未提供定位接口。可以输入附近地标继续抽店。')
  }
  let point
  try {
    point = await new Promise((resolve, reject) => {
      wx.getLocation({ type: 'gcj02', success: resolve, fail: reject })
    })
  } catch (error) {
    throw locationFailure(error)
  }
  if (!hasCoordinates(point)) {
    throw new Error('设备返回了无效的位置，可以重新定位或输入地标。')
  }
  const { latitude, longitude } = point
  const center = { name: '当前位置', latitude, longitude }
  if (Number.isFinite(point.horizontalAccuracy)) center.horizontalAccuracy = point.horizontalAccuracy
  return center
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizePlace(row, field) {
  if (!hasCoordinates(row)) return null
  const id = cleanText(row.id)
  const name = cleanText(row.name)
  if (!id || !name) return null
  const address = cleanText(row.address)
  const place = { id, name, address, latitude: row.latitude, longitude: row.longitude }
  if (field === 'landmarks') return place
  const category = cleanText(row.category)
  const distance = row.distance
  if (!category || !address || !Number.isFinite(distance) || distance < 0 || distance > 800) return null
  return { ...place, category, distance }
}

async function requestPlaces(path, data, field) {
  const body = await request(path, data)
  const rows = body && body[field]
  if (Array.isArray(rows)) {
    const places = rows.map(row => normalizePlace(row, field)).filter(Boolean)
    if (!rows.length || places.length) return places
  }
  throw new Error('本地服务返回的数据格式有误，请检查连接设置后重试。')
}

async function checkConnection(address) {
  const body = await request('/api/status', {}, address)
  if (!body || body.service !== 'nearby-meals' || typeof body.keyConfigured !== 'boolean') {
    throw new Error('这个地址没有返回「附近吃啥」的服务状态。请核对电脑终端显示的地址。')
  }
  return body.keyConfigured
}

module.exports = {
  locate,
  canChangeLocationScope,
  checkConnection,
  landmarks: (city, keyword) => requestPlaces('/api/landmarks', { city, keyword }, 'landmarks'),
  nearby: ({ latitude, longitude }) => requestPlaces('/api/nearby', { latitude, longitude }, 'restaurants')
}
