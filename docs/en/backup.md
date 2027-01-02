# Backup

*[Em português](../backup.md)*

Revy Agents makes one backup a day, on its own: memory, chats, files, database and keys, in an encrypted file. At first it stays on the
same computer. If the disk breaks, the backup goes with it.

In **Settings › Backup**, the owner chooses where it goes:

| Option | What happens | Does it protect you if the computer breaks? |
| --- | --- | --- |
| **Cloud** (recommended) | the backup stays on the computer and a copy goes to your account on a storage service | yes |
| **A folder I choose** | the backup goes to an external drive or a synced folder | only if the folder is on another disk or synced |
| **Only on this computer** | as it was | no |

The same screen shows the last backup, says whether it reached the cloud and has the **Test now** button. If a backup fails, the bell tells you.

## Keep the key somewhere else

The backup only opens with its key. The key lives on the same computer as Revy Agents: if that computer breaks, is stolen or gets erased,
the key goes with it, and then not even the copy in the cloud opens. Nobody can recover it for you.

Do this today, whichever of the three options you use:

1. In **Settings › Backup**, click **See the key** and type your dashboard password. If you don't have one yet, you create it there.
2. Click **Copy the key** and keep it in a password manager or on paper, away from this computer.

Anyone with the key and a backup can read everything, including your passwords and service keys. Don't keep the key in the same place as the
backups.

## Turn on the cloud

Any S3-compatible service works, on your own account. Two examples, checked on December 31, 2026:

