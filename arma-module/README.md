# Arma server log module (optional)

🇬🇧 English · [🇹🇷 Türkçe](../README.tr.md#sunucu-log-modülü-isteğe-bağlı) · [🇩🇪 Deutsch](../README.de.md#server-log-modul-optional)

The panel works without touching your Arma server: it compares the Altis Life database with its previous state and logs every change. That shows **what** changed (+340,000 cash, a new vehicle…) but not **why**.

This module adds the "why": every log line your server already writes (sales, money given, robberies, police actions…) is also written into the panel's `panel_serverlog` table. The panel turns them into game-log events, explains big money jumps ("source: item sale: diamonds"), builds the **money flow** per player (who gave the money, which job paid) and detects players who use several Steam accounts on the same PC (**device ID**).

## Files

| File | Where it goes |
|---|---|
| `life_server/fn_panelLog.sqf` | `life_server\Functions\MySQL\fn_panelLog.sqf` |
| `mission/armapanel_device.sqf` | mission root (optional — device ID) |
| `mission/log_examples.sqf` | not a file to copy — examples of log lines to add to your mission |
| `LOG-FORMAT.md` | the line format and every label the panel understands |

## Install

1. **Panel**: make sure the panel is installed and running once (it creates the `panel_serverlog` and `panel_devices` tables).
2. **life_server**
   - Copy `fn_panelLog.sqf` to `life_server\Functions\MySQL\`.
   - In `life_server\config.cpp`, inside the class that lists the MySQL functions (tag `DB`), add `class panelLog {};`
   - Check the last line of `fn_panelLog.sqf`: it uses the standard Altis Life 5.x call `[_query,1] call DB_fnc_asyncCall;`. If your server's `DB_fnc_asyncCall` takes extra parameters, add them there.
   - Pack the PBO.
3. **Mission**
   - `CfgRemoteExec.hpp` → add `F(DB_fnc_panelLog,SERVER)` to the server functions.
   - If your mission already has a log helper (most do, e.g. one that calls A3Log), add one line inside it:
     `[_log,_category] remoteExecCall ["DB_fnc_panelLog",2];`
     If it doesn't, call `DB_fnc_panelLog` where you want logs — see `mission/log_examples.sqf`.
   - Server-side logs (functions inside life_server): `[_log,_category] call DB_fnc_panelLog;`
   - Device ID (optional): copy `armapanel_device.sqf` to the mission root and add `[] execVM "armapanel_device.sqf";` to the end of `initPlayerLocal.sqf`.
   - Pack the mission.
4. **BattlEye / anti-cheat**: if you use `remoteexec.txt` filters, allow `DB_fnc_panelLog`. If `scripts.txt` kicks on `saveProfileNamespace`, add an exception for the device-ID script. infiSTAR: add `DB_fnc_panelLog` to the remoteExec whitelist if you use one.
5. Restart the server. In the panel, **Ayarlar › Oyun Logu** shows "Sunucu log modülü: Bağlı" once the first line arrives.

## Security

- The server stores the Steam UID of the client that really sent each line. A line written "in someone else's name" raises a *suspicious line* alarm.
- Each client can send at most 40 lines every 10 seconds.
- The device ID lives in the player's Arma profile. Deleting the profile resets it and a player could copy someone else's ID, so treat a match as a strong hint, not proof.
