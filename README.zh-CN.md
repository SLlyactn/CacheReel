# CacheReel

[在线体验](https://sllyactn.github.io/CacheReel/?lang=zh) · [English](README.md) · [源代码](https://github.com/SLlyactn/CacheReel) · [MIT 许可](LICENSE)

**哪一条记录的缓存占比突然下降了？** 回放 Codex、Claude Code 或 Cursor 的 Token 用量，跳到缓存占比降幅最大的记录，对比前后两条数据，再按行号查阅原始文件。

[![CacheReel 用量时间线与记录详情](preview.png)](https://sllyactn.github.io/CacheReel/?lang=zh)

## 先试试示例

三个示例都使用合成数据。打开任意一个，切到「缓存占比」，选择降幅最大的记录，再点「上一条」比较前后两根柱子。

| 打开示例 | 缓存占比降幅最大的记录 | 可以观察到什么 |
| --- | --- | --- |
| [Codex](https://sllyactn.github.io/CacheReel/?demo=codex&lang=zh) | 第 37 条 · 96.0% → 4.5% | 跳过 14 条累计用量未变的快照 |
| [Claude Code](https://sllyactn.github.io/CacheReel/?demo=claude&lang=zh) | 第 30 条 · 75.0% → 7.0% | 合并了 11 条流式更新 |
| [Cursor](https://sllyactn.github.io/CacheReel/?demo=cursor&lang=zh) | 第 34 条 · 83.0% → 2.5% | 将倒序导出的 CSV 按时间先后回放 |

## 导入自己的文件

打开[在线页面](https://sllyactn.github.io/CacheReel/?lang=zh)，或[下载仓库](https://github.com/SLlyactn/CacheReel/archive/refs/heads/main.zip)，解压后双击 `index.html` 离线使用。界面支持简体中文和英文。每次拖入**一份不超过 64 MiB 的 UTF-8 文件**，CacheReel 会根据内容自动识别格式。

| 来源 | 文件位置 | 统计方式 |
| --- | --- | --- |
| Codex | `~/.codex/sessions/` 下的完整会话 JSONL | 计算相邻 `token_count` 累计快照的差值，跳过[累计值未变的快照](https://github.com/openai/codex/issues/14489)。 |
| Claude Code | `~/.claude/projects/<项目目录>/` 下的[会话 JSONL](https://code.claude.com/docs/en/how-claude-code-works) | 按消息和请求 ID 合并助手的流式更新。[总输入包含缓存读取和写入](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)。 |
| Cursor | 在[控制台的 Usage 页面导出 CSV](https://forum.cursor.com/t/usage-api-cli-command/160967) | 每一行非零用量算作一次事件。[两列输入](https://forum.cursor.com/t/sudden-change-in-token-cache-usage-after-subscription-renewal/173529)与缓存读取相加得到总输入。导出范围可能覆盖多个会话或用户。 |

Windows 用户可将 `~` 替换为 `%USERPROFILE%`。Cursor CSV 需包含 `Date`、`Input (w/ Cache Write)`、`Input (w/o Cache Write)`、`Cache Read` 和 `Output Tokens`。

## 怎样看图

- **缓存占比**等于缓存读取量除以总输入。缓存写入计入未缓存输入，仅计算一次。比较最大降幅时，相邻两条记录的输入都要大于零。
- **总用量**等于输入加输出。Codex 的推理用量已包含在输出中。图表按记录等距排列。仅凭活动类别无法确定缓存下降的原因。
- 留意有关估算、跳过的行和缺失 ID 的提示。截断或分支日志可能包含历史用量。Token 数无法换算账户额度、重置时间或实际费用。

## 隐私与导出

浏览器仅在本地处理选中的文件，不会上传、扫描目录或将日志写入浏览器存储。可导出 PNG 或 Markdown 摘要，其中省略了提示词、命令、文件路径和时间戳。公开前请检查统计数据。提交问题时请使用合成示例，避免公开原始日志。

## 命令行

在仓库根目录使用 Node.js 22 或更高版本，无需安装依赖或构建。

```sh
node cli.cjs --sample codex | node cli.cjs -
node cli.cjs --sample claude | node cli.cjs --json -
node cli.cjs --sample cursor | node cli.cjs -
node cli.cjs session.jsonl
node cli.cjs --json usage.csv
node --test
```

默认输出 Markdown。加上 `--json` 可获取统计总量、从 1 开始的峰值序号和解析提示。`-` 表示从标准输入读取，同样限制为 64 MiB。退出码 0 表示成功，1 表示输入错误，2 表示参数错误。
