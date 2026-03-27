/**
 * main.js — 主应用逻辑
 */

import { marked } from 'marked'
import {
  loadApiConfig, saveApiConfig,
  loadNovelSettings, saveNovelSettings, defaultNovelSettings,
  loadHistory, saveHistory, clearHistory,
  buildSettingsSummary,
  saveManuscript, loadManuscript,
  loadChapters, createChapter, updateChapter, deleteChapter,
  exportData, importData,
  getBooks, getActiveBook, setActiveBook, createBook as createNovelBook, renameBook, deleteBook as deleteNovelBook,
} from './storage.js'
import { MODULES, getModule } from './prompts.js'
import { streamChat, testApiConnection } from './api.js'

// ─── 状态 ─────────────────────────────────────────────────
const state = {
  currentModule: 'inspiration',
  isStreaming: false,
  histories: {},      // { moduleId: [{role, content}] }
  apiConfig:  {},
  novelSettings: {},
}

// ─── 初始化 ────────────────────────────────────────────────
function init() {
  state.apiConfig     = loadApiConfig()
  state.novelSettings = loadNovelSettings()

  // 加载所有模块历史
  MODULES.forEach(m => {
    state.histories[m.id] = loadHistory(m.id)
  })

  setupSidebar()
  setupChat()
  setupApiModal()
  setupBooksModal()
  setupClearBtn()
  setupDataSync()
  setupManuscriptView()
  setupWritingView()
  renderNovelTitle()

  // 默认打开第一个模块
  switchModule('inspiration')
}

// ─── 侧边栏 ────────────────────────────────────────────────
function setupSidebar() {
  document.querySelectorAll('[data-module]').forEach(btn => {
    btn.addEventListener('click', () => {
      const moduleId = btn.dataset.module
      if (moduleId === 'settings') {
        showSettingsView()
      } else if (moduleId === 'manuscript') {
        showManuscriptView()
      } else if (moduleId === 'novel') {
        showNovelView()
      } else {
        switchModule(moduleId)
      }
    })
  })
}

function setActiveNav(moduleId) {
  document.querySelectorAll('[data-module]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.module === moduleId)
  })
}

// ─── 模块切换 ─────────────────────────────────────────────
function switchModule(moduleId) {
  state.currentModule = moduleId
  setActiveNav(moduleId)

  // 切换视图
  hideAllViews()
  document.getElementById('chat-view').classList.remove('hidden')

  const mod = getModule(moduleId)

  // 更新 header
  document.getElementById('module-title').textContent = mod.name
  document.getElementById('module-desc').textContent  = mod.desc

  // Quick chips
  const chipsEl = document.getElementById('module-chips')
  chipsEl.innerHTML = mod.chips.map(c =>
    `<button class="chip" data-text="${escHtml(c)}">${c}</button>`
  ).join('')
  chipsEl.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.getElementById('user-input').value = chip.dataset.text
      document.getElementById('user-input').focus()
    })
  })

  // 渲染历史消息
  renderMessages(moduleId)
}

// ─── 消息渲染 ─────────────────────────────────────────────
function renderMessages(moduleId) {
  const container = document.getElementById('messages')
  const history   = state.histories[moduleId] || []

  if (history.length === 0) {
    container.innerHTML = `
      <div class="welcome-msg" id="welcome-msg">
        <div class="welcome-icon">✦</div>
        <div class="welcome-text">告诉我你遇到了什么创作难题，或者选择下方的快捷提示开始</div>
      </div>`
    return
  }

  container.innerHTML = history.map((msg, i) => renderMessage(msg, i)).join('')
  scrollToBottom()
}

function renderMessage(msg, index) {
  const isUser = msg.role === 'user'
  const roleLabel = isUser ? '你' : '墨语'
  const content = isUser
    ? escHtml(msg.content)
    : marked.parse(msg.content || '')

  return `
    <div class="message ${msg.role}" data-index="${index}">
      <div class="message-role">${roleLabel}</div>
      <div class="message-bubble">${content}</div>
    </div>`
}

function appendMessage(role, content = '') {
  const welcome = document.getElementById('welcome-msg')
  if (welcome) welcome.remove()

  const container = document.getElementById('messages')
  const div = document.createElement('div')
  div.className = `message ${role}`
  div.innerHTML = `
    <div class="message-role">${role === 'user' ? '你' : '墨语'}</div>
    <div class="message-bubble${role === 'assistant' ? ' streaming-cursor' : ''}">
      ${role === 'user' ? escHtml(content) : ''}
    </div>`
  container.appendChild(div)
  scrollToBottom()
  return div.querySelector('.message-bubble')
}

function scrollToBottom() {
  const el = document.getElementById('messages-container')
  el.scrollTop = el.scrollHeight
}

// ─── 发送消息 ─────────────────────────────────────────────
function setupChat() {
  const input   = document.getElementById('user-input')
  const sendBtn = document.getElementById('send-btn')

  sendBtn.addEventListener('click', () => sendMessage())
  input.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 'Enter') sendMessage()
  })

  // Auto-resize textarea
  input.addEventListener('input', () => {
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, 200) + 'px'
  })
}

