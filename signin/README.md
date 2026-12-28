# Sign-in relay

English · [Português](README.pt.md)

The address that **Continue with Google** goes through for every Revy Agents installation: a Cloudflare Worker called
`revy-entrar` at `https://entrar.revyapp.com.br`.

Google only returns the user to an address registered in advance, and each dashboard lives somewhere different (`localhost`, a domain, or a tunnel).
This is the one registered address. It receives the user from Google and returns them to the dashboard that made the request, so no one
needs to set anything up in Google Cloud.

The Worker has no secret, stores nothing, and writes no logs. The user's email passes through it inside the Google token, which is forwarded
to the dashboard. The only thing that remains is a cookie in the user's browser containing a summary of the dashboards they have already confirmed.

## How it works

1. The dashboard generates random `estado` and `desafio` values, stores both in a signed cookie, and sends the browser to
   `/google?volta=<painel>/entrar/google/retorno&estado=…&desafio=…&idioma=pt`.
2. The Worker checks the return address: `https`, or `http` only for `localhost`, `127.0.0.1`, and `[::1]`, with that exact path. If the
   dashboard is on the internet and this browser has not seen it before, it displays **Sign in to painel.exemplo.com** and waits for a click.
   It then sends the user to Google, with `nonce = sha256(volta + "\n" + desafio)`.
3. Google returns the token by POST to `/google/retorno`. The Worker checks everything again, including whether the browser has already
   confirmed the dashboard, and only delivers the token if its `nonce` belongs to that dashboard. Delivery uses the fragment after the
   `#`, which does not reach logs or the `Referer` header.
4. The dashboard verifies Google's signature, the intended audience of the token, its timestamps, the `nonce`, and the cookie
   (`site/server/id-token.mjs`, `site/server/google-login.mjs`). The Worker cannot sign a token.

Even so, anyone who takes control of this address is in the middle of the sign-in flow: they could replace a signing-in user's
request with their own and gain access to the user's dashboard. The Cloudflare account, the domain's DNS, and the Google client protect the entry point for all installations using this address:
enable two-step verification for all three.

`/` and `/privacidade` lead to the website and privacy policy: these are the links Google requires on its sign-in screen.

## Files

| File | Purpose |
|---|---|
| `signin.mjs` | the rules: what comes in, where it goes, and what is not delivered |
| `pages.mjs` | the three pages, in Portuguese and English, without scripts |
| `worker.mjs` | the Worker entry point |
| `build.mjs` | copies CSS, fonts, and artwork from the dashboard's sign-in screen to `public/` |
| `local.mjs` | the same Worker running on this computer, for testing |

`node --test signin/signin.test.mjs` runs without any dependencies.

## Run your own

1. In [Google Cloud](https://console.cloud.google.com/auth/clients), create a **Web application** client and register just one redirect URI:
   `https://<your address>/google/retorno`. The scopes are `openid` and `email`. The secret Google displays is not used anywhere.
   Publish the app ("In production"); while in testing, only the listed test users can sign in.
2. Put the client ID in `vars.CLIENTE` in `wrangler.jsonc`.
3. From this directory, run `npx wrangler deploy`. Then connect your domain to the Worker (in Cloudflare: Workers, `revy-entrar`, Settings,
   Domains & Routes, Custom domain). The `workers.dev` address is intentionally disabled.
4. In each dashboard's `.env`, set `REVY_GOOGLE_ENTRADA=https://<your address>` and `REVY_GOOGLE_CLIENTE=<your client ID>`.

If you do not want Google sign-in on the dashboard, set `REVY_GOOGLE_CLIENTE=desligado`.

In our installation, both values are in `site/server/google-login.mjs` (`ENTRADA_PADRAO` and `CLIENTE_PADRAO`). If `CLIENTE_PADRAO` is empty,
the Google button does not appear anywhere. A test verifies that the client ID is the same in both places.
