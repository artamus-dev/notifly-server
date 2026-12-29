# Notifly

Language for the personal ledger and what is brought into it from emails and files.

## Language

**Transaction email**:
An email describing a financial event, such as a bank alert, card alert, or merchant receipt.
_Avoid_: Transaction, ledger entry

**Receipt mailbox**:
A user-provided mailbox designated for transaction emails submitted to Notifly.
_Avoid_: Notifly-hosted inbox

**Transaction candidate**:
A proposed interpretation of a transaction email or an uploaded document awaiting approval. It may describe a new transaction or correspond to one already in the ledger.
_Avoid_: Confirmed transaction, imported transaction

**Transaction match**:
A proposed association between a transaction candidate and an existing ledger transaction representing the same financial event.
_Avoid_: Duplicate transaction

**Document type**:
The bank, app or shop that issued an uploaded document, its kind (receipt, bank statement, credit card statement or other) and whether it is a PDF or an image. Reading accuracy is tracked per document type.
_Avoid_: Template, file type

**Server owner**:
The person who runs this server. They can read everything it stores, including household ledgers they are not in.
_Avoid_: Household owner

**Account name**:
The name the server owner gave an account, in the app or on the dashboard, such as a bank or wallet. The only account detail the server stores, and never shared with a household.
_Avoid_: Account, account number

**Cash flow**:
Money moved between accounts by transfers in a date range, by sending and receiving account name. Income and spending are not part of it.
_Avoid_: Net flow

**Personal ledger**:
The server owner's own confirmed transactions, kept the same across their approved phones and the dashboard. The dashboard calls it "your ledger".
_Avoid_: Shared ledger, primary ledger

**Household ledger**:
A place where several people each share confirmed transactions they choose, apart from anyone's personal ledger.
_Avoid_: Shared ledger, joint ledger

**Household member**:
A person in a household ledger as owner, member or viewer. Their linked phones act for them.
_Avoid_: User, device

**Shared transaction**:
A confirmed transaction its author chose to put in a household ledger. Only the author edits it.
_Avoid_: Synced transaction, manual entry

**Household-only access**:
Approval that lets a phone use household ledgers but not the server owner's ledger.
_Avoid_: Guest device, secondary device
