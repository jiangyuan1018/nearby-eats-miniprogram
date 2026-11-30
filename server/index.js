const http = require('node:http')
const { ApiError, coordinates, landmarks, restaurants } = require('./tencent')

function cityAndKeyword(params) {
  const city = (params.get('city') || '').trim()
  const keyword = (params.get('keyword') || '').trim()
  if (!city || city.length > 40 || /[,，()（）\x00-\x1f]/.test(city) || city === '全国') {
    throw new ApiError(400, 'INVALID_CITY', '请输入一个具体城市，例如上海。')
  }
  if (!keyword || Buffer.byteLength(keyword, 'utf8') > 96) {
    throw new ApiError(400, 'INVALID_KEYWORD', '请填写附近地标名称，最长 96 字节（约 32 个汉字）。')
  }
  return [city, keyword]
}

function center(params) {
  const latitudeText = params.get('latitude')?.trim()
  const longitudeText = params.get('longitude')?.trim()
  const latitude = Number(latitudeText)
  const longitude = Number(longitudeText)
  if (!latitudeText || !longitudeText || !coordinates(latitude, longitude)) {
    throw new ApiError(400, 'INVALID_CENTER', '中心点坐标无效，请重新定位或选择地标。')
  }
  return [latitude, longitude]
}

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

function createServer({ key = process.env.TENCENT_MAP_KEY, fetchImpl = fetch } = {}) {
  const mapKey = (key || '').trim()
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')
        throw new ApiError(405, 'METHOD', '请使用 GET 请求。')
      }
      if (url.pathname === '/api/landmarks') {
        const [city, keyword] = cityAndKeyword(url.searchParams)
        reply(res, 200, { landmarks: await landmarks(city, keyword, mapKey, fetchImpl) })
      } else if (url.pathname === '/api/nearby') {
        const [latitude, longitude] = center(url.searchParams)
        reply(res, 200, { restaurants: await restaurants(latitude, longitude, mapKey, fetchImpl) })
      } else {
        throw new ApiError(404, 'NOT_FOUND', '未找到这个接口。')
      }
    } catch (err) {
      const error = err instanceof ApiError ? err : new ApiError(500, 'SERVER_ERROR', '本地服务发生异常，请重试。')
      reply(res, error.status, { error: { code: error.code, message: error.message } })
    }
  })
}

if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 3000)
  const server = createServer()
  server.on('error', err => {
    console.error(`本地服务启动失败（${err.code || '网络异常'}）。请检查 HOST 和 PORT。`)
    process.exitCode = 1
  })
  server.listen(port, host, () => console.log(`附近吃啥 · 地图服务已启动 http://${host}:${port}`))
}

module.exports = { createServer }
