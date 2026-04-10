---
name: follow-operators
description: Generate a Chinese digest of curated operator feeds
---

# Skill: follow-operators

## 用途
从精选公开 RSS/Atom 信源抓取最新内容，生成中文操盘手日报。
适用对象：独立开发者、产品负责人、增长从业者、AI 工程师。

## 触发方式
- 用户运行 `/operators`
- 用户说"看一下操盘手动态"或"给我日报"

---

## 执行流程

### 步骤 1 — 检查配置

读取 `config.json`。

| 状态 | 行为 |
|---|---|
| 文件不存在 或 `onboarded: false` | 运行**首次引导**（见下） |
| 文件存在且 `onboarded: true` | 继续步骤 2 |
| 文件损坏（JSON 解析失败） | 提示用户删除 config.json 后重试，终止 |

### 步骤 2 — 加载并验证信源

读取 `config/default-sources.json`，筛选 `"enabled": true` 的信源。

- 如果没有已启用信源 → 提示用户编辑 default-sources.json，终止

### 步骤 3 — 抓取

运行：`node scripts/fetch.js`

- 成功：将 JSON 输出传入步骤 4
- 部分失败：跳过失败信源，继续处理其余结果
- 全部失败：输出空数组，提示用户检查网络，终止

### 步骤 4 — 生成

运行：`node scripts/generate.js`（通过 stdin 接收抓取结果）

- 如果 `ANTHROPIC_API_KEY` 或 `ANTHROPIC_AUTH_TOKEN` 已设置 → 调用 Anthropic API 生成中文摘要（model 默认 `claude-haiku-4-5-20251001`，可用 `FOLLOW_OPERATORS_MODEL` 覆盖）
- 如果未设置或 API 调用失败 → 自动降级为确定性中文 Markdown 组装
- 输出 JSON：`{ text, mode, itemCount, sourceCount }`

### 步骤 5 — 输出

运行：`node scripts/deliver.js`（通过 stdin 接收步骤 4 的 JSON）

- 打印摘要到 stdout / chat
- 保存到 `output/latest-digest.md`
- 更新 `state.json`：lastRun、itemCount、sourceCount、modeUsed

---

## 首次引导

当 `config.json` 不存在或 `onboarded: false` 时触发。

依次询问用户：

1. **频率** — "你希望多久刷新一次日报？" → `daily` | `weekly`
2. **语言** — "输出语言偏好？" → `chinese` | `english` | `bilingual`

写入 `config.json`：
```json
{
  "onboarded": true,
  "frequency": "<答案>",
  "language": "<答案>",
  "delivery": "stdout"
}
```

然后立即执行步骤 2–5。

---

## MVP 边界

- 输出仅到 stdout 和 `output/latest-digest.md`，无推送
- 所有信源为公开 RSS/Atom，无需登录或 API key
- 仅支持手动调用，无定时运行
- 无历史去重（每次从头抓取）
- 无多用户配置
- 语言偏好已存储，`bilingual` 模式尚未在 generate.js 中完全实现
