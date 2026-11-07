# Notifly

Language for the personal ledger and its transaction-email intake.

## Language

**Transaction email**:
An email describing a financial event, such as a bank alert, card alert, or merchant receipt.
_Avoid_: Transaction, ledger entry

**Receipt mailbox**:
A user-provided mailbox designated for transaction emails submitted to Notifly.
_Avoid_: Notifly-hosted inbox

**Transaction candidate**:
A proposed interpretation of a transaction email awaiting approval. It may describe a new transaction or correspond to one already in the ledger.
_Avoid_: Confirmed transaction, imported transaction

**Transaction match**:
A proposed association between a transaction candidate and an existing ledger transaction representing the same financial event.
_Avoid_: Duplicate transaction
