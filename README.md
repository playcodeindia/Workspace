# PlaycodeX — FamApp HTML email receipt / exact-amount UPI QR + App + Gmail auto-credit (v3)

This build keeps the previous PlaycodeX UI and Add Balance QR/UPI-app checkout, using **conditional automatic wallet credit** only for incoming FamApp receipt emails that provide both a distinct FamApp Transaction ID and a 12-digit UTR. It is **unofficial**, is not a licensed FamApp gateway, and does not independently verify settlement via a payment provider/bank API. Real-money use requires additional production security review.

## Windows setup

1. Extract ZIP to a new folder; don't delete the old website, Firebase data or payment records.
2. In your **own** Firebase project `playcodesetup`, download a Firebase Admin Service Account private key JSON, store it **outside** the website directory.
3. Open a genuine FamApp *received-payment* email in Gmail → Show original. Determine its exact sender and ensure **DMARC: PASS** in Google's authentication results. Gmail notifications for such payments must be enabled and land in Inbox.
4. Prepare a **Gmail App Password** (not account password; never use FamApp PIN).
5. Run **`gatewaysetup.bat`**; provide receiving UPI ID, merchant name, Gmail user, exact sender, App Password, private Firebase JSON path, and the auto-credit limit. Config is saved to `.env` (private). The BAT installs dependencies and starts the local Node server.
6. Check `http://127.0.0.1:3000/health`. **Do not accept payments unless `emailAutoCreditReady` is `true`.** It becomes true only after a successful Gmail IMAP poll.
7. Sign in with the **Google account already linked to the PlaycodeX account**, then Add Balance → UPI QR or UPI App.

## Automatic match conditions

- User must have a valid Firebase Auth ID token linked to their PlaycodeX `users/{accNo}/googleUid`; server rejects unauthenticated top-ups.
- The customer chooses the exact amount (for example ₹100.00); the QR, UPI app intent and wallet credit use **exactly that amount, without added paise or fee**. A second same-amount checkout cannot open while a first remains pending. A new one is allowed after the first is credited; overlapping records are held for reconciliation.
- Email received from the explicitly allowlisted sender in Gmail Inbox, with Gmail `Authentication-Results: mx.google.com` and **DMARC=PASS** aligned to that sender domain.
- Receipt format from screenshot: subject `You received ₹1.0 in your FamX account`, body `You have successfully received`, received amount, `Transaction ID`, `Date` in IST, `Updated Balance` and 12-digit `UTR`. `Updated Balance` is ignored when calculating received amount. Requires both email FamApp ID and UTR, each unique and never credited twice; validates IST receipt time and single eligible checkout. An order ID in email, if present, must match.
- Server performs atomic Firebase Realtime Database balance increment and an idempotency marker under `users/{accNo}/gatewayTopUps/{orderId}`. Restarts retry previously matched, interrupted credits without double increment.
- If matching is impossible, **no automatic wallet credit occurs**. This is deliberately fail-closed. Customer-entered UTR is support information only and never causes credit.

## Important limitations

**This cannot be guaranteed fraud-proof or payment-provider-verified.** Gmail is a *secondary confirmation signal*. Sender/domain authentication plus recent, ID-tagged receipt reduces some common fraud, but there is still misattribution and delayed/reversed-payment risk. Test with permitted, low-value transactions before considering wider use. Some genuine FamApp emails may not pass matching; delayed email or identical open payment amounts may cause a hold requiring separate reconciliation. Email receipt details are not official FamApp/bank API verification.

The **existing website's other client-side Firebase balance write paths** were not changed. Those paths and Firebase Database security rules may permit unauthorized balance changes independently of this checkout. A full rules/authentication and other monetary-flow migration is needed before treating the overall site as production-safe.

The Batch installer starts a **local** website and email poller only. To serve customers over the Internet, deploy the Node server on a protected, always-on HTTPS host with persistent storage and strict origin configuration; edit frontend `gateway-config.js` to the public HTTPS gateway URL (and backend `.env` `CORS_ORIGINS`). Running a batch file on your computer does not publish a public payment gateway. Run only one server process per JSON data file; use a transactional database if scaling.

Secrets in `.env` and Firebase service account must never be placed on GitHub, in static hosting, or shared. Payment records persist under `gateway-data/payments.json`. `reviewpayments.bat` is now a **read-only payment monitor** and does not manually credit wallets.

See `SETUP_HINDI.txt`. For tests use `testgateway.bat` (logic/syntax only; no live transaction).

## v3: FamApp receipt + success animation

After a successful **server-side** Firebase credit the customer receives an animated check, "Payment Successful", credited amount, and the **FamApp Transaction ID and UTR read from the email**. No success splash is shown merely because a customer clicked a payment app or entered a UTR. The generated logo is marked "Unofficial integration". QR and UPI deep links remain unchanged except exact amount. Existing unrelated website files and Firebase data are not intentionally migrated or deleted.

This build was tested against screenshot-like, synthetic FamApp HTML-email text; it has **not** been tested against a live IMAP message or completed real payment. The mail MIME body is decoded with `mailparser` in the Node backend. The HTML look is not proof of a specific raw MIME encoding; if the message has a different encoding/layout, matching fails closed.

**Important:** without an official verified transaction API or an authenticated payer identity in the email, **same-amount auto-credit cannot be guaranteed to belong to the correct customer**, even if the UTR/Transaction ID is unique. Do not treat this as a production-safe regulated payment gateway without stronger provider verification and Firebase rules audit.
