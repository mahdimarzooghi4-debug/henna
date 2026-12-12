# Seven-factor manifest revalidation (internal research only)

This recovers the narrow internal check from historical PR #178, without importing its stacked web/API or registration changes. A previously reviewed partition digest can be checked against fresh, current first-party evidence for the same explicit selection and UTC cutoff. The authoritative preflight rechecks the Admin role and runs on one PostgreSQL REPEATABLE READ snapshot; late conflicting or unselected evidence causes failure. Changed digests do not pass and require explicit re-inspection.

No service registration, HTTP route, raw review display, persisted registry, training labels, model changes, eligibility, funds, payment or runtime activation. A matching digest does not authenticate original evidence or admit the data. All admission and deployment gates in ADR-064 and the current partition preflight remain unchanged.

The existing disposable PostgreSQL partition test now also covers unchanged digest, mismatch, malformed input, unauthorized actor and a post-cutoff conflicting review.
