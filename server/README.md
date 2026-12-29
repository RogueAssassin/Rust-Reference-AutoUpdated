# Running the site on your own server

For a Linux server with systemd (tested on Ubuntu 24.04), x64 or ARM64. It needs about 350 MB for the updater with its own copies of Node.js and .NET, 2 GB for the parts of the Rust server files it reads (3 GB more while Steam offers builds on Rust's Ferrite engine), plus the site data and pictures. Reading a new build briefly takes about 1.5 GB of memory. Updates run at the lowest priority on at most two processors, and are held back above 3 GB of memory, file cache included, so other services on the machine come first.

## Install

```bash
git clone --depth 1 https://github.com/RogueAssassin/Rust-Reference-AutoUpdated.git ~/rust-reference &&
sudo ~/rust-reference/server/install.sh --domain rust.example.com
rm -rf ~/rust-reference
```

The site goes to `/var/www/rust.example.com`, with nginx serving its `public` folder. Use `--dir` for another place. The installer refuses a folder that already holds something else.

The installer adds nginx if it is missing, leaves existing nginx sites alone, and changes nothing else on the system. Use `--listen 8080` for another port, or `--listen 127.0.0.1:8081` to accept connections from the server itself only. Sites can share an address; nginx tells them apart by domain.

### Behind a Cloudflare tunnel

Install with the address your tunnel's other sites use, for example:

```bash
sudo ~/rust-reference/server/install.sh --domain rust.example.com --listen 127.0.0.1:8081
curl -s -H 'Host: rust.example.com' http://127.0.0.1:8081/ | grep '<title>'
```

The title must say "Rogue Rust Reference". A status of 200 alone proves nothing: nginx answers unknown domains with its default site.

Then add the domain to the tunnel as an HTTP service for `127.0.0.1:8081`. A tunnel that runs from a token is managed in Cloudflare's dashboard and ignores `/etc/cloudflared/config.yml`. If the domain already has a DNS record, delete that first. Cloudflare provides HTTPS.

### Directly on the internet

Point the domain's DNS record at the server, install without `--listen`, then add HTTPS:

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d rust.example.com
```

## What it does

A systemd timer runs `server/update.mjs` every 15 minutes as its own user without special rights:

1. Checks the Rust server build on Steam and the latest Oxide and Carbon releases (three small requests).
2. Stops there if nothing is new. When Steam has a new Rust build, it downloads the parts that changed and reads the new data from them: the live game first, test branches on the next run.
3. Fetches any new pictures, then builds a complete copy of the site in a work folder.
4. Switches the live site to that copy in one step, only if the copy is complete. A source that is down keeps its last good data. Whatever an interrupted run left behind is cleared at the start of the next one.

The first run publishes the data that came with the code and fetches all item pictures, which takes a few minutes. The next run downloads the game files, about 1 GB; later updates are much smaller. Visitors never load anything from another address, and a content security policy enforces that. An item without a stored picture shows its first letter until a later run gets it.

| Path | Contents |
| --- | --- |
| `/var/www/DOMAIN/public` | The live site (nginx serves this) |
| `/var/www/DOMAIN/releases` | The last three builds |
| `/var/www/DOMAIN/pictures` | Pictures as WebP, 512 px and 128 px |
| `/var/www/DOMAIN/data` | Datasets and change history |
| `/var/www/DOMAIN/backups` | A compressed copy of the data for each day something was published, the last 30 |
| `/var/www/DOMAIN/steam` | The Steam sign-in, only when `steam-login` was used |
| `/var/www/DOMAIN/game` | The Rust server files it reads, and what was read from each branch |
| `/opt/rust-reference` | The code, Node.js and the game file tools with .NET |
| `/etc/rust-reference.env` | Settings: `SITE_URL`, and optionally `PICTURES_PER_RUN` to limit downloads `ALERT_WEBHOOK` for failure messages and `NEWS_WEBHOOK` for news posts. Only root can read it |
| `/etc/nginx/sites-available/rust-reference` | The nginx site (`conf.d/rust-reference.conf` where nginx has no `sites-enabled`) |

## Everyday commands

```bash
sudo systemctl start rust-reference          # check for updates now
journalctl -u rust-reference -n 50           # see what the last runs did
systemctl list-timers rust-reference.timer   # when the next check is
```

**Hear about failed updates.** In Discord, open a channel's settings, then Integrations, Webhooks, New Webhook, and copy its address. Add it to the settings file as one line, `ALERT_WEBHOOK=ADDRESS`:

```bash
sudo nano /etc/rust-reference.env
sudo systemctl start rust-reference-alert       # sends the failure message once, as a test
```

A failed run then posts one message, and at most one every six hours while it keeps failing. To send the test again sooner, remove `/var/lib/rust-reference-alert/last-alert`. Anyone with the address can post to that channel, so keep it private.

**Post news to Discord.** Make a second webhook, in the channel your players read, and add it to the settings file as `NEWS_WEBHOOK=ADDRESS`. The next update (`sudo systemctl start rust-reference`) posts a first message to show it works. After that it posts only when there is a new live Rust build, a new Oxide or Carbon release, new items, or items first seen on a test branch, plus one countdown line a day for the ten days before each forced wipe and one when it starts.

**Show Steam's skins.** The game's files hold no names or pictures for the skins sold on Steam. Make a Web API key at <https://steamcommunity.com/dev/apikey> and add it to the settings file as `STEAM_API_KEY=KEY`. An update then fetches the skin list once a day and copies the pictures to this server; there are several thousand, so each run fetches up to 1000 until it has them all. A failed fetch is tried again in an hour, or at once with `FORCE=1`. Keep the key private. Without it the Skins page shows the variants that are items of their own.

**Upgrade the code** to the newest version on `main`, keeping data, settings and the nginx site. The server never does this by itself.

```bash
sudo /opt/rust-reference/bin/upgrade
```

**Allow one user to upgrade and update without a password**, and nothing else. Replace `USER`. Anyone who can push to `main` then controls what this runs as root.

```bash
echo 'USER ALL=(root) NOPASSWD: /opt/rust-reference/bin/upgrade "", /usr/bin/systemctl start rust-reference' | sudo tee /etc/sudoers.d/rust-reference
sudo chmod 440 /etc/sudoers.d/rust-reference && sudo visudo -c
```

**Pictures from the game itself.** New items can take weeks to reach the picture hosts, but the game has them on the day. Steam gives the game only to accounts that own it. Sign in once by scanning a QR code with the Steam mobile app, and every picture and item name comes from there, about 400 MB instead of the whole 56 GB game. Ferrite servers ship no item names, so without a sign-in, items added after the switch may show older built-in names:

```bash
sudo /opt/rust-reference/bin/steam-login              # --sign-out forgets the account
```

No password is typed or stored. Steam's sign-in token is kept in `/var/www/DOMAIN/steam`, which only the service's user (and root) can open. Whoever gets hold of it can use that Steam account, so prefer one without anything else of value. The token expires after some months; the log then asks to sign in again, and the site keeps its pictures meanwhile.

**Without a sign-in**, a PC with Rust installed can send what the site lacks, by hand or as a daily task:

```bash
node scripts/client-pictures.mjs RUST_FOLDER --site https://DOMAIN --send SSH_HOST
```

They land in `/opt/rust-reference/pictures`, which belongs to the user who ran the install, and are used until a host has the item.

**Go back to the previous build** (until the next update):

```bash
ls /var/www/DOMAIN/releases
sudo ln -sfn releases/NUMBER /var/www/DOMAIN/public
```

**Remove it:**

```bash
sudo systemctl disable --now rust-reference.timer
sudo rm /etc/systemd/system/rust-reference{.service,.timer,-alert.service} /etc/rust-reference.env
sudo rm -rf /var/lib/rust-reference-alert
sudo rm -f /etc/nginx/sites-enabled/rust-reference /etc/nginx/sites-available/rust-reference /etc/nginx/conf.d/rust-reference.conf
sudo rm -f /etc/sudoers.d/rust-reference
sudo rm -r /opt/rust-reference /var/www/DOMAIN
sudo systemctl daemon-reload && sudo systemctl reload nginx
sudo userdel rust-reference
```

## Data and pictures

Game data is read from the Rust Dedicated Server files on Steam. Build numbers come from Steam (through api.steamcmd.net) and GitHub, picture files from Carbon's CDN and Facepunch. Rust, its data and its item pictures are © Facepunch Studios; check their terms before hosting copies publicly.