async function sendMessage() {
  if (state.isStreaming) return

  const input = document.getElementById('user-input')
  const text  = input.value.trim()
  if (!text) return

  input.value = ''
  input.style.height = 'auto'

  const moduleId = state.currentModule
  const mod      = getModule(moduleId)
  const history  = state.histories[moduleId]

  // Add user message
  history.push({ role: 'user', content: text })
  appendMessage('user', text)

  // Build messages for API
  const summary = buildSettingsSummary(state.novelSettings)
  const systemPrompt = mod.systemPrompt(summary)

  const apiMessages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-20), // 最近20条防止超出上下文
  ]

  // Start streaming
  state.isStreaming = true
  setSendBtnState(true)

  const bubbleEl = appendMessage('assistant', '')
  let fullResponse = ''

  try {
    for await (const chunk of streamChat(apiMessages, state.apiConfig)) {
      fullResponse += chunk
      bubbleEl.innerHTML = marked.parse(fullResponse)
      bubbleEl.classList.add('streaming-cursor')
      scrollToBottom()
    }

    bubbleEl.classList.remove('streaming-cursor')
    history.push({ role: 'assistant', content: fullResponse })
    saveHistory(moduleId, history)

  } catch (err) {
    bubbleEl.classList.remove('streaming-cursor')
    bubbleEl.classList.add('error-text')
    bubbleEl.parentElement.classList.add('error')
    bubbleEl.textContent = `⚠️ 错误：${err.message}`
    history.pop() // 移除失败的用户消息
  } finally {
    state.isStreaming = false
    setSendBtnState(false)
  }
}

function setSendBtnState(disabled) {
  const btn = document.getElementById('send-btn')
  btn.disabled = disabled
  btn.innerHTML = disabled
    ? `<span class="send-icon">⏳</span><span>生成中</span>`
    : `<span class="send-icon">↑</span><span>发送</span>`
}

// ─── 清空对话 ─────────────────────────────────────────────
function setupClearBtn() {
  document.getElementById('clear-chat-btn').addEventListener('click', () => {
    if (state.isStreaming) return
    const moduleId = state.currentModule
    if (!confirm(`确定清空「${getModule(moduleId).name}」的对话记录？`)) return
    state.histories[moduleId] = []
    clearHistory(moduleId)
    renderMessages(moduleId)
  })
}

// ─── 数据导入导出 ─────────────────────────────────────────
function setupDataSync() {
  document.getElementById('export-data-btn').addEventListener('click', () => {
    exportData()
  })

  const importInput = document.getElementById('import-data-file')
  document.getElementById('import-data-btn').addEventListener('click', () => {
    importInput.click()
  })

  importInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!confirm('导入数据将覆盖当前所有小说设定、章节和对话记录。确认导入吗？')) {
      e.target.value = ''
      return
    }
    try {
      const text = await file.text()
      const success = importData(text)
      if (success) {
        alert('数据导入成功！应用将重新加载。')
        location.reload()
      } else {
        alert('导入失败：数据格式不正确')
      }
    } catch (err) {
      alert(`导入出错：${err.message}`)
    }
    e.target.value = ''
  })
}

// ─── 书籍管理 ─────────────────────────────────────────────
function setupBooksModal() {
  const modal = document.getElementById('books-modal')
  const closeBtn = document.getElementById('books-modal-close')
  const openBtn = document.getElementById('novel-badge')
  const createBtn = document.getElementById('new-book-btn')

  openBtn.addEventListener('click', () => {
    modal.classList.remove('hidden')
    renderBooksList()
  })

  closeBtn.addEventListener('click', () => modal.classList.add('hidden'))
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.classList.add('hidden')
  })

  createBtn.addEventListener('click', () => {
    const name = prompt('请输入新小说名称：', '未命名小说')
    if (name) {
      const id = createNovelBook(name)
      setActiveBook(id)
      location.reload()
    }
  })
}

function renderBooksList() {
  const list = document.getElementById('books-list')
  const books = getBooks()
  const activeId = getActiveBook()
  list.innerHTML = ''

  books.forEach(b => {
    const item = document.createElement('div')
    item.className = `book-item ${b.id === activeId ? 'active' : ''}`
    
    const info = document.createElement('div')
    info.className = 'book-info'
    info.innerHTML = `
      <div class="book-title" title="${b.name}">${b.name}</div>
      <div class="book-meta">${b.id === activeId ? '当前编辑中' : '点击切换'}</div>
    `
    info.addEventListener('click', () => {
      if (b.id !== activeId) {
        setActiveBook(b.id)
        location.reload()
      }
    })

    const actions = document.createElement('div')
    actions.className = 'book-actions'
    
    const renameBtn = document.createElement('button')
    renameBtn.className = 'book-btn'
    renameBtn.textContent = '重命名'
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const newName = prompt('输入新名称：', b.name)
      if (newName && newName !== b.name) {
        renameBook(b.id, newName)
        renderBooksList()
        renderNovelTitle()
      }
    })

    const delBtn = document.createElement('button')
    delBtn.className = 'book-btn del'
    delBtn.textContent = '删除'
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      if (books.length <= 1) {
        alert('至少需要保留一本书！')
        return
      }
      if (confirm(`确定删除「${b.name}」吗？所有设定、章节内容将不可恢复！`)) {
        deleteNovelBook(b.id)
        if (b.id === activeId) location.reload()
        else renderBooksList()
      }
    })

    actions.appendChild(renameBtn)
    actions.appendChild(delBtn)
    item.appendChild(info)
    item.appendChild(actions)
    list.appendChild(item)
  })
}

