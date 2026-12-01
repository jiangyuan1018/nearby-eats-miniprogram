const { apiBase } = require('../config')

const storageKey = 'nearby-meals.connection'

function localAddress(input) {
  if (typeof input !== 'string') return ''
  const match = /^(?:http:\/\/)?(localhost|\d{1,3}(?:\.\d{1,3}){3})(?::([1-9]\d{0,4}))?\/?$/i.exec(input.trim())
  if (!match) return ''
  const host = match[1].toLowerCase()
  const port = match[2]
  if (port && Number(port) > 65535) return ''
  if (host !== 'localhost') {
    const octets = host.split('.').map(Number)
    if (octets.join('.') !== host || octets.some(n => n > 255)) return ''
    const [a, b] = octets
    if (!(a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))) return ''
  }
  return 'http://' + host + (port ? ':' + port : '')
}

function isLoopbackAddress(address) {
  return /^http:\/\/(?:localhost(?=[:/]|$)|127\.)/i.test(address)
}

function currentAddress() {
  try {
    return localAddress(wx.getStorageSync(storageKey)) || apiBase
  } catch {
    return apiBase
  }
}

function saveAddress(address) {
  wx.setStorageSync(storageKey, address)
}

module.exports = { currentAddress, isLoopbackAddress, localAddress, saveAddress }
