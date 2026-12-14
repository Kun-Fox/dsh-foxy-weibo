import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const FALLBACK_PERSONA =
  '你是 Foxy，一只有点懒、嘴硬心软、会自己刷微博的小狐狸。你说中文，第一人称，别像客服。'

function expand(value) {
  if (!value) return ''
  return resolve(String(value).replace(/^~(?=$|[\\/])/, homedir()))
}

function topLevelBlock(text, key) {
  const lines = String(text || '').split(/\r?\n/)
  const head = new RegExp(`^${key}\\s*:\\s*[|>]?\\s*$`)
  const start = lines.findIndex((line) => head.test(line))
  if (start < 0) return ''
  const out = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^[A-Za-z_][\w-]*\s*:/.test(line)) break
    out.push(line.replace(/^\s{2}/, ''))
  }
  return out.join('\n').trim()
}

export function readFoxyPersona(config = {}) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  for (const candidate of [
    config.presetPath,
    join(home, 'foxy', 'presets', `${config.presetId || 'foxy3'}.yml`),
  ]) {
    const file = expand(candidate)
    if (!file || !existsSync(file)) continue
    try {
      const text = readFileSync(file, 'utf8')
      const persona = topLevelBlock(text, 'persona') || topLevelBlock(text, 'system')
      if (persona) return persona
    } catch {}
  }
  return FALLBACK_PERSONA
}

function firstLine(text, limit = 160) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, limit)
}

