/**
 * storage.js — localStorage 持久化管理
 */

// ─── 多书籍管理 ──────────────────────────────────────────────
export function getBooks() {
  return JSON.parse(localStorage.getItem('novel_assistant_books')) || [{ id: 'default', name: window.NovelDefaultTitle || '我的小说' }]
}

export function getActiveBook() {
  return localStorage.getItem('novel_assistant_active_book') || 'default'
}

export function setActiveBook(id) {
  localStorage.setItem('novel_assistant_active_book', id)
}

export function createBook(name) {
  const books = getBooks()
  const id = `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  books.push({ id, name })
  localStorage.setItem('novel_assistant_books', JSON.stringify(books))
  return id
}

export function renameBook(id, newName) {
  const books = getBooks()
  const b = books.find(b => b.id === id)
  if (b) b.name = newName
  localStorage.setItem('novel_assistant_books', JSON.stringify(books))
}

export function deleteBook(id) {
  const books = getBooks().filter(b => b.id !== id)
  localStorage.setItem('novel_assistant_books', JSON.stringify(books))
  // 清理该书数据
  const prefix = `novel_assistant_${id}_`
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i)
    if (k && k.startsWith(prefix)) localStorage.removeItem(k)
  }
}

function getBookKey(base) {
  const id = getActiveBook()
  return id === 'default' ? base : `${base}_${id}`
}

const KEYS = {
  API: 'novel_assistant_api',
  get SETTINGS()   { return getBookKey('novel_assistant_settings') },
  get HISTORY()    { return getBookKey('novel_assistant_history') },
  get MANUSCRIPT() { return getBookKey('novel_assistant_manuscript') },
  get CHAPTERS()   { return getBookKey('novel_assistant_chapters') },
}

// ─── 数据导入导出 ──────────────────────────────────────────
export function exportData() {
  const data = {}
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k && k.startsWith('novel_assistant_')) {
      data[k] = localStorage.getItem(k)
    }
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `novel_assistant_backup_${new Date().toISOString().split('T')[0]}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export function importData(jsonData) {
  try {
    const data = JSON.parse(jsonData)
    let imported = false
    Object.keys(data).forEach(key => {
      if (key.startsWith('novel_assistant_') && data[key] !== null) {
        localStorage.setItem(key, data[key])
        imported = true
      }
    })
    return imported
  } catch (err) {
    console.error('Import failed', err)
    return false
  }
}


// ─── 稿件 ──────────────────────────────────────────────────
export function saveManuscript(data) {
  localStorage.setItem(KEYS.MANUSCRIPT, JSON.stringify(data))
}

export function loadManuscript() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.MANUSCRIPT)) || { title: '', content: '' }
  } catch { return { title: '', content: '' } }
}

// ─── 章节 ──────────────────────────────────────────────────
export function loadChapters() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.CHAPTERS)) || []
  } catch { return [] }
}

export function saveChapters(chapters) {
  localStorage.setItem(KEYS.CHAPTERS, JSON.stringify(chapters))
}

export function createChapter(title = '新建章节') {
  const chapters = loadChapters()
  const chapter = {
    id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    content: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  chapters.push(chapter)
  saveChapters(chapters)
  return chapter
}

export function updateChapter(id, patch) {
  const chapters = loadChapters()
  const idx = chapters.findIndex(c => c.id === id)
  if (idx === -1) return null
  chapters[idx] = { ...chapters[idx], ...patch, updatedAt: Date.now() }
  saveChapters(chapters)
  return chapters[idx]
}

export function deleteChapter(id) {
  const chapters = loadChapters().filter(c => c.id !== id)
  saveChapters(chapters)
}

export function getChapterById(id) {
  return loadChapters().find(c => c.id === id) || null
}

// ─── API 配置 ─────────────────────────────────────────────
export function saveApiConfig(config) {
  localStorage.setItem(KEYS.API, JSON.stringify(config))
}

export function loadApiConfig() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.API)) || defaultApiConfig()
  } catch { return defaultApiConfig() }
}

function defaultApiConfig() {
  return {
    baseUrl:   'https://api.openai.com/v1',
    apiKey:    '',
    model:     'gpt-4o',
    maxTokens: 4096,
  }
}

// ─── 小说设定库 ────────────────────────────────────────────
export function saveNovelSettings(settings) {
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings))
}

export function loadNovelSettings() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.SETTINGS)) || defaultNovelSettings()
  } catch { return defaultNovelSettings() }
}

export function defaultNovelSettings() {
  return {
    // 基础信息
    title:      '',
    genre:      '',
    audience:   '',
    length:     '',
    tone:       '',
    theme:      '',
    worldType:  '',

    // 文风样本
    styleDesc:    '',
    pov:          '',
    sentenceStyle:'',
    styleSample1: '',
    styleSample2: '',

    // 主线
    coreTension:  '',
    storyStart:   '',
    plotAct1:     '',
    plotAct2:     '',
    plotAct3:     '',
    plotAct4:     '',
    ending:       '',
    subplots:     '',
    currentProgress: '',

    // 世界观
    worldBasics:  '',
    worldRules:   '',
    factions:     '',
    taboos:       '',
    worldNotes:   '',

    // 角色 (数组)
    characters: [],

    // 伏笔 (数组)
    foreshadows: [],

    // 时间线
    timeUnit:   '',
    timeSpan:   '',
    timeSpecial:'',
    timeEvents: '',
    timeNotes:  '',
  }
}

