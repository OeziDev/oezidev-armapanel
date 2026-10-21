<p align="center"><img src="docs/images/banner.png" alt="ArmaPanel — Admin-Panel für Altis Life" width="100%"></p>

<p align="center">
  <a href="README.md">🇬🇧 English</a> · <a href="README.tr.md">🇹🇷 Türkçe</a> · 🇩🇪 <b>Deutsch</b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Lizenz-AGPL--3.0-c8a84b?style=flat-square" alt="Lizenz: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A518.17-3c873a?style=flat-square" alt="Node 18.17+">
  <img src="https://img.shields.io/badge/Plattform-Linux%20%7C%20Windows%20(Entwicklung)-555?style=flat-square" alt="Plattform">
  <img src="https://img.shields.io/badge/Arma%203-Altis%20Life-8a6d2b?style=flat-square" alt="Arma 3 Altis Life">
  <a href="https://discord.gg/JNnkdBN5GP"><img src="https://img.shields.io/badge/Discord-OeziDev-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Discord"></a>
</p>

# ArmaPanel — Admin-Panel für Altis Life

Ein Web-Admin-Panel für **Arma 3 Altis Life**-Server, von Grund auf in Node.js geschrieben. Das Team meldet sich über Steam an, alle Einstellungen werden im Browser vorgenommen, und das Panel protokolliert, was Spieler auf dem Server tun: wer wem Geld gegeben hat, welcher Job wie viel eingebracht hat, wer welches Auto geknackt hat.

> **Sprache der Oberfläche:** Das Panel ist derzeit auf **Türkisch**. Diese README gibt es auf Englisch, Türkisch und Deutsch.

## Funktionen

**Server & Spieler**
- **Steam-Login**: keine Passwörter. Teammitglieder werden per Steam64-ID hinzugefügt, jede Berechtigung ist ein eigener Schalter.
- **Live-BattlEye-RCON**: Online-Spieler, Nachricht, Kick, Ban/Unban, Sperren, Neustart, Herunterfahren, Live-Konsole mit Chat und Join/Leave.
- **Spieler**: Suche und Sortierung; Geld, Polizei-/Medic-/Admin-/Donator-Level, Lizenzen und Blacklist direkt in der Liste ändern; Inventar-Items geben oder löschen; Fahrzeuge geben, übertragen und wiederherstellen; Hauslager verwalten.
- **Sichere Änderungen bei Online-Spielern**: Altis Life schreibt Geld und Lizenzen eines Online-Spielers zurück in die Datenbank. Änderungen für Online-Spieler werden deshalb in eine Warteschlange gestellt und automatisch angewendet, sobald der Spieler den Server verlässt.
- **Rollback**: tägliche Sicherung jedes Spielers (Geld, Inventar, Lizenzen, Level, Fahrzeuge). Vorschau der Änderungen, dann nur die gewünschten Teile wiederherstellen.

**Vollständiges Spiel-Log**
- Jede Änderung in der Datenbank wird automatisch protokolliert (Geld, Fahrzeuge, Häuser, Lager, Lizenzen, Gangs, Fahndungsliste, Inventar). Auf dem Arma-Server muss nichts geändert werden.
- Mit dem optionalen [Server-Log-Modul](arma-module/README.md) erscheint zusätzlich jede Logzeile, die dein Server ohnehin schreibt: Verkäufe, Geldübergaben, Überweisungen, Überfälle, Polizeiaktionen, Verarbeitung, Käufe, Tode, Chat.
- **Geldfluss pro Spieler**: woher das Geld kam (Verkauf je Item, Job-Belohnungen, Überfälle …), wofür es ausgegeben wurde, **wer ihm Geld gegeben hat** und an wen er gezahlt hat.
- **Wirtschaftsseite**: Gesamtgeld im Zeitverlauf, welche Jobs Geld in die Wirtschaft bringen, die größten Geldflüsse zwischen Spielern, wie viel jeder Admin im Spiel und über das Panel verteilt hat.
- **Alarme** (im Menü und optional auf Discord): plötzliche Geldsprünge ohne protokollierte Quelle, Dupes/Cheats, Level-Änderungen außerhalb des Panels, Zweitaccounts.

