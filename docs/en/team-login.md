# Team sign-in: each person with their own account

*[Em português](../login-da-equipe.md)*

You connect a company system once, and each person on the team signs in to it with their own account. Nobody uses your account or a
colleague's, and each person sees only what their own account allows.

## How it works

1. In **Connections**, connect the system by its address and turn on **The team uses it**. If it is already connected, use the same switch
   in the **Connected systems** list. A system that asks for no login can't be turned on for the team: it couldn't tell who is asking.
2. The person asks for something from that system on WhatsApp or Telegram. If they haven't signed in yet, they get a link of their own, in
   their private chat. For that, their WhatsApp or Telegram has to be registered in **People**.
3. They open the link, check the system's name and their own, and press **Sign in**. The login happens on the system's own site.
4. After authorizing, they press **Back to WhatsApp** (or Telegram) and send the message that is already written. Revy answers that the
   account is connected, and they ask again for what they wanted. If the app doesn't open, the page has the message to copy.

Nobody copies a token, and the password never goes through the chat or Revy.

Each part has 10 minutes: pressing **Sign in**, finishing on the system's site and sending the confirmation. If the time runs out, no
account is connected, and asking again brings another link.

The link works once. Opening the page doesn't spend it; pressing **Sign in** does. The confirmation only counts when it comes from the
private chat of the person the link was made for, so opening a colleague's link connects nobody's account.
The way back from the login also only counts in the same browser where they pressed **Sign in**: if the system opens another browser for the
login, nothing is connected, and the page says to ask for another link.

## What happens in your case

| The dashboard | The team's sign-in |
|---|---|
| Has an internet address, without Cloudflare Access | It works. There is nothing to do. |
| Has no internet address | No link is sent. You paste a token for each person. |
| Has an address, behind Cloudflare Access | The person stops at the Access screen until you release the sign-in pages. |

### Without an internet address

This is a dashboard that only opens on its own computer, on your home network or through an SSH tunnel. The link would have nowhere to
point, so Revy sends none, and the agent tells the person to talk to you.

There are two ways forward:

- **Give the dashboard an address.** See [Your own address, with HTTPS](docker.md#your-own-address-with-https) or, on a new server,
  [where-to-install.md](where-to-install.md).
- **Paste a token per person.** Create the token in their account, on the system's site. In **People**, open their page, go to the
  **Access** tab and paste it under **Team systems**. Revy checks the token with the system before storing it. It works only
  for that person and doesn't show on the screen again.

A token per person is also the way for a system with no automatic login, even when the dashboard is on the internet. No link is sent for it
either: the agent tells the person to talk to you.

### Behind Cloudflare Access

Access asks for its own login before letting anyone reach the dashboard, and usually only you are on the list. The person opens the
link and gets no further: the link isn't spent and no access is stored. For the sign-in to work, release **a single path**, on the dashboard's address:

```
/team-login/*
```

It covers everything the person's browser asks the dashboard for, from entering to returning:

| Address | What for |
|---|---|
| `/team-login/<link>` | the link's page and the **Sign in** button |
| `/team-login/return` | the way back from the system's site, with the confirmation message |
| `/team-login/static/…` | how these pages look: style, fonts, icon and the copy button |

In Cloudflare:

1. Open **Zero Trust** > **Access controls** > **Applications**. In the menu of the dashboard's application, select **Edit**.
2. In **Destinations**, under **Public path overrides**, select **Manage public paths**.
3. On the dashboard's address, type `/team-login/*` and select **Add path pattern**. The `/*` at the end is needed: without it the pages
   stay closed. If the application also has the address for the Developer's apps, leave that one alone.
4. Select **Apply**, then **Save** on the application. Nothing changes before **Save**.

To check, use a private window, with your dashboard's address:

- `https://panel.example.com/team-login/test` shows "This link no longer works", without asking for the Access login;
- `https://panel.example.com/` still asks for the Access login.

**What stays protected:** everything else. The dashboard, the password screen (`/entrar`), the data (`/api/`) and the way back from your
own login to the systems are still behind Access. Don't release any of them: the team's sign-in doesn't use them.

**What becomes open:** only these pages, and they don't open the dashboard. Without a link that still works, they show no person's or
system's name. Whoever has the link sees the person's name, the system's name and the site where the password is typed.

The steps come from [Cloudflare's documentation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/#make-specific-paths-public).

## How to remove access

- **One person, one system:** in **People**, on their page, disconnect it under **Team systems**. There you also see who has
  signed in and can send the link again.
- **One person, everything:** remove the person. Their access goes with them.
- **The whole team, one system:** in **Connections**, turn off **The team uses it**. The screen first says who loses access, and you go on
  using it with your account.

Revy deletes the access here and asks the system to cut it too. If the system doesn't confirm, the screen says so, for you to check there.
Revy can't cut a pasted token in the system: delete it on the system's site too.