// ─── 小说视图 (章节库) ────────────────────────────────────
function hideAllViews() {
  document.getElementById('chat-view').classList.add('hidden')
  document.getElementById('settings-view').classList.add('hidden')
  document.getElementById('manuscript-view').classList.add('hidden')
  document.getElementById('novel-view').classList.add('hidden')
  document.getElementById('writing-view').classList.add('hidden')
}

function showNovelView() {
  setActiveNav('novel')
  hideAllViews()
  document.getElementById('novel-view').classList.remove('hidden')
  renderChapterLibrary()
}

function renderChapterLibrary() {
  const chapters = loadChapters()
  const grid = document.getElementById('chapters-grid')
  const stats = document.getElementById('novel-stats')
  const totalWords = chapters.reduce((s, c) => s + (c.content || '').replace(/\s/g,'').length, 0)
  stats.textContent = `${chapters.length} 章节 · 总计 ${totalWords.toLocaleString()} 字`

  if (chapters.length === 0) {
    grid.innerHTML = `
      <div class="chapters-empty">
        <div class="icon">📖</div>
        <p>还没有章节<br>点击右上角「＋ 新建章节」开始写作</p>
      </div>`
    return
  }

  grid.innerHTML = chapters.map((ch, i) => {
    const words = (ch.content || '').replace(/\s/g,'').length
    const updated = formatRelativeTime(ch.updatedAt)
    return `
      <div class="chapter-card" data-id="${ch.id}">
        <div class="chapter-card-num">第 ${i+1} 章</div>
        <div class="chapter-card-title">${escHtml(ch.title || '（无标题）')}</div>
        <div class="chapter-card-meta">
          <span class="chapter-card-words">${words} 字</span>
          <span>${updated}</span>
        </div>
        <div class="chapter-card-actions">
          <button class="chapter-card-btn edit" data-edit="${ch.id}">✏️ 编辑</button>
          <button class="chapter-card-btn del" data-del="${ch.id}">删除</button>
        </div>
      </div>`
  }).join('')

  // Events
  grid.querySelectorAll('[data-edit]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openChapter(btn.dataset.edit) })
  })
  grid.querySelectorAll('[data-del]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation()
      const ch = loadChapters().find(c => c.id === btn.dataset.del)
      // 使用双击确认或简单的无阻塞提示代替原生 confirm()，防止环境拦截
      if (btn.dataset.confirmed === '1') {
        if (ch) deleteChapter(btn.dataset.del)
        renderChapterLibrary()
      } else {
        btn.dataset.confirmed = '1'
        const origText = btn.textContent
        btn.textContent = '确定删除？'
        btn.style.color = 'var(--error)'
        btn.style.borderColor = 'rgba(235,87,87,0.5)'
        setTimeout(() => {
          btn.dataset.confirmed = '0'
          btn.textContent = origText
          btn.style.color = ''
          btn.style.borderColor = ''
        }, 3000)
      }
    })
  })
  grid.querySelectorAll('.chapter-card').forEach(card => {
    card.addEventListener('click', () => openChapter(card.dataset.id))
  })
}

function formatRelativeTime(ts) {
  if (!ts) return '—'
  const diff = Date.now() - ts
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff/60000)} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff/3600000)} 小时前`
  if (diff < 86400000 * 7) return `${Math.floor(diff/86400000)} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

// ─── 写作视图 ─────────────────────────────────────────────
let currentChapterId = null
const writingAiHistory = []  // per-session AI history in writing mode
let writingAiStreaming = false

function openChapter(id) {
  const chapters = loadChapters()
  const ch = chapters.find(c => c.id === id)
  if (!ch) return

  currentChapterId = id
  writingAiHistory.length = 0  // reset AI history for this chapter session

  setActiveNav('novel')
  hideAllViews()
  document.getElementById('writing-view').classList.remove('hidden')

  // Fill in editor
  document.getElementById('writing-chapter-title').value = ch.title || ''
  document.getElementById('writing-editor').value = ch.content || ''
  updateWritingWordCount()
  setWritingSaved()

  // Reset AI panel
  document.getElementById('ai-assist-messages').innerHTML = `
    <div class="ai-assist-welcome">
      <div class="welcome-icon" style="font-size:20px">✦</div>
      <div style="font-size:12px;color:var(--text-muted)">选择左侧内容后点击快捷按钮，或直接发送全章给 AI 分析</div>
    </div>`
}

