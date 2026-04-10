#!/usr/bin/env node

/**
 * generate.js
 * Reads fetched items JSON from stdin.
 * API mode: calls Anthropic API if ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN is set.
 * Fallback mode: builds a structured Chinese digest directly from item fields.
 *
 * Fallback produces real Chinese framing even without API:
 *   - theme labels and "为什么值得关注" from keyword detection
 *   - "可行动启发" derived from item themes
 * Summaries remain in English in fallback (translation requires API).
 *
 * Outputs JSON: { text, mode, itemCount, sourceCount }
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const CONFIG_PATH = path.join(__dirname, '../config.json');
const MAX_ITEMS_FOR_API = 8;
const SUMMARY_TRUNCATE = 200;

const API_KEY = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
const MODEL = process.env.FOLLOW_OPERATORS_MODEL || 'claude-haiku-4-5-20251001';

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); }
  catch { return { language: 'chinese' }; }
}

function trunc(text, max) {
  return text && text.length > max ? text.slice(0, max) + '…' : (text || '');
}

// ── Theme detection ────────────────────────────────────────────────────────

function detectTheme(item) {
  const text = (item.title + ' ' + item.summary).toLowerCase();
  if (/\blaunch|release|announces|shipping|just shipped|new model\b/.test(text)) return 'launch';
  if (/\bhow to\b|guide|tips|playbook|framework|lesson/.test(text)) return 'guide';
  if (/\bdata|study|research|analysis|report|survey\b/.test(text)) return 'research';
  if (/\bstory|journey|reflection|experience|we built|i built\b/.test(text)) return 'story';
  return 'general';
}

const THEME_LABEL = {
  launch:   '【新发布】',
  guide:    '【实战方法】',
  research: '【数据洞察】',
  story:    '【操盘记录】',
  general:  '【值得一读】',
};

// ── Chinese summary generation (deterministic, no API) ───────────────────

// Map title verb patterns to Chinese action phrases.
// Subject limited to 40 chars to prevent greedy matches on long titles
// where the verb appears in a subordinate clause (e.g. "too dangerous to release").
const ACTION_PATTERNS = [
  [/^(.{1,40}?)\s+announces?\s+(.+)$/i,   (m) => `${m[1].trim()} 宣布推出 ${m[2].split(',')[0].trim()}`],
  [/^(.{1,40}?)\s+releases?\s+(.+)$/i,    (m) => `${m[1].trim()} 发布了 ${m[2].split(',')[0].trim()}`],
  [/^(.{1,40}?)\s+ships?\s+(.+)$/i,       (m) => `${m[1].trim()} 上线了 ${m[2].split(',')[0].trim()}`],
  [/^(.{1,40}?)\s+launches?\s+(.+)$/i,    (m) => `${m[1].trim()} 推出了 ${m[2].split(',')[0].trim()}`],
  [/^(.{1,40}?)\s+introduces?\s+(.+)$/i,  (m) => `${m[1].trim()} 发布了 ${m[2].split(',')[0].trim()}`],
  [/^how to\s+(.+)$/i,  (m, src) => `${src} 分享：如何「${m[1].split(/[-(]/)[0].trim()}」`],
  [/^why\s+(.+)$/i,     (m, src) => `${src} 解析：为何「${m[1].split(/[-(]/)[0].trim()}」`],
  [/^quoting\s+(.+)$/i, (m, src) => `${src} 引用了 ${m[1].trim()} 的观点`],
  [/^the\s+"(.+?)"\s+/i,(m, src) => `${src} 提出了「${m[1]}」框架`],
  [/^(.+?)[：:]\s+(.+)$/,(m, src) => `${src} 分析：${m[2].trim().slice(0, 40)}`],
];

function titleToAction(title, sourceName) {
  // Strip [Tag] prefixes like "[AINews]"
  const t = title.replace(/^\[.*?\]\s*/, '').trim();
  for (const [pat, fn] of ACTION_PATTERNS) {
    const m = t.match(pat);
    if (m) return fn(m, sourceName);
  }
  return `${sourceName}：「${t.slice(0, 48)}${t.length > 48 ? '…' : ''}」`;
}

function toChineseSummary(item) {
  const { title, summary, sourceName } = item;
  const allText = title + ' ' + (summary || '');
  const action = titleToAction(title, sourceName);

  // Supplemental detail extracted from title+summary
  const extras = [];
  const numM = allText.match(/\$?(\d[\d,.]+\s*(?:billion|million|B|M)\b)/i);
  if (numM) extras.push(`规模：${numM[1]}`);
  if (/year ago|one year/i.test(allText)) extras.push('距上次发布约一年');
  if (/not open.?weight|hosted.{0,15}not open/i.test(allText)) extras.push('托管模式，非开放权重');
  else if (/open.?weight/i.test(allText)) extras.push('开放权重');
  if (/compil.{0,30}five|five.{0,10}years? ago/i.test(allText)) extras.push('历时五年积累');

  const supplement = extras.length ? `（${extras.join('，')}）` : '';
  return `${action}${supplement}。`;
}

