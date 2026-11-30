const demo = require('../../lib/demo')
const maps = require('../../lib/map-api')

function initialData(mode) {
  return {
    mode,
    stage: 'home',
    sourceLabel: '',
    current: null,
    cardIndex: 0,
    total: 0,
    loadingText: '',
    errorTitle: '',
    errorMessage: '',
    retryLabel: '',
    city: mode === 'demo' ? '上海市' : '',
    keyword: mode === 'demo' ? '人民广场' : '',
    candidates: [],
    searching: false,
    searched: false,
    landmarkMessage: '',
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

Page({
  data: initialData('demo'),

  onLoad() {
    this.version = 0
    this.deck = []
    this.center = null
    this.returnStage = 'home'
    this.mapOpening = false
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
    this.mapOpening = false
    this.returnStage = 'home'
    this.setData(initialData(mode))
  },

  async draw() {
    if (this.data.stage !== 'home' && this.data.stage !== 'error') return
    if (this.data.mode === 'demo') return this.loadRound(demo.defaultCenter)
    const version = ++this.version
    this.center = null
    this.setData({ stage: 'loading', loadingText: '正在获取当前位置…' })
    try {
      const center = await maps.locate()
      if (this.version === version) return this.loadRound(center)
    } catch (error) {
      if (this.version === version) {
        this.setData({
          stage: 'error',
          errorTitle: '暂时无法定位',
          errorMessage: error.message,
          retryLabel: '重新定位'
        })
      }
    }
  },

  async loadRound(center) {
    const version = ++this.version
    this.center = center
    this.deck = []
    this.setData({
      stage: 'loading',
      sourceLabel: center.name,
      loadingText: '正在找附近的餐馆…',
      current: null,
      cardIndex: 0,
      total: 0,
      mapError: ''
    })
    try {
      const places = this.data.mode === 'demo' ? demo.findRestaurants(center) : await maps.nearby(center)
      if (version !== this.version) return
      this.deck = shuffleRound(places)
      if (!this.deck.length) {
        this.setData({ stage: 'empty' })
        return
      }
      this.setData({ stage: 'card', current: this.deck[0], cardIndex: 1, total: this.deck.length })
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

  next() {
    if (this.data.stage !== 'card') return
    const index = this.data.cardIndex
    if (index === this.deck.length) {
      this.setData({ stage: 'end', current: null, mapError: '' })
    } else {
      this.setData({ current: this.deck[index], cardIndex: index + 1, mapError: '' })
    }
  },

  anotherRound() {
    if (this.center && ['end', 'empty'].includes(this.data.stage)) return this.loadRound(this.center)
  },

  retry() {
    if (this.data.stage !== 'error') return
    return this.center ? this.loadRound(this.center) : this.draw()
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
    if (this.data.stage === 'demoMap') this.setData({ stage: 'card', mapError: '' })
  },

  openWeChatMap() {
    if (!['card', 'demoMap'].includes(this.data.stage) || this.mapOpening) return
    const place = this.data.current
    const version = this.version
    const isDemo = this.data.mode === 'demo'
    this.mapOpening = true
    this.setData({ mapError: '' })
    wx.openLocation({
      latitude: place.latitude,
      longitude: place.longitude,
      name: (isDemo ? '示例 · ' : '') + place.name,
      address: place.address || '',
      scale: 17,
      success: () => { this.mapOpening = false },
      fail: (error) => {
        this.mapOpening = false
        if (version !== this.version || !['card', 'demoMap'].includes(this.data.stage) || this.data.current.id !== place.id) return
        if (/cancel/i.test(String(error.errMsg || ''))) return
        this.setData({ mapError: '微信地图暂时打不开。请检查网络，再点一次打开地图的按钮。' })
      }
    })
  },

  openLandmarks() {
    if (this.data.stage === 'landmarks') return
    this.returnStage = this.data.stage === 'loading' ? 'home' : this.data.stage
    this.version++
    this.setData({ stage: 'landmarks', searching: false, searched: false, candidates: [], landmarkMessage: '' })
  },

  closeLandmarks() {
    if (this.data.stage !== 'landmarks') return
    this.version++
    this.setData({ stage: this.returnStage, searching: false })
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
    this.setData({ [field]: value, candidates: [], searched: false, searching: false, landmarkMessage: '' })
  },

  async searchLandmarks() {
    if (this.data.stage !== 'landmarks' || this.data.searching) return
    const city = this.data.city.trim()
    const keyword = this.data.keyword.trim()
    if (!city || !keyword) {
      this.setData({ landmarkMessage: '请填入城市和附近地标，再搜索。', searched: false, candidates: [] })
      return
    }
    const version = ++this.version
    this.setData({ searching: true, searched: false, candidates: [], landmarkMessage: '' })
    try {
      const places = this.data.mode === 'demo' ? demo.findLandmarks(city, keyword) : await maps.landmarks(city, keyword)
      if (version !== this.version) return
      this.setData({
        searching: false, searched: true, candidates: places,
        landmarkMessage: places.length ? '' : (this.data.mode === 'demo'
          ? '没有匹配的示例地标。试试「上海市」的「人民广场」。'
          : '这个城市没找到匹配地标。试试地铁站全名、附近商场或写字楼。')
      })
    } catch (error) {
      if (version !== this.version) return
      this.setData({ searching: false, landmarkMessage: error.message })
    }
  },

  chooseLandmark(event) {
    if (this.data.stage !== 'landmarks') return
    const id = event.currentTarget.dataset.id
    const place = this.data.candidates.find(item => String(item.id) === String(id))
    if (place) return this.loadRound(place)
  }
})
