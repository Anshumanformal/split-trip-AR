# SplitTripAR — Expense Manager

A simple Next.js app for splitting trip expenses.

- **Sign up / sign in** (email + password). After sign-up you're logged in immediately.
- Forgot password is **disabled for now** (the code is kept, commented out, in `components/AuthForms.js`).
- The signed-in **owner creates trips** and gets a **public share link**.
- **Anyone with the link** can add people and expenses — no sign-in needed.
- Expenses can be split **equally** (among selected people) or by **exact amounts**.
- See per person: **paid, share, and net (gets back / owes)** — for all time, **today**, or any date — plus suggested **settle-up** payments.
- Owner can rename/delete trips, delete expenses/people, turn the link **off**, or **reset** it (old link stops working).

Built with Next.js (static export), plain CSS, and Supabase (Postgres + Auth).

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

## Notes

- The publishable key is meant to be public; data is protected by Row Level Security. Link users can only use the trip they have the token for, via validated database functions (they can add, not delete).
- Anyone with the link can add entries — share it only with your group. Disable or reset it any time.
- Data added via a link appears for the owner after pressing **Refresh**.
- Later, to re-enable forgot password: uncomment the blocks in `components/AuthForms.js`, restore the `isLocked()` check in `signIn`, and add `{{ .Token }}` to the **Reset password** email template (the OTP-lockout functions are already in `schema.sql`).
