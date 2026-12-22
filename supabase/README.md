# Setting up the social backend

Farlap works without this. You need it only for accounts, the feed, Crews,
Quests, and Safety links. Set it up once. Plan for about an hour, most of it for email.

You need a [Supabase](https://supabase.com) account and an email service.

## 1. Create the project

1. In the Supabase dashboard, choose **New project**.
2. Pick a **region** close to your users. You cannot change it later, and the
   privacy policy must name it.
3. Save the database password in a password manager.

## 2. Create the tables and rules

1. Open **SQL Editor** and start a new query.
2. Paste the whole file [`migrations/0001_social.sql`](migrations/0001_social.sql)
   and choose **Run**. It should end with "Success". If it reports an error,
   nothing was changed, so you can fix the cause and run it again.
3. Run this check in a new query. It must return **no rows**:

   ```sql
   select oid::regclass as table_without_protection from pg_class
   where relnamespace in ('public'::regnamespace, 'private'::regnamespace)
     and relkind = 'r' and not relrowsecurity;
   ```

Run the file only once. If you already use the `public` schema of this project
for something else, create a separate project: the file also closes that
schema for new tables.

## 3. Turn on the clean-up

**Do not skip this.** The privacy policy says that expired Safety links are deleted
within about 10 minutes, and this is what does it. Expired links cannot be opened
either way.

1. Open **Integrations**, then **Cron**, and enable the `pg_cron` extension.
2. In the SQL Editor, run:

   ```sql
   select cron.schedule('farlap-clean-up', '*/10 * * * *', 'select private.clean_up()');
   ```

## 4. Check the sign-in settings

Open **Authentication**, then **Sign In / Providers**.

| Setting | Value | Why |
| --- | --- | --- |
| Email provider | On | People sign in with a code sent by email |
| Allow new users to sign up | On | Otherwise nobody can join |
| Anonymous sign-ins | **Off** | Everyone who reads or posts should have an address |
| All other providers | Off | The app does not use them |
| Email OTP expiration | 600 seconds | The code works for 10 minutes. The email below says so |
| Email OTP length | 6 | The app accepts 6 to 10 digits |

Still under **Authentication**, open **Audit Logs** and turn **off** "Write audit logs to the
database". Those entries can outlive a deleted account, and Supabase keeps its own copy
of recent ones anyway.

Then open the **Data API** settings under **Integrations**. The list of exposed schemas must
**not** contain `private`.

## 5. Change two email templates

Farlap asks for a code. The standard emails contain a link instead, which does
nothing useful in the app. Open **Authentication**, then **Email Templates**, and
change **both** of these. People get the first one the first time they sign in, and
the second one after that:

- **Confirm sign up**
- **Magic link or OTP**

Subject for both:

```text
{{ .Token }} is your Farlap code
```

Body for both:

```html
<h2>Your Farlap code</h2>
<p style="font-size:28px;letter-spacing:4px"><strong>{{ .Token }}</strong></p>
<p>Type it into the app. It works for 10 minutes.</p>
<p>If you did not ask for this, ignore this email. Nobody can sign in without the code, so never pass it on.</p>
```

Do not leave `{{ .ConfirmationURL }}` in either template.

## 6. Connect an email service

Supabase's own email is only for trying things out. It sends 2 emails per hour, and
only to members of your Supabase team. Real users would get nothing.

1. Make an account with an email service that offers SMTP, and confirm your domain
   there. Follow its steps for SPF and DKIM, or your codes land in spam.
2. In Supabase, open **Authentication**, then the **SMTP** settings. Turn on custom SMTP and enter
   the host, port, user name, password, and a sender such as `no-reply@your-domain`.
3. Supabase now allows 30 emails per hour. Raise that under **Authentication**,
   **Rate Limits** before you launch.
4. Name this service in `site/privacy.html`.

## 7. Connect the app and the website

Find the project URL in the **Connect** dialog, and the key under **Settings**, **API Keys**.
Use the **publishable** key (`sb_publishable_...`), or the older `anon` key. Both are
meant to be public. The rules in the database protect the data, not the key.

> **Never** put the `secret` or `service_role` key in the app, the website, or this
> repository. It ignores every rule in the database.

- **App:** create the file `mobile/.env.local`:

  ```text
  EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
  EXPO_PUBLIC_SUPABASE_KEY=sb_publishable_...
  ```

  Set the same two variables for the build in your Expo account, because the
  file stays on your computer. Without them the app builds, but hides the social parts.
- **Website:** fill in all four values in `site/config.js`. Then search the files in
  `site/` for `class="fill"` and replace the placeholders that are left: the date, the
  region, the email service, the web host, and the country. Have a lawyer read the
  privacy policy and the terms.
- **Address:** `siteUrl` in `mobile/src/config/brand.ts` must point to where `site/` is
  published, because Safety links are built from it.

If your project uses its own domain instead of `supabase.co`, add that domain to
`connect-src` near the top of `site/live.html`.

## 8. Try it with two phones

1. Sign in on both with different email addresses, and make two profiles.
2. Share an activity with followers. The second person must not see it.
3. Follow, approve, and look again. Now it appears, without its start and end.
4. Block the second person. Each must disappear for the other.
5. Start a Safety link and open it on a computer. Stop it. The page must say that it ended.
6. Delete one account in the app. In Supabase, **Authentication**, **Users** must
   no longer list it.

## Handling reports

Both app stores require you to act on reports. Look at them at least once a day after launch.
Everything here runs in the **SQL Editor**. Nobody can do it from the app.

When three different people report the same activity, comment, Crew, or Quest, it is hidden
at once, and stays hidden until you decide. People are never suspended automatically.
See what is open. What most people reported comes first, and `hidden` says whether it is
hidden already:

```sql
select * from private.report_queue;
```

`snapshot` holds the words as they were when reported, even if they were edited or
deleted since. `target_id` is the id you need below.

```sql
-- Hide one thing. Use 'post', 'comment', 'crew', or 'quest'.
select private.mod_hide('post', 'paste-target-id-here');
-- It is fine: show it again. This also closes its reports, and only new reports from
-- three other people can hide it once more.
select private.mod_hide('post', 'paste-target-id-here', false);

-- Suspend a person: they cannot post, and everything they made is hidden.
select private.mod_suspend('their_handle');
select private.mod_suspend('their_handle', false);  -- allow again

-- Mark a report as done.
select private.mod_close('paste-report-id-here');
```

You can also set `suspended_at` or `hidden_at` by hand in the **Table Editor**. The result
is the same, except that `mod_suspend` also ends the person's Safety link at once.

A hidden post stays hidden if its author stops sharing the activity and shares it again.
The new post takes over the old one's reports, so it is still in the queue.

A suspended person can still delete their own things, block others, and delete their
account. Someone who deletes their account can sign up again with a clean slate. To keep a
person out, suspend them and leave the account as it is.

To change how many reports hide something, run this with another number:

```sql
create or replace function private.reports_to_hide() returns bigint
language sql stable set search_path = '' as $$ select 3::bigint $$;
```

## The word list

The server refuses handles, names, bios, titles, notes, comments, Crews, and Quests that
contain a word from `private.banned_word`. The app then says that some words are not
allowed. An activity still goes up, but without its title and notes.

The list starts short and in English. Add what fits your users:

```sql
select * from private.banned_word order by word;                              -- see the list
insert into private.banned_word (word) values ('example');                    -- the whole word only
insert into private.banned_word (word, inside) values ('example', true);      -- also inside longer words
delete from private.banned_word where word = 'example';                       -- take it off
select private.has_banned_word('Try a sentence here');                        -- true means refused
```

- Capitals, accents, `4` for a, `0` for o, spaces between letters, and stretched words are
  handled for you. Write the plain word, without numbers. Endings are not: add plurals yourself.
- A phrase works too, such as `'some two words'`.
- Use `inside` only for a word that no ordinary word contains. Scunthorpe, Essex, cockpit,
  and people called Dick are why the standard is whole words.
- Adding a word does not touch what is already online. Find that with:

  ```sql
  select id, title from public.post where private.has_banned_word(title || ' ' || notes);
  ```

- A list only stops the obvious. Reports, blocking, and you do the rest.

## Your contact address

Both stores want people to reach you from inside the app. **Settings**, **About**,
**Contact us** opens the contact part of `terms.html`, and that address comes from
`site/config.js`. Fill it in before you publish, and open it once on a phone to check.

## Deleting an account by email request

`site/delete-account.html` promises this within 30 days. Check that the request comes
from the address the person signs in with. Then open **Authentication**, **Users**, find
the address, and delete the user. That removes everything they own and passes on
their Crews, exactly as in the app.

## When the terms change

This makes everyone accept them again before they can post:

```sql
update public.profile set terms_accepted_at = null;
```

## Limits

These stop spam. They count per person and hour, and deleting does not reset them. To change
one, edit the `rate` triggers in a new migration.

| Action | Per hour | Action | Per hour |
| --- | --- | --- | --- |
| Share an activity | 200 | Create a Crew | 5 |
| Comment | 60 | Join a Crew | 30 |
| Cheer | 300 | Create a Quest | 10 |
| Follow | 60 | Join a Quest | 60 |
| Block | 100 | Start a Safety link | 20 |
| Report | 20 | Edit the profile | 30 |

## What to expect from Supabase

- The free plan is enough for testing. It has no backups, and Supabase pauses free
  projects that nobody uses for a week. Use a paid plan before a public launch.
- **Security Advisor** lists a few notes about this project. These are intended:
  "RLS enabled, no policy" on `report`, `safety_link`, `safety_point`, `rate_bucket`, and
  `banned_word` means that only functions may touch them, and `safety_view` is meant to be open to
  everyone. Take any other warning seriously.

## Changing the database later

Never edit `0001_social.sql` after you have run it. Add `0002_something.sql` next to it
and run only that. A new table or function starts closed to everyone, so it needs its
own grants and policies.

The tests load the migration into a real Postgres on your computer and try to break in.
Run them after every change, from the `mobile` folder with a capital drive letter:

```sh
npx vitest run ../supabase/tests src/backend src/db
```
