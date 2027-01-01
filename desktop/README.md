# Revy Agents on your computer

*[Em português](README.pt.md)*

The desktop app has two modes, chosen the first time you open it:

- **A, On my server**: opens the dashboard running on your VPS. The screens come from the server: deploying the dashboard does not require a new app.
- **B, On this computer**: everything runs inside the app, without Docker, Node, Git or a terminal. See "Mode B" below. Windows and
  Mac (Apple silicon and Intel; see the differences in "On Mac"). People who already used the Mac app with a server remain on that mode.

In both modes, the app manages the window, the icon near the clock, the `Ctrl+Alt+R` shortcut and opening on startup.

## Build

```sh
cd desktop
npm install
npm test            # address and navigation rules, and mode B (database and real steps on Windows and Mac)
npm run recursos    # recursos/: engine, git (MinGit on Windows), Postgres, npm and OpenClaw bundled in the installer (mode B under `npm start` uses them too)
npm start           # run without installing
npm run windows     # resources + dist/Revy-<versão>-instalador.exe
npm run mac         # resources + dist/Revy-<versão>-<arquitetura>-mac.{dmg,zip} and latest-mac.yml, only for the architecture of the Mac running the build
```

On Mac, `npm install` rejects `@embedded-postgres/windows-x64` (`os: win32`). First, in your local copy only, run
`npm pkg delete "devDependencies.@embedded-postgres/windows-x64"`.

## Signing

- Windows: unsigned. On first launch, Windows displays "Windows protected your PC": choose "More info", then "Run anyway".
- Mac: ad-hoc signature (`identity: "-"`), without an Apple developer account. A build made on your own Mac opens directly.
  A downloaded build is blocked on first launch: on macOS 14 or earlier, right-click the app in Applications and choose "Open";
  on macOS 15 or later, open System Settings, Privacy & Security, then "Open Anyway". Last resort:
  `xattr -dr com.apple.quarantine /Applications/Revy.app`. Subsequent updates do not go through this (the app downloads them without
  the quarantine flag).

## How it works

- First launch: asks for the dashboard address (`https://`, or `http://` only for `localhost`). It is stored in `config.json` in the app's data folder.
- Language: English, with an "English / Português" switch in the corner of the first-launch screens (`pages/language.js`). The choice is stored in
  `config.json` (`idioma`) and applies to the app screens, the tray menu and the workspace created on first launch. After that, the
  dashboard follows the workspace and individual user's language. `REVY_IDIOMA=pt` or `en` in the environment takes precedence. People
  who used the app before this choice was introduced retain the computer's language, which was the rule until 0.4.0 (`idiomaDoApp` in `logic.mjs`).
- Navigation: the dashboard and Cloudflare Access login (which may go through Google, Microsoft or GitHub) stay in the window; external links
  open in the browser.
- The dashboard's "Continue with Google" (`google.mjs`, both modes) opens in the computer's browser, not the window. Google prohibits
  login in embedded app windows, and a single client is shared by all installations. The app opens a port on `127.0.0.1` only
  while waiting (10 min), stores a secret and sends its hash to the dashboard; the dashboard returns the address to open in the browser and,
  on return, a 60-second ticket that is valid only with the secret. The window exchanges both for the session and the app comes to the front.
  This is why `entrar.revyapp.com.br` is **not** in `LOGIN` (`logic.mjs`). An app without this bridge on a newer dashboard navigates inside
  the window, as before.
- Closing the window hides it; quit from the tray icon menu. "Change server…" returns to the first screen.
- Notifications: Electron does not receive Web Push. Every 20 s the app asks the dashboard (`/api/push/avisos`) what has arrived and shows it
  on Windows/Mac, except when the window is in front (the page already shows it). Clicking opens the notification's screen.
- Test without touching your installed Revy: `REVY_DADOS=<pasta> npm start`.
- Automatic updates (`update.mjs`; on Mac, `update-mac.mjs`): see "Update" below.

## Mode B (everything on this computer)

- First-launch screens: name, email (these sign the workspace commits) and folder (default
  `Documentos\Revy`), without a password. The app signs in with a one-time ticket valid for 60 s, and so does "Open in browser".
  The dashboard receives only its hash, via standard input, which the agents cannot reach (`local/local-mode.mjs`, `novoBilhete`;
  `site/server/ticket.mjs`). The password is created in the dashboard when the person wants one or something requires it.
