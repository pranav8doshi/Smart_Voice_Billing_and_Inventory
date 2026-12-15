# Emergency owner recovery

Use this only if **no owner can log in**: forgotten password, lost email, or every owner was removed by mistake. While at least one owner can log in, use **Manage Team → Edit → Make owner** in the app instead.

The shop data (bills, stock) is never affected by these steps.

## Option 1: Command on the shop computer (easiest)
You need the project folder with a filled-in `.env` (it holds `SUPABASE_SECRET_KEY`).

```bash
# Make an existing account an owner (also unblocks it if it was disabled)
npm run recover:owner -- owner@example.com

# Replace ExampleOnly! with a unique password of 9+ characters including an uppercase letter and a special character.
# Same, and set a new password (for a forgotten password)
npm run recover:owner -- owner@example.com --password=ExampleOnly!

# The email has no account yet → creates it as owner
npm run recover:owner -- newowner@example.com --password=ExampleOnly!
```
Then log in to the app with that email.

## Option 2: Supabase dashboard (no computer setup)
1. Open supabase.com → your project.
2. **Forgotten password only:** go to **Authentication → Users**, click the user, and choose **Send password recovery**, or set a new password there.
3. **Make an account owner:** open **SQL Editor → New query**, paste the following, change the email, and click **Run**:

```sql
-- 1. the account must exist (Authentication → Users → Add user if needed)
-- 2. make it an active owner
insert into public.profiles (user_id, name, role, disabled)
select id, split_part(email, '@', 1), 'owner', false
from auth.users where email = 'owner@example.com'
on conflict (user_id) do update set role = 'owner', disabled = false;

-- 3. unblock the login if it was disabled in the app
update auth.users set banned_until = null where email = 'owner@example.com';
```

## Keep it safe
- Keep at least **two owners** if possible (Manage Team → Edit → Make owner), so one can always help the other.
- The `SUPABASE_SECRET_KEY` gives full control of the shop data. Keep `.env` private and never share it or put it in GitHub.
