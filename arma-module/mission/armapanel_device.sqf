/*
    File: armapanel_device.sqf
    Author: OeziDev (ArmaPanel) — https://github.com/OeziDev/oezidev-armapanel
    License: AGPL-3.0-only

    Device ID (closest thing to a HWID Arma allows): a random 32-char ID is written once
    into the player's Arma profile and sent on every join. Switching Steam accounts on the
    same PC keeps the same profile, so the panel can link those accounts.
    Deleting the Arma profile resets it — treat it as a strong hint, not proof.

    Usage (initPlayerLocal.sqf, at the end):
        [] execVM "armapanel_device.sqf";
*/
waitUntil {uiSleep 2; !isNull player && {getPlayerUID player != ""}};
uiSleep 15;
private _cid = profileNamespace getVariable ["ll_panel_cid",""];
if (!(_cid isEqualType "") || {count _cid != 32}) then {
    _cid = "";
    for "_i" from 1 to 32 do {_cid = _cid + ("0123456789abcdef" select [floor random 16,1])};
    profileNamespace setVariable ["ll_panel_cid",_cid];
    saveProfileNamespace;
};
private _res = getResolution;
private _line = format ["%1(%2) - Cihaz - id:%3 - ekran:%4x%5 - dil:%6",
    player getVariable ["realname",name player],getPlayerUID player,_cid,_res select 0,_res select 1,language];
[_line,"CihazLog"] remoteExecCall ["DB_fnc_panelLog",2];