function setupWritingView() {
  // ── 返回章节库 ──
  document.getElementById('back-to-novel-btn').addEventListener('click', () => {
    saveCurrentChapter()
    showNovelView()
  })

  // ── 新建章节 ──
  document.getElementById('new-chapter-btn').addEventListener('click', () => {
    const title = prompt('章节标题：', `第${loadChapters().length + 1}章`)
    if (title === null) return
    const ch = createChapter(title.trim() || `第${loadChapters().length}章`)
    openChapter(ch.id)
  })

  const editorEl = document.getElementById('writing-editor')
  const titleEl  = document.getElementById('writing-chapter-title')

  // ── 自动保存（防抖 1.2s）──
  let saveTimer = null
  function queueSave() {
    setSaveIndicator('unsaved', '未保存')
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveCurrentChapter, 1200)
  }
  editorEl.addEventListener('input', () => { updateWritingWordCount(); queueSave() })
  titleEl.addEventListener('input', queueSave)

  // ── AI 面板折叠 ──
  document.getElementById('ai-panel-toggle').addEventListener('click', () => {
    document.getElementById('ai-assist-panel').classList.toggle('collapsed')
  })

  // ── 底部发送buttons ──
  document.querySelectorAll('.write-ai-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode
      let content = ''
      if (mode === 'selection') {
        const sel = window.getSelection().toString().trim()
        content = sel || editorEl.value.trim()
      } else {
        content = editorEl.value.trim()
      }
      if (!content) { alert('编辑器内容为空'); return }
      // Open a module choice popup? No - just send to "polish" by default
      // Better UX: send to AI panel with generic ask
      const label = mode === 'selection' ? '【选中内容】' : `【${titleEl.value || '全章'}】`
      sendToWritingAI(`请对以下内容给出整体评价和改进建议：\n\n${label}\n\n${content}`, null)
    })
  })

  // ── 快捷分析buttons ──
  document.querySelectorAll('.ai-quick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.promptType
      const content = editorEl.value.trim()
      if (!content) { alert('编辑器内容为空，请先写一些内容'); return }
      const mod = getModule(type)
      const chapterLabel = titleEl.value ? `【${titleEl.value}】` : '【当前章节】'
      const prompt = `请对以下章节内容进行${mod.name}：\n\n${chapterLabel}\n\n${content}`
      sendToWritingAI(prompt, type)
    })
  })

  // ── AI 追问输入框 ──
  const aiInput  = document.getElementById('ai-assist-input')
  const aiSendBtn = document.getElementById('ai-assist-send')

  const sendFollowUp = () => {
    const text = aiInput.value.trim()
    if (!text || writingAiStreaming) return
    aiInput.value = ''
    sendToWritingAI(text, null)
  }

  aiSendBtn.addEventListener('click', sendFollowUp)
  aiInput.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key === 'Enter') sendFollowUp()
  })
}

function saveCurrentChapter() {
  if (!currentChapterId) return
  const title   = document.getElementById('writing-chapter-title').value
  const content = document.getElementById('writing-editor').value
  updateChapter(currentChapterId, { title, content })
  setWritingSaved()
}

function updateWritingWordCount() {
  const count = document.getElementById('writing-editor').value.replace(/\s/g,'').length
  document.getElementById('writing-word-count').textContent = `${count.toLocaleString()} 字`
}

function setWritingSaved() {
  setSaveIndicator('saved', '已保存')
}

function setSaveIndicator(state, text) {
  const el = document.getElementById('save-indicator')
  if (!el) return
  el.textContent = text
  el.className = `save-indicator ${state}`
}

// ─── 写作模式 AI 调用 ──────────────────────────────────────
async function sendToWritingAI(userText, moduleType) {
  if (writingAiStreaming) return

  const messagesEl = document.getElementById('ai-assist-messages')
  const sendBtn    = document.getElementById('ai-assist-send')

  // Clear welcome if present
  const welcome = messagesEl.querySelector('.ai-assist-welcome')
  if (welcome) welcome.remove()

  // Append user message
  writingAiHistory.push({ role: 'user', content: userText })
  appendAiMsg('user', userText)

  // Build system prompt
  const mod = moduleType ? getModule(moduleType) : getModule('polish')
  const summary = buildSettingsSummary(state.novelSettings)
  const systemPrompt = mod.systemPrompt(summary)

  const apiMessages = [
    { role: 'system', content: systemPrompt },
    ...writingAiHistory.slice(-14),
  ]

  writingAiStreaming = true
  sendBtn.disabled = true

  const contentEl = appendAiMsg('assistant', '')
  let fullResponse = ''

  try {
    for await (const chunk of streamChat(apiMessages, state.apiConfig)) {
      fullResponse += chunk
      contentEl.innerHTML = marked.parse(fullResponse)
      contentEl.classList.add('streaming-cursor')
      messagesEl.scrollTop = messagesEl.scrollHeight
    }
    contentEl.classList.remove('streaming-cursor')
    writingAiHistory.push({ role: 'assistant', content: fullResponse })
  } catch (err) {
    contentEl.classList.remove('streaming-cursor')
    contentEl.parentElement.classList.add('error')
    contentEl.textContent = `⚠️ 错误：${err.message}`
    writingAiHistory.pop()
  } finally {
    writingAiStreaming = false
    sendBtn.disabled = false
  }
}

function appendAiMsg(role, content) {
  const messagesEl = document.getElementById('ai-assist-messages')
  const div = document.createElement('div')
  div.className = `ai-msg ${role}`
  div.innerHTML = `
    <div class="ai-msg-role">${role === 'user' ? '你' : '墨语'}</div>
    <div class="ai-msg-content">${role === 'user' ? escHtml(content).substring(0, 200) + (content.length > 200 ? '…' : '') : ''}</div>`
  messagesEl.appendChild(div)
  messagesEl.scrollTop = messagesEl.scrollHeight
  return div.querySelector('.ai-msg-content')
}

// ─── 稿件管理视图 ─────────────────────────────────────────

function showManuscriptView() {
  setActiveNav('manuscript')
  hideAllViews()
  document.getElementById('manuscript-view').classList.remove('hidden')
}

