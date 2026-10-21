# Changelog

## 1.5.0
- **Money flow** on every player page: where the money came from (item sales by item, job rewards, robberies…), what it was spent on, who gave it and who received it.
- **Economy page**: money sources and sinks across the server, biggest player-to-player flows, money handed out by admins in-game and via the panel.
- **Same-IP alarm** only fires for a *different Steam account*; no more false alarms on reconnect. Alarm once per pair per day, IP whitelist, "ban evasion" when the other account is banned.
- **Device ID** (via the log module): links Steam accounts used on the same PC; optional auto-kick or auto-ban when a banned player's PC joins with a new account.
- New game-log category *Polis & Medic*; old server-log rows are re-classified automatically.
- Fix: join times now use the database clock even if the panel and MySQL run in different time zones.

## 1.4.0
- Player rollback (daily snapshots, preview, partial restore), giving inventory items, risk card.
- One ban page: timed bans with evidence, optional BattlEye ban, automatic expiry, history.
- House storage management, giving / transferring / restoring vehicles.
- Scheduled in-game announcements, daily database backups.

## 1.3.0
- Server log module: the Arma server's own log lines (A3Log categories) are sent to the panel. Big money jumps show their source.

## 1.2.0
- Game log: every change in the Altis Life database is logged automatically. Economy page, alarms, Discord notifications.

## 1.1.0
- Animations: drawn logo, staggered cards, sliding navigation, button effects. Respects "reduce motion".

## 1.0.0
- First release: Steam login, setup wizard, one-command Linux install, BattlEye RCON, players / vehicles / gangs / houses / wanted / bans, notes, reimbursements, pending actions for online players, staff permissions, API, import from the old PHP AdminPanel.
