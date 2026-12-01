const { createHash } = require('node:crypto')
const SEARCH_URL = 'https://apis.map.qq.com/ws/place/v1/search'

class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

// 腾讯地点搜索状态码。翻译已知原因，避免把可能含密钥的上游响应原样返回。
const serviceErrors = new Map([
  [110, '请求来源未获授权，请检查 Key 限制'],
  [111, '签名校验失败，请核对 server/.env 中的 TENCENT_MAP_KEY 和对应的 TENCENT_MAP_SK，保存后重启服务'],
  [112, '服务端出口 IP 未获授权，请检查 Key 的 IP 白名单'],
  [113, '地点搜索权限未开通，请检查 Key 的 WebService 权限'],
  [120, '调用太频繁，请稍后重试'],
  [121, '地点搜索日额度不足。请在腾讯位置服务「配额管理 → 账户额度 → 地点搜索」检查当前 Key。如有待分配额度，分配后重试。今日额度已用完可次日再试'],
  [190, 'Key 无效，请检查后端的 TENCENT_MAP_KEY'],
  [199, 'Key 尚未开启 WebService API，请到腾讯位置服务控制台开启'],
  [301, '缺少 Key，请检查后端配置'],
  [311, 'Key 格式有误，请检查后端配置']
])

async function searchTencent(parameters, { key, sk }, fetchImpl) {
  if (!key) throw new ApiError(503, 'KEY_MISSING', '本地服务尚未配置腾讯地图 Key。请填写 server/.env 并重启服务。')

  const url = new URL(SEARCH_URL)
  const query = new URLSearchParams({ ...parameters, output: 'json', page_index: '1', key })
  if (sk) {
    // 腾讯 GET 签名以按名称排序的原始值计算；传输时才逐项进行 URL 编码。
    query.sort()
    const rawQuery = Array.from(query, ([name, value]) => name + '=' + value).join('&')
    const signature = createHash('md5').update(url.pathname + '?' + rawQuery + sk, 'utf8').digest('hex')
    query.append('sig', signature)
  }
  url.search = query.toString().replace(/\+/g, '%20')
  const signal = AbortSignal.timeout(7000)
  let payload
  try {
    const response = await fetchImpl(url, { signal, redirect: 'error', headers: { 'x-legacy-url-decode': 'no' } })
    if (!response.ok) {
      throw new ApiError(502, 'MAP_HTTP', `腾讯地图暂时无法处理请求（HTTP ${response.status}）。请稍后重试。`)
    }
    payload = await response.json()
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (signal.aborted) throw new ApiError(504, 'MAP_TIMEOUT', '连接腾讯地图超时，请检查电脑网络后重试。')
    if (err instanceof SyntaxError) throw new ApiError(502, 'MAP_RESPONSE', '腾讯地图返回了无法读取的数据，请稍后重试。')
    throw new ApiError(502, 'MAP_NETWORK', '本地服务未能连上腾讯地图，请检查电脑网络后重试。')
  }
  if (payload?.status === 347) return []
  if (!Number.isInteger(payload?.status)) {
    throw new ApiError(502, 'MAP_RESPONSE', '腾讯地图返回的数据格式异常，请稍后重试。')
  }
  if (payload.status !== 0) {
    const reason = serviceErrors.get(payload.status) || '地点搜索失败，请检查地图服务后重试'
    throw new ApiError(502, 'MAP_SERVICE', `腾讯地图（${payload.status}）：${reason}。`)
  }
  if (Array.isArray(payload.data)) {
    if (payload.data.length === 0 || payload.data.some(normalizePlace)) return payload.data
    throw new ApiError(502, 'MAP_RESPONSE', '腾讯地图返回的地点都缺少有效名称、编号或坐标，请稍后重试。')
  }
  if (payload.count === 0 && payload.data == null) return []
  throw new ApiError(502, 'MAP_RESPONSE', '腾讯地图未返回地点列表，请稍后重试。')
}

function coordinates(lat, lng) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    Number.isFinite(lng) && Math.abs(lng) <= 180
}

