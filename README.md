<p align="center"><img src="docs/images/banner.png" alt="ArmaPanel — Altis Life admin panel" width="100%"></p>

<p align="center">
  🇬🇧 <b>English</b> · <a href="README.tr.md">🇹🇷 Türkçe</a> · <a href="README.de.md">🇩🇪 Deutsch</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-c8a84b?style=flat-square" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A518.17-3c873a?style=flat-square" alt="Node 18.17+">
  <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20(dev)-555?style=flat-square" alt="Platform">
  <img src="https://img.shields.io/badge/Arma%203-Altis%20Life-8a6d2b?style=flat-square" alt="Arma 3 Altis Life">
  <a href="https://discord.gg/JNnkdBN5GP"><img src="https://img.shields.io/badge/Discord-OeziDev-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Discord"></a>
</p>

# ArmaPanel — Altis Life Admin Panel

A web admin panel for **Arma 3 Altis Life** servers, written from scratch in Node.js. Staff log in with Steam, every setting is made in the browser, and the panel keeps a full log of what players do on the server: who gave money to whom, which job paid how much, who stole which car.

> **Interface language:** the panel UI is currently **Turkish**. This README is available in English, Turkish and German.

## Features

**Server & players**
- **Steam login**: no passwords. Staff are added by Steam64 ID, and every permission is a separate switch.
- **Live BattlEye RCON**: online players, message, kick, ban/unban, lock, restart, shutdown, live console with chat and join/leave.
- **Players**: search and sort; edit money, police/medic/admin/donator levels, licenses and blacklist inline; give or delete inventory items; give, transfer and restore vehicles; manage house storage.
- **Online-safe edits**: Altis Life writes an online player's money and licenses back to the database, so changes for online players are queued and applied automatically when they log off.
- **Rollback**: daily snapshots of every player (money, inventory, licenses, levels, vehicles). Preview what will change, then restore only the parts you need.

**Full game log**
- Every change in the database is logged automatically (money, vehicles, houses, storage, licenses, gangs, wanted list, inventory), with no changes on the Arma server.
- With the optional [server log module](arma-module/README.md), every line your server already logs shows up too: sales, money given, transfers, robberies, police actions, processing, purchases, deaths, chat.
- **Money flow per player**: where they earned (item sale by item, job rewards, robberies…), what they spent on, **who gave them money** and who they paid.
- **Economy page**: total money over time, which jobs bring money into the economy, the biggest player-to-player transfers, how much each admin handed out in-game and via the panel.
- **Alarms** (in the menu and optionally on Discord): sudden money jumps with no logged source, dupes/cheats, level changes made outside the panel, alt accounts.

**Moderation**
- **Bans**: timed or permanent game bans and chat bans with evidence links, optional BattlEye ban, automatic expiry and full history.
- **Alt-account detection**: alarm when a *different Steam account* joins from the same IP (no false alarms when the same player reconnects; IP whitelist for families and internet cafés).
- **Device ID** (the closest thing to a HWID that Arma allows, part of the log module): links Steam accounts used on the same PC. When a banned player's PC joins with a new account, the panel can raise an alarm, kick the player, or ban them for the same duration.
- **Risk card** on every player: alarms, cheat logs, kicks, bans, warnings, same IP and same device accounts.
- Notes, reimbursements (money is really paid out), protected list, Steam ↔ BattlEye GUID converter, scheduled in-game announcements, database backups.

**Install & operation**
- One-command Linux install (Ubuntu/Debian): Node.js, PM2, firewall and optional nginx + free SSL.
- 4-step setup wizard in the browser: database, RCON, server name, first super admin.
- Read-only JSON API for Discord bots and websites.
- Imports staff, logs, notes and reimbursements from the old PHP AdminPanel.

## Screenshots