- The first time the dashboard opens, it shows the screen with three choices (`/entrar/comecar`): Continue with Google, Create account or
  "Not now" (`#agora-nao`). Once answered, it does not return; subsequent launches open the dashboard directly. First-launch automation
  clicks "Not now" (in Portuguese, "Agora não").
- The app then opens the dashboard's Setup (`/configuracoes`, the same wizard as on the VPS) to connect **the person's own** accounts:
  their OpenCode Go or DeepSeek key, their Claude login (here the browser can reach the CLI and login finishes without a code), their
  Composio and GitHub. The GitHub CLI and test browser, downloaded only by the app, are in Prepare the Developer, opened via a button
  in the GitHub step or the tray icon. No key is embedded in the app. The tray icon has "Setup…" to return to the wizard.
- The workspace is a local git repository with no remote. The steps are the same as those in the terminal installer
  (`ops/operations/install-workspace.mjs`).
- Inside the app (`resources/`): the engine with production `node_modules`, MinGit (git and bash), the Postgres binaries, npm
  and `openclaw/`: OpenClaw, at the engine's `package.json → brain.openclaw` version, already installed in a single archive
  (`openclaw-<versão>.tgz`, without `.map` files), and its manifest (`openclaw-<versão>.json`, with the version and entry count).
  In the app's data folder (`%APPDATA%\Revy`): `openclaw/` (the running runtime), `claude-code/` (the version in
  `revy.claudeCode` of this package.json), `banco/` (Postgres and its log) and `logs/revy.log`.
- First launch (`local/task.mjs baixar`): if `openclaw/` in the data folder is not the complete pinned version, the app extracts the
  installer's tgz using Windows' `tar.exe` (about 8 s, versus 1 to 3 min for npm, which downloads ~330 packages and writes each one;
  the installer is about 135 MB larger).
  It extracts into a neighboring folder and swaps at the end, as npm does (`instalarDoPacote` in `ops/operations/install-runtime.mjs`).
  npm remains the fallback: a missing, wrong-version or corrupt tgz falls back to npm, and `logs/revy.log` says which path was taken and why.
  Updating the app without changing `brain.openclaw` does not touch `openclaw/`; with a new version, the new installer includes its tgz.
  Claude Code is still downloaded through npm on first launch.
- Node: the app itself (`ELECTRON_RUN_AS_NODE`). A hard link, `node.exe`, beside `Revy.exe` lets scripts that invoke
  `node` via PATH (gateway.sh, hooks) find it. `bin/` in the data folder contains `npm`/`npx` (and `.cmd` files) that run the npm
  bundled in the app: the OpenClaw gateway installs plugins with `npm.cmd` on first startup.
- `npm run windows` builds `recursos/` and `after-pack.cjs` copies it into `resources/` (not `extraResources`:
  electron-builder strips `node_modules` folders from there).
- Database: `pg_ctl start` logs to a file; postgres is never a child process with a pipe (on Windows the postmaster died with the app and
  the next `pg_ctl stop` failed). Quitting shuts down services and then the database (`stop -m fast`, with `immediate` and finally
  `taskkill` only if it does not stop). If the app crashes, the database stays up and the next launch stops and starts it again.
- Services: dashboard and gateway are always running (restart if they crash); timer every minute, slow timer every 15 minutes and watchdog every 5,
  one run at a time. Each runs through the same command as the scheduled task (`service.mjs rodar <nome> --raiz <workspace>`), and
  with `BRAIN_SUPERVISOR=desktop`, `service.mjs reiniciar` only stops the process: the app starts it again. Ports are checked at every launch.
- Full access: chosen on first launch (off by default) and changed later in the tray menu, with the warning that "the agent
  can read, change and run anything on this computer". Records `terminal` in the workspace's `config/cliente.json`;
  `claudeSemTerminal: true` keeps Claude Code in Chat in both cases. Off: Claude without Bash, files only in the conversation's worktree,
  web and connections; the Developer appears but explains that it needs Full access. On: the owner's shell as on the VPS, and the Developer runs.
- Prepare the Developer (tray menu, and automatically when Full access is enabled): signs in to the person's GitHub using the
  device code (the app downloads the official `gh`, verifies its sha256, places it in `gh/`, saves its login in `gh-config/` and connects git to it
  with `gh auth setup-git`), downloads QA's Chromium into `navegadores/` (the engine's Playwright). One step at a time, and "All set" at the end; Node, npm and git are
  already bundled with the app. Other languages (Python, Go…) are installed by the person; the card says which command was missing.
