# Import transactions from files

Status: approved 2026-12-22.

## Why

The phone misses transactions that never raise a notification. The server owner has the evidence
(bank statements, screenshots and app receipts) and should not have to retype it.

## Goals

- Read PDF statements, screenshots and app receipts on the "Ask your ledger" page.
- Show every candidate in an editable review table. Nothing is saved before **Add selected**.
- Leave likely duplicates unticked and show the ledger entry they match.
- Track how accurately each document type is read, from the corrections made in review.
- Allow chat and imports to run on an Ollama model on the same computer as the server.

## Non-goals

- Currencies other than pesos, which is all the ledger holds.
- Saving without review, storing files, or learning from corrections.
- Reading files through the Anthropic provider. Imports need an OpenAI-compatible one.

## Approaches

| Decision | Chosen                                                                                                     | Not chosen                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Accuracy | Count the corrections in review                                                                            | A labelled test set: more rigorous, but means labelling work and statements on disk                                      |
|          |                                                                                                            | The model's own confidence: easy, but unreliable                                                                         |
| PDFs     | Render pages in the browser                                                                                | Extract text on the server: exact digits, but fails on scans and needs a second path                                     |
| Model    | Any OpenAI-compatible vision model. In use: `glm-5.3-flash` at medium effort (chosen 2026-12-23 for speed) | Local `qwen3-vl:8b` only: keeps pages on this computer, still supported, but takes one to two minutes per statement page |
| Base     | After two-way sync (PR #3, merged)                                                                         | Before it: both add database migration `0003`, and only two-way sync reaches the phone                                   |

## Behavior

1. **Read.** The browser turns each image or PDF page into a JPEG, asks for a password if a PDF is
   locked, and sends one page at a time. The password stays in the browser. The server passes the
   page to the model, validates the answer and returns candidates. It stores and logs nothing from
   the page.
2. **Check.** A candidate matches a ledger entry with the same amount within three days,
   with or without the transfer fee. The types
   must agree, except that a transfer also matches an expense or income, because apps label the
   same payment differently. One entry matches one candidate, so two equal purchases are not both
   hidden. A candidate also matches an earlier one from _another_ file, which catches a receipt and
   its statement line in the same upload.
3. **Review.** Date, title, amount, fee, type and category are editable. The page image is shown
   beside the rows. Each row is added, skipped, or marked "not a transaction". Missed rows can be
   added by hand.
4. **Save.** All entries and scores are stored in one database transaction. Repeating a request
   whose reply was lost adds nothing.

A row without a time is saved at 12:00.

## Accuracy

A document type is the app or bank, the kind (receipt, bank statement, credit card statement or other) and the file format
(PDF or image). Results are kept apart per model.

- Accuracy = rows added without edits ÷ (rows added + missed rows + false rows).
- Skipped rows are not scored, because nobody checked them.
- Category is a guess rather than something read, so its corrections are shown but do not lower the
  score.
- A percentage appears after 20 scored rows.
- Only the type, the model and counts are stored: no file names, titles, dates or amounts.
- A mistake nobody notices in review counts as correct.

## Money

The model returns amounts as text. The server converts the digits to integer centavos without
floats, and returns an empty amount when the text is not an exact peso amount.

## Dates and types

Decided 2026-12-23, after testing with real statements from BPI, MariBank and UnionBank.

- The transaction date counts, not the posting date. The model also copies the date as printed; a
  bare month such as "SEP" stays empty instead of becoming the first of the month.
- Many statements print the year only on page 1, so the browser sends the period or statement date
  read there with every later page. It sends the holder's name the same way.
- A credit card payment is a TRANSFER on both statements. The purchases on the card are the spending,
  so counting the payment as well would count it twice.
- Money moved between the holder's own accounts is a TRANSFER in both directions. Money from anyone
  else is INCOME. BPI prints no sender on incoming `ELINK PAYMENT` lines; the ledger's owner chose
  TRANSFER for them.
- Bank and card statements are separate document types, because the same bank prints them differently.
- The model copies each line as printed, and code settles what the words decide: the name after `TO:`
  or `FROM:`, the holder's own transfers, and refunds on a card. This applies to statements only: a
  receipt names both sides of one payment. The model alone forgot one of these
  rules in some runs, which made most of a page wrong at once.
- Screenshots are enlarged to the pixel budget of a PDF page. The model misspelled shop names at the
  original size.

Measured 2026-12-23 with `glm-5.3-flash` at medium effort. A row counts as correct when date, title,
amount, fee and type are all right. The pages copy the layout, shops and dates of real statements;
names and account numbers are invented and amounts are scaled. The rules were tuned on these pages,
so expect less on an unseen layout. INCOME and TRANSFER both counted as right for `ELINK PAYMENT`
lines (6 of the 21 BPI bank rows), because these runs came before TRANSFER was chosen.

| Layout                      | Rows read | Correct | Worst run |
| --------------------------- | --------- | ------- | --------- |
| BPI bank statement (PDF)    | 189       | 98.9%   | 90.5%     |
| BPI credit card (PDF)       | 240       | 99.2%   | 96.7%     |
| MariBank (screenshot)       | 108       | 99.1%   | 91.7%     |
| UnionBank card (screenshot) | 99        | 100%    | 100%      |

With the owner's approval, the four real files were also read once with the same model: 103 of 104
rows were right (BPI bank 21 of 21, BPI card 59 of 60, MariBank 12 of 12, UnionBank 11 of 11). The one
mistake was a misspelled booking code. Here only TRANSFER counted as right for `ELINK PAYMENT`. This is
a single run, so the look-alike runs above say more about the worst case.

The local `qwen3-vl:8b` stays below 95% on the real files: it misspells names and mixes up neighbouring
rows on dense pages.

## Trust

A page is untrusted input to the model, and the model's answer is untrusted input to the server.
The model has no tools, its output is validated against fixed limits, and a person approves every
row. Ollama may be reached over plain HTTP only at loopback or `host.docker.internal`.

## Build steps

1. AI service: shared request, larger answer budget, reasoning setting, local endpoint without a key.
2. Reader: prompt, answer schema, validation and amount parsing.
3. Matching, saving, accuracy storage (migration `0004`) and routes.
4. Dashboard: file panel, review table, accuracy table.
5. Synthetic statements and receipts read by the real model, then documentation.