function setupManuscriptView() {
  const ms = loadManuscript()
  const editorEl   = document.getElementById('manuscript-editor')
  const titleEl    = document.getElementById('ms-title')
  const wordCountEl = document.getElementById('word-count')

  // 恢复已保存内容
  editorEl.value  = ms.content || ''
  titleEl.value   = ms.title  || ''
  updateWordCount()

  // 字数统计
  function updateWordCount() {
    const len = editorEl.value.replace(/\s/g, '').length
    wordCountEl.textContent = `${len} 字`
  }

  // 自动保存（防抖）
  let saveTimer = null
  function autoSave() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveManuscript({ title: titleEl.value, content: editorEl.value })
    }, 800)
  }

  editorEl.addEventListener('input', () => { updateWordCount(); autoSave() })
  titleEl.addEventListener('input', autoSave)

  // 导入文件
  document.getElementById('file-import').addEventListener('change', async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      editorEl.value = text
      // 自动用文件名作为章节标题（去掉扩展名）
      if (!titleEl.value) {
        titleEl.value = file.name.replace(/\.(txt|md)$/i, '')
      }
      updateWordCount()
      autoSave()
    } catch (err) {
      alert(`读取文件失败：${err.message}`)
    }
    e.target.value = '' // reset so same file can be re-imported
  })

  // 清空稿件
  document.getElementById('clear-manuscript-btn').addEventListener('click', () => {
    if (!editorEl.value || confirm('确定清空当前稿件内容？')) {
      editorEl.value = ''
      titleEl.value  = ''
      updateWordCount()
      saveManuscript({ title: '', content: '' })
    }
  })

  // 发送至功能模块
  document.querySelectorAll('.ms-send-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const content = editorEl.value.trim()
      if (!content) {
        alert('稿件内容为空，请先输入或导入原文')
        return
      }
      const targetModule = btn.dataset.target
      const chapterLabel = titleEl.value ? `【${titleEl.value}】\n\n` : ''
      const prefill = `${chapterLabel}${content}`

      // 切换到目标模块
      switchModule(targetModule)

      // 预填充到输入框
      const inputEl = document.getElementById('user-input')
      inputEl.value = prefill
      inputEl.style.height = 'auto'
      inputEl.style.height = Math.min(inputEl.scrollHeight, 200) + 'px'
      inputEl.focus()
    })
  })
}

// ─── 设定库视图 ───────────────────────────────────────────
function showSettingsView() {
  setActiveNav('settings')
  hideAllViews()
  document.getElementById('settings-view').classList.remove('hidden')
  renderSettingsForm()
}