- The Developer of a server on this computer (`computer.mjs`, only with the window on a server): the Developer's settings on that server ask to connect, and the app asks for the
  person's yes in a system box. The key stays in `config.json`, locked by the system's safe storage; the program (`ops/pipeline/link/computer.mjs` of the engine) gets it by
  its input, never in its arguments or environment, and works in `desenvolvedor/`. The tray says how it is, pauses, prepares (GitHub, browser, Claude) and disconnects.
  It uses the Claude and the `gh` sign-in the computer already has (`githubHere`); signing in to GitHub in the app is only for who has none, or wants another account.
  The computer doesn't sleep by itself while a task works. Local mode stops it, because then this computer is a Revy of its own.
- Personal WhatsApp: `service.mjs subir` in the app leaves a file in `estado/servicos-pedidos/`; the app checks every 2 s and
  starts the service, which restarts only if it crashes with an error. It works only while the app is open (turning off the computer disconnects it).
- "Preparing" screen (first installation and every launch): a progress bar from 0 to 100% that only moves forward and reaches 100% only when
  the dashboard responds (`{ passo: "pronto" }` from `local-mode.mjs`). The calculation is in `pages/progress.js` (weights per step,
  cap, steps that are "already here" do not consume the bar), tested in `progress.test.mjs`; `pages/meter.js` paints it, here and when
  restoring. Notifications include `fracao` and `teto` when a measurement is available: the entries tar has extracted (or npm's silly log, on fallback) for OpenClaw
  (`local/openclaw-prebuilt.mjs`, `local/progress-npm.mjs`) and the Claude Code binary's size on disk
  compared with the registry's `unpackedSize`.
- Backup: one a day, encrypted, in `~/Revy-backups`, while the app is open (the engine's `backupLocal`, in the timer's slow run). Settings › Backup sends it
  to the cloud or to another folder; "Choose folder" opens the system's window (`revyApp.esteComputador.escolherPasta`), only with Revy on this
  computer. Guide: [docs/en/backup.md](../docs/en/backup.md).
- Restoring a backup: "Restore a backup" on the first screen (`pages/restore.html`). `local/restore.mjs` opens the file, puts it in place and undoes what stops
  halfway; `local/restore-screen.mjs` is what the page asks of the app. While a restore is running or has to be undone, the tray opens nothing else.
  On every launch, before any service, the app ends or undoes one that was cut.
- Not included yet: paid code signing (Apple and Microsoft).
- Test without touching the installed Revy or your `~`: `REVY_DADOS=<pasta> REVY_CASA=<pasta> npm start`.

### On Mac

The same mode B, with these differences (the rest is shared code; the platform is passed as a parameter and tests run on Windows):

- Default folder: `~/Revy`, not Documents. Documents requires macOS permission, which is requested again for each version without paid signing,
  and often goes into iCloud. Data is in `~/Library/Application Support/Revy`.
- Node: `Contents/MacOS/node`, a copy of the small app executable made in `after-pack.cjs` before signing.
  Nothing writes inside `Revy.app` after it is signed.
- Postgres (`resources/postgres`): from the official EDB zip, only the programs used and the libraries they require
  (`macho.mjs`), trimmed to the architecture with `lipo`. Listens only on `127.0.0.1`: no Unix socket, whose path has a 104-character limit.
  Starts with `LC_ALL=C`.
- git (`resources/git`): dugite-native, without the credential manager and LFS. `/usr/bin/git` on a clean Mac is a
  stub that opens Apple's tool installation, so the app never relies on it. `bin/git` is a script that locates its own folder.
  bash is the system version (3.2).
- Signing: `sign-mac.mjs` ad-hoc signs each binary that lacks a valid signature (on Apple silicon, the process dies without it),
  and `signIgnore` in `package.json` prevents electron-builder from signing them again.
- Quarantine: while preparing, the app removes its own `com.apple.quarantine` flag after the person has already approved opening it.
  When opened from the dmg or macOS's temporary copy, it offers to move to Applications.
- Processes: found using `ps` and `lsof` (OpenClaw changes its own title); stopped with SIGTERM and, 5 s later, SIGKILL.
- Real test: the `mac-local-teste` workflow (manual). Builds the dmg on a GitHub Mac and runs `mac-end-to-end.mjs`:
  creates an account through the UI, saves an agent and a conversation, closes, replaces the app, kills it, and reopens. A macOS minute costs ten times a Linux minute.

## Update

- Source: GitHub Releases of the public repository `gacherubini/revy-releases` (installers only, no code), in
  `build.publish` in `package.json`, the only location. The app carries no token (public repository).
- The installed app checks 30 s after opening and every 4 h, and downloads in the background. When ready, the
  "Update ready · Restart" pill appears at the bottom of the sidebar (and "Restart to update" in the tray menu). Restarting
  shuts down services and the database before the installer runs; people who do not click it update when they quit.
- Mac: electron-updater on Mac (Squirrel.Mac) only accepts an app signed with Developer ID, so Mac has its own updater
  (`update-mac.mjs`), with the same schedule and pill. It reads `latest-mac.yml` from the latest release, downloads the `.zip`
  for the Mac's architecture (arm64 or x64), checks the sha512 in the yml before opening, extracts it with `ditto` into
  `atualizacao/` in the data folder and verifies `Revy.app` (bundle id `com.revy.desktop`, newer version, `codesign --verify`).
  On "Restart", the current app becomes `Revy.app.old`, the new one moves into place and `.old` is removed; if a step fails, `.old`
  is restored. It follows only addresses on `github.com/gacherubini/revy-releases`. When running from the dmg, macOS quarantine or without
  write permission in the app folder, it does not download: the pill becomes "New version · Download" and opens the release page.
- Publish a version (Windows and Mac together): bump `version` in `package.json`, merge and push the tag
  `desktop-v<versão>` (when triggered manually, the `desktop-release` workflow only builds; publishing requires the `publicar` option).
  `.github/workflows/desktop-release.yml` builds NSIS on Windows and the dmg/zip on two Macs (one of each architecture;
  `merge-yml-mac.mjs` combines them into a single `latest-mac.yml`), creates a draft `v<versão>` release in `revy-releases`
  with everything (the `.exe`, `latest.yml`, dmgs, zips, `latest-mac.yml` and `.blockmap` files), and only then publishes it.
  It uses the `RELEASES_TOKEN` secret (fine-grained PAT with Contents read/write for `revy-releases` only).

  ```sh
  git tag desktop-v<versão> && git push origin desktop-v<versão>
  ```

  Manually, Windows only, from a PC: `export GH_TOKEN=$(gh auth token); npm run recursos && npx electron-builder --win --publish always`.
  Do not do this for a release that includes Mac: the release would be missing `latest-mac.yml`.
- Test without publishing: serve `latest.yml` and the installer from a local folder (`npx http-server dist -p 8089`) and open
  `dist/win-unpacked/Revy.exe` with `REVY_ATUALIZACAO_URL=http://127.0.0.1:8089/`. Do not click restart on a PC with Revy already installed:
  the installer overwrites it.

### Light engine updates

The app has two parts. The **base** is what the installer brings: the window, Node, Postgres, git, OpenClaw, the
dependencies and a factory copy of the engine. It still updates through the full update above. The **engine** (ops, site,
templates, skills) can also come in a light package of about 11 MB (`update-engine.mjs`).

- Where it lives: `motor/` in the app's data folder, never inside `Revy.app` (that would break the Mac signature):
  `versions/<number>-<commit>/` (one folder per version), `download/`, `backups/` and `state.json` (current, previous,
  tried, ready and refused versions, written atomically). The engine uses the base's dependencies: the package brings no
  `node_modules`, and each version folder gets a link to the base's (a symlink on Mac, a directory junction on Windows,
  which needs no administrator). At most the current and the previous version stay on disk. After a full update, downloaded versions not
  newer than the factory engine are removed.
