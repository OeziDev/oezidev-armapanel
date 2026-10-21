/*
    ArmaPanel — example log lines you can add to your mission (client side).
    The panel understands lines in this shape:

        Name(SteamUID) - Label - Key:Value - Key:Value ...

    • "Kazanç" (income) or "Fiyat" (price) holds the money amount → money flow direction.
    • A second "Name(SteamUID)" anywhere in the line becomes the other party (who got the money, the victim ...).
    • See arma-module/LOG-FORMAT.md for every label the panel already knows.

    These examples call the panel directly. If your mission already has a log helper
    (e.g. one that calls A3Log), just add the remoteExecCall line inside that helper instead.
*/

// Selling an item at a trader (fn_virt_sell.sqf, after the money is added):
private _line = format ["%1(%2) - Eşya Satış - Eşya:%3 - Miktar:%4 - Kazanç:%5TL",
    player getVariable ["realname",name player],getPlayerUID player,localize _name,_amount,_price];
[_line,"IsLog"] remoteExecCall ["DB_fnc_panelLog",2];

// Giving money to another player (fn_giveMoney.sqf):
private _line = format ["%1(%2) - Elden Para Verme - Verilen:%3(%4) - Miktar:%5TL",
    player getVariable ["realname",name player],getPlayerUID player,
    _unit getVariable ["realname",name _unit],getPlayerUID _unit,_amount];
[_line,"ParaLog"] remoteExecCall ["DB_fnc_panelLog",2];

// Buying a license (fn_buyLicense.sqf):
private _line = format ["%1(%2) - Lisans Satın Alma - Lisans:%3 - Fiyat:%4TL",
    player getVariable ["realname",name player],getPlayerUID player,localize _displayName,_price];
[_line,"ParaLog"] remoteExecCall ["DB_fnc_panelLog",2];

// A police action without money (fn_arrestAction.sqf):
private _line = format ["%1(%2) - Polis Hapse Atma - Tutuklanan:%3(%4)",
    player getVariable ["realname",name player],getPlayerUID player,
    _unit getVariable ["realname",name _unit],getPlayerUID _unit];
[_line,"DigerLog"] remoteExecCall ["DB_fnc_panelLog",2];
