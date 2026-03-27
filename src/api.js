/**
 * api.js — AI API 流式调用封装
 * 兼容 OpenAI / Claude / DeepSeek / Ollama 等 OpenAI 兼容接口
 */

/**
 * 流式对话生成器
 * @param {Array}  messages  [{role, content}, ...]
 * @param {Object} config    { baseUrl, apiKey, model, maxTokens }
 * @yields {string} 每次返回增量文本片段
 */
export async function* streamChat(messages, config) {
  const { baseUrl, apiKey, model, maxTokens = 4096 } = config

  if (!apiKey) throw new Error('请先在「API 配置」中填写 API Key')
  if (!model)  throw new Error('请先在「API 配置」中填写模型名称')

  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      stream: true,
    }),
  })

  if (!response.ok) {
    const errText = await response.text()
    let msg = `API 请求失败 (${response.status})`
    try {
      const err = JSON.parse(errText)
      msg = err?.error?.message || msg
    } catch { /* ignore */ }
    throw new Error(msg)
  }

  const reader  = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() // 最后一行可能不完整，留到下次

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || trimmed === 'data: [DONE]') continue
      if (!trimmed.startsWith('data: ')) continue

      try {
        const json = JSON.parse(trimmed.slice(6))
        const delta = json?.choices?.[0]?.delta?.content
        if (delta) yield delta
      } catch { /* skip malformed chunk */ }
    }
  }
}

/**
 * 测试 API 连接（简单的 non-streaming 请求）
 */
export async function testApiConnection(config) {
  const { baseUrl, apiKey, model } = config
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: '回复「ok」' }],
      max_tokens: 10,
      stream: false,
    }),
  })

  if (!response.ok) {
    const errText = await response.text()
    let msg = `连接失败 (${response.status})`
    try { msg = JSON.parse(errText)?.error?.message || msg } catch { }
    throw new Error(msg)
  }

  const data = await response.json()
  const reply = data?.choices?.[0]?.message?.content || '(无响应内容)'
  return `✅ 连接成功！模型回复：${reply}`
}
