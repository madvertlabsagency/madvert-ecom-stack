# Quality control

Items flagged `requires_qc` and every production batch go to `quality_hold` with an inspection.
Decisions (`/supply/quality`, `quality` capability only):
- **Approve all / conditionally accept** → available.
- **Accept part, reject part** → accepted to available, rejected to damaged (reason required).
- **Reject all** → damaged with a damage record (`qc_rejected`), pending return or write-off.
- **Send for testing** → stays in hold, status `under_testing`.

Rules: accepted + rejected must equal the inspected quantity; the deciding user is recorded (`decided_by`, enforced by
the database); decided inspections cannot be changed. AI and automations never call `decideInspection`.

We do not store or display certifications, lab results or expiry dates that were not entered by a person from a real
document. Demo lots have demo expiry dates and live only in the demo brand.
