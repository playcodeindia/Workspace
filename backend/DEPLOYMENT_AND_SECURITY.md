# PlaycodeX Finance ↔ Workspace — Shared backend setup

Both websites already use the same `playcodesetup` Realtime Database. Deploy these Cloud Functions **once** from the `backend/` folder in either ZIP. They are identical; deploying twice is unnecessary. The website ZIP files alone do not perform any live wallet mutation or UPI bank transfer.

## Important before live launch

**Do not enable money movements with your current root-level `.read: "auth != null"`, `.write: "auth != null"` database rules.** Those rules allow every authenticated account to overwrite any wallet balance or transaction, even if the new callable function itself checks admin identity. Server code cannot fix that permission flaw. Account-scoped security rules and migration of legacy Workspace client-side deposits/transfers/orders/admin wallet edits to trusted server operations are required. The included functions are a tested integration scaffold, **not production authorization/security certification**.

**Cloud Functions require the Firebase Blaze pay-as-you-go plan.** Budget alerts are recommended. The real bank/UPI payout step requires a bank/payout provider integration or a real external manual transfer; it does not happen from this website automatically. Do not tell customers their UPI account was credited without verified payout confirmation.

## Deployment steps

1. Export a full Realtime Database backup and current security rules first.
2. In Firebase Authentication, link administrators and customers to their Google-authenticated UID (`users/<10-digit-account>/googleUid`).
3. In Firebase Console > Realtime Database **Data** tab, create `adminAuthUids/<trusted Firebase Auth UID>` with Boolean `true` **only via trusted console/admin tooling**, never through browser JavaScript. Protect this path in revised rules; with root `.write: auth != null` it can be changed by anyone signed in.
4. Secure the database before allowing balance-changing functions: remove broad root authenticated reads/writes, restrict `users/<account>/balance` / `users/<account>/financeWalletOps`, `loans`, `transactions`, `upiPayoutRequests`, `adminAuthUids`, and notifications. Ordinary Workspace flows that write directly to those nodes must be migrated to backend functions. Publish and test rules in the Firebase Emulator Suite before production.
5. Install Node 22 and Firebase CLI (e.g. `npm install -g firebase-tools`). In the `backend/` folder run:

   ```sh
   firebase login
   firebase use --add
   cd functions
   npm install
   npm test
   cd ..
   firebase deploy --only functions:finance-wallet
   ```

   Select the **existing** `playcodesetup` project when prompted. Backend region is `asia-south1`; both websites call functions there.
6. Deploy the websites separately: Finance ZIP `index.html` + `assets/` to Finance hosting; Workspace ZIP site files (including `finance-wallet-workspace.js`, `finance-bridge.css`, `sw.js`) to normal PlaycodeX hosting.
7. Using Firebase Emulator Suite with representative accounts, test one-time loan approval, historical loan checks, insufficient balance, payout retries, bank paid marking, refund, and admin permission denial. Also regression-test old wallet, transfers, orders, notifications, loan rates and processing-fee settings. Do not test with real customer funds first.

## Database schema — added fields, no reset

- Existing loan: `loans/LN...` retains `amount`, `tenure`, `emi`, `interestRate`, `processingFee`, etc. Approval adds `walletCreditStatus`, `walletCreditTransactionId`, `walletCreditedAt`.
- Existing user: `users/<account>/balance` is credited via **server-side RTDB transaction**, with immutable-intent operation markers under `users/<account>/financeWalletOps/loan_<loanId>`.
- Detailed transactions: `transactions/TXLOAN_<loanId>` (`type: loan_credit`, amount, tenure, rate, fee, EMI).
- Wallet payout: `upiPayoutRequests/UPI...` (`status: Pending|Processing|Paid|Failed`, UPI ID, amount, external UTR when confirmed), `transactions/TXUPI_...`, `users/<account>/financeWalletOps/payout_...`.
- Refund: `transactions/TXUPIREFUND_...` (`type: upi_refund`), marker `financeWalletOps/refund_...`.
- Notifications: `userNotifications/<account>/NTF...` (existing PlaycodeX schema).

## How transactions work

- Finance Admin Approve: callable `financeApproveAndCredit` checks admin UID allowlist, uses a loan-processing lock, credits wallet once, writes transaction, marks Approved, notifies customer. Approval failure is shown to admin; no false success.
- Workspace Activity: loan credit shows account, contract ID, amount, tenure, estimated EMI, rate, fee and date.
- Workspace Send money to my UPI ID: customer enters VPA + amount. Callable `financeRequestUpiPayout` checks linked Google UID, available funds and idempotency; reserves/debits wallet, creates **Pending** payout and transaction. *24 hours is only a processing target*, not a settlement guarantee.
- Workspace Admin UPI requests: admin can **record** a bank/UPI payment after independently verifying a genuine external UTR. The website does not originate the transfer. Alternatively Fail & refund safely reverses wallet debit.
- Workspace Admin Loan Payment Not Received: checks new wallet markers + transaction ID; if no verified credit is found, it does **not** prove earlier offline/manual payments were absent. For old Approved/Completed/Settled loans admin can explicitly reconcile one at a time. This is intentionally not a blind bulk payout.

## Constraints

- `financeWalletOps` is stored on existing `users/<account>` to make wallet balance + idempotency marker atomic together. Do not wipe/migrate this field. Existing client-side wallet writers need to be migrated so the server ledger cannot be bypassed.
- A transaction may credit the wallet before the transaction-history record is repaired if an unusual crash occurs between writes; retrying the same operation uses its marker and completes the ledger without a double credit.
- The back end requires linked Google authentication. Legacy PIN-only accounts need account linking before new payouts.
- Function payloads are authenticated, but App Check should also be configured and enforced **after** rollout/testing. Restricted Database Rules remain essential.
- UPI payout status is administrative evidence only unless wired to a trusted provider's verified webhook or bank reconciliation API.
- No Firebase project, account balance, processing fee or interest rate was changed by generating the ZIPs.
