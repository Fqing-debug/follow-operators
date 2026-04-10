# follow-operators

面向创业者和产品操盘手的轻量中文资讯 Skill。

运行 `/operators` 或 `npm run digest`，即可获取今日精选操盘手动态的中文摘要。

---

## 这是什么

follow-operators 从一组精选公开 RSS/Atom 信源抓取最新内容，通过 AI 或本地组装生成中文日报，输出到终端并保存为 Markdown 文件。

**"Operators" 是谁？** 独立开发者、产品负责人、增长从业者、AI 工程师——凡是在公开分享真实操盘经验的人。这不是泛科技资讯聚合，而是信号筛选。

---

## 为什么手动策划信源，而不是自动爬取

- 自动发现质量参差，**策划本身就是产品价值所在**
- 每个信源手动设置 `"enabled": true`，随时可增减
- 控制噪音，保持高 signal-to-noise ratio
- 降低抓取失败率和维护成本

---

## 已实现

- 首次引导（频率 + 语言偏好）
- 从 `config/default-sources.json` 加载真实 RSS/Atom 信源
- 实时抓取，每个信源取最新 2 条，自动去重、按时间排序
- 调用 Anthropic API 生成中文摘要（API key 可选）
- 无 API key 时自动降级为确定性中文 Markdown 组装
- 输出到终端 + 保存到 `output/latest-digest.md`
- 更新 `state.json` 记录运行状态（mode、itemCount、sourceCount）

## 尚未实现（有意推迟）

- 推送通知（Telegram、邮件、Slack）
- 定时自动运行（cron）
- 多语言并排输出（bilingual 模式存储但未完全实现）
- 按标签筛选
- 历史去重

---

## 目录结构

```
follow-operators/
  SKILL.md                  # 编排逻辑：引导、调用流程、错误处理
  README.md                 # 本文件
  prompts/                  # Prompt 规范（summarize、digest-intro、translate）
  config/
    default-sources.json    # 精选信源列表（type、tags、enabled）
  scripts/
    fetch.js                # 抓取 RSS/Atom，输出标准化 JSON
    generate.js             # 组装摘要（API 模式 + fallback 模式）
    deliver.js              # 输出到终端，保存文件，更新 state
  output/
    latest-digest.md        # 最新一次生成的摘要（运行后自动创建）
  config.json               # 用户偏好：语言、频率
  state.json                # 运行记录：lastRun、mode、itemCount
```

---

## 本地运行

```bash
npm install
npm run digest
```

**带 API key（可选）：**

```powershell
# Windows PowerShell
$env:ANTHROPIC_API_KEY = "sk-ant-..."
npm run digest
```

无 API key 时自动使用 fallback 模式，仍可正常运行。

**自定义模型：**

```powershell
$env:FOLLOW_OPERATORS_MODEL = "claude-sonnet-4-6"
npm run digest
```

---

## 作为 Skill 调用

在 Claude Code / OpenClaw 中说：

```
/operators
```

首次运行触发引导，设置频率和语言偏好。

---

## 输出文件

每次运行后，摘要保存到：

```
output/latest-digest.md
```

---

## 怎么看效果好不好

打开 `output/latest-digest.md`，对照这四条：

1. **是否中文可读**：结构标题、类别标签、"为什么值得关注"、"可行动启发"是否都是中文？（fallback 模式下原文摘要保持英文，这是正常的）
2. **是否去掉了 HTML 噪音**：摘要里不应出现 `<p>`、`<a href=`、`&mdash;` 之类的标签或实体
3. **能否快速判断要不要点链接**：每条摘要 + "为什么值得关注"合在一起，应该足以让你 5 秒内做决定
4. **"可行动启发"是否有针对性**：不是泛泛的"多学习"，而是基于本期实际内容的具体建议

**API 模式额外检查**：摘要是否真正翻译为中文？是否有跨条目的主题综合？
