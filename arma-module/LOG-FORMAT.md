# Log line format

ArmaPanel turns every line written by `DB_fnc_panelLog` into a game-log event. This page lists what the parser (`src/serverlog.js`) understands, so you can write lines that show up correctly — including the money flow ("who gave the money", "which job paid").

## Shape of a line

```
Name(SteamUID) - Label - Key:Value - Key:Value - ...
```

| Part | Meaning |
|---|---|
| `Name(SteamUID)` at the start | The player who did the action (`pid`). |
| `Label` | What happened. Decides the money-flow direction and the category (tables below). |
| `Key:Value` | Details. Shown in the log as `Key: Value`. |
| A second `Name(SteamUID)` in any value | The other party (`tpid`): who received the money, the victim, the vehicle owner… |

**Money amount** is read from the first key that exists, in this order: `Kazanç` (income), `Fiyat` (price), `Alınan Ödül` (reward), `Miktar` (amount). On lines that also have an `Eşya` / `Item` key, `Miktar` is treated as a quantity, not money. `Miktar` × `BirimFiyat` is used for `vItemBuyLog`.

Numbers may contain separators: `1,250,000TL`, `1.250.000 TL` and `1250000` are all read as 1 250 000.

## Category (the second parameter)

The category is the same name you pass to A3Log. It decides the game-log tab:

| Category | Game-log tab |
|---|---|
| `ParaLog`, `AdminParaLog` | Para (money). `AdminParaLog` marks the giver as an admin. |
| `IsLog`, `vItemBuyLog`, `SilahLog` | Ticaret & Meslek (trade & jobs) |
| `AracLog`, `HurdaLog` | Araç (vehicles) |
| `EvLog` | Ev & Depo (houses & storage) |
| `EsyaLog`, `ItemLog`, `vItemGiveLog` | Eşya hareketi (item movement) |
| `OlumLog` | Ölüm & Revive |
| `DigerLog`, `RedZoneLog` | Suç & Soygun (crime) |
| `BugLog`, `HileLog` | Hile & Bug — **always raises an alarm** |
| `AdminLog` | Oyun içi admin |
| `ChatLog`, `MessageLog` | Chat |
| `ServerInfoLog` | Giriş / Çıkış |
| `CihazLog` | Device ID (see `mission/armapanel_device.sqf`) — not shown as a row, stored in `panel_devices` |

Some labels move a line to a better tab regardless of the category: `Polis …`, `Kelepçe…`, `Üst Araması` → Polis & Medic; `…Maymuncuk…` → Suç; `Anahtar …` → Araç; `Çete …` → Çete; `Lisans Satın Alma` → Lisans.

## Money-flow labels

Direction is from the point of view of the player at the start of the line: **+** money came in, **−** money went out, **0** no money moved. *Mirror* means the other party gets the opposite flow (the giver's −2,000 is the receiver's +2,000), so one line is enough for both players.

| Label starts with | Direction | Source shown in the panel | Mirror (other party) |
|---|---|---|---|
| `Atm Para …` | 0 | ATM | |
| `Çete Para Yatırma` / `Çete Para Çekme` | − / + | gang bank deposit / withdraw | |
| `Elden Para Verme` | − | gave cash | received cash (from admin when `AdminParaLog`) |
| `Para Transferi` | − | bank transfer sent | bank transfer received |
| `Para Transferi(Alıcı)` | 0 | receiver's copy — ignored for totals | |
| `Oyuncu Soygunu` | + | robbed a player | was robbed |
| `Taksi Ücreti …` | + | taxi fare | paid taxi fare |
| `Emlaktan Ev Alma` | − | bought house via estate agent | sold house |
| `2.El Araç Satın Alma` | − | bought used vehicle | sold used vehicle |
| `Eşya Satış` | + | item sale: *item name* | |
| `Eşya İşleme` | 0 (− with `Fiyat`) | processing: *process name* | |
| `Benzin Satış`, `DP Görevi` | + | fuel sale, delivery mission | |
| `… Çekme Ödülü`, `… El Koyma Ödülü`, `Medic Canlandırma …` | + | towing / seizure / revive pay | |
| `Polis Kanıt …`, `Polis … Araması`, `Polis Ev Baskını`, `Polis Ceza Tahsilatı` | + | police income | |
| `… Ödülü` (any reward), `… Soygunu` (any robbery) | + | label | |
| `Yerden Para Alma`, `Ev Satış`, `Garajda Araç Satışı`, `Hurdacı Araç Satışı`, `… İadesi` | + | label | |
| `Ceza Ödeme` | − | paid police fine | |
| `Lisans Satın Alma` | − | license purchase | |
| `Çete Kurma`, `Çete Kapasite …` | − | gang costs | |
| `Plaka Değiştirme`, `Araç Modifiye`, `Araç Tamiri`, `Helikopter Bakımı`, `Araç Çıkarma Ücreti` | − | vehicle costs | |
| `Araç Satın Alma`, `Araç Kiralama`, `Akaryakıt Alma`, `Benzin Bidonu …`, `Virtual Item Satın Alma`, `Silah Dükkanı …` | − | purchases | |
| anything ending in `Satın Alma`, `Ev Alma`, `Tedavisi`, `Ücreti`, `Bedeli` | − | label | |

Any other label still works: with a `Kazanç` key it counts as income, with a `Fiyat` key as an expense (or income if the label contains *Satış*). Lines without an amount are logged with direction 0.

## Adding your own labels

The labels are Turkish because the panel was built for Turkish Altis Life servers. If your mission logs in another language, add rules to `FLOW` and `CAT_RULES` at the top of `src/serverlog.js` — one line per label, same format as the existing ones. Old log rows are re-classified automatically once (setting `gamelog_flow_backfill`).