| | |
|---|---|
| ![Dashboard](docs/images/dashboard.png) | ![Player — money flow](docs/images/player.png) |
| **Dashboard** — live players, alarms, recent activity | **Player** — risk card and money flow |
| ![Game log](docs/images/gamelog.png) | ![Economy](docs/images/economy.png) |
| **Game log** — every player action, filterable | **Economy** — where the money comes from |
| ![Same device](docs/images/player-risk-device.png) | ![Live console](docs/images/console.png) |
| **Risk card** — accounts on the same PC (banned) | **Live RCON console** |
| ![Permissions](docs/images/staff-permissions.png) | ![Bans](docs/images/bans.png) |
| **Staff permissions** — one switch per action | **Bans** — timed, with evidence and history |

<p align="center"><img src="docs/images/mobile-dashboard.png" width="260" alt="Mobile dashboard"> &nbsp; <img src="docs/images/mobile-player.png" width="260" alt="Mobile player page"> &nbsp; <img src="docs/images/login.png" width="420" alt="Steam login"></p>

*Screenshots use a demo database with made-up players.*

## Requirements

- Linux server (Ubuntu 20.04+ / Debian 11+ for the installer) — the panel itself runs anywhere Node.js 18.17+ runs.
- The Altis Life MySQL/MariaDB database (the one extDB3 uses).
- BattlEye RCON enabled on the Arma server (`RConPort` and `RConPassword` in `beserver_x64.cfg`) — optional, but needed for live features.

## Installation (Ubuntu / Debian)

```bash
git clone https://github.com/OeziDev/oezidev-armapanel /opt/armapanel
cd /opt/armapanel
sudo bash install.sh
```

No git? Use **Code › Download ZIP**, upload and unzip it to `/opt/armapanel`, then run `sudo bash install.sh`.

The script asks two questions; you can press Enter for both:

| Question | Meaning |
|---|---|
| Panel port | Default `8080`. If the port is taken, a free one is chosen. |
| Domain | e.g. `panel.example.com`. If you enter one, nginx and a free Let's Encrypt certificate are set up. Leave it empty to use `http://SERVER_IP:8080`. |

It installs Node.js 20 (if missing), the dependencies and PM2 (the panel runs in the background and starts on boot), opens the firewall (if UFW is active) and optionally sets up nginx + SSL. At the end it prints a **setup link**:

```
http://SERVER_IP:8080/setup?token=4f2a…
```

Open it in your browser and **don't share it**: whoever finishes the setup owns the panel.

Unattended install: `sudo bash install.sh --port 8080 --domain panel.example.com --email you@example.com --yes`

### Setup wizard

1. **Database**: the Altis Life MySQL details. The panel creates its own tables with the `panel_` prefix and never changes the game's tables.
2. **Server (RCON)**: Arma server IP, `RConPort` and `RConPassword`. You can skip this if the server is offline; the panel connects when it comes up.
3. **Panel**: server name and currency. Police, medic, admin and donator level limits are detected from the database.
4. **Super admin**: click "Steam ile giriş yap" (log in with Steam). That Steam account becomes the super admin.

Add other staff afterwards on the **Personel** page with their Steam64 ID and turn on the permissions they need.

> The address you used for the setup becomes the panel's permanent address, and Steam login always returns there. This stops a Steam login from another site being replayed on your panel. If you add a domain later, `sudo bash install.sh --domain ...` updates it; or use **Ayarlar › Genel › Panel adresi** / `node src/cli.js set-url https://...`.

### Arma server and MySQL on another machine

The panel can run on a Linux VPS while the Arma server and MySQL run on another (e.g. Windows) machine.

```sql
CREATE USER 'armapanel'@'PANEL_VPS_IP' IDENTIFIED BY 'a-strong-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON arma3database.* TO 'armapanel'@'PANEL_VPS_IP';
FLUSH PRIVILEGES;
```

- Set `bind-address = 0.0.0.0` in `my.ini` / `my.cnf`.
- Open TCP 3306 in the firewall **only for the panel's IP**, and the RCON port (UDP) for the panel's IP.
- Don't use the `root` MySQL user.