// ─── 对话历史 ─────────────────────────────────────────────
export function saveHistory(moduleId, messages) {
  const all = loadAllHistory()
  all[moduleId] = messages
  localStorage.setItem(KEYS.HISTORY, JSON.stringify(all))
}

export function loadHistory(moduleId) {
  const all = loadAllHistory()
  return all[moduleId] || []
}

function loadAllHistory() {
  try {
    return JSON.parse(localStorage.getItem(KEYS.HISTORY)) || {}
  } catch { return {} }
}

export function clearHistory(moduleId) {
  const all = loadAllHistory()
  delete all[moduleId]
  localStorage.setItem(KEYS.HISTORY, JSON.stringify(all))
}

// ─── 设定摘要 (用于注入 System Prompt) ─────────────────────
export function buildSettingsSummary(s) {
  const lines = []

  if (s.title) {
    lines.push('## 小说基础信息')
    if (s.title)     lines.push(`- 标题：${s.title}`)
    if (s.genre)     lines.push(`- 题材：${s.genre}`)
    if (s.audience)  lines.push(`- 目标读者：${s.audience}`)
    if (s.length)    lines.push(`- 篇幅：${s.length}`)
    if (s.tone)      lines.push(`- 基调：${s.tone}`)
    if (s.theme)     lines.push(`- 核心主题：${s.theme}`)
    if (s.worldType) lines.push(`- 世界观类型：${s.worldType}`)
    lines.push('')
  }

  if (s.styleDesc || s.styleSample1) {
    lines.push('## 作者文风')
    if (s.styleDesc)      lines.push(`- 文风描述：${s.styleDesc}`)
    if (s.pov)            lines.push(`- 叙事视角：${s.pov}`)
    if (s.sentenceStyle)  lines.push(`- 惯用句式：${s.sentenceStyle}`)
    if (s.styleSample1)   lines.push(`- 文风样本：\n${s.styleSample1}`)
    lines.push('')
  }

  if (s.coreTension || s.plotAct1) {
    lines.push('## 主线梗概')
    if (s.coreTension) lines.push(`- 核心矛盾：${s.coreTension}`)
    if (s.storyStart)  lines.push(`- 故事起点：${s.storyStart}`)
    if (s.plotAct1)    lines.push(`- 起：${s.plotAct1}`)
    if (s.plotAct2)    lines.push(`- 承：${s.plotAct2}`)
    if (s.plotAct3)    lines.push(`- 转：${s.plotAct3}`)
    if (s.plotAct4)    lines.push(`- 合：${s.plotAct4}`)
    if (s.ending)      lines.push(`- 结局：${s.ending}`)
    if (s.currentProgress) lines.push(`- 当前进度：${s.currentProgress}`)
    lines.push('')
  }

  const chars = s.characters || []
  if (chars.length > 0) {
    lines.push('## 角色人设')
    chars.forEach(c => {
      if (!c.name) return
      lines.push(`### ${c.name}`)
      if (c.identity)   lines.push(`- 身份：${c.identity}`)
      if (c.personality) lines.push(`- 性格：${c.personality}`)
      if (c.motivation) lines.push(`- 动机：${c.motivation}`)
      if (c.habits)     lines.push(`- 习惯：${c.habits}`)
      if (c.redline)    lines.push(`- 底线：${c.redline}`)
      if (c.arc)        lines.push(`- 成长弧线：${c.arc}`)
      if (c.relations)  lines.push(`- 关系：${c.relations}`)
    })
    lines.push('')
  }

  if (s.worldBasics || s.worldRules) {
    lines.push('## 世界观')
    if (s.worldBasics) lines.push(s.worldBasics)
    if (s.worldRules)  lines.push(`规则体系：${s.worldRules}`)
    if (s.factions)    lines.push(`势力格局：${s.factions}`)
    if (s.taboos)      lines.push(`禁忌：${s.taboos}`)
    lines.push('')
  }

  const shadows = (s.foreshadows || []).filter(f => f.content)
  if (shadows.length > 0) {
    lines.push('## 重要伏笔')
    shadows.forEach((f, i) => {
      const status = f.resolved ? '✅已回收' : '⚠️未回收'
      lines.push(`- F${String(i+1).padStart(3,'0')} [${status}] ${f.content}（埋于${f.location || '?'}，计划回收${f.target || '?'}）`)
    })
    lines.push('')
  }

  if (s.timeEvents) {
    lines.push('## 时间线')
    if (s.timeUnit)   lines.push(`时间单位：${s.timeUnit}`)
    if (s.timeSpecial) lines.push(`结构说明：${s.timeSpecial}`)
    lines.push(s.timeEvents)
    lines.push('')
  }

  return lines.join('\n').trim()
}
