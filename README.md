# SplitTripAR — Expense Manager

A simple Next.js app for splitting trip expenses.

- **Sign up / sign in** (email + password). After sign-up you're logged in immediately.
- Forgot password is **disabled for now** (the code is kept, commented out, in `components/AuthForms.js`).
- The signed-in **owner creates trips** and **share links** — each link is **Readonly** (view only, the default) or **Editable** (can also add people and add/edit expenses). No sign-in needed to use a link.
- The owner can change a link's permission or **revoke** it any time; revoked links stop working for good.
- **Families:** people can be grouped into families (e.g. Sharma ×2, Iyer ×3). Expenses are still split per head (everyone counts as 1), but balances and settle-up are shown **by family**; someone without a family is a family of 1, shown by their own name. The family field is a select-or-create picker: typing "Anshu" offers the existing "Anshu family", look-alike names and typos ("Ansu") must be picked from the list or explicitly created as a new family, and names match ignoring case, spaces and a trailing "family" ("Anshu" = "Anshu family"). After updating, re-run `supabase/schema.sql` so the database groups families the same way.
- **Inside a family:** for people in one family who keep their money separate (e.g. two brothers). Under each family, Balances shows every member with what they paid, their share and what they get or owe *inside* the family. That's their own net once the family's dues with other families are shared out (money the family gets goes to the members who are owed, and what it owes is paid by the members who owe, in proportion). Settle up lists *Inside <family>* payments (with Pay and Mark as paid) once two members have recorded a payment or money given between them. That family then also has to be square inside before the trip counts as settled and locks. Other families (e.g. a parent paying for kids) are unaffected; their in-family payments sit under a collapsed, optional *Inside families* section. A family-to-family payment is recorded between the member who owes the most and the member owed the most (or the one with a UPI ID). Re-run `supabase/schema.sql` after updating.
- **My people:** each signed-in user has one private list of people for all their trips (sidebar → *My people*). In a trip's People tab, **Add from My people** lets the owner tick people (or a whole family) and add them in one go, with their family and UPI ID; people already on the trip are shown but can't be ticked, and one Undo removes the whole batch. Anyone the owner adds to their own trips is saved to My people automatically (a newer family or UPI ID replaces the saved one; an imported trip only fills in missing details), and people from existing trips are copied in once when `schema.sql` is re-run. People added through share links aren't saved. Up to 500 people; share links never see this list. Editing or removing someone in My people doesn't change any trip.
- Expenses can be split **equally** (among selected people), by **shares** (e.g. 2 for a couple, 1 for a single), by **percentage**, or by **exact amounts**. Shares and percentages are turned into exact amounts (leftover paise go to the largest remainders) and kept so the expense can be edited the same way.
- **Faster entry:** the Add expense form opens with the cursor in **Amount** (shown first), *Paid by* starts as the last payer used on that trip (remembered on this device), and **Save & add another** saves and keeps the form open with the same payer, date, currency and split, clearing description, amount, category and notes. The active split method is explained under its buttons, and *Equally* previews the amount each person pays.
- **Default split per trip** (Settings → Default split for new expenses): equally, by shares, or by percentages per person. New expenses start with it (also through Editable links), and each expense can still switch to Equally / Shares / % / Amounts. Changes can be undone, are logged in Activity, and are blocked while the trip is locked. The default isn't included in trip exports.
- **Currencies:** each trip has a currency (INR by default, chosen when creating the trip and changeable under trip details until the first expense). Balances, reports and settle-up are always in the trip's currency. An expense can be **paid in another currency**: pick it next to the amount, and the exchange rate for the expense date is filled in from the free [Frankfurter](https://frankfurter.dev) API (European Central Bank rates, about 30 currencies, no key). The rate can always be edited, and has to be typed for currencies Frankfurter doesn't cover or when offline. The original amount, currency and rate are kept and shown on the expense; exact split amounts are typed in the paid currency and converted proportionally. *Pay with UPI* is only offered on INR trips, and a combined report needs trips in the same currency.
- **Notes** (optional, up to 500 characters) on any expense: shown under it in the list, searchable, editable by the owner and Editable links, logged in Activity and included in exported trip files.
- **Receipts & bills:** the paperclip on an expense opens its attachments: up to 5 photos or PDFs per expense (photos are shrunk to about 1600 px before upload; PDFs up to 3 MB; 50 MB per trip). Tap a photo to view it, or open or download any file. Anyone who can see the trip can see them, including share links; the owner and Editable links can add them; only the owner can remove one (with Undo). A locked trip can't change them. Deleting an expense hides its files, and Undo brings them back. They're stored in the database (Supabase Storage can't check share-link tokens) and aren't included in exported trip files or CSVs.
- **Categories** (optional): Food & drinks, Stay, Transport & fuel, Activities, Shopping, Groceries or Other. The trip Overview shows *Spending by category*, the Expenses tab can filter by category, and reports include a category breakdown when any expense has one. Payments never have a category.
- **Dates are dd/mm/yyyy everywhere:** on screen, in date fields (whatever the browser's language), the CSV and the PDF report. Type a date (the slashes are added for you), or tap the calendar icon for the device's picker. Trip files keep yyyy-mm-dd so they import reliably.
- See per person: **paid, share, and net (gets back / owes)** — for all time, **today**, or any date — plus suggested **settle-up** payments.
- Owner can **edit expenses** (amount, description, date, payer, split), rename/delete trips and delete expenses/people.
- **Trip description** (optional, up to 500 characters): set it when creating a trip or under *Settings → Edit details*. It shows under the trip name, on the trip card, on share links and in the trip's PDF report, and is included in exported trip files. Locked trips can't change it.
- **Mark as paid** (owner): each suggested settle-up payment has a **Mark as paid** button. It records the payback (shown as a *Settlement* in the expense list, not counted as spending) and recalculates balances. When the last balance is paid, the trip **locks automatically** (in the same database transaction). Clicked by mistake? Use **Undo** in the toast, or **Unmark** (under *Settle up* → *Marked as paid*, or on the settlement row). Unmarking removes the payment and reopens the trip if it had auto-locked, in one transaction.
- **Money given** (owner and Editable links): for a loan, an advance or cash handed to a friend. In **Add expense**, switch to **Money given** and pick who gave it, who got it, the amount and date, and optionally what it was for and notes. It changes balances (the giver is owed that much more) but isn't counted as spending, a category or a share. It's shown as *A → B · Money given* in the list, can be edited (owner and Editable links) or deleted (owner) with Undo, and is logged in Activity. Money given between people in the same family doesn't change family balances, but it does change what they owe each other inside the family. If it settles everyone, the trip locks automatically, just like Mark as paid (Undo reopens it). It's included in exports, the CSV (type *Money given*) and the PDF report (its own section).
- **Starred and recent trips:** star a trip on My Trips to pin it to the top (works on locked trips too; it's only for you and isn't shown to people with a link). Sort by **Recently opened** to see the trips you opened last on this device. Share links you open are remembered on that device under **Shared trips you opened** (on My Trips, and on the sign-in page for friends without an account), so you can get back to a trip without finding the original message. Remove one with ×; it doesn't affect the trip.
- **Share link privacy:** links look like `/t/#<token>`: the token is in the URL fragment, which browsers never send to servers or put in logs, and pages send no referrer. Older `/t/?token=` links still work; the token is moved out of the address on open. On phones, **Share** opens the share sheet (WhatsApp otherwise).
- **Share summary** (anyone who can see the trip): in *Settle up*, **Share summary** sends a plain-text summary (trip name, dates, total spent, every suggested payment including *Inside <family>* ones, and for rupee trips a UPI pay link when the receiver has a UPI ID) through the share sheet, or WhatsApp on a computer; **Copy** copies it.
- **Share link QR codes:** every share link has a **QR** button that shows the link as a QR code for people nearby to scan, with **Download PNG** (the QR with the trip name, for printing or sending). Scanning gives the same access as the link.
- **Pay with UPI** (anyone who can see the trip): each suggested settle-up payment has a **Pay** button. It shows the receiver's UPI ID and the amount (with copy buttons) and opens a UPI app pre-filled with both: on Android the phone's UPI app picker, on iPhone buttons for Google Pay, PhonePe, Paytm or another UPI app, and on a computer a QR code to scan with any UPI app. The app never handles money and can't see whether the payment went through, so afterwards it asks *Did the payment go through?*; the owner can mark it as paid right there. UPI IDs are optional, per person (a family receives on the member owed the most if they have one, else the first member with one), and visible to anyone who can view the trip, including share links. The owner adds, changes or removes them under **People** (or saves one while paying); Editable links can only add a missing one. UPI IDs aren't included in exported trip files.
- **Mistake-proof clicks:** most actions show an **Undo** button in the toast for 10 seconds (hover to keep it open): add/edit/delete expense, add/remove person, rename, lock/unlock, mark/unmark paid, and create/change/revoke share links (a revoked link can be restored within 5 minutes). The browser **Back** button closes the open dialog instead of leaving the page. Closing an expense form with unsaved changes asks *Discard changes?*. Buttons ignore double-clicks.
- **Recently deleted (trash):** deleting a trip moves it to the trash (with Undo). Its share links stop working while it's there. Restore it from *Recently deleted* on My Trips within 30 days; after that it's deleted permanently. *Delete forever* requires typing the trip's name.
- **Activity** (owner only): a per-trip log of who changed what and when: expenses, payments, people, families, rename, lock/unlock, share links, and changes made through each kind of link.
- **Limits:** a trip can have up to 50 people and 2,000 expenses (payments included), for the owner and links alike. Each share link is rate limited (30 changes a minute and 300 an hour, 120 loads a minute) to stop abuse; hitting it just asks to wait a minute.
- **Lock trip** (owner): once everything is settled, lock the trip to make it read-only for everyone — including the owner and Editable links. Viewing, balances and export keep working. **Unlock** restores each link's own permission.

Built with Next.js (static export), plain CSS, and Supabase (Postgres + Auth).

- **Export trip** (on the trip page) downloads a portable `.json` file. **Import trip** (My Trips) previews it and creates a brand-new trip in your account — nothing existing is changed.
- **Import from Splitwise:** in Splitwise, open the group and choose **Export as spreadsheet**, then pick that `.csv` in **Import trip**. People, expenses, categories and payments come across and the balances match Splitwise. The export only has each person's net amount per expense, so expenses that changed nobody's balance are skipped, and an expense paid by several people becomes one expense per payer (the preview tells you when this happens). A group with several currencies must be converted in Splitwise first.
- **Export → Spreadsheet (CSV)** downloads the trip for Excel or Google Sheets: one row per expense or payment (date as dd/mm/yyyy, description, category, payer, amount, original currency and rate, split type, notes), one column per person showing how that row changes their balance (+ owed to them, − they owe), and a final *Total balance* row. Text that looks like a formula is prefixed with `'` so spreadsheets don't run it. CSV files can't be imported back; use the trip file for that.

## UI

- **Design system** in `app/globals.css`: design tokens (colours, type, spacing, radii, shadows, motion) with light and dark themes. Components share these classes instead of page-specific CSS.
- **Reusable primitives** in `components/ui/`: icons, modal, confirm dialog, toasts, dropdown menu, theme provider, badges, stat cards, empty states and skeletons.
- **App shell** (`components/AppShell.js`): a collapsible sidebar (a drawer on mobile), a top bar with breadcrumbs, theme switcher and account menu. Share-link pages use a minimal public header.
- **Pages:**
  - **My Trips** (home after sign-in): search, a status filter and sorting. There is no app-wide dashboard.
  - **Trip:** tabs for Overview (that trip's analytics), Expenses, People, Sharing, Activity and Settings.
  - **Profile & Settings:** account details, an optional **username** (shown instead of your email) and **mobile number**, theme and sign out. Both are saved in your Supabase account's metadata, so no database change is needed, and they are never exposed through trip links.
- **Reports (PDF):**
  - **Report (PDF)** on a trip downloads that trip's report: totals (with a per-head average), insights, spending over time, balances, settle-up and every expense. When the trip has families, balances (with a *People* headcount column and member names), a contribution chart, settle-up and paybacks are shown family to family. Anyone who can view the trip can download it, including Readonly links and locked trips.
  - **Combined report** on My Trips is the only cross-trip analytics, made on demand. Pick the trips to include, then download a PDF with totals, insights, a trip comparison, spending over time, families/people across trips (matched by family name, or by person name for people without a family; case and spaces ignored), the largest expenses and per-trip balances with settle-up.
  - PDFs are built in the browser with `jspdf` (`lib/report.js` builds the data and `lib/reportPdf.js` draws it). Amounts are shown as "Rs" because the built-in PDF font has no ₹ sign.
- **Theme:** Light, Dark or System, remembered per device. Animations respect reduced-motion settings.
- Not shown because the data model doesn't have them: trip destinations or dates (the expense date range is shown instead), archived trips and notifications.

## 1. Set up Supabase (free)

1. Create a project at [supabase.com](https://supabase.com).
2. **SQL Editor** → paste all of [`supabase/schema.sql`](supabase/schema.sql) → **Run** (safe to re-run).
3. **Authentication → Providers → Email**: turn **off "Confirm email"** (required, so users are logged in right after sign-up).
4. **Authentication → URL Configuration**: set **Site URL** to your app URL (e.g. `https://<user>.github.io/expense-manager-AR/`) and add it to **Redirect URLs**.
5. **Project Settings → API**: copy the **Project URL** and **publishable key**.

## 2. Run locally

```bash
cp .env.example .env.local   # fill in the two values
npm install
npm run dev                  # http://localhost:3000
```

## 3. Deploy to GitHub Pages

1. Push this repo to GitHub.
2. **Settings → Pages → Source: GitHub Actions**. The workflow runs all tests (including the database tests against a throwaway local Supabase) on every push and pull request; it deploys only from `main` and only when tests pass.
3. **Settings → Secrets and variables → Actions → Variables** — add:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
4. Push to `main` (or run the workflow manually). The site will be at `https://<user>.github.io/<repo>/`.

**Vercel alternative:** import the repo, add the same two env vars, deploy (leave `NEXT_PUBLIC_BASE_PATH` unset).

## Tests

```bash
npm test   # trip file format tests (no setup needed)
```

Database tests (edit permissions, import ownership/rollback) run against a **local/test** Supabase only, and need Node 22:

```bash
SUPABASE_TEST_URL=http://127.0.0.1:54321 SUPABASE_TEST_KEY=<publishable key> npx -y node@22 --test tests/*.test.mjs
```

Set `SUPABASE_TEST_SERVICE_KEY=<secret key>` too to run the 30-day trash purge test. Or run everything the way CI does (needs Docker and the Supabase CLI; starts a throwaway stack, applies the schema twice, runs all tests, then stops it):

```bash
npm run test:db   # CI_DB_PORT_OFFSET=1000 avoids clashing with another local Supabase
```

## Trip file format (schemaVersion 1)

`{ format: "splittripar-trip", schemaVersion: 1, exportedAt, app, trip: { name, description?, currency? }, people: [{ key, name, family? }], expenses: [{ description, amount, date, paidBy, category?, split: { type: "equal", among: [keys] } | { type: "exact", shares: { key: amount }, mode?: "exact" | "shares" | "percent", weights?: { key: number } }, notes?, original?: { amount, currency, rate }, addedVia, kind?, createdAt }] }`

`category` (optional) is one of `food`, `stay`, `transport`, `activities`, `shopping`, `groceries`, `other`.

`kind` (optional): `"settlement"` marks a recorded payback and `"transfer"` marks money given, each from `paidBy` to the single person in `among`. Neither has a category or another currency, and neither counts as spending.

`trip.description` (optional, up to 500 characters) is left out when the trip has none.

`trip.currency` (optional, a 3-letter code) is left out for INR. `original` (optional) records an expense paid in another currency: `amount` is then the converted amount (`original.amount × original.rate`, to the paisa/cent), and exact-split `weights` hold the amounts typed in the original currency.

`family` (optional, up to 40 characters) is the person's family name; it's left out for people without one. Files without it (older exports) still import.

People are referenced by file-local keys (`p1`, `p2`…); no database IDs, user IDs or share tokens are exported.

## Notes

- **After updating the app, re-run `supabase/schema.sql`** in the SQL Editor (safe to re-run). It adds trip locking, share links, trip import and mark-as-paid settlements, unmark-paid and link restore for Undo, categories, the trash, the activity log, people/expense limits and link rate limits. Links created before share links existed become **Editable** links (what they were), so they keep working; links that were turned off become revoked. This migration runs only once per trip (re-running never brings back an old link). It also creates My people and fills it once from your existing trips. It also stops a person from being deleted while they're used in an expense (deleting their expenses used to happen silently), and lets payments be dated with the user's local date.
- Locks, link permissions and ownership are enforced in the database, not just hidden in the UI.

- The publishable key is meant to be public; data is protected by Row Level Security. Link users can only use the trip they have the token for, via validated database functions (Editable links can add and edit, never delete).
- Anyone with an Editable link can add and edit entries — share it only with your group. Revoke it any time.
- Data added via a link appears for the owner after pressing **Refresh**.
- Later, to re-enable forgot password: uncomment the blocks in `components/AuthForms.js`, restore the `isLocked()` check in `signIn`, and add `{{ .Token }}` to the **Reset password** email template (the OTP-lockout functions are already in `schema.sql`).