function renderSettingsForm() {
  const s   = state.novelSettings
  const body = document.getElementById('settings-body')

  body.innerHTML = `
    <!-- 基础信息 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>📌 小说基础信息</h3>
        <span class="section-badge">必填</span>
      </div>
      <div class="settings-section-body">
        <div class="form-group">
          <label>小说标题</label>
          <input type="text" id="s-title" value="${escVal(s.title)}" placeholder="你的小说名称" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label>题材/类型</label>
            <input type="text" id="s-genre" value="${escVal(s.genre)}" placeholder="古风言情/ 现代悬疑 / 玄幻..." />
          </div>
          <div class="form-group">
            <label>目标读者</label>
            <input type="text" id="s-audience" value="${escVal(s.audience)}" placeholder="女频 / 男频 / 通俗文学..." />
          </div>
          <div class="form-group">
            <label>预计篇幅</label>
            <input type="text" id="s-length" value="${escVal(s.length)}" placeholder="短篇 / 中篇 / 长篇" />
          </div>
          <div class="form-group">
            <label>世界观类型</label>
            <input type="text" id="s-worldType" value="${escVal(s.worldType)}" placeholder="架空古代 / 现代都市..." />
          </div>
        </div>
        <div class="form-group">
          <label>整体基调</label>
          <input type="text" id="s-tone" value="${escVal(s.tone)}" placeholder="轻快治愈 / 沉郁史诗 / 热血爽文..." />
        </div>
        <div class="form-group">
          <label>核心主题（一句话概括）</label>
          <input type="text" id="s-theme" value="${escVal(s.theme)}" placeholder="关于救赎与牺牲的故事" />
        </div>
      </div>
    </div>

    <!-- 文风样本 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>🖊️ 作者文风样本</h3>
        <span class="section-badge">润色必填</span>
      </div>
      <div class="settings-section-body">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label>文风描述</label>
            <input type="text" id="s-styleDesc" value="${escVal(s.styleDesc)}" placeholder="简洁克制 / 华丽辞藻 / 意境留白..." />
          </div>
          <div class="form-group">
            <label>叙事视角</label>
            <input type="text" id="s-pov" value="${escVal(s.pov)}" placeholder="第一人称 / 第三人称限制..." />
          </div>
        </div>
        <div class="form-group">
          <label>惯用句式</label>
          <input type="text" id="s-sentenceStyle" value="${escVal(s.sentenceStyle)}" placeholder="短句为主 / 长短句结合 / 多用比喻..." />
        </div>
        <div class="form-group">
          <label>文风样本 1（粘贴你的代表性文字，200-500字，润色时以此为基准）</label>
          <textarea id="s-styleSample1" class="tall" placeholder="粘贴一段你写的、最能代表你文风的文字...">${escVal(s.styleSample1)}</textarea>
        </div>
        <div class="form-group">
          <label>文风样本 2（可选，另一情绪场景的文字）</label>
          <textarea id="s-styleSample2" placeholder="可选...">${escVal(s.styleSample2)}</textarea>
        </div>
      </div>
    </div>

    <!-- 主线梗概 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>📖 主线梗概</h3>
        <span class="section-badge">必填</span>
      </div>
      <div class="settings-section-body">
        <div class="form-group">
          <label>核心矛盾（主角面临的最核心冲突）</label>
          <input type="text" id="s-coreTension" value="${escVal(s.coreTension)}" placeholder="例：主角必须在守护家人和完成使命之间做出选择" />
        </div>
        <div class="form-group">
          <label>故事起点</label>
          <input type="text" id="s-storyStart" value="${escVal(s.storyStart)}" placeholder="开篇状态 / 触发事件" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label>起</label>
            <textarea id="s-plotAct1" placeholder="开端...">${escVal(s.plotAct1)}</textarea>
          </div>
          <div class="form-group">
            <label>承</label>
            <textarea id="s-plotAct2" placeholder="发展...">${escVal(s.plotAct2)}</textarea>
          </div>
          <div class="form-group">
            <label>转</label>
            <textarea id="s-plotAct3" placeholder="转折...">${escVal(s.plotAct3)}</textarea>
          </div>
          <div class="form-group">
            <label>合</label>
            <textarea id="s-plotAct4" placeholder="结局...">${escVal(s.plotAct4)}</textarea>
          </div>
        </div>
        <div class="form-group">
          <label>结局方向</label>
          <input type="text" id="s-ending" value="${escVal(s.ending)}" placeholder="HE / BE / 开放结局，核心走向" />
        </div>
        <div class="form-group">
          <label>重要支线（简述1-3条）</label>
          <textarea id="s-subplots" placeholder="支线1：...">${escVal(s.subplots)}</textarea>
        </div>
        <div class="form-group">
          <label>当前写作进度</label>
          <input type="text" id="s-currentProgress" value="${escVal(s.currentProgress)}" placeholder="例：已完成第一卷，正在写第三章" />
        </div>
      </div>
    </div>

    <!-- 角色人设 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>👤 角色人设卡</h3>
        <span class="section-badge">人设校验必填</span>
      </div>
      <div class="settings-section-body">
        <div class="char-cards" id="char-cards">
          ${renderCharCards(s.characters || [])}
        </div>
        <button class="add-char-btn" id="add-char-btn">＋ 添加角色</button>
      </div>
    </div>

    <!-- 世界观 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>🌐 世界观规则</h3>
      </div>
      <div class="settings-section-body">
        <div class="form-group">
          <label>基本世界设定（地理、时代、社会结构等）</label>
          <textarea id="s-worldBasics" placeholder="架空古代，三国鼎立，重视血脉传承...">${escVal(s.worldBasics)}</textarea>
        </div>
        <div class="form-group">
          <label>核心规则/体系（修炼等级、魔法限制、科技水平等）</label>
          <textarea id="s-worldRules" placeholder="修炼分为九境，跨境战斗需凝元...">${escVal(s.worldRules)}</textarea>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label>势力格局</label>
            <textarea id="s-factions" placeholder="北齐、南晋、西戎三国...">${escVal(s.factions)}</textarea>
          </div>
          <div class="form-group">
            <label>禁忌/例外</label>
            <textarea id="s-taboos" placeholder="使用禁术者会被逐出门派...">${escVal(s.taboos)}</textarea>
          </div>
        </div>
        <div class="form-group">
          <label>特别注意（容易出错的设定细节）</label>
          <textarea id="s-worldNotes" placeholder="注意：此世界没有现代通讯手段，传信靠飞鸟...">${escVal(s.worldNotes)}</textarea>
        </div>
      </div>
    </div>

    <!-- 伏笔追踪 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>🎣 伏笔追踪</h3>
      </div>
      <div class="settings-section-body">
        <table class="foreshadow-table">
          <thead>
            <tr>
              <th>#</th>
              <th>伏笔内容</th>
              <th>埋入位置</th>
              <th>计划回收</th>
              <th>已回收</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="foreshadow-body">
            ${renderForeshadowRows(s.foreshadows || [])}
          </tbody>
        </table>
        <button class="add-row-btn" id="add-foreshadow-btn">＋ 添加伏笔</button>
      </div>
    </div>

    <!-- 时间线 -->
    <div class="settings-section">
      <div class="settings-section-header">
        <h3>⏱️ 故事时间线</h3>
      </div>
      <div class="settings-section-body">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="form-group">
            <label>时间计量单位</label>
            <input type="text" id="s-timeUnit" value="${escVal(s.timeUnit)}" placeholder="现代公历 / 架空年号 / 相对时间" />
          </div>
          <div class="form-group">
            <label>故事时间跨度</label>
            <input type="text" id="s-timeSpan" value="${escVal(s.timeSpan)}" placeholder="约三年 / 十年..." />
          </div>
        </div>
        <div class="form-group">
          <label>结构说明（有倒叙/多线并行时说明）</label>
          <input type="text" id="s-timeSpecial" value="${escVal(s.timeSpecial)}" placeholder="正叙 / 倒叙开篇 / 双线并行..." />
        </div>
        <div class="form-group">
          <label>关键时间节点（每行一个，格式：[时间] → 事件）</label>
          <textarea id="s-timeEvents" class="tall" placeholder="[故事开始] → 主角离京\n[三个月后] → 初遇女主\n[当前时间] → 正在处理的情节">${escVal(s.timeEvents)}</textarea>
        </div>
        <div class="form-group">
          <label>时间注意项（容易矛盾的时间关系）</label>
          <textarea id="s-timeNotes" placeholder="从A城到B城骑马需要5天，不能比这更快...">${escVal(s.timeNotes)}</textarea>
        </div>
      </div>
    </div>
  `

  // 事件绑定
  setupSettingsEvents()
}