- Channels: each one is a fixed release in `gacherubini/revy-releases` that is never "latest", so the full update, which
  reads `releases/latest`, does not see it. `motor-estavel` is the public one: only what the owner released with the
  "Release" button, checked every hour. `motor-main` is the owner's: published when main's tests pass, checked every
  10 minutes. Each release has `motor.json` (the signed manifest) and the package. The package goes up first and the
  manifest after it, so an app never sees a manifest pointing to a package that is not there yet.
- Publishing: `.github/workflows/engine-package.yml` runs `engine-package.mjs`, which packs the engine's git files without
  tests, docs, landing, desktop and signin (the same cut as the factory engine), signs the manifest and uploads both. It runs
  for `main` after `tests` passes on a push to main, and for `estavel` when the `estavel` tag is pushed (a workflow that moves
  the tag with `GITHUB_TOKEN` calls it with `uses:` and `secrets: inherit`). It never replaces a published version with an
  older one. It needs the `ENGINE_SIGNING_KEY` and `RELEASES_TOKEN` secrets; without them it publishes nothing.
- Version number: the count of commits up to that commit (`git rev-list --count`). Main and the `estavel` tag are on the
  same line, so both channels compare. The factory engine gets its own `motor.json` with that number when `resources.mjs`
  builds it; a build from a shallow clone fails, so the workflows check out the whole history.
