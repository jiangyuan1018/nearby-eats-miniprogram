const demo = require('../../lib/demo')
const maps = require('../../lib/map-api')
const preferences = require('../../lib/preferences')

function sourceDetails(mode, center) {
  const landmark = mode === 'real' && center && center.kind === 'landmark' ? center : null
  const precision = mode === 'real' && center && !landmark && center.horizontalAccuracy
  return {
    sourceLabel: center ? center.name : '',
    sourceLandmark: landmark,
    accuracyNote: Number.isFinite(precision) && precision > 800
      ? '设备报告的水平定位精度约 ' + Math.ceil(precision) + ' 米，超过 800 米搜索半径。可输入附近地标换个中心。'
      : ''
  }
}

function initialData(mode) {
  return {
    mode,
    stage: 'home',
    ...sourceDetails(mode, null),
    current: null,
    cardIndex: 0,
    reviewingPrevious: false,
    total: 0,
    canResumeRound: false,
    locationFailed: false,
    showLocationSettings: false,
    loadingText: '',
    errorTitle: '',
    errorMessage: '',
    retryLabel: '',
    city: mode === 'demo' ? '上海市' : '',
    keyword: mode === 'demo' ? '人民广场' : '',
    candidates: [],
    searching: false,
    landmarkMessage: '',
    landmarkRequestFailed: false,
    savedLandmark: null,
    preferenceNotice: '',
    mapError: '',
    plot: null
  }
}

function shuffleRound(places) {
  const seen = new Set()
  const deck = places.filter(place => {
    if (!place || !place.id || seen.has(place.id)) return false
    seen.add(place.id)
    return true
  })
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const saved = deck[i]
    deck[i] = deck[j]
    deck[j] = saved
  }
  return deck
}

function distinguishLandmarks(places) {
  const counts = new Map()
  const keys = places.map(({ name, address }) => {
    const key = JSON.stringify([name, address])
    counts.set(key, (counts.get(key) || 0) + 1)
    return key
  })
  return places.map((place, i) => place.address && counts.get(keys[i]) > 1
    ? { ...place, ambiguousAddress: true }
    : place)
}

