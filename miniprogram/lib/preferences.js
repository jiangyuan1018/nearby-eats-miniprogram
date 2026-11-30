// 只保存用户主动选择的模式、主动收藏的腾讯地标。设备定位不进入存储。
const modeKey = 'nearby-meals.mode.v1'
const landmarkKey = 'nearby-meals.landmark.v1'

function makeLandmark(point, city) {
  if (!point || !Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90 ||
      !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180) return null
  const text = (value, limit) => typeof value === 'string' && value.length <= limit ? value.trim() : ''
  const id = text(point.id, 256)
  const name = text(point.name, 300)
  const cityName = text(city, 80)
  if (!id || !name || !cityName || id.startsWith('demo-')) return null
  return {
    kind: 'landmark', id, name, city: cityName, address: text(point.address, 600),
    latitude: point.latitude, longitude: point.longitude
  }
}

function read() {
  let notice = ''
  const get = key => {
    try { return wx.getStorageSync(key) } catch {
      notice = '暂时无法读取本机偏好。仍可手动选择模式和地标。'
    }
  }
  const mode = get(modeKey)
  const raw = get(landmarkKey)
  const savedLandmark = raw && raw.kind === 'landmark' ? makeLandmark(raw, raw.city) : null
  if (raw && !savedLandmark) notice = '原先的常用地标数据不完整，请重新选择地标并保存。'
  return { mode: mode === 'real' ? 'real' : 'demo', savedLandmark, preferenceNotice: notice }
}

module.exports = {
  makeLandmark, read,
  saveMode: mode => wx.setStorageSync(modeKey, mode),
  saveLandmark: landmark => wx.setStorageSync(landmarkKey, landmark),
  forgetLandmark: () => wx.removeStorageSync(landmarkKey)
}
