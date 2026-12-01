const test = require('node:test')
const assert = require('node:assert/strict')
const { yearsFor, summarizeYear } = require('../miniprogram/lib/journal-year')

const meal = (id, name, date) => ({ id, name, date, note: '便签 ' + id })

test('按用餐日划分年度和月份，同一天保留输入顺序，原记录不变', () => {
  const entries = Object.freeze([
    meal('one', '一食堂', '2025-01-01'), meal('leap', '春饼', '2024-02-29'),
    meal('two', '二食堂', '2025-12-31'), meal('three', '三食堂', '2025-12-31'),
    meal('last', '冬面', '2024-12-31')
  ])
  assert.deepEqual(yearsFor(entries, '2026-01-01'), [2026, 2025, 2024])
  assert.deepEqual(yearsFor(entries, '2025-12-31'), [2025, 2024])
  const summary = summarizeYear(entries, 2025)
  assert.equal(summary.meals, 3)
  assert.equal(summary.shops, 3)
  assert.deepEqual(summary.months, [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2])
  assert.deepEqual(summary.entries, [entries[2], entries[3], entries[0]])
  assert.equal(summarizeYear(entries, 2024).months[1], 1)
  assert.equal(summarizeYear([meal('early', '老店', '0999-01-01')], 999).meals, 1)
})

test('归并全半角和空格并保留分店区别，并列常去店保留首次出现的原名', () => {
  const entries = [
    meal('a', 'Ａ面（东店）', '2025-01-02'), meal('b', '本家  饭', '2025-02-01'),
    meal('c', ' A面(东店) ', '2025-08-04'), meal('d', '本家　饭', '2025-07-03'),
    meal('e', 'Ａ面（西店）', '2025-06-01'), meal('f', '本家 饭', '2024-01-01')
  ]
  const summary = summarizeYear(entries, 2025)
  assert.equal(summary.meals, 5)
  assert.equal(summary.shops, 3)
  assert.equal(summary.topVisits, 2)
  assert.deepEqual(summary.regulars, ['Ａ面（东店）', '本家  饭'])
  assert.deepEqual(summary.entries.map(e => e.name), [' A面(东店) ', '本家　饭', 'Ａ面（西店）', '本家  饭', 'Ａ面（东店）'])
})

test('空年和没有回访的年份不列出常去店', () => {
  assert.deepEqual(yearsFor([], '2026-01-01'), [2026])
  const empty = summarizeYear([meal('out', '旧店', '2025-12-31')], 2026)
  assert.deepEqual(empty, { meals: 0, shops: 0, regulars: [], topVisits: 0, months: Array(12).fill(0), entries: [] })
  const once = summarizeYear([meal('a', '甲店', '2026-01-01'), meal('b', '乙店', '2026-02-02')], 2026)
  assert.equal(once.shops, 2)
  assert.equal(once.topVisits, 0)
  assert.deepEqual(once.regulars, [])
})
