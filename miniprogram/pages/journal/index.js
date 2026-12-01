const journal = require('../../lib/journal')
const { yearsFor, summarizeYear } = require('../../lib/journal-year')

const emptyDraft = () => ({ name: '', date: '', note: '' })
const pageSize = 12

Page({
  data: {
    today: '', year: 0, years: [], yearIndex: 0, summary: null, months: [], firstMeal: '',
    records: [], hasMore: false,
    form: '', draft: emptyDraft(), formError: '', readError: '', deleteError: '', deleteId: ''
  },

  onLoad(options = {}) {
    this.entries = []
    this.setData({ today: journal.today() })
    this.reload()
    if (options.compose !== '1') return
    this.startNew()
    const initialId = this.draftId
    this.receivePlace = ({ name } = {}) => {
      if (this.draftId === initialId && this.data.form === 'add' && !this.nameTouched && typeof name === 'string') {
        this.setData({ draft: { ...this.data.draft, name } })
      }
    }
    this.channel = this.getOpenerEventChannel?.()
    this.channel?.on?.('mealPlace', this.receivePlace)
  },

  onUnload() {
    this.closed = true
    this.channel?.off?.('mealPlace', this.receivePlace)
  },

  showYear(entries, wantedYear) {
    const today = journal.today()
    const years = yearsFor(entries, today)
    const year = years.includes(wantedYear) ? wantedYear : Number(today.slice(0, 4))
    const { entries: yearEntries, ...summary } = summarizeYear(entries, year)
    const earliest = yearEntries[yearEntries.length - 1]
    const firstMeal = earliest && earliest.date !== yearEntries[0].date
      ? Number(earliest.date.slice(5, 7)) + ' 月 ' + Number(earliest.date.slice(8)) + ' 日 · ' + earliest.name
      : ''
    this.entries = entries
    this.yearEntries = yearEntries
    const limit = year === this.data.year ? Math.max(pageSize, this.data.records.length) : pageSize
    this.setData({
      today, year, years, yearIndex: years.indexOf(year), summary, firstMeal,
      records: yearEntries.slice(0, limit), hasMore: yearEntries.length > limit,
      months: summary.months.map((count, i) => ({ month: i + 1, count })), readError: ''
    })
  },

  reload() {
    try {
      this.showYear(journal.read(), this.data.year)
    } catch (error) {
      this.setData({ readError: error.message || '暂时读不到本机饭记，请再试一次。' })
    }
  },

  chooseYear(event) {
    const year = this.data.years[Number(event.detail.value)]
    if (year) this.showYear(this.entries, year)
  },

  moreRecords() {
    const limit = this.data.records.length + pageSize
    this.setData({ records: this.yearEntries.slice(0, limit), hasMore: this.yearEntries.length > limit })
  },

  startNew() {
    const today = journal.today()
    this.draftId = journal.newId()
    this.nameTouched = false
    this.setData({ form: 'add', today, draft: { name: '', date: today, note: '' }, formError: '', deleteError: '' })
  },

  editEntry(event) {
    const row = this.entries.find(entry => entry.id === event.currentTarget.dataset.id)
    if (!row) return
    this.draftId = row.id
    this.setData({
      form: 'edit', today: journal.today(), draft: { name: row.name, date: row.date, note: row.note },
      formError: '', deleteError: ''
    })
  },

  editField(event) {
    const field = event.currentTarget.dataset.field
    if (!['name', 'date', 'note'].includes(field)) return
    if (field === 'name') this.nameTouched = true
    const value = event.detail.value
    this.setData({ draft: { ...this.data.draft, [field]: value }, formError: '' })
  },

  closeForm() {
    this.draftId = ''
    this.setData({ form: '', draft: emptyDraft(), formError: '' })
  },

  save() {
    const { form, draft } = this.data
    if (!this.draftId || !form || this.data.readError) return
    let entries
    try {
      entries = (form === 'edit' ? journal.update : journal.add)(this.draftId, draft)
    } catch (error) {
      this.setData({ formError: error.message || '这顿饭未能保存，请再试一次。' })
      return
    }
    this.showYear(entries, Number(draft.date.slice(0, 4)))
    this.closeForm()
    wx.showToast({ title: form === 'edit' ? '饭记已更新' : '记下这一餐了', icon: 'none' })
  },

  removeEntry(event) {
    const id = event.currentTarget.dataset.id
    const row = this.entries.find(entry => entry.id === id)
    if (!row || this.confirming) return
    this.confirming = true
    const fail = () => {
      this.confirming = false
      if (!this.closed) this.setData({ deleteId: id, deleteError: '微信未能打开确认窗口，请再点一次删除。' })
    }
    try {
      wx.showModal({
        title: '删除这顿饭记？', content: row.date + ' · ' + row.name,
        confirmText: '删除', cancelText: '保留', confirmColor: '#a63527',
        success: result => {
          this.confirming = false
          if (!result.confirm || this.closed) return
          let entries
          try {
            entries = journal.remove(id)
          } catch (error) {
            this.setData({ deleteId: id, deleteError: error.message || '未能删除，请再试一次。' })
            return
          }
          this.showYear(entries, this.data.year)
          this.setData({ deleteId: '', deleteError: '' })
          wx.showToast({ title: '饭记已删除', icon: 'none' })
        },
        fail
      })
    } catch { fail() }
  }
})
