function yearsFor(entries, today) {
  // 用餐日是本地日历上的 YYYY-MM-DD，直接读取年、月，避免时区换算。
  const years = new Set([Number(today.slice(0, 4))])
  for (const entry of entries) years.add(Number(entry.date.slice(0, 4)))
  return [...years].sort((a, b) => b - a)
}

function summarizeYear(entries, year) {
  const prefix = String(year).padStart(4, '0') + '-'
  const meals = entries.filter(entry => entry.date.startsWith(prefix))
  const months = Array(12).fill(0)
  const shops = new Map()
  let highest = 0
  for (const entry of meals) {
    months[Number(entry.date.slice(5, 7)) - 1]++
    const key = entry.name.normalize('NFKC').trim().replace(/\s+/g, ' ')
    const shop = shops.get(key) || { name: entry.name, count: 0 }
    shop.count++
    shops.set(key, shop)
    highest = Math.max(highest, shop.count)
  }

  const regulars = []
  if (highest >= 2) {
    for (const shop of shops.values()) {
      if (shop.count === highest) regulars.push(shop.name)
    }
  }
  // 只排序过滤出的新数组。同一日期的记录保留原有次序。
  meals.sort((a, b) => b.date.localeCompare(a.date))
  return {
    meals: meals.length, shops: shops.size, regulars, topVisits: regulars.length ? highest : 0,
    months, entries: meals
  }
}

module.exports = { yearsFor, summarizeYear }
