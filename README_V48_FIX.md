# PlaycodeX v4.8 · Loan status & approval troubleshooting

The previous UI masked a backend callable failure as `internal`. The v4.8 frontend now reports actionable diagnostics. **If the Firebase Cloud Functions have not been deployed, the HTML alone cannot approve loans or change wallet balances.** No browser-based credit fallback was added.

## Required setup (both sites share one backend)

1. Export the existing RTDB and Rules as backup.
2. Open Firebase Console → Build → Functions. Verify `financeApproveAndCredit`, `financeDeclineLoan`, `financeCheckLoanCredit`, `financeReconcileOldLoan` and `financeHealthCheck` exist in **asia-south1** and have successful deployments. A Firebase Blaze billing-enabled project is required for this architecture.
3. Firebase Console → Authentication → Users → copy **admin Firebase Auth UID**. In Realtime Database → Data, create `adminAuthUids/<that-UID>` = Boolean `true` using a trusted console. A role label in a web UI is insufficient for financial privileges.
4. Existing approved loans require `loans/<loanId>` with account number, status, amount. Wallet credit additionally needs a valid customer record under `users/<accountNo>` with linked `googleUid`, and a loan UID match if present.
5. From **one** ZIP's `backend/` directory run `firebase login`, `firebase use playcodesetup`, `cd functions`, `npm install`, `npm test`, `cd ..`, `firebase deploy --only functions:finance-wallet`. Deploy ONCE, not separately for both sites.
6. Open Firebase Functions → Logs for the exact underlying exception if the health check connects but credit still fails. Check region, auth, permissions and RTDB paths.
7. Replace complete Finance website files or complete Workspace files separately. Workspace includes cache-busted scripts and an updated service-worker cache key. Hard refresh an already-open PWA after upload.

## Loan payment status popup

- Search by loan number only; old-loans listing removed.
- Primary check via callable backend; if backend connectivity fails, the admin UI tries **read-only** RTDB paths for loan, wallet marker, transaction. No balance or loan status change on read-only check.
- `Wallet credit recorded` requires *both* wallet operation marker and matching transaction record.
- `No wallet-credit record` does **not** prove an older off-platform/manual payment was never sent; do not automatically credit all old loans.
- A manual reconciliation action still calls the authenticated Cloud Function, requires an allowlisted admin and an explicit human confirmation. The UI won't silently create money.

## Security (not removed)

Existing broad root `auth != null` read and write rules expose customer balances and bypass admin segregation. Backend checks do not cure those rules. Do not activate live funds with those rules; migrate legacy client writes to protected rules and server operations first. No existing Firebase data, interest rates, or fees are deleted by these ZIPs.
