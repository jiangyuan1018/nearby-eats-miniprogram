const http = require('node:http')
const { networkInterfaces } = require('node:os')
const path = require('node:path')
const { isIPv4 } = require('node:net')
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

function createServer({ key = process.env.TENCENT_MAP_KEY, sk = process.env.TENCENT_MAP_SK, fetchImpl = fetch } = {}) {
  const credentials = { key: (key || '').trim(), sk: (sk || '').trim() }
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET')
        throw new ApiError(405, 'METHOD', '请使用 GET 请求。')
      }
      if (url.pathname === '/api/status') {
        reply(res, 200, { service: 'nearby-meals', keyConfigured: Boolean(credentials.key) })
      } else if (url.pathname === '/api/landmarks') {
        const [city, keyword] = cityAndKeyword(url.searchParams)
        reply(res, 200, { landmarks: await landmarks(city, keyword, credentials, fetchImpl) })
      } else if (url.pathname === '/api/nearby') {
        const [latitude, longitude] = center(url.searchParams)
        reply(res, 200, { restaurants: await restaurants(latitude, longitude, credentials, fetchImpl) })
      } else {
        throw new ApiError(404, 'NOT_FOUND', '未找到这个接口。')
      }
    } catch (err) {
      const error = err instanceof ApiError ? err : new ApiError(500, 'SERVER_ERROR', '本地服务发生异常，请重试。')
      reply(res, error.status, { error: { code: error.code, message: error.message } })
    }
  })
}

function isPrivateAddress(address) {
  if (!isIPv4(address)) return false
  const [first, second] = address.split('.').map(Number)
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
}

function interfacePriority(name) {
  if (/wi-?fi|wireless|wlan|无线|^wl/i.test(name)) return 0
  if (/^(en\d+|en[psox]|eth\d+|ethernet|以太网)/i.test(name)) return 1
  return 2
}

const virtualInterface = /^(?:vpn|utun|tun\d|tap\d|wg\d|wireguard|tailscale|docker|veth|br-[0-9a-f]+|virbr|podman|vmnet|vmware|vboxnet)/i

function phoneHostCandidates(interfaces, configuredHost) {
  const addresses = Object.entries(interfaces)
    .sort(([a], [b]) => interfacePriority(a) - interfacePriority(b))
    .flatMap(([name, entries]) => (entries || [])
      .filter(entry => !entry.internal && entry.family === 'IPv4' && isPrivateAddress(entry.address))
      .map(entry => ({ name, address: entry.address })))
  if (addresses.some(entry => entry.address === configuredHost)) return [configuredHost]
  const lan = addresses.filter(entry => !virtualInterface.test(entry.name))
  return [...new Set(lan.map(entry => entry.address))]
}

function phoneHost(interfaces, configuredHost) {
  const [host] = phoneHostCandidates(interfaces, configuredHost)
  if (!host) throw new Error('没有找到电脑的局域网 IPv4 地址。请将电脑和手机连到同一 Wi-Fi 后重试。')
  return host
}

function start(phone) {
  // Node 22.0 已支持 loadEnvFile。缺少配置文件时仍可用手机检查服务连接。
  try {
    process.loadEnvFile(path.join(__dirname, '.env'))
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('无法读取 server/.env，请检查文件权限后重试。')
  }
  const host = phone ? phoneHost(networkInterfaces(), process.env.HOST) : (process.env.HOST || '127.0.0.1')
  const portText = process.env.PORT || '3000'
  const port = Number(portText)
  if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('请将 PORT 设置为 1 至 65535 之间的整数。')
  }
  const server = createServer()
  server.on('error', err => {
    console.error(err.code === 'EADDRINUSE'
      ? `端口 ${port} 已被占用。请停止旧服务，或修改 server/.env 中的 PORT 后重试。`
      : `本地服务启动失败（${err.code || '网络异常'}）。请检查 HOST 和 PORT。`)
    process.exitCode = 1
  })
  server.listen(port, host, () => {
    const address = `http://${host}:${port}`
    console.log('附近吃啥 · 地图服务已启动 ' + address)
    if (phone) console.log('手机连接同一 Wi-Fi 后，在小程序中填入服务地址 ' + address)
  })
}

if (require.main === module) {
  try {
    start(process.argv.includes('--phone'))
  } catch (err) {
    console.error('本地服务启动失败。' + err.message)
    process.exitCode = 1
  }
}

module.exports = { createServer, phoneHost, phoneHostCandidates }
