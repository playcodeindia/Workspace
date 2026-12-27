# PlaycodeX Finance + Workspace — RTDB-only v5.0

Both static websites use **the same existing Firebase Realtime Database** (`playcodesetup-default-rtdb`).
There are **no Firebase Cloud Functions, function deployments, new servers, or payment gateways** in these packages.

## Upload to GitHub Pages

1. Back up the existing GitHub repositories and export the Firebase Realtime Database JSON.
2. **Finance ZIP:** upload `index.html` and the entire `assets/` directory to the existing Finance site. Do not rename the asset files.
3. **Workspace ZIP:** upload the contents of that ZIP to the existing Workspace site, including `finance-rtdb.js`, `finance-wallet-workspace.js`, and updated `sw.js`.
4. Use a hard refresh / close and reopen the PWA once to replace the older service-worker cache.
5. No Firebase Functions deployment step is necessary.

## Tested data paths — unchanged

- `users/{accountNo}/balance`: existing in-app wallet balance.
- `users/{accountNo}/financeWalletOps/{opId}`: idempotency marker.
- `loans/{loanId}`: existing loan and processing status.
- `transactions/TXLOAN_{loanId}`: loan amount + interest + tenure + EMI + fee history.
- `userNotifications/{accountNo}/...`: account notifications.
- `upiPayoutRequests/{requestId}`: payout requests, external reference, and status.
- `adminSettings/interestMatrix` and `adminSettings/processingFee`: untouched.

## Flow / deliberate limitations

- Finance admin approving a **Pending** loan records a one-time in-app wallet credit. A repeated click won't add the amount a second time when the operation marker exists.
- Workspace displays a matching wallet marker + transaction when checking by loan ID.
- An older **Approved** loan can be manually reviewed and credited only after checking the historical bank/wallet records. Older transactions could be outside this ledger; absence of a marker is not proof funds were never paid.
- Customer UPI requests reserve funds from the in-app wallet and show **Pending**. Real bank/UPI payouts **do not happen automatically**. Admin must pay via an external provider/bank and then record the verified UTR. A failed request can be refunded once.
- Every money update is a Realtime Database client-side transaction, not a trusted payment settlement. A multi-location history write follows a balance transaction. If history write fails, retrying the same operation should repair its history using the marker; never manually add duplicate funds.

## Important security limitation

Your previously shown Firebase rules:

```json
{"rules":{".read":"auth != null",".write":"auth != null"}}
```

**are unsafe for a production wallet/loan system**. Every authenticated Firebase user can read and edit everyone else's wallets, loan statuses, interest settings, and payment requests. The bridge verifies roles in the browser and uses transactions to avoid accidental duplicate operations, **but this is not a server-enforced authorization boundary** under those rules. There is no secure production wallet using only client-side checks with those root rules.

For meaningful security without Cloud Functions, replace broad root permissions with path-specific Realtime Database rules that restrict:

- admins by a console-managed `adminAuthUids/{firebaseAuthUid}: true` allowlist, and by signed-in Firebase Auth UID;
- customers to their own accounts (`users/{accountNo}/googleUid` matching Firebase `auth.uid`);
- wallet balance/operation-marker writes to admin-operated workflows, with narrowly designed customer payout rules and invariant validations;
- loan approval, fee/rate settings, financial transactions, and notification writes;
- read access to other customers' private data.

**Do not paste a generic ruleset over the shared database without testing Normal PlaycodeX's existing functions** (agent codes, orders, cashback, peer-to-peer transfers, deposits, user settings), because its existing code directly writes many legacy paths. A proper rules migration requires auditing those paths and migrating unsafe deposit/wallet operations. Client-only Firebase cannot independently validate an actual external bank/UPI payment.

The bridge accepts existing `role: 'admin'` + matching `googleUid` in the `users` node for backwards compatibility and also accepts a console-configured `adminAuthUids` allowlist. **Under your old permissive rules even those DB role fields can be forged**, so don't treat that as sufficient security.

## If you get a Firebase error

- `PERMISSION_DENIED`: the current database security rules disallow the operation or the Google account isn't linked correctly.
- `Admin access denied`: check that your existing admin account has `role: admin` and `googleUid` matches the logged-in Firebase UID; `adminAuthUids` can be used instead.
- `Customer account not found`: the loan's `accNo` must match an existing `users/{accountNo}` entry.
- `wallet marker exists but transaction entry missing`: retry that operation with the same loan/request ID to repair the missing ledger write. **Do not create a second credit.**
- No changes to existing loan interest rates or processing fees were made in the package.

## Tests

Node-only mock Firebase transaction tests exercise: approval; duplicate-credit prevention; old-loan reconciliation; rejection; loan lookup; linked account ownership; wallet payout reservation; duplicate payout prevention; failed payout refund; and external-UTR recording. These are code-level tests, **not a live Firebase/bank test**.
