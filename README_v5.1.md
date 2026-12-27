# v5.1 loan lookup / transaction cache patch (RTDB only)

## What failed
The older `lockLoan()` transaction called `transaction()` on an uncached `/loans/{id}` path, immediately treated a `null` first invocation as proof that the loan was missing, returned `undefined`, and aborted before the server could provide its actual loan record. This can produce **Loan not found** even when the Finance admin loan table shows the loan. The same cold-cache issue could affect other existing-record transactions in wallet and payout code.

## What changed
- Keep a realtime `.on('value')` listener attached to the *specific existing record* until its transaction finishes. The listener primes the SDK cache, and the transaction can then operate on the confirmed record. Detach it in `finally`.
- Apply this to approval/rejection loan locks, wallet balance operation, and payout finalization.
- Preserve account numbers, loan IDs, Firebase paths, loan status semantics, processing fees, interest rates, and UI styles.
- Bump Workspace PWA service worker cache key and RTDB script query parameter so old JavaScript is not reused.
- No Cloud Functions, new server, or billing upgrade.

## Scope and evidence
Reproduced original failure using a test double that simulates Firebase transaction's **initial null without a listener**, then ran the same tests with warm-cache patch. Original code returned `Loan not found.`. Patched code passed mock approve/reject/lookup/duplicate-credit/UPI tests. This is NOT a live Firebase test. If the loan truly does not exist at `/loans/{loanId}` in this project, the correct result is still `Loan number not found.`

## Deployment
1. Back up the site/repository and export database first. Both websites: replace existing files from the corresponding ZIP; do not upload the `tests/` folder to the site.
2. Workspace PWA: update `sw.js` too, then fully reload/close PWA to purge previous cache.
3. Check a previously visible **Pending** loan in Finance and verify its loan ID exists under `loans` in Firebase Data. Test with a non-production test loan before using the wallet-credit function with real accounts.

## Security limitation — unchanged
A client-only wallet implementation is NOT secure under root RTDB `.read/.write: auth != null` rules. Any authenticated user can edit balances and financial records. These files fix a specific reliability bug, not authorization. Do not use real funds without properly scoped RTDB Rules and trusted server-side/payment-provider controls; actual UPI settlement is still manual/external.
