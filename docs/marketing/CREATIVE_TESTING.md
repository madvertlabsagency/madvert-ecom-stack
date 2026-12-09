# Creative testing

1. Write a hypothesis on the Experiments page (kind `creative`, one test variable: hook, angle, format, offer, creator).
2. Add a control and challengers (exactly one control). Each variant should be one approved creative.
3. Set the primary metric (`ctr`, `hook_rate`, `cvr`, `cpa`, `roas`, `contribution`), minimum conversions (default 30),
   and guardrails (e.g. CPA must stay below break-even).
4. Record results per variant (spend, impressions, clicks, sessions, conversions, revenue) or let them roll up.
5. Conclude: the result comes from `evaluateExperiment` (z-test at the chosen confidence), never from a person typing
   "winner". Record the learning and the decision; validated learnings can be saved to the knowledge base.

Rules: test one variable at a time; don't judge before the minimum sample; judge winners on delivered ROAS /
contribution as well as CTR; Meta A/B tests are "controlled", comparisons of ads that ran in different conditions are
"observational" and labelled as correlation.
