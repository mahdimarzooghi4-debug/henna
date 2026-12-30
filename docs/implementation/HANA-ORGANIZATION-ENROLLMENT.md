# Organization roster enrollment

Manual and XLSX/CSV upload share the same organization-scoped preparation and atomic commit. One group per entry/file: employee uses an organization personnel reference, support recipient uses a validated Iranian national code. Phone numbers are normalized; duplicate phones and references within organization and same-file duplicates block commit, and verified existing beneficiary membership phones are checked. Preview returns only masked phones and submitted display names; confirmation is actor/organization/group/content bound and revalidated under the commerce lock with a request UUID for idempotent retry. No raw national code or recipient mobile is persisted in the enrollment documents or journal. A pending record is not an authenticated user, identity proof, linked household, or credit grant. Linkage and actual allocation require verified identity and appropriate authorization. No automatic account creation, SMS, funding or payout.

## Deployment prerequisite

Configure a stable dedicated secret `Organization__RecipientKeyBase64` (32 or more random bytes encoded Base64). Generate and protect it in deployment secret management; never use the OTP key, never commit it, and do not rotate without a planned keyed-identifier migration. Missing key fails closed. CI uses an isolated synthetic test key. The key is not a real external API dependency; supply independently for each environment. No Render or production settings changed by this draft.

## Excel

XLSX or UTF-8 CSV, ≤2 MiB / ≤500 rows. Use columns displayName, externalReference, phone (or documented Persian aliases). Phone and reference must be text cells, not Excel numeric/formula cells, so leading zeros are preserved. The chosen group applies to the whole file. Fix all invalid/duplicate rows before committing the exact preview. Browser and API integration cover manual and XLSX; unit parser covers CSV/XLSX malformed, formulas, oversized and unsafe archives.
