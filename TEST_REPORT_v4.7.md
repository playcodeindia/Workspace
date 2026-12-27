# Integration test notes — PlaycodeX Finance + Workspace v4.7

## Automated checks performed locally

- Syntax validation: all modified JavaScript passes `node --check`.
- Backend functions mocked with an in-memory RTDB: 4 automated tests passed covering:
  1. Pending loan approval creates one credit, detailed transaction and preserves saved EMI/rate/processing fee.
  2. Repeated approval does not double-credit.
  3. Customer UPI request reserves funds once, repeated request is idempotent; admin marks paid with externally verified UTR.
  4. Failed payout refunds exactly once; overspending and unauthorized admin/customer attempts are rejected; old approved loan can be reconciled.
- Browser static smoke tests with mocked Firebase: Workspace 390px and 1440px render, UPI payout modal and admin lookup/payout modals open; no JS page errors and no horizontal document overflow. Finance page script initializes with mock Firebase.

## Not performed

- No live Firebase Functions deployment, live security-rules integration, actual provider payout, bank settlement, or real-money testing.
- No real-user database changed or reset.
- External assets may require network access when used on GitHub Pages.

## Deployment blockers

- Current root-level `.read/.write: auth != null` rules are insecure and must be redesigned.
- Existing Workspace wallet-writing operations must be migrated to server-side authorization before production use.
- Finance customers/admins need linked Google UIDs and an allowlisted admin.
- Real UPI payouts require externally processed bank transfers or a verified payout API/webhook.