Page({
  data: initialData('demo'),

  onLoad() {
    this.version = 0
    this.deck = []
    this.center = null
    this.pendingCenter = null
    this.returnStage = 'home'
    this.mapOpeningVersion = null
    const remembered = preferences.read()
    this.setData({ ...initialData(remembered.mode), ...remembered })
  },

  onUnload() {
    this.version++
  },

  switchMode(event) {
    const mode = event.currentTarget.dataset.mode
    if (!['demo', 'real'].includes(mode) || mode === this.data.mode) return
    this.version++
    this.deck = []
    this.center = null
    this.pendingCenter = null
    this.mapOpeningVersion = null
    this.returnStage = 'home'
    let preferenceNotice = ''
    try { preferences.saveMode(mode) } catch {
      preferenceNotice = '本次模式已切换，设备未能记住此次选择。'
    }
    this.setData({ ...initialData(mode), savedLandmark: this.data.savedLandmark, preferenceNotice })
  },

  draw() {
    if (this.data.stage !== 'home' && this.data.stage !== 'error') return
    if (this.data.mode === 'demo') return this.loadRound(demo.defaultCenter)
    return this.useCurrentLocation()
  },

  async useCurrentLocation() {
    if (this.data.mode !== 'real' || !['home', 'landmarks', 'error'].includes(this.data.stage)) return
    const version = ++this.version
    this.pendingCenter = null
    this.setData({
      stage: 'loading', loadingText: '正在获取当前位置…',
      ...sourceDetails(this.data.mode, null), showLocationSettings: false,
      canResumeRound: this.deck.length > 0, locationFailed: false, searching: false
    })
    try {
      const center = await maps.locate()
      if (this.version === version) return this.loadRound(center)
    } catch (error) {
      if (this.version === version) {
        this.setData({
          stage: 'error',
          locationFailed: true,
          errorTitle: '暂时无法定位',
          errorMessage: error.message,
          retryLabel: '重新定位'
        })
        if (error.code === 'LOCATION_SCOPE_DENIED' && await maps.canChangeLocationScope() && this.version === version) {
          this.setData({ showLocationSettings: true, errorMessage: '位置授权未开启。可以直接输入地标，或更改授权后点「重新定位」。' })
        }
      }
    }
  },

  async loadRound(center) {
    const version = ++this.version
    // 搜索和重试只更新目标位置，抽到新店后再替换上一轮。
    this.pendingCenter = center
    this.setData({
      stage: 'loading',
      ...sourceDetails(this.data.mode, center),
      loadingText: '正在找附近的餐馆…',
      searching: false,
      canResumeRound: this.deck.length > 0,
      locationFailed: false,
      mapError: ''
    })
    try {
      const places = this.data.mode === 'demo' ? demo.findRestaurants(center) : await maps.nearby(center)
      if (version !== this.version) return
      const deck = shuffleRound(places)
      if (!deck.length) {
        this.setData({ stage: 'empty' })
        return
      }
      this.center = center
      this.deck = deck
      this.pendingCenter = null
      this.setData({ stage: 'card', current: deck[0], cardIndex: 1, total: deck.length, canResumeRound: false, reviewingPrevious: false })
    } catch (error) {
      if (version !== this.version) return
      this.setData({
        stage: 'error',
        errorTitle: '餐馆搜索遇到问题',
        errorMessage: error.message,
        retryLabel: '重新搜索'
      })
    }
  },

  resumeRound() {
    if (!this.deck.length || !this.center ||
      !['landmarks', 'loading', 'empty', 'error'].includes(this.data.stage)) return
    this.version++
    this.pendingCenter = null
    this.setData({
      stage: 'card', current: this.data.current || this.deck[this.data.cardIndex - 1],
      ...sourceDetails(this.data.mode, this.center), canResumeRound: false,
      locationFailed: false, searching: false, mapError: ''
    })
  },

  reviewPrevious() {
    const { stage, cardIndex, reviewingPrevious } = this.data
    if (stage !== 'card' || cardIndex < 2 || reviewingPrevious) return
    this.version++
    this.setData({ current: this.deck[cardIndex - 2], reviewingPrevious: true, mapError: '' })
  },

  backToCurrent() {
    const { stage, cardIndex, reviewingPrevious } = this.data
    if (stage !== 'end' && !(stage === 'card' && reviewingPrevious)) return
    this.version++
    this.setData({ stage: 'card', current: this.deck[cardIndex - 1], reviewingPrevious: false, mapError: '' })
  },

  next() {
    if (this.data.stage !== 'card' || this.data.reviewingPrevious) return
    this.version++
    const index = this.data.cardIndex
    if (index === this.deck.length) {
      this.setData({ stage: 'end', current: null, mapError: '' })
    } else {
      this.setData({ current: this.deck[index], cardIndex: index + 1, mapError: '' })
    }
  },

  anotherRound() {
    if (this.data.stage === 'end' && this.center) return this.loadRound(this.center)
    if (this.data.stage === 'empty' && this.pendingCenter) return this.loadRound(this.pendingCenter)
  },

  retry() {
    if (this.data.stage !== 'error') return
    if (this.data.locationFailed) return this.useCurrentLocation()
    if (this.pendingCenter) return this.loadRound(this.pendingCenter)
  },

  recordCurrentMeal() {
    const { mode, stage, current } = this.data
    if (mode !== 'real' || stage !== 'card' || !current) return
    wx.navigateTo({
      url: '/pages/journal/index?compose=1',
      success: result => {
        result?.eventChannel?.emit?.('mealPlace', { name: current.name })
      },
      fail: () => wx.showToast({ title: '饭记没能打开，请再试一次', icon: 'none' })
    })
  },

  openMap() {
    if (this.data.stage !== 'card') return
    if (this.data.mode === 'demo') {
      this.setData({ stage: 'demoMap', plot: demo.plotPositions(this.center, this.data.current), mapError: '' })
      return
    }
    this.openWeChatMap()
  },

  backToCard() {
    if (this.data.stage !== 'demoMap') return
    this.version++
    this.setData({ stage: 'card', mapError: '' })
  },

  openWeChatMap() {
    if (!['card', 'demoMap'].includes(this.data.stage) || this.mapOpeningVersion === this.version) return
    if (typeof wx.openLocation !== 'function') {
      this.setData({ mapError: '当前微信环境未提供打开地图的功能。' })
      return
    }
    const place = this.data.current
    const version = ++this.version
    const isDemo = this.data.mode === 'demo'
    this.mapOpeningVersion = version
    this.setData({ mapError: '' })
    const fail = error => {
      if (version !== this.version || this.mapOpeningVersion !== version) return
      this.mapOpeningVersion = null
      if (/cancel/i.test(String(error && (error.errMsg || error.message) || ''))) return
      this.setData({ mapError: '微信地图暂时打不开。请检查网络，再点一次打开地图的按钮。' })
    }
    try {
      wx.openLocation({
        latitude: place.latitude,
        longitude: place.longitude,
        name: (isDemo ? '示例 · ' : '') + place.name,
        address: place.address || '',
        scale: 17,
        success: () => { if (this.version === version) this.mapOpeningVersion = null },
        fail
      })
    } catch (error) {
      fail(error)
    }
  },

  openLandmarks() {
    const stage = this.data.stage
    if (stage === 'landmarks') return
    this.returnStage = stage
    if (stage === 'loading') {
      this.returnStage = this.data.current ? 'card' : (this.center ? 'end' : 'home')
      this.pendingCenter = null
    }
    this.version++
    this.setData({ stage: 'landmarks', searching: false, landmarkMessage: '', landmarkRequestFailed: false })
  },

  closeLandmarks() {
    if (this.data.stage !== 'landmarks') return
    if (this.returnStage === 'card') return this.resumeRound()
    this.version++
    const changes = { stage: this.returnStage, searching: false }
    if (this.returnStage === 'home' || this.returnStage === 'end') {
      Object.assign(changes, sourceDetails(this.data.mode, this.center))
    }
    this.setData(changes)
  },

  inputCity(event) {
    this.editLandmarkQuery('city', event.detail.value)
  },

  inputKeyword(event) {
    this.editLandmarkQuery('keyword', event.detail.value)
  },

  editLandmarkQuery(field, value) {
    if (this.data.stage !== 'landmarks' || this.data[field] === value) return
    this.version++
    this.setData({ [field]: value, candidates: [], searching: false, landmarkMessage: '', landmarkRequestFailed: false })
  },

  async searchLandmarks() {
    if (this.data.stage !== 'landmarks' || this.data.searching) return
    const city = this.data.city.trim()
    const keyword = this.data.keyword.trim()
    if (!city || !keyword) {
      this.setData({ landmarkMessage: '请填入城市和附近地标，再搜索。', candidates: [] })
      return
    }
    const version = ++this.version
    this.setData({ searching: true, landmarkMessage: '', landmarkRequestFailed: false })
    try {
      const places = this.data.mode === 'demo' ? demo.findLandmarks(city, keyword) : await maps.landmarks(city, keyword)
      if (version !== this.version) return
      this.setData({
        searching: false, candidates: distinguishLandmarks(places),
        landmarkMessage: places.length ? '' : (this.data.mode === 'demo'
          ? '没有匹配的示例地标。试试「上海市」的「人民广场」。'
          : '这个城市没找到匹配地标。试试地铁站全名、附近商场或写字楼。')
      })
    } catch (error) {
      if (version !== this.version) return
      const landmarkMessage = this.data.candidates.length
        ? '刷新失败，仍可选择下方已有的地标。' + error.message
        : error.message
      this.setData({ searching: false, landmarkMessage, landmarkRequestFailed: true })
    }
  },

  chooseLandmark(event) {
    if (this.data.stage !== 'landmarks') return
    const id = event.currentTarget.dataset.id
    const place = this.data.candidates.find(item => String(item.id) === String(id))
    if (!place) return
    if (this.data.mode === 'demo') return this.loadRound(place)
    const center = preferences.makeLandmark(place, this.data.city)
    if (!center) {
      this.setData({ landmarkMessage: '这个地标的位置数据不完整，请重新搜索或选择其他候选。' })
      return
    }
    if (place.ambiguousAddress) center.ambiguousAddress = true
    return this.loadRound(center)
  },

  drawAtSavedLandmark() {
    const { mode, stage, savedLandmark } = this.data
    if (mode === 'real' && ['home', 'landmarks'].includes(stage) && savedLandmark) {
      return this.loadRound(savedLandmark)
    }
  },

  saveLandmark() {
    const { mode, sourceLandmark, stage } = this.data
    if (mode !== 'real' || !sourceLandmark || !['card', 'empty', 'end', 'error'].includes(stage)) return
    try {
      const savedLandmark = preferences.makeLandmark(sourceLandmark, sourceLandmark.city)
      preferences.saveLandmark(savedLandmark)
      this.setData({ savedLandmark, preferenceNotice: '常用地标已保存在本机。' })
    } catch {
      this.setData({ preferenceNotice: '常用地标保存失败，请检查本机存储空间后重试。' })
    }
  },

  clearSavedLandmark() {
    if (this.data.mode !== 'real' || !this.data.savedLandmark) return
    try {
      preferences.forgetLandmark()
      this.setData({ savedLandmark: null, preferenceNotice: '已清除常用地标。' })
    } catch {
      this.setData({ preferenceNotice: '清除失败，原常用地标仍保留。请稍后重试。' })
    }
  }
})
