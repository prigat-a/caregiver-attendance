# Caregiver Attendance & Payroll

An offline Android app (Hebrew, RTL) for families who employ a live-in caregiver: track attendance day by day, calculate the monthly salary and employer costs, keep vacation and sick-day balances, and export payslips and attendance reports.

Built for my own family's use: a small, real-world app that replaced a hand-maintained Excel sheet.

<p align="center">
  <img src="docs/screenshots/calendar.jpg" width="260" alt="Attendance calendar">
  <img src="docs/screenshots/salary.jpg" width="260" alt="Monthly salary calculation">
  <img src="docs/screenshots/year.jpg" width="260" alt="Year overview">
</p>

<sub>Screenshots use made-up demo data.</sub>

## Features

- **Attendance calendar**: monthly and weekly views, quick-mark brushes (worked Shabbat, worked holiday, vacation, sick, unpaid leave), half days, notes, and date ranges that skip Shabbat and holidays.
- **Payroll**:
  - Base salary plus Shabbat and holiday pay, with rates that change over time.
  - National Insurance, health insurance, pension and severance.
  - Recuperation pay (havraa), bonuses, advances and unpaid-leave deductions.
- **Leave balances**: vacation accrues monthly (kept to two decimals) and sick days accrue with a cap; a running ledger is shown for every month.
- **Holidays**: either the worker's own chosen holidays with a yearly quota, or Jewish holidays computed offline from the Hebrew calendar (`Intl`).
- **Year view**: colour-coded mini calendars, yearly totals and a month-by-month table.
- **Import**: CSV and XLSX import to backfill history.
  - Accepts both daily rows and monthly totals.
  - Detects date formats, including Excel serial dates, d/m/y and Hebrew month names.
  - Handles formula cells that phones save as formatted text.
  - Takes vacation balances straight from the source sheet.
- **Exports**: payslip and attendance report, together or separately, as PDF, Excel or CSV. The payslip is available in Hebrew or English.
- **Backups**: weekly automatic backup to the device (JSON and/or CSV) and sharing via the Android share sheet.
- **Private by design**:
  - No network permission.
  - No accounts or analytics.
  - All data stays on the device.

## Tech

- Plain HTML, CSS and JavaScript: no framework and no bundler.
- [Capacitor](https://capacitorjs.com/) 9 wraps the web app as a native Android app.
- [SheetJS](https://sheetjs.com/) reads and writes XLSX files.
- A small custom Capacitor plugin in Java, [`HtmlPrintPlugin`](android/app/src/main/java/com/home/caregiver/HtmlPrintPlugin.java), renders HTML in an off-screen WebView and opens Android's print dialog, where "Save as PDF" is available. Android's WebView ignores `window.print()`.
- PWA manifest and service worker, so the same code also runs in a browser.

```
www/            the app (index.html, app.js, styles.css, SheetJS in lib/)
android/        Capacitor Android project + HtmlPrint plugin
build-apk.sh    sync web files and build a signed release APK into dist/
```

## Run it

In a browser:

```bash
python3 -m http.server 8080 -d www
```

As an Android APK. This needs JDK 21 and the Android SDK; set `JAVA_HOME` and `ANDROID_HOME` if they are not in the default Homebrew paths.

```bash
npm install
./build-apk.sh
```

Release signing reads `signing/keystore.properties`, which is not in the repo. Create your own keystore, and point `storeFile`, `storePassword`, `keyAlias` and `keyPassword` at it. Without it, the script still builds, but the APK it produces is unsigned.

## Notes

- Salary amounts (monthly base, Shabbat/holiday rates, health insurance, havraa) start empty and are entered in Settings or imported. The percentages and accrual rates are pre-filled with common values for a live-in caregiver in Israel, and can be changed.
- This is a personal tool, not legal or payroll advice. Check the numbers against official guidance.
- The UI is in Hebrew.

## License

[MIT](LICENSE). The bundled [SheetJS](https://sheetjs.com/) library (`www/lib/xlsx.full.min.js`) is under the Apache 2.0 license.
