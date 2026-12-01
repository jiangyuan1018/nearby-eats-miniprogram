const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('../index')

async function localProxy(t, upstream, key = 'test-only', sk = '') {
  const urls = []
  const server = createServer({ key, sk, fetchImpl: async (url, options) => {
    urls.push(url)
    return upstream(url, options)
  } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  return {
    urls,
    async get(path) {
      const response = await fetch(origin + path)
      return { status: response.status, body: await response.json() }
    }
  }
}

function poi(overrides = {}) {
  return {
    id: 'meal', title: '甲记面馆', address: '甲路 1 号',
    location: { lat: 31.23, lng: 121.47 },
    category: '美食:中餐厅:上海菜', category_code: 101021, _distance: 122.6,
    ...overrides
  }
}

const nearby = '/api/nearby?latitude=31.23&longitude=121.47'

test('腾讯 GET 签名与官方工具使用虚构凭据算出的两个固定向量一致', async t => {
  // 在 https://mapapi.qq.com/other/webservice_tools_demos/md5_tool.html 输入对应的未签名 URL，
  // SK 使用 fake-secret、key 使用 test-only。中文、空格、&、+ 和 # 均作为地标名称的一部分。
  const api = await localProxy(t, (url, options) => {
    assert.equal(options.headers['x-legacy-url-decode'], 'no')
    assert.ok(!url.href.includes('fake-secret'))
    return Response.json({ status: 0, data: [] })
  }, 'test-only', 'fake-secret')
  const keyword = '地标 & A+#广场'
  assert.deepEqual((await api.get('/api/landmarks?' + new URLSearchParams({ city: '杭州', keyword }))).body, { landmarks: [] })
  assert.deepEqual((await api.get(nearby)).body, { restaurants: [] })
  assert.equal(api.urls[0].searchParams.get('keyword'), keyword)
  assert.equal(api.urls[0].searchParams.get('sig'), 'c275d322fc5256951f07e7c00fa953a4')
  assert.equal(api.urls[1].searchParams.get('sig'), 'f3d34131bff5fb75a3abeb573a6651d7')
  assert.deepEqual((await api.get('/api/status')).body, { service: 'nearby-meals', keyConfigured: true })
  assert.equal(api.urls.length, 2)
})

test('状态检查只报告服务标识和 Key 是否已配置，不访问地图', async t => {
  for (const key of ['  ', 'fake-secret']) {
    const api = await localProxy(t, () => { throw Error('不应调用腾讯') }, key)
    assert.deepEqual(await api.get('/api/status'), {
      status: 200,
      body: { service: 'nearby-meals', keyConfigured: Boolean(key.trim()) }
    })
    assert.equal(api.urls.length, 0)
  }
})

test('周边只查一页 800 米，识别茶餐厅，过滤饮品甜点、非正餐、重复和无数据的地点', async t => {
  const rows = [
    poi(), poi(), poi({ id: 'alias', location: { lat: 31.2301, lng: 121.47 } }),
    poi({ id: 'branch', address: '乙路 2 号', _distance: 800 }),
    poi({ id: 'teaMeal', title: '小巷茶餐厅', category: '美食:茶餐厅', category_code: 102700 }),
    poi({ id: 'hotpot', title: '老火锅', category: '美食:火锅', category_code: undefined }),
    poi({ id: 'drink', title: '夏日', category: '美食:冷饮店', category_code: 102800 }),
    poi({ id: 'cake', title: '甜蜜', category: '美食:面包甜点', category_code: 102600 }),
    poi({ id: 'milktea', title: '幸福奶茶', category: '美食:小吃快餐', category_code: 102000 }),
    poi({ id: 'coffee', title: '蓝山', category: '娱乐休闲:咖啡厅', category_code: undefined }),
    poi({ id: 'distant', _distance: 800.1 }),
    poi({ id: 'noDistance', _distance: null }), poi({ id: 'noAddress', address: '' }),
    poi({ id: 'noLocation', location: {} })
  ]
  const api = await localProxy(t, () => Response.json({ status: 0, data: rows, count: 100 }))
  const { status, body } = await api.get(nearby)
  assert.equal(status, 200)
  assert.deepEqual(body.restaurants.map(p => p.id), ['meal', 'branch', 'teaMeal', 'hotpot'])
  assert.deepEqual(body.restaurants[0], {
    id: 'meal', name: '甲记面馆', address: '甲路 1 号', latitude: 31.23, longitude: 121.47,
    category: '上海菜', distance: 123
  })
  assert.equal(api.urls.length, 1)
  assert.equal(api.urls[0].origin + api.urls[0].pathname, 'https://apis.map.qq.com/ws/place/v1/search')
  assert.deepEqual(Object.fromEntries(api.urls[0].searchParams), {
    keyword: '美食', boundary: 'nearby(31.23,121.47,800,0)', filter: 'category=美食',
    added_fields: 'category_code', page_size: '20', output: 'json', page_index: '1', key: 'test-only'
  })
})

test('城市搜索关闭扩圈并保留不同地址的同名地标', async t => {
  const p = poi({ title: '中心广场', id: 'a' })
  const api = await localProxy(t, () => Response.json({ status: 0, data: [
    p, { ...p, id: 'b', address: '乙路 2 号' }, p
  ] }))
  const { body } = await api.get('/api/landmarks?' + new URLSearchParams({ city: '杭州', keyword: '中心广场' }))
  assert.deepEqual(body.landmarks.map(p => [p.id, p.name, p.address]), [
    ['a', '中心广场', '甲路 1 号'], ['b', '中心广场', '乙路 2 号']
  ])
  assert.equal(api.urls.length, 1)
  assert.equal(api.urls[0].searchParams.get('boundary'), 'region(杭州,0)')
  assert.equal(api.urls[0].searchParams.get('keyword'), '中心广场')
})

test('分店地标中的咖啡和甜品词不影响正餐判断，饮品主店名及甜点分类仍被过滤', async t => {
  const rows = [
    poi({ id: 'noodles', title: '禾记拉面（咖啡广场店）' }),
    poi({ id: 'rice', title: '小巷饭馆(甜品街店)' }),
    poi({ id: 'drink', title: '小巷奶茶（咖啡广场店）', category: '美食:小吃快餐', category_code: 102000 }),
    poi({ id: 'product', title: '小巷（街头甜品）', category: '美食:小吃快餐', category_code: 102000 }),
    poi({ id: 'dessert', title: '阿禾（广场店）', category: '美食:面包甜点', category_code: 102600 })
  ]
  const api = await localProxy(t, () => Response.json({ status: 0, data: rows }))
  const { body } = await api.get(nearby)
  assert.deepEqual(body.restaurants.map(place => place.name), rows.slice(0, 2).map(place => place.title))
})

test('西餐和自助餐分类下的咖啡西餐厅可以抽到，纯咖啡及甜点仍过滤', async t => {
  // 名称见酒店官方餐饮介绍。分类按腾讯分类表构造，均为本地测试数据。
  const western = { category: '美食:西餐', category_code: 102400 }
  const buffet = { category: '美食:自助餐', category_code: 102500 }
  const rows = [
    poi({ id: 'western', title: '瓯咖啡西餐厅', ...western }),
    poi({ id: 'buffet', title: '蓉咖啡西餐厅', ...buffet }),
    poi({ id: 'coffee', title: '小街咖啡', ...western }),
    poi({ id: 'dessert', title: '甜品咖啡西餐厅', ...buffet }),
    poi({ id: 'cafe', title: '小街咖啡西餐厅', category: '娱乐休闲:咖啡厅', category_code: 161300 })
  ]
  const api = await localProxy(t, () => Response.json({ status: 0, data: rows }))
  assert.deepEqual((await api.get(nearby)).body.restaurants.map(place => place.id), ['western', 'buffet'])
  assert.equal(api.urls.length, 1)
})

test('两个搜索入口遇到 121 都能指引检查 Key 分配或待日额度恢复', async t => {
  const api = await localProxy(t, () => Response.json({ status: 121, message: 'test-only' }))
  for (const path of [nearby, '/api/landmarks?city=上海&keyword=广场']) {
    const { status, body } = await api.get(path)
    assert.equal(status, 502)
    assert.match(body.error.message, /121/)
    assert.match(body.error.message, /配额管理.*账户额度.*地点搜索/)
    assert.match(body.error.message, /分配/)
    assert.match(body.error.message, /次日/)
    assert.doesNotMatch(body.error.message, /test-only/)
  }
})

test('没有 Key 或输入无效时在本地返回原因，地图调用次数为零', async t => {
  const api = await localProxy(t, () => { throw Error('不应调用地图') }, '')
  assert.equal((await api.get(nearby)).body.error.code, 'KEY_MISSING')
  for (const path of ['/api/nearby?latitude=31&longitude=', '/api/nearby?latitude=91&longitude=120',
    '/api/landmarks?city=&keyword=A', '/api/landmarks?city=A&keyword=' + '餐'.repeat(33)]) {
    assert.equal((await api.get(path)).status, 400)
  }
  assert.equal(api.urls.length, 0)
})

test('空结果、状态码、网络错误与格式错误分开处理，错误内容不会暴露测试 Key', async t => {
  const replies = [
    () => Response.json({ status: 0, count: 0, data: [] }),
    () => Response.json({ status: 347 }),
    () => Response.json({ status: 199, message: 'test-only' }),
    () => { throw new Error('test-only') },
    () => new Response('test-only', { status: 500 }),
    () => new Response('test-only'),
    () => Response.json({ status: 0 })
  ]
  const api = await localProxy(t, () => replies.shift()())
  assert.deepEqual((await api.get(nearby)).body, { restaurants: [] })
  assert.deepEqual((await api.get(nearby)).body, { restaurants: [] })
  for (const kind of ['MAP_SERVICE', 'MAP_NETWORK', 'MAP_HTTP', 'MAP_RESPONSE', 'MAP_RESPONSE']) {
    const { body, status } = await api.get(nearby)
    assert.equal(status, 502)
    assert.equal(body.error.code, kind)
    assert.doesNotMatch(body.error.message, /test-only/)
  }
})

test('腾讯返回的整批地点都无法识别时应提示重试，能识别的非正餐仍是空结果', async t => {
  const broken = [null, 42, { title: '没有位置' }]
  const replies = [broken, broken, [...broken, poi()], [poi({ category: '美食:甜品', category_code: 102600 })]]
  const api = await localProxy(t, () => Response.json({ status: 0, data: replies.shift() }))
  for (const path of [nearby, '/api/landmarks?city=上海&keyword=广场']) {
    const { body, status } = await api.get(path)
    assert.equal(status, 502)
    assert.equal(body.error.code, 'MAP_RESPONSE')
    assert.match(body.error.message, /重试/)
  }
  assert.deepEqual((await api.get(nearby)).body.restaurants.map(item => item.name), ['甲记面馆'])
  assert.deepEqual((await api.get(nearby)).body, { restaurants: [] })
})
