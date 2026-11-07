# Transaction email ingestion

Status: design interview in progress. Agreed product choices are recorded below; open choices remain undecided. This document does not authorize application implementation.

## Agreed product choices

- Users supply their own domain and mail infrastructure. Notifly processes incoming mail that the user makes available; a Notifly-operated receiving service is not required.
- Processing runs within the user's deployment, preserving the self-hosted, LAN-only server boundary.
- Start with selected bank/card alerts and merchant receipts in plain-text or HTML email bodies. Statements, PDF extraction, and image extraction are deferred.
- Produce transaction candidates for approval rather than immediately saving new transactions. Suggest matches to transactions already captured by the Android app to help prevent duplicate expenses.
- Fetch messages from a dedicated user-provided receipt mailbox over IMAP. The user's existing mail infrastructure handles forwarding, CC delivery, and the custom domain.
- Review candidates in the server dashboard first; Android candidate review is deferred.
- Retain only the relevant email excerpt while a candidate awaits review, then delete it on approval or rejection. Leave the original email in the receipt mailbox. The maximum retention period is still open.
- Recognize explicitly supported sender/templates first. Mark unfamiliar messages as unsupported rather than attempting general extraction or using a local model in v1.

These choices reflect the user's clarification about their own mail server and acceptance of both rounds of recommendations. See [the intake decision](adr/0001-fetch-user-provided-receipt-mailbox.md) for the architectural trade-off.

## Existing implementation to reuse

- The current working tree has manual ledger creation and authenticated transaction webhooks in `src/management/management.controller.ts` and `src/management/management.service.ts`.
- Webhook ingestion checks `(sourceId, eventId)` for exact retries and conflicting reuse. That mechanism distinguishes delivery retries; it does not identify the same purchase appearing in a bank alert, merchant receipt, and Android notification.
- Separate `ledger_entries` in `src/database/schema.ts` support manual/webhook entries without inventing Android Room IDs. Reuse the established ledger-writing behavior once approval semantics are settled.
- There is no existing email intake/parser or transaction-candidate review implementation. The pinned dependencies currently contain no mail intake or extraction library.
- Keep the existing app-facing sync allow-list and paired-device behavior intact. Email intake needs a separate boundary; the treatment of email content must be reconciled with the documented privacy model before implementation.

These are observations of the current working tree, including pre-existing uncommitted management work, rather than claims about the committed baseline.

## Open decisions

- Which bank/card and merchant sender formats must v1 support?
- May Notifly modify mailbox flags/folders, or must it leave the mailbox untouched?
- What is the maximum excerpt retention period for unattended candidates, and what remains on expiry?
- Does a receipt mailbox belong to the server owner's shared ledger, or does v1 need multiple mailbox/ledger mappings?
- Does accepting a suggested match only resolve the candidate, or may it change existing transaction fields?
- Later decisions include mailbox credentials and permissions, polling/retry behavior, matching confidence, corrections, and feedback for failures.

## Reference facts

- [Wanderlog forwarding](https://help.wanderlog.com/hc/en-us/articles/4625693334811-Add-flight-hotel-and-rental-car-details-by-forwarding-an-email) illustrates explicit submission without granting inbox-wide access.
- [Postmark inbound processing](https://postmarkapp.com/support/article/understanding-inbound-email-in-postmark) illustrates managed receipt and MIME decoding; its public-webhook requirement does not directly fit this server's LAN-only API.
- [Postmark domain routing](https://www.postmarkapp.com/manual) distinguishes dedicated inbound subdomains from replacing mail delivery for an existing domain.

IMAP intake and recognized-format extraction are selected. No mail provider or implementation dependency has been selected; additional architectural decisions will be recorded as their trade-offs are resolved.
