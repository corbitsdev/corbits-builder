---
name: web-search
description: Searches the web and reads public HTTPS pages using Exa when the active model has no native web search.
---

# Web Search (Exa Fallback)

Use `builder search` and `builder fetch` when your active model does not provide native web search or page fetching.

- Run `builder search "<query>"` with plain descriptive words to find relevant pages, titles, dates, and passages.
- Pass `--results <n>` when you need more or fewer pages (default is 5).
- Run `builder fetch "https://..."` to read the clean text of a specific public HTTPS page returned by search.
- Prefer primary vendor documentation, changelogs, and official pages over secondary summaries.
- Cite the exact URL beside every fact you report.