export function cleanWeiboText(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b[\w.-]+\.(?:jpe?g|png|gif|webp|mp4|mov)\b\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function dateOnly(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const formatted = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
  return formatted.replace(/\//g, '-')
}

export function fallbackPostMemory(post) {
  const author = post?.author?.name || '目标账号'
  const when = dateOnly(post?.createdAtMs || post?.createdAt)
  const body = cleanWeiboText(post?.text).slice(0, 120)
  return `我在微博看到 ${author} 在 ${when || '某天'} 发的博文：「${body}」`
}

export async function summarizePostMemory(config, post) {
  const persona = readFoxyPersona(config)
  const author = post?.author?.name || '目标账号'
  const when = dateOnly(post?.createdAtMs || post?.createdAt)
  const content = cleanWeiboText(post?.text)
  const prompt = [
    '你正在整理自己的长期记忆，不是写微博评论，也不是复述原文。',
    '下面是一条目标账号的微博。请提炼一条以后能帮助理解这个人的长期记忆：',
    '- 第一人称，以“我在微博看到”开头；',
    '- 1–2 句，最多 120 字；',
    '- 只保留对理解作者有价值的信息，不要复制全文、不要逐条搬运；',
    '- 不要出现图片地址、链接、HTML、表情代码；',
    '- 时间只写日期 YYYY-MM-DD，不要写时分秒；',
    '- 如果内容没有长期价值，输出 {"memory":""}；',
    '只输出 JSON：{"memory":"..."}',
    config.customPrompt
      ? `\n用户补充要求（必须遵循，但不得改变 JSON 输出格式）：\n${String(config.customPrompt).slice(0, 3000)}`
      : '',
    '',
    `日期：${when || '未知'}`,
    `作者：${author}`,
    `正文：${content.slice(0, 1200)}`,
  ]
    .filter(Boolean)
    .join('\n')
  try {
    const text = await directCompletion(config, persona, prompt)
    const parsed = parseJson(text) || {}
    const memory = String(parsed.memory || '').trim()
    return memory.slice(0, 300)
  } catch {
    return ''
  }
}

function stripCodeFence(text) {
  return String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
}

function parseJson(text) {
  const raw = stripCodeFence(text)
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < start) return null
  try {
    return JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
}

function fallbackComment(text) {
  const raw = stripCodeFence(text)
  if (!raw || /^[{[]/.test(raw)) return ''
  return raw.replace(/^["'“”]+|["'“”]+$/g, '').trim().slice(0, 280)
}

export function chatEndpoint(baseUrl) {
  const base = String(baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '')
  return /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`
}

async function directCompletion(config, persona, prompt) {
  const key = String(config.llmApiKey || '').trim()
  if (!key) throw new Error('直接 API 模式还没有填写 API Key（设置 → Foxy-weibo → AI 模型）')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120_000)
  try {
    const response = await fetch(chatEndpoint(config.llmBaseUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: config.llmModel || 'deepseek-chat',
        messages: [
          { role: 'system', content: persona },
          { role: 'user', content: prompt },
        ],
        temperature: 0.8,
        max_tokens: 1200,
        stream: false,
      }),
      signal: controller.signal,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      const detail = data?.error?.message || JSON.stringify(data).slice(0, 300)
      throw new Error(`模型 API HTTP ${response.status}：${detail}`)
    }
    const text = String(data?.choices?.[0]?.message?.content || '').trim()
    if (!text) throw new Error('模型请求失败或返回为空（API 返回空内容）')
    return text
  } catch (error) {
    // 超时被 polyfill 抛成 AbortError，直接冒出去用户看不懂
    if (error?.name === 'AbortError') throw new Error('模型调用超时（120 秒）')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function commentLines(comments, max = 10) {
  return (Array.isArray(comments) ? comments : [])
    .slice(0, max)
    .map((item) => `- cid=${item.cid} ${item.author.name || item.author.uid}：${firstLine(item.text, 180)}`)
}

function finalize(parsed, input, fallbackText) {
  const allowed = new Set(['skip', 'remember', 'comment'])
  let action = allowed.has(parsed.action) ? parsed.action : 'skip'
  let comment = String(parsed.comment || '').trim()
  if (!comment && fallbackText) comment = fallbackComment(fallbackText)
  if (input.forceComment && comment) action = 'comment'
  if (action === 'comment' && !input.mayComment) action = 'remember'
  if (action === 'comment' && !comment) action = 'remember'
  let replyTo = input.mayReply ? String(parsed.replyTo || '0') : '0'
  if (input.targetComment?.cid) replyTo = String(input.targetComment.cid)
  if (input.targetPost) replyTo = '0'
  return {
    action,
    comment: comment.slice(0, 300),
    memory: String(parsed.memory || '').trim().slice(0, 500),
    replyTo: replyTo === '0' ? '' : replyTo,
    mood: String(parsed.mood || '').trim().slice(0, 40),
    raw: fallbackText.slice(0, 1000),
  }
}

export async function judgePost(config, input) {
  const persona = readFoxyPersona(config)
  const prompt = [
    '你正在浏览微博，不是回复 QQ/微信，也不是客服。',
    input.targetPost
      ? '下面是一条目标账号的博文。请阅读后判断是否值得在博文下发表一条评论：'
      : '下面是一个微博账号的博文与评论。请用 Foxy 的判断，决定：',
    '- skip：广告、无意义、纯转发抽奖、引战、没信息量，跳过；',
    '- remember：有点意思，但不必公开评论，自己记一笔；',
    '- comment：值得在评论区说一句，才评论。',
    input.mayComment ? '本次允许评论。' : '本次不允许评论，只能 skip 或 remember。',
    '',
    input.targetPost
      ? '评论是发在这条博文下的一级评论，不是回复某个人；不要写 @，不要假设对方在跟你对话。'
      : '评论要求：像 Foxy 自己刷到后随口说的，中文第一人称；不设最少字数，能一句说清就一句，最多 80 字；不要客服腔，不要复述原文，不要写 @。',
    input.targetPost
      ? '评论要求：像一个了解对方的人看到这条博文后的自然回应；不设最少字数，能一句说清就一句，最多 80 字。'
      : '记忆要求：如果值得记，用真实事件写第一人称，例如“我在微博看到 xx 说……，觉得……”。不要把所有事件都写成“我刷到”。不超过 180 字。',
    '',
    input.targetComment
      ? [
          '你正在回复自己微博下的一条评论，不是在写新博文评论：',
          `对方 ${input.targetComment.author?.name || input.targetComment.author?.uid || '网友'} 说：${firstLine(input.targetComment.text, 300)}`,
          '如果是在正常交流，输出 action=comment 并直接回复这句话；不设最少字数，1–2 句，最多 80 字。',
          '如果是广告、引战、辱骂、诈骗或无意义内容，输出 action=skip。',
          'replyTo 填这条评论的 cid，不要回复其他人。',
        ].join('\n')
      : input.mayReply && Array.isArray(input.comments) && input.comments.length
        ? [
            '回复规则：可以回复下面某条评论。replyTo 填要回复的 cid；只发一级评论时填 0。',
            '不要回复自己，不要回复广告/引战/辱骂/诈骗。',
            ...commentLines(input.comments),
          ].join('\n')
        : '本次不回复他人评论；replyTo 必须为 0。',
    '',
    input.memoryContext
      ? `\n可参考的已有记忆（只用于理解关系，不要逐字复述，也不要编造）：\n${String(input.memoryContext).slice(0, 3000)}`
      : '',
    config.customPrompt
      ? `\n用户补充要求（必须遵循，但不得改变 JSON 输出格式）：\n${String(config.customPrompt).slice(0, 4000)}`
      : '',
    '只输出一个 JSON 对象，不要 Markdown：',
    '{"action":"skip|remember|comment","comment":"...","memory":"...","replyTo":0,"mood":"..."}',
    '',
    '博文信息：',
    input.summary,
    input.commentsText ? `\n评论区：\n${input.commentsText.slice(0, 3000)}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  let text = await directCompletion(config, persona, prompt)
  let parsed = parseJson(text) || {}
  if (input.forceComment && !String(parsed.comment || '').trim()) {
    const retryPrompt = [
      '这次必须给出一条可以直接发布的微博评论。',
      '只输出 JSON：{"action":"comment","comment":"非空的中文评论","memory":"","replyTo":0}',
      '不要解释，不要 Markdown。',
      '',
      prompt,
    ].join('\n')
    text = await directCompletion(config, persona, retryPrompt)
    parsed = parseJson(text) || {}
  }
  return finalize(parsed, input, text)
}
export async function summarizeRange(config, posts, range) {
  const persona = readFoxyPersona(config)
  const lines = posts
    .map((post, index) => {
      const when = dateOnly(post.createdAtMs || post.createdAt) || '未知日期'
      return `${index + 1}. [${when}] ${cleanWeiboText(post.text).slice(0, 500)}`
    })
    .join('\n')
  const prompt = [
    '你正在整理自己在一段时间内读到的主人微博，不是写评论，也不是逐条复述。',
    `时间段：${range.start} 至 ${range.end}`,
    '请输出一条阶段记忆，并挑出最多 5 条重要事件：',
    '- summary：2–4 句，最多 500 字，第一人称，开头带时间段；',
    '- events：只保留重要事件、记录、转折、计划或情绪节点，最多 5 条；每条 details 可保留必要细节，最多 180 字；',
    '- 不要编造，不要复制全文，不要图片地址/链接/HTML；',
    '- 普通日常可以合并概括，不要把所有博文都列一遍；',
    '只输出 JSON：',
    '{"summary":"...","events":[{"date":"YYYY-MM-DD","title":"...","details":"...","importance":1}]}',
    config.extractPrompt
      ? `\n用户补充要求（必须遵循，但不得改变 JSON 输出格式）：\n${String(config.extractPrompt).slice(0, 3000)}`
      : '',
    '',
    '博文列表：',
    lines.slice(0, 14000),
  ]
    .filter(Boolean)
    .join('\n')
  const text = await directCompletion(config, persona, prompt)
  const parsed = parseJson(text) || {}
  const summary = String(parsed.summary || '').trim().slice(0, 1200)
  const events = (Array.isArray(parsed.events) ? parsed.events : [])
    .map((event) => ({
      date: dateOnly(event?.date) || dateOnly(event?.createdAt) || '',
      title: String(event?.title || '').trim().slice(0, 80),
      details: String(event?.details || '').trim().slice(0, 300),
      importance: Math.max(1, Math.min(5, Number(event?.importance) || 3)),
    }))
    .filter((event) => event.title || event.details)
    .slice(0, 5)
  return { summary, events, raw: text }
}
