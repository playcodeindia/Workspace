# Pehle ye 5 kaam karo (Hinglish)

1. **ZIP extract karo.** `gateway-config.js` mein `REPLACE_WITH_YOUR_UPI_ID` ko apni asli receiving FamApp UPI ID se replace karo.
2. **Saari ZIP files GitHub repo par upload karo.** `.github/workflows/famapp-check.yml` aur `github-worker/` folder bhi upload hone chahiye.
3. **GitHub repo > Settings > Secrets and variables > Actions > New repository secret** par 4 secrets add karo: `GMAIL_USER` (email jahan receipt aati hai), `GMAIL_APP_PASSWORD` (naya 16-character App Password), `FAMAPP_SENDER` (`no-reply@famapp.in`, agar original receipt mein yahi hai), aur `FIREBASE_SERVICE_ACCOUNT_JSON` (Firebase console se downloaded Admin JSON ka poora content). **Actual password/J​SON GitHub files mein mat daalna.**
4. **Firebase Realtime Database > Rules** mein apne rules ka backup lo. `FIREBASE_RULES_COMPATIBLE.json` tumhare diye hue original root rules ke saath merged example hai, lekin root permission unsafe hai — real-money payments se pehle poore app ke rules secure karna zaroori hai.
5. **GitHub > Actions > FamApp email check (unofficial) > Run workflow** karo. Pehle tests chalenge, phir Gmail email checker. GitHub Pages website par QR open karoge toh payment order banta hai; receipt match hone par automatic wallet credit karne ka code chalega.

**Payment time:** Aam taur par ~5–15 minutes, lekin guaranteed nahi, kabhi zyada bhi. **Render ya paid VPS nahi chahiye.**

---

# PlaycodeX FamApp Email Checkout — GitHub Pages + GitHub Actions

## 0. Important reality check

This code does **not** need Render or a permanent Node.js server. The GitHub Actions runner executes the Gmail email-checking job periodically. GitHub Pages serves the UI. Firebase stores payment orders and wallet updates. GitHub Actions' free allowance and Firebase quotas are not unlimited.

**It is an unofficial email-match integration, NOT a verified FamApp/bank payment API.** The payer must provide the real UPI ID used to pay. An actual incoming receipt must match amount, payer UPI, timestamp, authenticated sender, 12-digit UTR and FamApp transaction ID. Ambiguous checkouts stay pending. There can still be misattribution if a malicious customer claims another person's paying UPI ID. Never use production customer money until the Firebase rules are secured and end-to-end tested.

The checkout success animation triggers only when the Firebase order is marked `PAID` after the worker records the wallet credit; the browser's "I have paid" button never marks PAID.

## 1. Configure public receiving UPI ID (one field)

Open `gateway-config.js` and replace `REPLACE_WITH_YOUR_UPI_ID` with your actual FamApp receiving UPI ID, for example `yourname@upi`. Change the display name if desired. Don't edit `app.js`, wallet data, interest rates or Firebase settings.

These receiving details are public on a UPI checkout. **Never put Gmail App Password or Firebase private key into `gateway-config.js` or any web page.**

## 2. Put ALL files on your existing GitHub Pages repository

Upload the whole ZIP *contents* to the root of the repository, preserving `.github/workflows/famapp-check.yml` and `github-worker/`. Upload using Git or GitHub's UI. Confirm the workflow file appears in the repository. GitHub Pages must serve the `index.html` in this folder.

## 3. Add the 4 mandatory GitHub Actions Secrets

Your repository -> `Settings` -> `Secrets and variables` -> `Actions` -> `New repository secret`. Create these exact names:

| Secret name | Value |
| --- | --- |
| `GMAIL_USER` | Gmail address receiving FamApp credit receipts |
| `GMAIL_APP_PASSWORD` | Fresh 16-character Google **App Password** for that Gmail (not your normal password) |
| `FAMAPP_SENDER` | Actual sender from the original genuine receipt, typically `no-reply@famapp.in` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Entire Firebase Admin service account JSON contents for `playcodesetup` |

Optional: `FIREBASE_DATABASE_URL` = the **exact** RTDB URL from the Firebase console. Required only if your RTDB URL differs from `https://playcodesetup-default-rtdb.firebaseio.com`.

These names ARE USED in `.github/workflows/famapp-check.yml` and `github-worker/worker.js` via `process.env.*` — nothing needs to be hardcoded into the website. Do not publish, upload, screenshot or share the values. The old revoked App Password cannot be reused.

## 4. Firebase rules / existing user database

The original rules you showed were:

```json
{"rules":{".read":"auth != null",".write":"auth != null"}}
```

`FIREBASE_RULES_COMPATIBLE.json` is an optional merge based on those exact rules; it adds order validation but **does NOT secure the database**. Parent `.write` permissions override restrictive child `.write` rules, and validations cannot stop deletion. Your database currently allows any signed-in user to modify balances, and therefore cannot be considered trustworthy for money. Before real-money use, fix the entire application's permissions; this may require changing other PlaycodeX client write flows and should be tested separately. Do not overwrite unrelated rules or database values without a backup.

## 5. Run the email check

Go to `GitHub` -> your repository -> `Actions` -> `FamApp email check (unofficial)` -> `Run workflow`. Logs show whether secrets are missing and whether emails were scanned/matched. Scheduled execution occurs approximately every 5 minutes, usually 5–15 minutes to complete a payment but delayed/skipped runs are possible.

The action runs `npm run test` first, then `npm run check` (the actual email worker). Keep Actions enabled and the workflow on your default branch.

## 6. Test before customers use it

- Use a **separate test wallet** in your existing `playcodesetup` project. Make a Firebase database backup first. The worker intentionally checks that the service account is for `playcodesetup`.
- Open Deposit -> UPI, enter the paying UPI ID, click `Generate payment QR`; check the QR / UPI deep link shows the correct merchant, exact amount and currency.
- Check the Firebase record `famappGithubGateway/orders/<orderId>` is `PENDING`. It must not change to `PAID` when clicking "I have paid" or when saving UTR for support.
- Test with a genuine **authorized small test payment** once rules are secure; run Actions manually and examine logs and the wallet, usedReceipts, transaction history. Repeat the workflow to check balance is **not credited twice**.
- If the email arrives but matching does not work, check sender domain authentication, receipt text, payer UPI, order timestamp, receipt date, amount, transaction ID and UTR; never bypass these checks by marking receipts paid manually.

## Verification delay

GitHub Actions scheduled checks are **not real time**; minimum schedule interval is 5 minutes, and jobs may start late or be skipped. The displayed 5–15 minute estimate is not guaranteed.

## Contents

- `index.html` + `gateway-checkout.css` + `gateway-checkout.js`: premium modal, animations, QR and status.
- `gateway-config.js`: PUBLIC merchant UPI settings only.
- `.github/workflows/famapp-check.yml`: GitHub Actions job.
- `github-worker/worker.js`: IMAP, authenticated FamApp receipt matching, idempotent Firebase wallet update.
- `github-worker/reconcile.js`: conservative parser and duplicate/ambiguity protection.
- `github-worker/tests/`: unit tests run before the worker executes.
- `assets/checkout-brand.png`: branded "Powered by FamApp" image, explicitly labeled unofficial.

Do not remove the original project files; no existing wallet balances, interest rates or user records are reset by this code.