**Moderation**
- **Bans**: zeitlich begrenzte oder permanente Spiel- und Chat-Bans mit Beweislink, optionalem BattlEye-Ban, automatischem Ablauf und vollständigem Verlauf.
- **Zweitaccount-Erkennung**: Alarm, wenn ein *anderer Steam-Account* von derselben IP joint (kein Fehlalarm, wenn derselbe Spieler neu verbindet; IP-Whitelist für Familien und Internetcafés).
- **Geräte-ID** (das Nächste an einer HWID, was Arma zulässt, Teil des Log-Moduls): verknüpft Steam-Accounts, die auf demselben PC genutzt werden. Joint der PC eines gebannten Spielers mit einem neuen Account, kann das Panel Alarm geben, den Spieler kicken oder ihn für dieselbe Dauer bannen.
- **Risiko-Karte** bei jedem Spieler: Alarme, Cheat-Logs, Kicks, Bans, Verwarnungen, Accounts mit derselben IP und demselben Gerät.
- Notizen, Erstattungen (das Geld wird wirklich ausgezahlt), Schutzliste, Steam ↔ BattlEye-GUID-Umrechner, geplante Ingame-Ankündigungen, Datenbank-Backups.

**Installation & Betrieb**
- Linux-Installation mit einem Befehl (Ubuntu/Debian): Node.js, PM2, Firewall, optional nginx + kostenloses SSL.
- Einrichtungsassistent mit 4 Schritten im Browser: Datenbank, RCON, Servername, erster Super-Admin.
- Schreibgeschützte JSON-API für Discord-Bots und Webseiten.
- Übernimmt Teammitglieder, Logs, Notizen und Erstattungen aus dem alten PHP-AdminPanel.

## Screenshots

| | |
|---|---|
| ![Dashboard](docs/images/dashboard.png) | ![Spieler — Geldfluss](docs/images/player.png) |
| **Dashboard** — Online-Spieler, Alarme, letzte Aktivitäten | **Spieler** — Risiko-Karte und Geldfluss |
| ![Spiel-Log](docs/images/gamelog.png) | ![Wirtschaft](docs/images/economy.png) |
| **Spiel-Log** — jede Spieleraktion, filterbar | **Wirtschaft** — woher das Geld kommt |
| ![Gleiches Gerät](docs/images/player-risk-device.png) | ![Live-Konsole](docs/images/console.png) |
| **Risiko-Karte** — (gebannter) Account auf demselben PC | **Live-RCON-Konsole** |
| ![Berechtigungen](docs/images/staff-permissions.png) | ![Bans](docs/images/bans.png) |
| **Team-Berechtigungen** — ein Schalter pro Aktion | **Bans** — zeitlich begrenzt, mit Beweis und Verlauf |

<p align="center"><img src="docs/images/mobile-dashboard.png" width="260" alt="Mobiles Dashboard"> &nbsp; <img src="docs/images/mobile-player.png" width="260" alt="Mobile Spielerseite"> &nbsp; <img src="docs/images/login.png" width="420" alt="Steam-Login"></p>

*Die Screenshots zeigen eine Demo-Datenbank mit erfundenen Spielern.*

## Voraussetzungen

- Linux-Server (Ubuntu 20.04+ / Debian 11+ für das Installationsskript). Das Panel selbst läuft überall, wo Node.js 18.17+ läuft.
- Die MySQL/MariaDB-Datenbank von Altis Life (die, die extDB3 nutzt).
- BattlEye-RCON auf dem Arma-Server aktiviert (`RConPort` und `RConPassword` in `beserver_x64.cfg`). Optional, aber für die Live-Funktionen nötig.

## Installation (Ubuntu / Debian)

```bash
git clone https://github.com/OeziDev/oezidev-armapanel /opt/armapanel
cd /opt/armapanel
sudo bash install.sh
```

Kein git? Über **Code › Download ZIP** herunterladen, nach `/opt/armapanel` entpacken und `sudo bash install.sh` ausführen.

Das Skript stellt zwei Fragen; bei beiden reicht Enter:

