# Madvert Intelligence for marketing

**Optional.** Without a key every page works; the Intelligence page answers from built-in rules (the daily briefing
filtered by mode).

## Modes
Marketing Director, Media Buyer, Creative Strategist, CRO Specialist — one assistant with different focus.

## How it works
- Model `claude-opus-5-5` (override with `GROWTH_AI_MODEL` or per brand in settings), adaptive thinking, streamed.
- 13 **read-only** tools that call the same engine as the dashboards: command center, campaigns, creative performance,
  fatigue, break-even, scaling readiness, stock status, open alerts, health, experiments, funnel, customer research,
  knowledge search. No tool can change anything.
- The system prompt forbids inventing figures, mixing ROAS views, medical claims and fabricated testimonials, and
  requires each recommendation to cite tool evidence. Answers are labelled as suggestions.
- Answers are cached by (question, data state) so the same question on unchanged data costs nothing.
- Any API error falls back to the rules answer.

## Setup
1. Set `ANTHROPIC_API_KEY` on the server (same key as Profit's receipt reading).
2. Marketing → Settings: switch AI on and set a monthly budget (USD cents). The budget is shared with Profit's AI
   usage; when spent, answers fall back to rules.
3. Only users with the `finance` capability can use the assistant (it sees money figures).
