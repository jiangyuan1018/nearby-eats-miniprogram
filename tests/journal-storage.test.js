const test = require('node:test')
const assert = require('node:assert/strict')
const journal = require('../miniprogram/lib/journal')

function mockStorage(t) {
  const store = new Map()
  const calls = []
  global.wx = {
    getStorageSync(key) {
      calls.push('read')
      return store.has(key) ? structuredClone(store.get(key)) : ''
    },
    setStorageSync(key, value) {
      calls.push('write')
      store.set(key, structuredClone(value))
    }
  }
  t.after(() => { delete global.wx })
  return { store, calls }
}

const meal = { name: ' 江南面馆 ', date: '2024-02-29', note: '葱油拌面' }

test('首次打开和建立表单均不写入，本机单一账本不导入旧示例和待选餐馆', t => {
  const { store, calls } = mockStorage(t)
  const old = { pending: { place: { name: '示例店' } }, entries: [] }
  store.set('nearby-meals.journal.demo.v1', old)
  store.set('nearby-meals.journal.real.v1', { ...old, entries: [{ place: { name: '旧店' }, createdAt: 1 }] })
  assert.deepEqual(journal.read(), [])
  assert.notEqual(journal.newId(), journal.newId())
  assert.deepEqual(calls, ['read'])
  assert.equal(store.size, 2)
})

test('同份表单只新增一次，同日同店可以另开表单再记，只保存指定四项字段', t => {
  const { store, calls } = mockStorage(t)
  const first = journal.newId()
  const record = { id: first, name: '江南面馆', date: meal.date, note: meal.note }
  const result = journal.add(first, { ...meal, place: { latitude: 31.2 }, feeling: '旧字段', address: '旧地址' })
  assert.deepEqual(result, [record])
  assert.deepEqual(calls, ['read', 'write'])
  calls.length = 0
  assert.deepEqual(journal.add(first, { ...meal, note: '旧表单的重复提交' }), [record])
  assert.deepEqual(calls, ['read'])
  const next = journal.newId()
  const both = journal.add(next, meal)
  assert.deepEqual(both, [{ ...record, id: next }, record])
  assert.deepEqual(journal.read(), both)
  assert.equal(store.size, 1)
  assert.doesNotMatch(JSON.stringify([...store]), /latitude|feeling|旧地址/)
})

test('今天按本地日历，允许跨年补记和合法闰日，拒绝未来及不存在的日期', t => {
  mockStorage(t)
  const previous = process.env.TZ
  process.env.TZ = 'Asia/Shanghai'
  t.after(() => { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous })
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2024-12-31T16:10:00Z').getTime() })
  assert.equal(journal.today(), '2025-01-01')
  journal.add('new-year', { name: '元旦餐馆', date: journal.today() })
  journal.add('eve', { name: '年末餐馆', date: '2024-12-31' })
  journal.add('leap', meal)
  assert.deepEqual(journal.read().map(row => row.date), ['2025-01-01', '2024-12-31', '2024-02-29'])
  for (const date of ['2025-01-02', '2024-04-31', '2023-02-29', '1900-02-29', '0000-01-01', '2024-1-01', null]) {
    assert.throws(() => journal.add('invalid', { ...meal, date }), /日期|今天/)
  }
  assert.equal(journal.add('leap-century', { ...meal, date: '2000-02-29' }).length, 4)
  // 旅行或校时进入上一个本地日期时，原先合法的记录仍可查看、删除。
  t.mock.timers.setTime(new Date('2024-12-31T15:59:00Z').getTime())
  assert.equal(journal.read().length, 4)
  assert.equal(journal.remove('new-year').length, 3)
})

test('店名须非空并去首尾空白；便签可留空，文本上限按 120 个 Unicode 字符校验', t => {
  const { calls } = mockStorage(t)
  const max = '🍜'.repeat(120)
  const valid = journal.add('long', { name: '  ' + max + ' ', date: meal.date, note: max })
  assert.equal(valid[0].name, max)
  assert.equal(valid[0].note, max)
  assert.equal(journal.update('long', { name: '小吃店', date: meal.date })[0].note, '')
  calls.length = 0
  for (const fields of [null, { ...meal, name: '   ' }, { ...meal, name: max + '字' }, { ...meal, note: max + '字' }, { ...meal, note: 0 }]) {
    assert.throws(() => journal.add('invalid', fields), /店名|便签|备注/)
  }
  assert.throws(() => journal.add('', meal), /表单|标识/)
  assert.ok(!calls.includes('write'))
})

test('补记和改日期按用餐日排列；旧页面的编辑和删除读回最新账本再单次写入', t => {
  const { calls } = mockStorage(t)
  journal.add('feb', meal)
  journal.add('jan', { ...meal, date: '2024-01-05' })
  const latest = journal.add('march', { ...meal, date: '2024-03-01' })
  assert.deepEqual(latest.map(row => row.id), ['march', 'feb', 'jan'])
  calls.length = 0
  const edited = journal.update('jan', { ...meal, name: '新店名', date: '2025-01-08', note: '补正用餐日期' })
  assert.deepEqual(calls, ['read', 'write'])
  assert.deepEqual(edited.map(row => row.id), ['jan', 'march', 'feb'])
  assert.deepEqual(edited[0], { id: 'jan', name: '新店名', date: '2025-01-08', note: '补正用餐日期' })
  calls.length = 0
  const remaining = journal.remove('march')
  assert.deepEqual(calls, ['read', 'write'])
  assert.deepEqual(remaining.map(row => row.id), ['jan', 'feb'])
  calls.length = 0
  assert.throws(() => journal.update('march', meal), /不存在/)
  assert.throws(() => journal.remove('march'), /不存在/)
  assert.ok(!calls.includes('write'))
})

test('读取失败、部分历史损坏、写入失败都不覆盖已有账本，恢复后可继续填写', t => {
  const { store, calls } = mockStorage(t)
  const saved = journal.add('old', meal)
  const [key] = store.keys()
  const original = structuredClone(store.get(key))
  const read = wx.getStorageSync
  wx.getStorageSync = () => { throw Error('internal detail') }
  assert.throws(() => journal.add('more', meal), /读取/)
  assert.deepEqual(store.get(key), original)
  wx.getStorageSync = read
  for (const broken of [false, {}, [saved[0], {}], [saved[0], saved[0]], [{ ...saved[0], date: '2024-99-01' }]]) {
    store.set(key, broken)
    calls.length = 0
    assert.throws(() => journal.add('new', meal), /损坏|异常/)
    assert.deepEqual(calls, ['read'])
    assert.deepEqual(store.get(key), broken)
  }
  store.set(key, original)
  const write = wx.setStorageSync
  wx.setStorageSync = () => { throw Error('quota') }
  assert.throws(() => journal.update('old', { ...meal, note: '修改' }), /保存|写入/)
  assert.deepEqual(journal.read(), saved)
  wx.setStorageSync = write
  assert.equal(journal.add('more', meal).length, 2)
})
