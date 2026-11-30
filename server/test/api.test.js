const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('../index')

async function localProxy(t, upstream, key = 'test-only') {
  const urls = []
  const server = createServer({ key, fetchImpl: async url => {
    urls.push(url)
    return upstream(url)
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
