# Research agents — setup

Code: `src/modules/research/agents.ts`; worker `/api/cron/research`; page `/research/tasks`.

## Providers

| Setting | Behaviour |
|---|---|
| None (default) | A task is saved as a **research brief** (`draft`) for a person to do. |
| Anthropic API | Server worker runs the task with the Messages API, the web search tool and a strict `submit_findings` tool. |
| Claude Managed Agents | Selectable but **not built**: queued tasks show a message and do not run. |

## Enable the Anthropic API provider

1. Set `ANTHROPIC_API_KEY` (server only) and optionally `RESEARCH_AI_MODEL` (default `claude-opus-5-5`).
2. In `/research/settings`, choose the provider and set per-task limits (tokens, searches, minutes) and a monthly budget.
3. Tasks run when the daily worker fires (`vercel.json`, 04:15 UTC) or with "Run queued tasks now" (about 45 seconds per
   click). For faster turnaround schedule `/api/cron/research` more often (needs a plan that allows it).

## How a run is bounded

- Budgets per task cannot exceed the brand limits. Each step checks: cancel requested, time limit, token budget, at most
  12 model steps. Web searches use `max_uses` = remaining search budget.
- The run resumes from saved state across worker invocations with a lease (`locked_until`), so one task never runs twice.
- Requests stream (adaptive thinking is the model default; effort medium) with server-side fallbacks (`server-side-fallback-2026-07-01`, `fallbacks:
  'default'`) so a refusal falls back without a retry loop; `pause_turn` is resumed; a refusal ends the task as failed.
- Tokens, searches and cost (tokens at model price + $10 per 1,000 searches) are recorded per task and in
  `research.ai_usage`.

## Safety

The system prompt treats all web content as untrusted, forbids bypassing access restrictions, contacting anyone,
inventing figures, copying personal data and health claims. Findings are verified as in EVIDENCE_VERIFICATION.md and
are suggestions only.

## Not built

Managed Agents execution, a conversational research assistant (English/Urdu/Roman Urdu) and knowledge-base retrieval.
