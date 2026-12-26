# PlaycodeX FamApp Gateway v4 — Local Test Results

## Changes compared with uploaded beta
- Corrected exact-decimal amount handling, including values such as ₹99.99.
- Corrected multiline FamApp HTML receipt parsing (amount after a line break).
- Gmail address / App Password / Firebase service account read exclusively from GitHub Actions secrets, never committed to public JavaScript.
- Atomic UTR + transaction-ID reservations, cross-order duplication rejection, conservative payer/amount/timestamp matching.
- Wallet credit is idempotent by order ID, with reconciliation of partial history writes.
- Frontend payer UPI input replaces awkward browser prompt; a support UTR is saved but cannot itself verify a payment.
- Premium mobile-first checkout with progress stages, exact-amount QR, UPI redirect, FamApp-attributed unofficial branding, and animated green check on credit.
- GitHub Actions job runs unit tests before every Gmail check, cron offset to reduce top-of-hour congestion, npm cache.
- Bumped service worker cache version and checkout cache-busting query.
- Original project app.js, styles.css, transactions and cashback logic are not modified. No data migrations/reset are included.

## Tests completed in this environment
- JavaScript syntax checks: passed.
- 12 Node.js unit and simulated browser checkout tests: passed.
- ZIP/HTML presence and duplicate HTML ID checks: passed.

## Not live-tested here
- Actual Gmail IMAP sign-in, FamApp sender header for each receipt variant, Firebase Admin credential, production RTDB security rules, and GitHub Actions runtime.
- npm dependencies could not be fetched locally because registry DNS was inaccessible. A GitHub Actions runner normally downloads them in its own environment.
- The user's original root RTDB `.write: auth != null` rule allows any authenticated user to alter wallet data or delete gateway records. Child rules alone cannot fix it. Do not use this database configuration as a real-money production gateway.
- Even genuine FamApp email evidence is not independently verified against banking settlement, and a payer UPI ID typed by a customer does not prove ownership.