- Follow main: an option in Settings › Updates, off by default and shown only to the owner. It warns that these are
  versions not released yet. Turning it off does not go back by itself: the app stays on the version in use until a newer
  released one comes out. "Back to released on restart" makes the next opening use the newest released version on disk,
  or the factory engine.
- When the light update is not used, and the app waits for the full one (the reason goes to the log): the app is older than
  the package's `minimumApp`; the dependency hash (from `package-lock.json`) differs from the base's; the package brings a
  database migration the base does not have; or its `LINK_VERSION` differs from the base's or, linked to a server, from the
  server's (or the server's is not known right now). A new migration always ships in a full update, and the light packages
  after it ask for that base as the minimum. So going back to the previous version never finds a database newer than its engine.
- Checks before use: the manifest's Ed25519 signature against the keys in `engine-keys.mjs`, its channel, the package's
  sha512, `https` addresses on `github.com/gacherubini/revy-releases` only, and a version newer than the one running and not
  refused before. The download resumes where it stopped. The package is opened in a `.partial` folder and gets its name
  only after it is complete, so a half version never becomes current.
- Restart: the same "Update ready · Restart" notice as the full update, in the sidebar and in the tray menu. The app never
  restarts by itself. If the person quits without clicking, the new version runs on the next opening. If an agent is
  answering, a task is running or a routine is running, the app asks before restarting ("Wait" or "Restart anyway"): in
  the dashboard when clicked there, in a system dialog when clicked in the tray menu. The list comes from the engine's
  `GET /api/em-andamento` (owner only). If both updates are ready, the full one wins.
