const storageKey = 'nearby-meals.diary.v1'
let sequence = 0

function today() {
  const now = new Date()
  return String(now.getFullYear()).padStart(4, '0') + '-' +
    String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
}

function newId() {
  return Date.now().toString(36) + '-' + (++sequence).toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return year > 0 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function entry(id, fields) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('表单标识无效，请重新打开。')
  const name = fields && typeof fields.name === 'string' ? fields.name.trim() : ''
  if (!name) throw new Error('请填写店名。')
  if (Array.from(name).length > 120) throw new Error('店名最多输入 120 个字。')
  const { date, note = '' } = fields
  if (!validDate(date)) throw new Error('请填写有效的用餐日期，格式为 YYYY-MM-DD。')
  if (typeof note !== 'string' || Array.from(note).length > 120) {
    throw new Error('便签可以留空，最多输入 120 个字。')
  }
  return { id, name, date, note }
}

function newestFirst(a, b) {
  return b.date.localeCompare(a.date)
}

function read() {
  let raw
  try {
    raw = wx.getStorageSync(storageKey)
  } catch {
    throw new Error('读取本机饮食记录失败，请稍后重试。')
  }
  if (raw === undefined || raw === '') return []
  try {
    const seen = new Set()
    if (!Array.isArray(raw)) throw new Error()
    const entries = raw.map(row => {
      if (seen.has(row.id)) throw new Error()
      seen.add(row.id)
      return entry(row.id, row)
    })
    return entries.sort(newestFirst)
  } catch {
    throw new Error('本机饮食记录数据异常，原有记录已保留。')
  }
}

function save(entries) {
  entries.sort(newestFirst)
  try {
    wx.setStorageSync(storageKey, entries)
  } catch {
    throw new Error('本机饮食记录保存失败，请检查存储空间后重试。')
  }
  return entries
}

function fromForm(id, fields) {
  const result = entry(id, fields)
  // 跨时区或校时后，以前保存的日期仍然可读；仅在填写日期时限制未来。
  if (result.date > today()) throw new Error('用餐日期不能晚于今天。')
  return result
}

function add(id, fields) {
  const entries = read()
  if (entries.some(row => row.id === id)) return entries
  return save([fromForm(id, fields), ...entries])
}

function indexOfEntry(entries, id) {
  const index = entries.findIndex(row => row.id === id)
  if (index === -1) throw new Error('这条饮食记录已不存在，请重新查看。')
  return index
}

function update(id, fields) {
  const entries = read()
  entries[indexOfEntry(entries, id)] = fromForm(id, fields)
  return save(entries)
}

function remove(id) {
  const entries = read()
  entries.splice(indexOfEntry(entries, id), 1)
  return save(entries)
}

module.exports = { today, newId, read, add, update, remove }