| Frage | Bedeutung |
|---|---|
| Panel-Port | Standard `8080`. Ist der Port belegt, wird ein freier gewählt. |
| Domain | z. B. `panel.example.de`. Mit Domain werden nginx und ein kostenloses Let's-Encrypt-Zertifikat eingerichtet. Ohne Domain läuft das Panel unter `http://SERVER_IP:8080`. |

Es installiert Node.js 20 (falls nötig), die Abhängigkeiten und PM2 (das Panel läuft im Hintergrund und startet beim Booten), öffnet die Firewall (wenn UFW aktiv ist) und richtet optional nginx + SSL ein. Am Ende zeigt es einen **Einrichtungslink**:

```
http://SERVER_IP:8080/setup?token=4f2a…
```

Öffne ihn im Browser und **gib ihn nicht weiter**: Wer die Einrichtung abschließt, besitzt das Panel.

Ohne Rückfragen: `sudo bash install.sh --port 8080 --domain panel.example.de --email du@example.de --yes`

### Einrichtungsassistent

1. **Datenbank**: Zugangsdaten der Altis-Life-MySQL. Das Panel legt eigene Tabellen mit dem Präfix `panel_` an und verändert die Tabellen des Spiels nicht.
2. **Server (RCON)**: IP des Arma-Servers, `RConPort` und `RConPassword`. Ist der Server offline, kannst du den Schritt überspringen; das Panel verbindet sich, sobald er läuft.
3. **Panel**: Servername und Währung. Die Level-Grenzen für Polizei, Medic, Admin und Donator werden aus der Datenbank erkannt.
4. **Super-Admin**: auf „Steam ile giriş yap“ (mit Steam anmelden) klicken. Dieser Steam-Account wird Super-Admin.

Weitere Teammitglieder fügst du danach auf der Seite **Personel** per Steam64-ID hinzu und schaltest die nötigen Berechtigungen frei.

> Die Adresse, unter der du die Einrichtung durchführst, wird die feste Adresse des Panels; der Steam-Login kehrt immer dorthin zurück. So kann ein Steam-Login einer anderen Seite nicht auf dein Panel übertragen werden. Kommt später eine Domain hinzu, aktualisiert `sudo bash install.sh --domain ...` die Adresse; manuell über **Ayarlar › Genel › Panel adresi** oder `node src/cli.js set-url https://...`.

### Arma-Server und MySQL auf einem anderen Rechner

Das Panel kann auf einem Linux-VPS laufen, während Arma-Server und MySQL auf einem anderen (z. B. Windows-)Rechner laufen.

```sql
CREATE USER 'armapanel'@'PANEL_VPS_IP' IDENTIFIED BY 'ein-starkes-passwort';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX ON arma3database.* TO 'armapanel'@'PANEL_VPS_IP';
FLUSH PRIVILEGES;
```

- In `my.ini` / `my.cnf` muss `bind-address = 0.0.0.0` stehen.
- In der Firewall TCP 3306 und den RCON-Port (UDP) **nur für die IP des Panels** öffnen.
- Nicht den MySQL-Benutzer `root` verwenden.

## Server-Log-Modul (optional)

Ohne Modul sieht das Panel, **was** sich in der Datenbank geändert hat. Das Modul liefert das **Warum**: Es schickt die Logzeilen, die dein Server ohnehin schreibt (A3Log usw.), zusätzlich ans Panel. Darauf bauen Geldfluss, Job-Einnahmen, Polizei- und Kriminalitäts-Logs sowie die Geräte-ID auf.

Die Einrichtung besteht aus drei kleinen Schritten (eine Server-Funktion, eine Zeile in deiner Log-Funktion, eine Zeile in `CfgRemoteExec.hpp`): siehe **[arma-module/README.md](arma-module/README.md)**. Das Zeilenformat und alle Bezeichnungen, die das Panel versteht, stehen in [arma-module/LOG-FORMAT.md](arma-module/LOG-FORMAT.md).

## Berechtigungen

Jedes Teammitglied hat eigene Schalter, Änderungen gelten sofort:

