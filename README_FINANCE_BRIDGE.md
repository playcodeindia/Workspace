# PlaycodeX Workspace v4.7 — Finance Wallet Integration

- The original Workspace UI, code orders, customer profile and notification structure are retained.
- **New service:** Send money to my UPI ID. Customer enters a valid UPI ID and amount. Callable backend reserves/debits wallet exactly once and creates a pending admin request. **No actual external bank transfer is sent by the website.** The 24-hour processing window is a target, not a guarantee.
- **Activity / Transaction History:** Loan credits show detailed loan ID, amount, tenure, EMI, annual rate and processing fee; UPI payouts show Pending/Paid/Failed status; refunds are positive credit entries.
- **Admin:** UPI Payment Requests panel with manual verified-bank-reference Paid marking, or Fail & Refund. Never mark paid before bank confirms payment.
- **Admin:** Loan Payment Not Received lookup by loan ID; shows whether *new PlaycodeX wallet-credit ledger* contains the transaction, with ID when present. Older approved loans can be reviewed and credited individually by an allowlisted admin. The app does not assert an old external payment was not made just because its new ledger is empty.
- Notifications use existing `userNotifications/<account>/<id>` shape.
- Saved wallet records, interest rates, processing fees and users are not reset by these files.

**Required:** The shared functions under `backend/` must be deployed once and Firebase Database Rules secured before handling real funds. Follow `backend/DEPLOYMENT_AND_SECURITY.md`. Existing `auth != null` root-level read/write rules make a real-money launch unsafe.
