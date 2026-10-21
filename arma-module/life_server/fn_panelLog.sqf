#include "\life_server\script_macros.hpp"
/*
    File: fn_panelLog.sqf
    Author: OeziDev (ArmaPanel) — https://github.com/OeziDev/oezidev-armapanel
    License: AGPL-3.0-only

    Description:
    Writes one log line into the `panel_serverlog` table. ArmaPanel reads that table,
    turns every line into a game-log event and deletes it.
    Call it next to your existing log call (A3Log, diag_log, ...). It does not replace them.

    Parameters:
        0: STRING  log line   e.g. "Name(76561190000000001) - Eşya Satış - Eşya:Elmas - Miktar:5 - Kazanç:24000TL"
        1: STRING  category   e.g. "ParaLog", "IsLog", "OlumLog" (see arma-module/LOG-FORMAT.md)

    Called on the server:   [_line,_category] call DB_fnc_panelLog;
    Called from a client:   [_line,_category] remoteExecCall ["DB_fnc_panelLog",2];
                            (add F(DB_fnc_panelLog,SERVER) to CfgRemoteExec.hpp)
*/
params [
    ["_log","",[""]],
    ["_cat","",[""]]
];
if (!isServer || {_log isEqualTo ""}) exitWith {};

private _sender = "";
private _blocked = false;
if (isRemoteExecuted && {remoteExecutedOwner > 2}) then {
    private _owner = remoteExecutedOwner;
    // Flood protection: max 40 lines per client every 10 seconds
    private _key = format ["ap_rl_%1",_owner];
    private _st = missionNamespace getVariable [_key,[0,0]];
    if ((diag_tickTime - (_st select 0)) > 10) then {_st = [diag_tickTime,0]};
    _st set [1,(_st select 1) + 1];
    missionNamespace setVariable [_key,_st];
    if ((_st select 1) > 40) then {_blocked = true};
    // The Steam UID of the client that really sent the line (the panel flags lines sent "in someone else's name")
    {
        if ((owner _x) isEqualTo _owner) exitWith {_sender = getPlayerUID _x};
    } forEach allPlayers;
};
if (_blocked) exitWith {};

if (count _log > 2000) then {_log = _log select [0,2000]};
_log = (_log splitString "\") joinString "/";
_log = [_log] call DB_fnc_mresString;
_cat = [_cat select [0,32]] call DB_fnc_mresString;

private _query = format ["INSERT INTO panel_serverlog (cat, line, sender) VALUES ('%1','%2','%3')",_cat,_log,_sender];
// Standard Altis Life 5.x signature. If your DB_fnc_asyncCall needs extra parameters, add them here.
[_query,1] call DB_fnc_asyncCall;