function buildSpecificWhy(item) {
  const text = (item.title + ' ' + (item.summary || '')).toLowerCase();

  if (/new stack|completely new|new inference|new architecture/i.test(text))
    return '技术栈出现重大变化，关注其实际能力与现有生态的兼容方式。';
  if (/not open.?weight|hosted.?only/i.test(text))
    return '产品策略从开放转向封闭，评估你对该平台的依赖风险。';
  if (/open.?weight|open.?source/i.test(text))
    return '开放权重策略动向直接影响能否在此基础上构建产品。';
  if (/\d[\d,.]+\s*(?:billion|million)\s*arr/i.test(text))
    return '有真实营收数字，是评估赛道规模和热度的直接参考。';
  if (/ipo|valuation|\$\d+\s*b\b/i.test(text))
    return '资本层面动向，可能影响行业竞争格局和融资预期。';
  if (/how to.{0,20}(?:pitch|raise|sell|lead|write|build|break into)/i.test(text))
    return '可直接对照你当前在做的类似事情，找出一个执行差距。';
  if (/s.?curve|pmf|product.?market.?fit/i.test(text))
    return 'S 曲线/PMF 框架，适合对照自身产品所处阶段做判断。';
  if (/dinner party|pitch.{0,20}(?:team|yourself|founder)/i.test(text))
    return '融资"展示团队"环节的具体方法，对准备融资的人有实操参考价值。';
  if (/break into|bay area|silicon valley/i.test(text))
    return '关于网络效应和地理优势的真实经验，适合考虑是否入场或用远程替代的人。';
  if (/thought.?lead|influence|in public/i.test(text))
    return '建立个人技术影响力的系统方法，适合想积累行业声誉的从业者。';
  if (/forecast|s.?curve|estimate|predict/i.test(text))
    return '关于判断偏差的内容，帮助识别当前思维框架中的系统性误区。';
  if (/someone else.{0,20}profession|ai.{0,20}profession/i.test(text))
    return '一个关于 AI 采用阻力的犀利观察，对做 AI 工具产品的人理解用户抵触有价值。';
  if (/quoting|quote/i.test(text))
    return '值得保存的引用——判断是否能直接用来描述你观察到的某个现象。';

  const fallback = {
    launch:   '关注其实际能力边界，而非媒体描述的理论上限。',
    guide:    '对照当前在做的同类工作，找一个今天可以立即调整的点。',
    research: '有外部数据视角，用来校准你判断中的主观成分。',
    story:    '真实操盘经验通常包含方法论文章不会明说的具体教训。',
    general:  '5 秒扫完标题+摘要，能判断是否值得精读就达到了阅读目的。',
  };
  return fallback[detectTheme(item)] || fallback.general;
}

// ── Chinese "today's highlight" paragraph ─────────────────────────────────

function buildTodaySection(items) {
  const themes = items.map(detectTheme);
  const counts = {};
  for (const t of themes) counts[t] = (counts[t] || 0) + 1;
  const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'general';

  const domainMap = { launch: 'AI/产品发布为主', guide: '方法论内容为主', research: '数据分析为主', story: '创业经验为主', general: '混合主题' };
  const sources = [...new Set(items.map(i => i.sourceName))];
  const highlights = items.slice(0, 2).map(i => `${THEME_LABEL[detectTheme(i)]}「${trunc(i.title, 28)}」`).join('；');

  return `## 今日值得看\n\n来自 **${sources.join('、')}**，${domainMap[dominant]}，共 ${items.length} 条。重点：${highlights}。\n`;
}

// ── Chinese actionable insights derived from item themes ──────────────────

function buildInsights(items) {
  const allText = items.map(i => i.title + ' ' + i.summary).join(' ').toLowerCase();
  const tags = [...new Set(items.flatMap(i => i.tags))];
  const insights = [];

  if (/launch|release|announces|new model/.test(allText) && tags.includes('ai')) {
    insights.push('**测试新能力边界**：本期有 AI 新发布，本周内在你实际工作的 1-2 个任务上做快速对比测试，不要等他人评测报告。');
  }
  if (items.some(i => detectTheme(i) === 'guide')) {
    insights.push('**提取一个可落地的步骤**：本期有方法论内容，读完后用一句话写下你会做什么不同的事，否则方法论停留在"知道但不做"阶段。');
  }
  if (tags.some(t => ['growth', 'product'].includes(t))) {
    insights.push('**本周验证一个假设**：本期有产品/增长相关内容，选一个你当前最想验证的假设，设计本周可完成的最小测试。');
  }
  if (tags.some(t => ['operators', 'learning-in-public', 'startups'].includes(t)) || /founder|startup|pitch/.test(allText)) {
    insights.push('**公开记录一个决策**：本期有操盘手经验内容，试着这周公开写一条你正在做的决策或实验，建立你的信号轨迹。');
  }

  // Ensure at least 2
  const fallbacks = [
    '**每周信号检查**：浏览完本期后，标出 1 条最想精读的条目，今天读完并做一条行动笔记。',
    '**分享你的解读**：选一条本期内容，写不超过 100 字的个人看法发出去——建立影响力最低成本的方式。',
  ];
  for (const f of fallbacks) {
    if (insights.length >= 3) break;
    insights.push(f);
  }

  return insights.slice(0, 3);
}

