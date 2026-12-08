# TEENZ NATION IKORODU WEST

Attendance and follow-up tracker. A static page (`index.html`) plus a Supabase database.

## Set up (about 10 minutes)
1. Create a free project at supabase.com (sign in with GitHub or Google).
2. Open **SQL Editor**, paste `supabase.sql` after changing `CHANGE-THIS-PASSCODE`, press **Run**.
3. Open **Project Settings > API**. Copy the **Project URL** and the **anon / publishable key**.
4. In `index.html`, find `var CONFIG=` near the top of the script and paste both values in.
5. Put this folder on GitHub, then in vercel.com choose **Add New > Project**, import the repo, and deploy. No build settings are needed.

Leaders open the link, type the passcode and their name once, and the phone remembers it.
Change the passcode any time with the `update app_secret ...` line at the bottom of `supabase.sql`.
