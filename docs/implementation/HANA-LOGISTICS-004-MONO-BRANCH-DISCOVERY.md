# HANA-LOGISTICS-004 — Mono branch discovery

The Admin-only GET /api/v1/admin/integrations/mono/branches endpoint reads the branch list belonging to the configured Mono API account. It requires a current Henna administrator session and HTTPS outside development. The client rejects malformed or duplicate branch identifiers and invalid provider records.

Branch discovery is read-only. It does not import provider addresses into Henna, activate a Henna seller, or assign a branch. Seller-to-branch assignment is a separate explicit administrator action backed by the versioned mapping service and audit journal.

If Mono configuration is absent or the provider cannot be reached, the endpoint fails closed with service unavailable. The endpoint does not expose API credentials.