// ── Fallback digest assembler ──────────────────────────────────────────────

function buildFallback(items) {
  const date = new Date().toLocaleDateString('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
  });
  const sources = [...new Set(items.map(i => i.sourceName))];

  const header = `# 操盘手日报 · ${date}\n\n> 来源：${sources.join('、')}\n`;
  const today = buildTodaySection(items);

  const summaries = `## 逐条摘要\n\n` + items.map(item => {
    const label = THEME_LABEL[detectTheme(item)];
    const summary = toChineseSummary(item);
    const why = buildSpecificWhy(item);
    return [
      `### ${label} [${item.title}](${item.url})`,
      `**${item.sourceName}**\n`,
      summary,
      `\n> 为什么值得关注：${why}`,
    ].join('\n');
  }).join('\n\n---\n\n') + '\n';

  const insightLines = buildInsights(items).map(l => `- ${l}`).join('\n');
  const insights = `## 可行动启发\n\n${insightLines}\n`;

  const footer = `\n---\n*由 follow-operators 生成（fallback 模式）· ${date}*`;

  return [header, today, summaries, insights, footer].join('\n');
}

// ── API call ───────────────────────────────────────────────────────────────

function postJSON(bodyObj) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(bodyObj);
    const req = https.request({
      hostname: 'api.anthropic.com',
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'x-api-key': API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.setTimeout(20000, () => req.destroy(new Error('API timeout')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function callAPI(items) {
  if (!API_KEY) return null;

  const itemsText = items.slice(0, MAX_ITEMS_FOR_API).map((item, i) =>
    `${i + 1}. [${item.sourceName}] ${item.title}\n   ${trunc(item.summary, SUMMARY_TRUNCATE)}`
  ).join('\n\n');

  const prompt = `你是帮助创业者获取行业信号的编辑助手，请将以下英文内容整理为简洁的中文操盘手日报。

格式：
## 今日值得看
（2句话概述本期核心主题，具体不泛泛）

## 逐条摘要
（每条格式：**标题** · 来源 — 一句中文核心洞察）

## 可行动启发
（2-3条有针对性的中文建议，基于本期实际内容，不要泛泛而谈）

内容：
${itemsText}

要求：全中文输出，不超过500字，信息密度优先，避免套话。`;

  try {
    const { status, body } = await postJSON({
      model: MODEL,
      max_tokens: 1024,
      temperature: 0.3,
      messages: [{ role: 'user', content: prompt }],
    });
    if (status !== 200) {
      process.stderr.write(`[generate] API returned ${status}\n`);
      return null;
    }
    return JSON.parse(body).content?.[0]?.text || null;
  } catch (err) {
    process.stderr.write(`[generate] API failed: ${err.message}\n`);
    return null;
  }
}

// ── Main ───────────────────────────────────────────────────────────────────

async function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;

  const items = JSON.parse(raw || '[]');
  const sourceCount = new Set(items.map(i => i.sourceName)).size;

  if (items.length === 0) {
    const text = '# 操盘手日报\n\n本期无内容。请检查信源配置或网络连接。\n';
    process.stdout.write(JSON.stringify({ text, mode: 'fallback', itemCount: 0, sourceCount: 0 }));
    return;
  }

  const apiText = await callAPI(items);
  const mode = apiText ? 'api' : 'fallback';

  let finalText;
  if (apiText) {
    const date = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
    const sources = [...new Set(items.map(i => i.sourceName))].join('、');
    finalText = `# 操盘手日报 · ${date}\n\n> 来源：${sources}\n\n${apiText}`;
  } else {
    finalText = buildFallback(items);
  }

  process.stdout.write(JSON.stringify({ text: finalText, mode, itemCount: items.length, sourceCount }));
}

main().catch(err => {
  process.stderr.write(`[generate] Fatal: ${err.message}\n`);
  process.stdout.write(JSON.stringify({ text: buildFallback([]), mode: 'error', itemCount: 0, sourceCount: 0 }));
});