function normalizePlace(poi) {
  const id = poi?.id
  const name = typeof poi?.title === 'string' && poi.title.trim()
  const address = typeof poi?.address === 'string' ? poi.address.trim() : ''
  const latitude = poi?.location?.lat
  const longitude = poi?.location?.lng
  if (typeof id !== 'string' || !id.trim() || !name || !coordinates(latitude, longitude)) return null
  return { id: id.trim(), name, address, latitude, longitude }
}

// 官方分类表中的正餐二级分类。允许茶餐厅，排除冷饮店、面包甜点和分类不明的地点。
const mealCategories = new Set([
  '中餐厅', '农家菜', '官府菜', '家常菜', '私家菜', '烧烤', '火锅', '海鲜',
  '特色中餐', '素食', '小吃快餐', '清真', '日韩菜', '东南亚菜', '西餐', '自助餐', '茶餐厅'
])
const drinkOrDessert = /奶茶|咖啡|果茶|甜品|甜点|冰淇淋|冰激凌|烘焙|蛋糕|面包坊|面包店|饮品|冷饮/
// 分店所在商场或街区可能有“咖啡”等字样。只忽略末尾带地标的括注，商品描述仍参与筛选。
const branchLocation = /[（(][^（）()]*(?:广场|商场|商城|购物中心|大厦|园区|地铁站|路|街)(?:[^（）()]*店)?[）)]$/

function normalizeRestaurant(poi) {
  const place = normalizePlace(poi)
  if (!place || !place.address || !Number.isFinite(poi._distance) ||
      poi._distance < 0 || poi._distance > 800) return null
  const categories = typeof poi.category === 'string' ? poi.category.split(/[:：]/).map(s => s.trim()).filter(Boolean) : []
  const code = Number(poi.category_code)
  const mealCode = (code >= 101000 && code < 102600) || code === 102700
  const meal = Number.isInteger(code) && code > 0 ? mealCode : categories.some(category => mealCategories.has(category))
  if (!categories.length || !meal) return null
  const nameWithoutLocation = place.name.replace(branchLocation, '').trim() || place.name
  // 酒店的“咖啡西餐厅”可供应正餐。类别吻合时只略去这个店名后缀，其他饮品甜点词照常筛选。
  const westernOrBuffet = categories.includes('西餐') || categories.includes('自助餐')
  const nameToCheck = westernOrBuffet ? nameWithoutLocation.replace(/咖啡西餐厅$/, '') : nameWithoutLocation
  if (drinkOrDessert.test(nameToCheck) || drinkOrDessert.test(poi.category)) return null
  return { ...place, category: categories[categories.length - 1], distance: Math.round(poi._distance) }
}

function uniquePlaces(rows, normalize) {
  const ids = new Set()
  const locations = new Set()
  const places = []
  for (const row of rows) {
    const place = normalize(row)
    if (!place) continue
    // 同名同址的店有时有不同 ID 和稍有偏差的坐标。地址不同的分店保留。
    const identity = place.address && place.category
      ? [place.name, place.address]
      : [place.name, place.address, place.latitude, place.longitude]
    const key = JSON.stringify(identity)
    if (ids.has(place.id) || locations.has(key)) continue
    ids.add(place.id)
    locations.add(key)
    places.push(place)
  }
  return places
}

async function landmarks(city, keyword, credentials, fetchImpl) {
  const rows = await searchTencent({ keyword, boundary: `region(${city},0)`, page_size: '20' }, credentials, fetchImpl)
  return uniquePlaces(rows, normalizePlace)
}

async function restaurants(latitude, longitude, credentials, fetchImpl) {
  const rows = await searchTencent({
    keyword: '美食',
    boundary: `nearby(${latitude},${longitude},800,0)`,
    filter: 'category=美食',
    added_fields: 'category_code',
    page_size: '20'
  }, credentials, fetchImpl)
  return uniquePlaces(rows, normalizeRestaurant)
}

module.exports = { ApiError, coordinates, landmarks, restaurants }
