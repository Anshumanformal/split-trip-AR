# SplitTripAR — Expense Manager

A simple Next.js app for splitting trip expenses.

- **Sign up / sign in** (email + password). After sign-up you're logged in immediately.
- Forgot password is **disabled for now** (the code is kept, commented out, in `components/AuthForms.js`).
- The signed-in **owner creates trips** and **share links** — each link is **Readonly** (view only, the default) or **Editable** (can also add people and add/edit expenses). No sign-in needed to use a link.
- The owner can change a link's permission or **revoke** it any time; revoked links stop working for good.
- **Families:** people can be grouped into families (e.g. Sharma ×2, Iyer ×3). Expenses are still split per head (everyone counts as 1), but balances and settle-up are shown **by family**; someone without a family is a family of 1, shown by their own name. The family field is a select-or-create picker: typing "Anshu" offers the existing "Anshu family", look-alike names and typos ("Ansu") must be picked from the list or explicitly created as a new family, and names match ignoring case, spaces and a trailing "family" ("Anshu" = "Anshu family"). After updating, re-run `supabase/schema.sql` so the database groups families the same way.
- Expenses can be split **equally** (among selected people) or by **exact amounts**.
- See per person: **paid, share, and net (gets back / owes)** — for all time, **today**, or any date — plus suggested **settle-up** payments.
- Owner can **edit expenses** (amount, description, date, payer, split), rename/delete trips and delete expenses/people.
- **Mark as paid** (owner): each suggested settle-up payment has a **Mark as paid** button. It records the payback (shown as a *Settlement* in the expense list, not counted as spending) and recalculates balances. When the last balance is paid, the trip **locks automatically** (in the same database transaction). Clicked by mistake? Use **Undo** in the toast, or **Unmark** (under *Settle up* → *Marked as paid*, or on the settlement row). Unmarking removes the payment and reopens the trip if it had auto-locked, in one transaction.
- **Mistake-proof clicks:** most actions show an **Undo** button in the toast for 10 seconds (hover to keep it open): add/edit/delete expense, add/remove person, rename, lock/unlock, mark/unmark paid, and create/change/revoke share links (a revoked link can be restored within 5 minutes). The browser **Back** button closes the open dialog instead of leaving the page. Closing an expense form with unsaved changes asks *Discard changes?*. Buttons ignore double-clicks. Deleting a trip requires typing its name and can't be undone, so export it first.
- **Lock trip** (owner): once everything is settled, lock the trip to make it read-only for everyone — including the owner and Editable links. Viewing, balances and export keep working. **Unlock** restores each link's own permission.

Built with Next.js (static export), plain CSS, and Supabase (Postgres + Auth).

- **Export trip** (on the trip page) downloads a portable `.json` file. **Import trip** (My Trips) previews it and creates a brand-new trip in your account — nothing existing is changed.

## UI

- **Design system** in `app/globals.css`: design tokens (colours, type, spacing, radii, shadows, motion) with light and dark themes. Components share these classes instead of page-specific CSS.
- **Reusable primitives** in `components/ui/`: icons, modal, confirm dialog, toasts, dropdown menu, theme provider, badges, stat cards, empty states and skeletons.
- **App shell** (`components/AppShell.js`): a collapsible sidebar (a drawer on mobile), a top bar with breadcrumbs, theme switcher and account menu. Share-link pages use a minimal public header.
- **Pages:**
  - **My Trips** (home after sign-in): search, a status filter and sorting. There is no app-wide dashboard.
  - **Trip:** tabs for Dashboard (that trip's analytics), Expenses, Participants, Sharing and Settings.
  - **Profile & Settings:** account details, an optional **username** (shown instead of your email) and **mobile number**, theme and sign out. Both are saved in your Supabase account's metadata, so no database change is needed, and they are never exposed through trip links.
- **Reports (PDF):**
  - **Report (PDF)** on a trip downloads that trip's report: totals (with a per-head average), insights, spending over time, balances, settle-up and every expense. When the trip has families, balances (with a *People* headcount column and member names), a contribution chart, settle-up and paybacks are shown family to family. Anyone who can view the trip can download it, including Readonly links and locked trips.
  - **Combined report** on My Trips is the only cross-trip analytics, made on demand. Pick the trips to include, then download a PDF with totals, insights, a trip comparison, spending over time, families/people across trips (matched by family name, or by person name for people without a family; case and spaces ignored), the largest expenses and per-trip balances with settle-up.
  - PDFs are built in the browser with `jspdf` (`lib/report.js` builds the data and `lib/reportPdf.js` draws it). Amounts are shown as "Rs" because the built-in PDF font has no ₹ sign.
- **Theme:** Light, Dark or System, remembered per device. Animations respect reduced-motion settings.
- Not shown because the data model doesn't have them: trip destinations or dates (the expense date range is shown instead), categories, archived trips and notifications.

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
2. **Settings → Pages → Source: GitHub Actions**.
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

## Trip file format (schemaVersion 1)

`{ format: "splittripar-trip", schemaVersion: 1, exportedAt, app, trip: { name }, people: [{ key, name, family? }], expenses: [{ description, amount, date, paidBy, split: { type: "equal", among: [keys] } | { type: "exact", shares: { key: amount } }, addedVia, kind?, createdAt }] }`

`kind: "settlement"` (optional) marks a recorded payback from `paidBy` to the single person in `among`.

`family` (optional, up to 40 characters) is the person's family name; it's left out for people without one. Files without it (older exports) still import.

People are referenced by file-local keys (`p1`, `p2`…); no database IDs, user IDs or share tokens are exported.

## Notes

- **After updating the app, re-run `supabase/schema.sql`** in the SQL Editor (safe to re-run). It adds trip locking, share links, trip import and mark-as-paid settlements, unmark-paid and link restore for Undo. Links created before share links existed become **Editable** links (what they were), so they keep working; links that were turned off become revoked. This migration runs only once per trip (re-running never brings back an old link). It also stops a person from being deleted while they're used in an expense (deleting their expenses used to happen silently), and lets payments be dated with the user's local date.
- Locks, link permissions and ownership are enforced in the database, not just hidden in the UI.

- The publishable key is meant to be public; data is protected by Row Level Security. Link users can only use the trip they have the token for, via validated database functions (Editable links can add and edit, never delete).
- Anyone with an Editable link can add and edit entries — share it only with your group. Revoke it any time.
- Data added via a link appears for the owner after pressing **Refresh**.
- Later, to re-enable forgot password: uncomment the blocks in `components/AuthForms.js`, restore the `isLocked()` check in `signIn`, and add `{{ .Token }}` to the **Reset password** email template (the OTP-lockout functions are already in `schema.sql`).