- Backup and rollback: before applying, the app saves a database backup in `motor/backups/` and keeps the last 3
  (`pg_restore --list <file>` checks one). On the next opening, the new version is on trial: if the dashboard (or, linked to a
  server, the Developer's program) does not answer within 3 minutes, if it crashes or if the app closes first, the next opening goes
  back to the previous version, never tries that one again and says "The new version didn't open; I went back to the
  previous one." in the dashboard's arrival card and as a system notice. The rollback does not restore the backup: a light package never brings a migration. The backup is
  for recovering by hand.
- Who already has the app needs one last full update that brings the light updater. Without it nothing changes for them.

#### The signing key

- The secret key exists only as the `ENGINE_SIGNING_KEY` GitHub Actions secret of the code repository. Never in the repo.
  The public key is already in `ENGINE_KEYS` in `engine-keys.mjs`, inside the base. An app takes light updates only after
  a full update brings it that key; until then it keeps using full updates.
- Generate (already done; only for a rotation or a leak, since running it again makes a key that doesn't match the
  current secret): run this at the repository root, on your computer. It adds the public key to `ENGINE_KEYS` and sends the
  secret straight into the GitHub secret, without showing it or writing it to a file. Then commit `engine-keys.mjs` and
  publish a full update, which brings the key to the apps:

  ```sh
  node desktop/engine-package.mjs new-key | gh secret set ENGINE_SIGNING_KEY --repo gacherubini/revy-agents
  ```

- Rotate: run the same command right before publishing a full update. It adds the new public key beside the old one and
  swaps the secret. Apps without that full update refuse the packages signed with the new key and wait for it, which is
  safe. In a later full update, remove the old key from `ENGINE_KEYS`.
- If it leaks: generate a new key, publish a full update whose `ENGINE_KEYS` has only the new key, and swap the secret.
  Until a person gets that full update, the leaked key still works in their app. The full update itself stays protected by
  the release's hash and, on Mac, by the bundle check.

## Release a version, step by step

New versions go out through the **Release** button (Actions › `release` › Run workflow, also in the GitHub mobile app), which
also makes the commit the public version (`estavel`). See [.github/workflows/README.md](../.github/workflows/README.md).

1. Everything going into the version is already on `main` (PRs merged) and `tests` is green on that commit.
2. Press **Release**, leaving the commit empty for the latest one on `main`. If `desktop/` or the root `package.json` /
   `package-lock.json` changed since `desktop-v<current version>`, it bumps `version` in `desktop/package.json` through a pull
   request it merges itself, tags `desktop-v<versão>`, starts `desktop-release` and waits for it. With nothing changed, it only
   moves `estavel`, and no new app goes out.
3. `desktop-release` takes 15 to 30 min. GitHub cancels the Apple silicon Mac job when no machine is available: rerun only the
   failed jobs with `gh run rerun <rodada> --failed`. The jobs (`versao`, `windows`, `mac` arm64 and x64, `publicar`) must be
   green. If any fail, the release remains a draft in `revy-releases`, no app receives anything and `estavel` doesn't move. Once
   that run is green, press **Release** again: it reuses the same version, without a second bump.
4. Check the `v<versão>` release in `revy-releases`: `Revy-<v>-instalador.exe`, `Revy-<v>-{arm64,x64}-mac.{dmg,zip}`,
   `latest.yml`, `latest-mac.yml`, the `.blockmap` files and both `codigo-fonte-de-terceiros` files (Windows and Mac).
5. Installed apps receive it automatically (within 4 h, or "Check for updates" in the tray menu).

Don't push a `desktop-v*` tag by hand: it publishes the app without moving `estavel`.

"Check now" in the app compares it with `estavel`. The engine inside the app only changes with a new app, so after a
release with no new app it can say the app is behind. That is expected.

The same **Release** press publishes the public website from the released commit, and its download buttons always lead to the latest
version: nothing to change by hand. The run summary says whether the site went out. If only the site failed, pressing **Release**
again on the same commit publishes only the site.

Before pressing Release, prove that people with the app already installed receive the new version without losing anything: run `desktop-release`
manually (build only) and, with that run's number, `gh workflow run windows-update-test.yml -f rodada=<id>`. It installs the published version
on a clean Windows machine, creates an account, agent and conversation, updates through the app and verifies the result (`windows-update.mjs`).
Without `rodada` and with `--ref <ramo>`, it builds the branch's installer in the same run. With `-f interromper=true`, it also interrupts
the first gateway startup at various times and checks that the next startup takes less than one minute (`windows-gateway-interrupted.mjs`).

The tag must match `version` in `package.json`: the `versao` job rejects it if it does not match or the version has already been published.

## The `RELEASES_TOKEN` token

The workflow runs in the engine repository and publishes to `revy-releases` (public). The default Actions token only has access to
its own repository, hence the secret. It is a fine-grained PAT belonging to the owner, scoped only to `revy-releases` and only
"Contents: Read and write" (Metadata read-only is included).

- Create: github.com › Settings › Developer settings › Fine-grained tokens › Generate new token
  (`https://github.com/settings/personal-access-tokens/new`).
- Store: engine repository › Settings › Secrets and variables › Actions › `RELEASES_TOKEN`.
- Expired (the `versao` or `publicar` job fails with 401/403): generate another with the same scope and replace the secret value. No code changes.

## Problems that have happened before

- **The gateway stays silent for 5 minutes without starting after a crash during its first startup.** OpenClaw 2026.9.6 does not record who took
  some locks and waits for them to expire; `gateway.sh` releases them before startup (`ops/agent/plugins-lock.mjs`).
- **The gateway never starts again, reporting "attempt to write a readonly database".** The crash happened while OpenClaw was creating the
  state database, leaving a half-completed write. The same `plugins-lock.mjs` makes SQLite roll it back. To test only this:
  `gh workflow run windows-update-test.yml --ref <ramo> -f so_o_banco=true`.
- **The local dashboard does not start in the installed app** ("the dashboard did not respond in 90 s"). The packaged engine has no `.git`;
  any code that runs `git` in the engine folder when starting the dashboard fails only in the installed app, never in test builds
  run from inside the repository. Test the engine from `resources/motor` in an installed app, not only `npm start`.
- **Local-mode services remain alive after switching modes.** "Try again" used to create another supervisor without
  stopping the previous one. Now `ligar()` runs one at a time and stops leftover services; when starting in server mode, the app terminates
  leftovers from local mode (only its own processes).
- **The Start menu opens an old build.** `dist/win-unpacked/Revy.exe` from a test build can become the Windows "Revy" shortcut,
  and the app allows only one instance: opening the installed app simply brings the old one to the front. Generate test builds in their own
  folder (`-c.directories.output=dist-teste`) and delete them afterward.
- **Release missing Mac.** Publishing from the PC (`electron-builder --win --publish always`) leaves the release without `latest-mac.yml`,
  and Macs stop seeing updates. Always publish a new version through the workflow.