function renderCharCards(chars) {
  if (chars.length === 0) return ''
  return chars.map((c, i) => `
    <div class="char-card" data-char-index="${i}">
      <div class="char-card-header">
        <span class="char-card-name">角色 ${i + 1}</span>
        <button class="char-card-remove" data-remove="${i}">✕</button>
      </div>
      <div class="char-fields">
        <div class="form-group">
          <label>姓名</label>
          <input type="text" data-char="${i}" data-field="name" value="${escVal(c.name)}" placeholder="角色姓名" />
        </div>
        <div class="form-group">
          <label>身份/背景</label>
          <input type="text" data-char="${i}" data-field="identity" value="${escVal(c.identity)}" placeholder="职业/出身/身份" />
        </div>
        <div class="form-group">
          <label>性格核心</label>
          <input type="text" data-char="${i}" data-field="personality" value="${escVal(c.personality)}" placeholder="外冷内热、善伪装..." />
        </div>
        <div class="form-group">
          <label>核心动机</label>
          <input type="text" data-char="${i}" data-field="motivation" value="${escVal(c.motivation)}" placeholder="TA最想要的是什么" />
        </div>
        <div class="form-group">
          <label>行为习惯</label>
          <input type="text" data-char="${i}" data-field="habits" value="${escVal(c.habits)}" placeholder="口头禅、标志性动作..." />
        </div>
        <div class="form-group">
          <label>底线/禁区</label>
          <input type="text" data-char="${i}" data-field="redline" value="${escVal(c.redline)}" placeholder="绝对不会做的事" />
        </div>
        <div class="form-group full-width">
          <label>成长弧线</label>
          <input type="text" data-char="${i}" data-field="arc" value="${escVal(c.arc)}" placeholder="从故事开始到结束，TA在哪方面改变" />
        </div>
        <div class="form-group full-width">
          <label>人物关系</label>
          <textarea data-char="${i}" data-field="relations" placeholder="与其他核心角色的关系">${escVal(c.relations)}</textarea>
        </div>
      </div>
    </div>
  `).join('')
}

function renderForeshadowRows(rows) {
  if (rows.length === 0) return '<tr><td colspan="6" style="text-align:center;color:var(--text-subtle);padding:12px">暂无伏笔，点击下方「添加伏笔」</td></tr>'
  return rows.map((f, i) => `
    <tr data-foreshadow="${i}">
      <td style="color:var(--text-muted);padding:6px 8px">F${String(i+1).padStart(3,'0')}</td>
      <td><input type="text" data-f="${i}" data-field="content" value="${escVal(f.content)}" placeholder="伏笔内容" /></td>
      <td><input type="text" data-f="${i}" data-field="location" value="${escVal(f.location)}" placeholder="第几章" /></td>
      <td><input type="text" data-f="${i}" data-field="target" value="${escVal(f.target)}" placeholder="第几章" /></td>
      <td class="td-status"><input type="checkbox" data-f="${i}" data-field="resolved" ${f.resolved ? 'checked' : ''} /></td>
      <td class="td-action"><button class="char-card-remove" data-remove-f="${i}">✕</button></td>
    </tr>
  `).join('')
}

function setupSettingsEvents() {
  const s = state.novelSettings

  // ── 简单输入字段 ──
  const textFields = [
    'title','genre','audience','length','tone','theme','worldType',
    'styleDesc','pov','sentenceStyle','styleSample1','styleSample2',
    'coreTension','storyStart','plotAct1','plotAct2','plotAct3','plotAct4',
    'ending','subplots','currentProgress',
    'worldBasics','worldRules','factions','taboos','worldNotes',
    'timeUnit','timeSpan','timeSpecial','timeEvents','timeNotes',
  ]
  textFields.forEach(field => {
    const el = document.getElementById(`s-${field}`)
    if (el) el.addEventListener('input', () => { s[field] = el.value })
  })

  // 动态更新小说标题徽章
  const titleEl = document.getElementById('s-title')
  if (titleEl) {
    titleEl.addEventListener('input', () => {
      renameBook(getActiveBook(), titleEl.value || '未命名小说')
      renderNovelTitle()
    })
  }

  // ── 角色卡 ──
  setupCharEvents()

  // ── 伏笔 ──
  setupForeshadowEvents()

  // ── 添加角色 ──
  document.getElementById('add-char-btn')?.addEventListener('click', () => {
    s.characters.push({ name:'', identity:'', personality:'', motivation:'', habits:'', redline:'', arc:'', relations:'' })
    document.getElementById('char-cards').innerHTML = renderCharCards(s.characters)
    setupCharEvents()
  })

  // ── 添加伏笔 ──
  document.getElementById('add-foreshadow-btn')?.addEventListener('click', () => {
    s.foreshadows.push({ content:'', location:'', target:'', resolved: false })
    document.getElementById('foreshadow-body').innerHTML = renderForeshadowRows(s.foreshadows)
    setupForeshadowEvents()
  })

  // ── 保存按钮 ──
  document.getElementById('save-settings-btn')?.addEventListener('click', () => {
    saveNovelSettings(state.novelSettings)
    renderNovelTitle()
    const hint = document.getElementById('save-hint')
    hint.textContent = '✅ 已保存'
    setTimeout(() => { hint.textContent = '' }, 2000)
  })
}

