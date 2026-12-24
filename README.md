# CacheReel

[Live demo](https://sllyactn.github.io/CacheReel/?lang=en) · [简体中文](README.zh-CN.md) · [Source](https://github.com/SLlyactn/CacheReel) · [MIT](LICENSE)

**When did your coding agent start reading less from cache?** Replay token usage from Codex, Claude Code or Cursor. Jump to the biggest drop in cache share, compare adjacent records and trace a spike to its original line.

[![CacheReel showing a token usage timeline and the selected record](preview.png)](https://sllyactn.github.io/CacheReel/?lang=en)

## Try a replay

Each demo uses synthetic data. Switch to **Cache %**, select the largest drop and use the previous-record button to compare it with the preceding bar.

| Open a demo | Largest drop | What the example shows |
| --- | --- | --- |
| [Codex](https://sllyactn.github.io/CacheReel/?demo=codex&lang=en) | #37 · 96.0% → 4.5% | 14 unchanged snapshots skipped |
| [Claude Code](https://sllyactn.github.io/CacheReel/?demo=claude&lang=en) | #30 · 75.0% → 7.0% | 11 streaming updates merged |
| [Cursor](https://sllyactn.github.io/CacheReel/?demo=cursor&lang=en) | #34 · 83.0% → 2.5% | Newest-first CSV rows replayed in time order |

## Bring your own file

Open the [web app](https://sllyactn.github.io/CacheReel/?lang=en) or [download the repository](https://github.com/SLlyactn/CacheReel/archive/refs/heads/main.zip), extract it and open `index.html` offline. The interface supports English and Simplified Chinese. Drop **one UTF-8 file up to 64 MiB** onto the page. CacheReel detects its format from the contents.

| Source | Where to look | How records are counted |
| --- | --- | --- |
| Codex | A complete session JSONL under `~/.codex/sessions/` | Differences between cumulative `token_count` snapshots. [Repeated totals](https://github.com/openai/codex/issues/14489) are skipped. |
| Claude Code | A [transcript JSONL](https://code.claude.com/docs/en/how-claude-code-works) under `~/.claude/projects/<project>/` | Assistant usage records are grouped by message and request IDs. [Input includes cache reads and writes](https://platform.claude.com/docs/en/build-with-claude/prompt-caching). |
| Cursor | [Dashboard → Usage → Export CSV](https://forum.cursor.com/t/usage-api-cli-command/160967) | One event per nonzero row. The [two input columns](https://forum.cursor.com/t/sudden-change-in-token-cache-usage-after-subscription-renewal/173529) plus cache reads give total input. The export can span sessions or users. |

On Windows, replace `~` with `%USERPROFILE%`. Cursor CSV needs `Date`, `Input (w/ Cache Write)`, `Input (w/o Cache Write)`, `Cache Read` and `Output Tokens`.

## Read the chart

- **Cache share** divides tokens read from cache by total input. Cache writes count once as uncached input. The largest drop compares adjacent records with positive input.
- **Total tokens** adds input and output. Codex reasoning is already included in output. Bars are evenly spaced by record. An activity label alone cannot explain a cache drop.
- Check warnings for estimates, skipped rows and missing IDs. Truncated or forked logs can include earlier usage. Token counts cannot determine account quota, reset times or charges.

## Privacy and reports

The browser processes the selected file locally. It does not upload it, scan folders or save logs in browser storage. Export PNG or Markdown summaries without prompts, commands, file paths or timestamps. Review figures before sharing. Use synthetic samples for bug reports and keep original logs out of public issues.

## CLI

Use Node.js 22 or later from the repository root. No dependencies or build step.

```sh
node cli.cjs --sample codex | node cli.cjs -
node cli.cjs --sample claude | node cli.cjs --json -
node cli.cjs --sample cursor | node cli.cjs -
node cli.cjs session.jsonl
node cli.cjs --json usage.csv
node --test
```

The CLI writes Markdown by default. `--json` returns aggregate counts, a one-based peak index and warnings. `-` reads standard input with the same 64 MiB limit. Exit codes are 0 for success, 1 for input errors and 2 for invalid arguments.
