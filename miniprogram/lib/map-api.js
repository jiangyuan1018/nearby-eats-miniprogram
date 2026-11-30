const { currentAddress } = require('./connection')

function request(path, data, apiBase = currentAddress()) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: apiBase + path,
      method: 'GET',
      timeout: 12000,
      data,
      success(response) {
        const body = response.data
        if (response.statusCode === 200) {
          resolve(body)
        } else {
          const message = body && body.error && body.error.message
          reject(new Error(message || ('本地服务返回异常（HTTP ' + response.statusCode + '），请检查服务地址后重试。')))
        }
      },
      fail(error) {
        const reason = String(error.errMsg || '')
        if (/domain|url not in/i.test(reason)) {
          reject(new Error('请求被微信的域名校验拦截。请检查开发者工具的本地设置或手机调试开关。'))
        } else if (/timeout/i.test(reason)) {
          reject(new Error('连接本地服务超时。请确认后端已启动，并检查网络后重试。'))
        } else {
          reject(new Error('连不上本地服务。请确认后端已启动、地址正确；手机和电脑需连接同一 Wi-Fi。'))
        }
      }
    })
  })
}

function locate() {
  return new Promise((resolve, reject) => {
    wx.getLocation({
      type: 'gcj02',
      success({ latitude, longitude }) {
        if (typeof latitude !== 'number' || typeof longitude !== 'number' ||
            !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
            Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
          reject(new Error('设备返回了无效的位置，可以重新定位或输入地标。'))
          return
        }
        resolve({ name: '当前位置', latitude, longitude })
      },
      fail(error) {
        const reason = String(error.errMsg || '')
        if (/auth deny|auth denied|user deny|denied by user|privacy permission is not authorized/i.test(reason)) {
          reject(new Error('位置授权未开启。可以直接输入地标，或在微信设置里允许定位后重试。'))
        } else if (/permission|authorize|auth|scope|declare|privacy|requiredPrivateInfos|api scope/i.test(reason)) {
          reject(new Error('当前小程序暂时无法使用定位接口。可以输入附近地标继续。'))
        } else if (/gps|system|location service/i.test(reason)) {
          reject(new Error('设备定位服务不可用。请检查系统定位设置，或输入附近地标。'))
        } else {
          reject(new Error('微信未能取得当前位置。可以重试，或输入附近地标继续。'))
        }
      }
    })
  })
}

async function requestPlaces(path, data, field) {
  const body = await request(path, data)
  if (!body || !Array.isArray(body[field])) throw new Error('本地服务返回的数据格式有误，请检查连接设置后重试。')
  return body[field]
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
  checkConnection,
  landmarks: (city, keyword) => requestPlaces('/api/landmarks', { city, keyword }, 'landmarks'),
  nearby: ({ latitude, longitude }) => requestPlaces('/api/nearby', { latitude, longitude }, 'restaurants')
}