function setupCharEvents() {
  const s = state.novelSettings

  document.querySelectorAll('[data-char]').forEach(el => {
    el.addEventListener('input', () => {
      const i = parseInt(el.dataset.char)
      const field = el.dataset.field
      if (s.characters[i]) s.characters[i][field] = el.value
      // Update card name label
      if (field === 'name') {
        const label = el.closest('.char-card')?.querySelector('.char-card-name')
        if (label) label.textContent = el.value || `角色 ${i+1}`
      }
    })
  })

  document.querySelectorAll('[data-remove]').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = parseInt(btn.dataset.remove)
      s.characters.splice(i, 1)
      document.getElementById('char-cards').innerHTML = renderCharCards(s.characters)
      setupCharEvents()
    })
  })
}

function setupForeshadowEvents() {
  const s = state.novelSettings

  document.querySelectorAll('[data-f]').forEach(el => {
    const ev = el.type === 'checkbox' ? 'change' : 'input'
    el.addEventListener(ev, () => {
      const i = parseInt(el.dataset.f)
      const field = el.dataset.field
      if (s.foreshadows[i]) {
        s.foreshadows[i][field] = el.type === 'checkbox' ? el.checked : el.value
      }
    })
  })

  document.querySelectorAll('[data-remove-f]').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = parseInt(btn.dataset.removeF)
      s.foreshadows.splice(i, 1)
      document.getElementById('foreshadow-body').innerHTML = renderForeshadowRows(s.foreshadows)
      setupForeshadowEvents()
    })
  })
}

function renderNovelTitle() {
  const books = getBooks()
  const activeId = getActiveBook()
  const current = books.find(b => b.id === activeId)
  
  const el = document.getElementById('novel-title-display')
  el.textContent = current ? current.name : '未设置'
  el.title = current ? current.name : '点击切换'
}

// ─── API 配置弹窗 ─────────────────────────────────────────
function setupApiModal() {
  const modal    = document.getElementById('api-modal')
  const openBtn  = document.getElementById('api-config-btn')
  const closeBtn = document.getElementById('api-modal-close')
  const saveBtn  = document.getElementById('save-api-btn')
  const testBtn  = document.getElementById('test-api-btn')

  const fillForm = () => {
    const c = state.apiConfig
    document.getElementById('api-base-url').value    = c.baseUrl    || ''
    document.getElementById('api-key').value         = c.apiKey     || ''
    document.getElementById('api-model').value       = c.model      || ''
    document.getElementById('api-max-tokens').value  = c.maxTokens  || 4096
  }

  openBtn.addEventListener('click', () => {
    fillForm()
    modal.classList.remove('hidden')
    document.getElementById('test-result').textContent = ''
    document.getElementById('test-result').className = 'test-result'
  })

  const closeModal = () => modal.classList.add('hidden')
  closeBtn.addEventListener('click', closeModal)
  modal.addEventListener('click', e => { if (e.target === modal) closeModal() })

  // Model presets
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('api-model').value = btn.dataset.model
    })
  })

  saveBtn.addEventListener('click', () => {
    const c = {
      baseUrl:   document.getElementById('api-base-url').value.trim() || 'https://api.openai.com/v1',
      apiKey:    document.getElementById('api-key').value.trim(),
      model:     document.getElementById('api-model').value.trim(),
      maxTokens: parseInt(document.getElementById('api-max-tokens').value) || 4096,
    }
    state.apiConfig = c
    saveApiConfig(c)
    closeModal()
  })

  testBtn.addEventListener('click', async () => {
    const resultEl = document.getElementById('test-result')
    const c = {
      baseUrl:   document.getElementById('api-base-url').value.trim() || 'https://api.openai.com/v1',
      apiKey:    document.getElementById('api-key').value.trim(),
      model:     document.getElementById('api-model').value.trim(),
      maxTokens: 10,
    }
    testBtn.textContent = '🔗 测试中...'
    testBtn.disabled = true
    resultEl.textContent = ''
    resultEl.className = 'test-result'

    try {
      const msg = await testApiConnection(c)
      resultEl.textContent = msg
      resultEl.className = 'test-result success'
    } catch (err) {
      resultEl.textContent = `❌ ${err.message}`
      resultEl.className = 'test-result error'
    } finally {
      testBtn.textContent = '🔗 测试连接'
      testBtn.disabled = false
    }
  })
}

// ─── 工具函数 ─────────────────────────────────────────────
function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escVal(str) {
  return String(str || '').replace(/"/g, '&quot;')
}

// ─── 启动 ─────────────────────────────────────────────────
init()