## Server log module (optional)

Without it the panel sees **what** changed in the database. The module adds **why**: it sends the log lines your server already writes (A3Log etc.) to the panel as well. This enables the money flow, job earnings, police and crime logs, and the device ID.

Setup takes three small steps (a server function, one line in your log helper, one line in `CfgRemoteExec.hpp`): see **[arma-module/README.md](arma-module/README.md)**. The line format and every label the panel understands are in [arma-module/LOG-FORMAT.md](arma-module/LOG-FORMAT.md).

## Permissions

Each staff member gets their own switches, and changes apply immediately:

- **Players**: view, cash/bank, police, medic, in-game admin, donator, licenses, blacklist, inventory, rollback
- **Server (RCON)**: online list, message, kick, ban/unban, live console, raw commands, lock, restart, shutdown
- **World**: vehicles, gangs, houses, wanted list (view / edit separately)
- **Moderation**: game bans, notes, reimbursements, pending actions, protected list, Steam/GUID, admin stats
- **Game log**: general log, money logs + economy, chat, IP addresses, CSV export
- **Panel**: logs, staff management, settings, announcements, backups

The **super admin** can do everything. A staff member who manages staff can only give permissions they have themselves. The last super admin can't be deleted.

## API

Read-only JSON API for Discord bots or websites. Turn it on in **Ayarlar › API**.

```
GET /api/v1/status            server status + online players
GET /api/v1/stats             players, vehicles, gangs, houses, total money
GET /api/v1/player/<steam64>  player info
GET /api/v1/richlist?limit=10
GET /api/v1/wanted
GET /api/v1/gangs
Header: Authorization: Bearer <API_KEY>
```

## Maintenance

```bash
pm2 logs armapanel                              # live log
pm2 restart armapanel                           # restart
cd /opt/armapanel && git pull && sudo bash update.sh   # update to the latest version
node src/cli.js add-admin 7656119XXXXXXXXXX     # make an account super admin if you're locked out
node src/cli.js set-url https://panel.example.com
node src/cli.js set-port 8081                   # then: pm2 restart armapanel
```

- `config/` holds the database connection and secret keys (`config.json`, readable by root only). Don't delete or share it. It is not part of the repository, so `git pull` never touches it.
- For a backup, `config/config.json` plus the `panel_*` tables are enough. The panel also makes daily database backups (**Ayarlar › Yedekler**).

## Local development (Windows / VS Code)

1. Install **Node.js 20 LTS** and a local MySQL (XAMPP, WAMP or MySQL). Import an Altis Life database dump into an empty database.
   > Don't connect a local panel to your live database: the setup wizard stores `http://localhost:8080` as the panel address and the live panel's Steam login would break.
2. `npm install`, then press **F5** in VS Code ("ArmaPanel'i başlat") or run `npm run dev`.
3. Open the `http://localhost:8080/setup?token=…` link printed in the terminal. Steam login works on localhost too.

## License

ArmaPanel is free software under the **GNU Affero General Public License v3.0** ([LICENSE](LICENSE)) with additional terms under section 7 ([NOTICE](NOTICE)):

- The **"Developed by OeziDev"** attribution in the footer must stay visible on every page. You can restyle it, but not remove or hide it. The panel also checks this itself.
- Modified versions must say they are modified and link to this repository.
- If you run a modified version for other people (e.g. your staff), you must offer them your modified source code.

You can use it on any server, commercial or not, and change it however you like within these terms.

## Support

Questions, bugs, ideas: open an [issue](https://github.com/OeziDev/oezidev-armapanel/issues) or join the **[OeziDev Discord](https://discord.gg/JNnkdBN5GP)**.

<p align="center"><sub>Developed by <a href="https://discord.gg/JNnkdBN5GP">OeziDev</a></sub></p>