| Service | Free | Asks for a card? |
| --- | --- | --- |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | 10 GB a month | yes, a card or PayPal, even to use only the free part |
| [Backblaze B2](https://www.backblaze.com/cloud-storage/pricing) | the first 10 GB | no |

Above that, both charge per GB. To know how much you will use, multiply the size of the last backup, shown on the screen, by the days kept: 7
in the app and in the installation without Docker on your computer, 14 in Docker and on servers.

Create **a bucket just for this installation**. Two installations in the same bucket delete each other's backups.

### On Cloudflare R2

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Storage & databases › R2 › Overview** and complete the R2 subscription.
2. Create a bucket, for example `backup-revy`. It is private from the start; leave it that way.
3. Back in **Overview**, under **Account Details**, click **Manage** next to **API Tokens**, then **Create Account API token**.
4. Under **Permissions**, choose **Object Read & Write** and limit the key to that bucket. A key with an expiry date stops uploading on that day.
5. Copy the **Access Key ID** and the **Secret Access Key**. The second one isn't shown again.

| In Revy Agents | What to put |
| --- | --- |
| **Address** | `https://<account ID>.r2.cloudflarestorage.com`. For a bucket created in the European Union jurisdiction, `https://<account ID>.eu.r2.cloudflarestorage.com` |
| **Bucket** | the bucket name |
| **Region** | leave it empty |
| **Access key** | the Access Key ID |
| **Secret key** | the Secret Access Key |

### On Backblaze B2, without a card

1. Create a [B2 Cloud Storage](https://www.backblaze.com/sign-up/cloud-storage) account and, in it, a **Private** bucket. Copy its **Endpoint**.
2. In the bucket's **Lifecycle Settings**, choose **Keep only the last version of the file**. Without it, the old backups Revy Agents deletes
   stay hidden and keep taking up space.
3. In **Application Keys**, create a new key just for that bucket, with **Read and Write**. The account's Master key doesn't work.
4. Copy the **keyID** and the **applicationKey**. The second one isn't shown again.

| In Revy Agents | What to put |
| --- | --- |
| **Address** | the Endpoint with `https://` in front, like `https://s3.us-east-005.backblazeb2.com` |
| **Bucket** | the bucket name |
| **Region** | the middle part of the Endpoint, like `us-east-005` |
| **Access key** | the keyID |
| **Secret key** | the applicationKey |

### On the screen

1. In **Settings › Backup**, choose **Cloud** and fill in the fields.
2. Click **Turn on the cloud** and type your dashboard password.
3. Revy Agents writes a small file to the bucket and deletes it, to check. If something is wrong, it says what and saves nothing.
4. The first backup starts right away. When **In the cloud** says **Uploaded**, you're done.

The bucket keeps every backup of the last days; older ones leave on their own after each upload. A backup larger than 5 GB doesn't upload. To
turn it off, choose another option: the bucket keys leave the computer, and the backups already there stay.

## On each type of installation

The screen is the same in all three, and nothing needs a restart.

- **Desktop app:** open Settings in the app itself. The daily backup only happens while the app is open. If the app is connected to a server,
  the screen and the backup are the server's.
- **With Docker:** open the dashboard in the browser. The cloud stays on after you update or restart the container. The folder option doesn't
  show: see [Change the folder in Docker](#change-the-folder-in-docker).
- **Without Docker, on your computer or a server:** open the dashboard in the browser. If you had already filled in `BACKUP_S3_*` or
  `BACKUP_DESTINO` in `.env`, the screen shows that setup and you don't redo anything.

## Use another folder

Choose **A folder I choose**. In the app, click **Choose folder**. In the browser, paste the full path, on the computer that runs Revy Agents:
`/Volumes/External/Revy` or `D:\Revy`, for example. The folder has to exist and be outside Revy Agents' own folders.

If the drive is unplugged at that moment, the backup fails and the bell tells you. Plug it in and click **Test now**. The backups in the
previous folder stay there.

### Change the folder in Docker

In Docker the backups are in the `backups` volume. To keep them on another disk, in the engine's folder (the one with `compose.yml`):

1. Create the folder and bring over the backups you already have. The last command is for Linux only: it gives the folder to Revy Agents'
   user in the container.

   ```sh
   mkdir -p /mnt/hd/revy-backups
   docker compose cp revy:/backups/. /mnt/hd/revy-backups
   sudo chown -R 1000:1000 /mnt/hd/revy-backups
   ```

2. Create the file `compose.override.yml`. Don't change `compose.yml`: that can block updates.

   ```yaml
   services:
     revy:
       volumes:
         - type: bind
           source: /mnt/hd/revy-backups   # on Windows, D:/revy-backups
           target: /backups
           bind:
             create_host_path: false
   ```

3. If that folder's `.env` has a `COMPOSE_FILE` line, as on servers installed with one line, add the file at the end of it:
   `COMPOSE_FILE=compose.yml:compose.dominio.yml:compose.override.yml`.
4. Run `docker compose up -d` and click **Test now**. The day's file shows up in the folder.

With the disk unplugged, Revy Agents doesn't start. That is on purpose: without `create_host_path: false`, Docker would create an empty folder
on the usual disk, and you would think you were protected. The screen keeps warning that the backup exists only on this computer, because from
inside the container there is no way to know which disk the folder is on.

## Restore in the app

The desktop app puts the backup back: files, chats and keys. A backup from Windows works on a Mac, and the other way around.

| Where the backup is from | Can the app restore it? |
| --- | --- |
| Desktop app, on Windows or Mac | yes |
| Docker | yes |
| Without Docker, on your computer (`"local": true` in `config/cliente.json`) | yes |
| Server without Docker | no: it doesn't include the whole folder. Use the [terminal](#open-a-downloaded-backup) |

You need the file, which ends in `.gbb`, and the key. The file is in the backups folder (`Revy-backups`, if you didn't change it) or on the
cloud service's website. In Docker, [copy it from the volume](docker.md#backup).

1. Turn off Revy Agents on the old computer. With both on, every message gets two answers and, in the same bucket, each one deletes the
   other's backups.
2. [Download the app](https://github.com/gacherubini/revy-releases/releases/latest), install it and open it. On the first screen, click
   **Restore a backup**. If you already use the app, you get there from the menu of the icon near the clock, under **Change mode…** (or
   **Change server…**, if the app is connected to one).
3. Click **Choose…** and pick the file. Paste the key in **Backup key** and click **Open the backup**.
4. Check the date, the size and whose it is. Nothing changes on the computer until you confirm.
5. In **Revy folder**, keep the one shown or choose another, empty one. Also choose what the agents can do on this computer: **Standard** or
   **Full access**. What counts is what you choose here, not what was in the backup.
6. Click **Restore**. At the end, click **Open Revy Agents**. The dashboard password goes back to the backup's. You may need to sign in to
   GitHub and Claude again.

**If there is already a Revy Agents on the computer,** the backup goes into its folder and takes its place: the two aren't merged. Instead of
**Restore**, the button is **Continue**. On the next screen, check the yes and click **Replace and restore**. First, the app saves a copy of
what will be replaced. It stays in `Revy-backups`, in a folder `antes-de-restaurar-<date and time>`, opens with the same key you pasted,
doesn't go to the cloud and isn't deleted on its own. If any file changes after that copy starts, the old folder also stays,
beside the new one, with `antes-de-restaurar-<date and time>` at the end of its name: the last screen says where.

**If there is only what is left of a Revy Agents the app doesn't know,** such as the agents' data without the rest, the button is **Set aside
and restore**. Nothing is deleted: it stays beside it, with `antes-de-restaurar-<date and time>` at the end of its name, and the last screen
says where.

**If the backup doesn't open,** the key isn't the one for that file, or the file is damaged or only partly downloaded: the message is the
same. Check the key and, if it is right, download the file again. If the app says the backup is from a newer version, update the app and try
again.

## Open a downloaded backup

To just look at what is in a backup, or to restore on Docker. To go back to using Revy Agents on this computer, see
[Restore in the app](#restore-in-the-app).

Download the file from the service's website. Its name has the date and time: `openclaw-...-YYYY-MM-DD-HHMMSS.tgz.gbb`. You also need the key.

**The backup is from an installation with Docker, and you want to restore on Docker:** put the file in the engine's `backups` folder and
follow [Restore, or move to another computer](docker.md#restore-or-move-to-another-computer). The command puts everything in place.

**The backup is from the app or an installation without Docker:** the commands below open it in an empty folder, on any computer with Git and
[Node 24](https://nodejs.org/). They come in two parts, because the first one ends by asking for the key. On Mac and Linux, run the first:

```sh
git clone https://github.com/gacherubini/revy-agents.git
cd revy-agents
read -rs BACKUP_CHAVE
```

When the download finishes, the terminal waits for the key: paste it and press Enter. Nothing shows. Then run the second part:

```sh
export BACKUP_CHAVE
node ops/operations/backup.mjs restaurar "$HOME/Downloads/<file>.tgz.gbb" "$HOME/revy-opened"
```

On Windows, in PowerShell, run the first part:

```powershell
git clone https://github.com/gacherubini/revy-agents.git
cd revy-agents
$env:BACKUP_CHAVE = Read-Host "Backup key"
```

When `Backup key:` shows up, paste the key and press Enter. Then run the second part:

```powershell
node ops/operations/backup.mjs restaurar "$HOME\Downloads\<file>.tgz.gbb" "$HOME\revy-opened"
```

These messages come out in Portuguese. `restaurado` means it opened. `chave errada ou arquivo corrompido` means the key isn't the one for that
backup, or the file didn't download completely. The folder has your files and memory, the database (`brain-banco.dump`) and the sign-ins, now
**unencrypted**: delete it when you finish, and close the terminal.

This only opens the backup; what puts it back is the [app](#restore-in-the-app). One from a server without Docker goes back by hand, in the
order at the top of [`ops/operations/backup.mjs`](../../ops/operations/backup.mjs). Don't copy anything over a Revy Agents in use.
