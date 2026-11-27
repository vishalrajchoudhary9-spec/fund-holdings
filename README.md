# Fund Holdings Compare

Android app that lists Indian mutual funds, shows every stock each one holds with its weight,
compares up to four funds, and picks up new filings automatically.

## What is in the folder

| Path | What it is |
|---|---|
| `www/` | The app (HTML, CSS, JavaScript) and a data snapshot in `www/data/` |
| `pipeline/build.py` | Downloads the latest disclosures, cleans them, writes `www/data/` |
| `.github/workflows/refresh-data.yml` | Daily job that updates and publishes the data |
| `.github/workflows/android-build.yml` | Builds the test APK and the Play Store bundle |
| `android/` | Android project (Capacitor 8, targets API 36) |
| `store/` | Icon, feature graphic, screenshots, listing text |

## 1. Put it on GitHub (turns on auto-update)

1. Create a **public** repository on GitHub, for example `fund-holdings`.
2. Upload this whole folder with GitHub Desktop (or `git push`). Make sure the hidden `.github` folder goes too. The branch must be `main`.
3. Repository **Settings → Pages → Source: GitHub Actions**.
4. **Actions → Refresh holdings and publish → Run workflow**.
5. Open `https://vishalrajchoudhary9-spec.github.io/fund-holdings/`. This is the app as a website.

If the first automatic run (triggered by the upload) failed, that is because Pages was not on yet. Step 4 fixes it.

## 2. Try it on your phone

The app builds by itself after each upload (about several minutes). On your Android phone, open
`https://github.com/vishalrajchoudhary9-spec/fund-holdings/releases/tag/test-app`, tap the `.apk` file and install it.

## 3. Before you publish (decide these first)

- **App ID** is `com.vishal.fundholdings`. It can never change after publishing. To change it,
  edit `capacitor.config.json`, `android/app/build.gradle` (`namespace`, `applicationId`),
  `android/app/src/main/res/values/strings.xml`, and move `MainActivity.java` to the matching folder and package.
- **Data permission.** The data comes from a third party (see `THIRD_PARTY.md`). Its code is MIT
  licensed; the data files carry no separate licence. Ask the maintainer before shipping a public app.
- **Privacy policy.** Fill in your name, email and date in `www/privacy.html`. Its address will be
  `https://vishalrajchoudhary9-spec.github.io/fund-holdings/privacy.html`.

## 4. Signed bundle

Create an upload key once (needs Java installed). Keep the file and passwords safe and never commit them.

    keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000

Convert it to text. Windows PowerShell:

    [Convert]::ToBase64String([IO.File]::ReadAllBytes("upload.jks")) | Set-Clipboard

Mac or Linux: `base64 < upload.jks`

Add repository **secrets**: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` (`upload`), `KEY_PASSWORD`.
Run **Build Android app** again and download `play-store-bundle` (`.aab`).

## 5. Play Console

1. Register a developer account (one-time fee) and complete identity verification.
2. Create the app and upload the `.aab`. Use the text in `store/listing.md` and the images in `store/`.
3. Fill in the privacy policy address, Data safety (the app itself collects nothing), content rating,
   target audience and the **Financial features declaration** (every app must submit it).
4. Personal accounts created after 13 November 2023 need a **closed test with at least 12 testers
   opted in for 14 days in a row** before applying for production access.

References: [testing requirement](https://support.google.com/googleplay/android-developer/answer/14151465) ·
[target API level](https://support.google.com/googleplay/android-developer/answer/11926878) ·
[financial features declaration](https://support.google.com/googleplay/android-developer/answer/13849271)

## How auto-update works

1. Fund houses publish portfolios after each month ends (within 10 days) and debt portfolios each fortnight (within 5 days).
2. The source project parses those files. For October 2026 month-end, most arrived on 14 November, with more up to 17 November.
3. Your daily job rebuilds the data. It refuses to publish if fewer than 1,500 funds have holdings or
   the count falls by more than 5%, and it fails (GitHub emails you) if data is over 50 days old.
4. The app checks on opening, on returning to it, and every 6 hours while open. It keeps the last good copy for offline use.

App users get new holdings without a Play Store update. There are no push notifications.

## Limits

- Depends on one volunteer-run source. If it stops, the app keeps showing the last data. Replacing it means
  changing `checkout()` and `load_portfolio()` in `pipeline/build.py`.
- A few filings have weights that do not add up to 100%. The app shows a warning on those funds.
- Share changes can reflect splits, bonuses or demergers. Large price jumps are flagged, not adjusted.
- Information only, not investment advice.

## Run on a computer

    python pipeline/build.py
    python -m http.server 8080 -d www
