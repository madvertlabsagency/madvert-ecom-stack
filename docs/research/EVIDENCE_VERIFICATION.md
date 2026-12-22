# Evidence verification

Every statement that affects a decision is a `research.evidence` row: category, kind, title, link, source, observed and
published dates, reliability and (for scientific records) study type, population, ingredient, limitations, relevance and
evidence level. A new record with the same link becomes a new version that supersedes the old one.

## Reliability labels

- **Verified fact**: someone checked the source. Not allowed at creation for scientific, regulatory, quality or claim
  evidence; those become verified only when a compliance reviewer approves them.
- **Third-party estimate**: a figure from a tool or report that did not measure it directly.
- **Hypothesis**: our interpretation, to be tested.
- **Unverified**: recorded but not checked.

## Compliance review

Scientific, regulatory, quality and claim evidence starts `pending`. Only a person with the `compliance` capability can
approve or reject it, with a note. The compliance stage of an opportunity needs a signed note from such a person.
AI never certifies safety, approves a formulation or decides compliance.

Ingredient-level studies are labelled as such and never presented as evidence about our finished product.
`claimFlags` detects health-claim language (cure, treat, prevent, disease, guaranteed, clinically proven…); avatars and
briefs containing it are blocked from going to Marketing.

## Agent findings

Agent output separates facts, estimates, hypotheses and recommendations. A fact is kept only if its URL appeared in the
web search results of that run; otherwise it is moved to "unverified". Nothing an agent finds is written into the
research automatically: a person records what they verify.

## Customer evidence

Reviews are masked for e-mails, phone numbers, handles and order numbers on entry, deduplicated by text hash, and kept
in three scopes (our customers, competitor customers, market). Theme shares from fewer than 100 observations carry a
small-sample caveat. Quotes shown are verbatim; none are generated. Customer observations are hypotheses for Supply to
investigate, not confirmed defects.
