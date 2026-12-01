const { currentAddress, isLoopbackAddress, localAddress, saveAddress } = require('../../lib/connection')
const { apiBase } = require('../../config')
const { checkConnection } = require('../../lib/map-api')

Page({
  data: { address: '', activeAddress: '', prefilledAddress: '', checking: false, message: '', connected: false },

  onLoad() {
    this.version = 0
    const address = currentAddress()
    const base = localAddress(apiBase)
    const prefilledAddress = base && !isLoopbackAddress(base) ? base : ''
    this.setData({ address, activeAddress: address, prefilledAddress })
  },

  onUnload() {
    this.version++
  },

  editAddress(event) {
    if (event.detail.value === this.data.address) return
    this.version++
    this.setData({ address: event.detail.value, checking: false, message: '', connected: false })
  },

  checkPrefilledAddress() {
    const { prefilledAddress, activeAddress, checking } = this.data
    if (!prefilledAddress || prefilledAddress === activeAddress || checking) return
    this.setData({ address: prefilledAddress })
    return this.checkAndSave()
  },

  async checkAndSave() {
    if (this.data.checking) return
    const address = localAddress(this.data.address)
    if (!address) {
      this.setData({ connected: false, message: '请填写电脑的局域网 HTTP 地址和端口，例如 http://192.168.1.23:3000。开发者工具也可使用 127.0.0.1。' })
      return
    }
    const version = ++this.version
    this.setData({ checking: true, connected: false, message: '' })
    try {
      const hasKey = await checkConnection(address)
      if (version !== this.version) return
      try {
        saveAddress(address)
      } catch {
        this.setData({ checking: false, message: '已连上服务，但微信未能保存地址。请检查微信存储空间，再点一次检测。' })
        return
      }
      this.setData({
        address, activeAddress: address, checking: false, connected: true,
        message: hasKey
          ? '已连接并保存。服务已填写地图 Key，返回后可以查询真实门店。'
          : '已连接并保存。请在电脑的 server/.env 填写腾讯地图 Key，重启服务后再查询门店。'
      })
    } catch (error) {
      if (version === this.version) this.setData({ checking: false, message: error.message })
    }
  },

  goBack() {
    wx.navigateBack()
  }
})