- **Spieler**: ansehen, Bargeld/Bank, Polizei, Medic, Ingame-Admin, Donator, Lizenzen, Blacklist, Inventar, Rollback
- **Server (RCON)**: Online-Liste, Nachricht, Kick, Ban/Unban, Live-Konsole, freie Befehle, Sperren, Neustart, Herunterfahren
- **Spielwelt**: Fahrzeuge, Gangs, Häuser, Fahndungsliste (ansehen / bearbeiten getrennt)
- **Moderation**: Spiel-Bans, Notizen, Erstattungen, ausstehende Aktionen, Schutzliste, Steam/GUID, Admin-Statistik
- **Spiel-Log**: allgemeines Log, Geld-Logs + Wirtschaft, Chat, IP-Adressen, CSV-Export
- **Panel**: Logs, Teamverwaltung, Einstellungen, Ankündigungen, Backups

Der **Super-Admin** darf alles. Wer das Team verwalten darf, kann nur Berechtigungen vergeben, die er selbst hat. Der letzte Super-Admin kann nicht gelöscht werden.

## API

Schreibgeschützte JSON-API für Discord-Bots oder Webseiten. Aktivierung unter **Ayarlar › API**.

```
GET /api/v1/status            Serverstatus + Online-Spieler
GET /api/v1/stats             Spieler, Fahrzeuge, Gangs, Häuser, Gesamtgeld
GET /api/v1/player/<steam64>  Spielerinfo
GET /api/v1/richlist?limit=10
GET /api/v1/wanted
GET /api/v1/gangs
Header: Authorization: Bearer <API_KEY>
```

## Wartung

```bash
pm2 logs armapanel                              # Live-Log
pm2 restart armapanel                           # Neustart
cd /opt/armapanel && git pull && sudo bash update.sh   # auf die neueste Version aktualisieren
node src/cli.js add-admin 7656119XXXXXXXXXX     # Account zum Super-Admin machen, wenn du ausgesperrt bist
node src/cli.js set-url https://panel.example.de
node src/cli.js set-port 8081                   # danach: pm2 restart armapanel
```

- In `config/` liegen Datenbankverbindung und geheime Schlüssel (`config.json`, nur für root lesbar). Nicht löschen und nicht weitergeben. Der Ordner ist nicht Teil des Repositorys, `git pull` fasst ihn nicht an.
- Für ein Backup reichen `config/config.json` und die `panel_*`-Tabellen. Zusätzlich erstellt das Panel tägliche Datenbank-Backups (**Ayarlar › Yedekler**).

## Lokale Entwicklung (Windows / VS Code)

1. **Node.js 20 LTS** und eine lokale MySQL installieren (XAMPP, WAMP oder MySQL). Einen Altis-Life-Dump in eine leere Datenbank importieren.
   > Ein lokales Panel nicht mit der Live-Datenbank verbinden: Der Assistent speichert `http://localhost:8080` als Panel-Adresse, und der Steam-Login des Live-Panels würde nicht mehr funktionieren.
2. `npm install`, dann in VS Code **F5** („ArmaPanel'i başlat“) oder `npm run dev`.
3. Den im Terminal angezeigten Link `http://localhost:8080/setup?token=…` öffnen. Der Steam-Login funktioniert auch auf localhost.

## Lizenz

ArmaPanel ist freie Software unter der **GNU Affero General Public License v3.0** ([LICENSE](LICENSE)) mit zusätzlichen Bedingungen nach Abschnitt 7 ([NOTICE](NOTICE)):

- Der Hinweis **„Developed by OeziDev“** in der Fußzeile muss auf jeder Seite sichtbar bleiben. Das Aussehen darfst du ändern, den Hinweis aber nicht entfernen oder verstecken. Das Panel prüft das auch selbst.
- Veränderte Versionen müssen als verändert gekennzeichnet sein und auf dieses Repository verlinken.
- Wer eine veränderte Version anderen bereitstellt (z. B. dem eigenen Team), muss ihnen den veränderten Quellcode anbieten.

Im Rahmen dieser Bedingungen darfst du das Panel auf jedem Server einsetzen, kommerziell oder nicht, und beliebig anpassen.

## Support

Fragen, Fehler, Ideen: ein [Issue](https://github.com/OeziDev/oezidev-armapanel/issues) eröffnen oder auf den **[OeziDev-Discord](https://discord.gg/JNnkdBN5GP)** kommen.

<p align="center"><sub>Developed by <a href="https://discord.gg/JNnkdBN5GP">OeziDev</a></sub></p>
