# Notifly server dashboard

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The owner of a self-hosted Notifly server manages a personal synced ledger, linked devices,
and incoming transaction integrations on a trusted LAN.

## Product Purpose

Approve devices, inspect recent device contact, manage webhook credentials, and review the
shared ledger without requiring routine shell access.

## Capabilities and Constraints

- An administrator signs in using a secret created through the server CLI.
- The first approved device becomes the primary device. It syncs transactions and cannot be revoked.
- Other approved devices may create manual entries in the primary device's ledger but cannot upload sync batches.
- Generic transaction webhooks use separate revocable bearer credentials and duplicate-event protection.
- Display linked and approval states separately from presence inferred from recent contact.
- Monetary values remain safe integers in minor units. Notification text, notes, capture ids,
  account ids, balances and OCR content remain excluded from the server's allow-list. Account names
  are accepted from sync and from the owner, who can see the cash flow between accounts.
- The owner finds, edits, duplicates, deletes and exports ledger entries on the Ledger page. Entries from a
  phone that still syncs one way are locked.
- Server access remains LAN-only. Samples use explicitly synthetic content.

## Brand Commitments

Extend the Notifly app's Impeccable context in the user-specified sibling worktree:
The Checked Receipt, the Ube palette, quiet violet surfaces, and ring/check state language.
The dashboard does not need to use Material Design 3.

## Current Stage

The owner approved A's overview plus C's device details, removing webhook and primary-protection
cards from the overview. Dedicated Insights and read-only AI chat/report pages were requested.
