// cards.js — every card in the game, as the engine uses it.
// Ported from the Python simulator (cards.py) for rules v41. Cards are created in the same order as
// in Python, because that order decides how the decks come out of the shuffle.
//
// Each card has:
//   name, side ("A" Axis / "L" Allies), era (1-3)
//   sym   [oil, materials, cash]  the resource symbols (value = their total)
//   cost  [oil, materials, cash]  the event cost BEFORE the "-1 for events costing 2+" rule
//                                 (the engine applies that; printed costs in the docs already include it)
//   kind  op, bigop, warplan, prod, naval, air, cmd, diplo, intel, research (and "region" for region cards)
//   eff   a list of effects, each a small array, e.g. ["ops", 2, 1, ["E1","E2"], ["Poland"]]
//           ops:    [ "ops", number of battles, first-battle bonus, target regions (null = any), neutral countries it may invade, extras ]
//           place:  [ "place", light, heavy, where ]   where = "industry", "front" or a list of regions
//           upg:    [ "upg", units, armour quality ]
//           track:  [ "track", track name, steps ]
//           op:     [ "op", US opinion steps ]
//           res / enemy_res: [ kind, [oil, materials, cash] ]
//           vp, special, nuc, nuc_enemy
//   pre   a function (g, s) => true/false: can side s play the event now?
//   prio  how keen the computer player is on it (also used to pick what to buy)
//   where "deck" (starting deck), "row" (war plan row), "hand", "market" or "unlock"
//
// For VB programmers: "(g, s) => ..." is a small unnamed function (like a one-line Function in VB).
// "g" is the game object and "s" the side playing the card.

import { A, L, N } from "./map.js";

const EAST_A = ["E1", "E2", "E3", "E4", "E5", "E15", "E16", "E17", "G4", "G6", "G5", "G1"]; // Axis-held east (Allied targets)
const EAST_L = ["E2", "E3", "E5", "E6", "E7", "E8", "E9", "E10", "E11", "E12", "E13", "E14"]; // Soviet regions (Axis targets)

// Small building blocks for prerequisites.
const P = (...conds) => (g, s) => conds.every((c) => c(g, s));
const always = () => true;
const west = (g) => g.flags.west_war;
const italy = (g) => g.flags.italy_war;
const ussr = (g) => g.flags.ussr_war;
const no_ussr = (g) => !g.flags.ussr_war;
const fallen = (g) => g.flags.france_fallen;
const not_fallen = (g) => !g.flags.france_fallen;
const uswar = (g) => g.flags.us_war;
const winter = (g) => g.winter();
const not_winter = (g) => !g.winter();
const pact = (g) => g.flags.pact;
const ctrl = (r, who) => (g) => g.reg[r].ctrl === who;
const us_at_least = (k) => (g) => g.us >= k;
const track_le = (tr, v) => (g) => g.track[tr] <= v;
const track_ge = (tr, v) => (g) => g.track[tr] >= v;
const has_units = (r, who) => (g) => g.units(r, who) > 0;
const once = (key) => (g) => !g.usedOnce.has(key);

// Card lifespans for Era 1 (from era1-cards.md). Era 2-3 cards: see lifespan() in game.js.
export const LIFESPAN = {
  "A-13 Cruiser tank": "Lasting", "Afrika Korps": "One-shot (stays face up)", "America First": "By autumn 1941",
  "Army Expansion": "Lasting", "Atlantic Charter": "One-shot", "BEF arrives in France": "One-shot",
  "Balkan crisis": "One-shot", "Baltic pressure": "One-shot", "Barbarossa": "One-shot", "Battle of Britain": "One-shot",
  "Berlin raid": "Lasting", "Blitzkrieg": "Lasting", "Bombe": "Lasting", "Bribing Spanish generals": "One-shot",
  "Captured plans (Mechelen incident)": "One-shot, by spring 1940", "Compass": "One-shot", "Convoy escorts": "Lasting",
  "Danzig ultimatum": "One-shot, by winter 1939/40", "Dynamo": "One-shot", "Elser bomb": "One-shot", "Fall Gelb": "One-shot",
  "Fall Rot": "One-shot, by summer 1941", "Fall Weiss": "One-shot", "Four-Power Pact": "One-shot",
  "General Winter": "One-shot, by winter 1941/42", "German-Soviet Pact": "One-shot", "German-Soviet Trade Agreement": "One-shot",
  "Greco-Italian War": "One-shot", "Greek counter-offensive": "One-shot", "Heavy water plant": "One-shot",
  "Hold the Line": "Lasting", "Hungary joins": "One-shot", "Hurricane": "Lasting", "Italian invasion of Egypt": "One-shot",
  "Lend-Lease": "One-shot", "Local Offensive": "Lasting", "MAUD Report": "One-shot", "Marita": "One-shot",
  "Mercury": "One-shot, by autumn 1941", "Operation Countenance": "One-shot", "Panzer III": "Lasting",
  "Peking Plan": "One-shot, by autumn 1939", "Polish air defence": "By autumn 1939", "Romania joins": "One-shot",
  "Romanian oil grab": "One-shot, by winter 1940/41", "Seelöwe": "One-shot, by spring 1941", "Siberian reserves": "One-shot",
  "Soviet counter-offensive": "One-shot, by winter 1941/42", "Soviet factory evacuation": "One-shot",
  "Soviet occupation of eastern Poland": "One-shot", "Soviet pre-emptive strike": "One-shot",
  "Spain (Hendaye meeting)": "One-shot", "Spitfire": "Lasting", "Strike West first": "One-shot, by spring 1940",
  "StuG assault guns": "Lasting", "T-34": "Lasting", "Taifun": "One-shot, by winter 1941/42",
  "The Blitz": "One-shot, by spring 1941", "Tizard Mission": "One-shot", "Tripartite Pact": "One-shot",
  "Type VIIC U-boat": "Lasting", "Unrestricted submarine warfare": "Lasting", "Uranium Committee": "One-shot",
  "Uranverein": "One-shot", "Venlo incident": "One-shot", "Wasserkante": "One-shot, by winter 1939/40",
  "Weserübung": "One-shot", "Winter War": "One-shot, by spring 1940", "Worek Plan": "By autumn 1939",
};

// Build every card for one game. R is the rules settings object.
// buildCards(R, true, n) returns only the successor cards, numbered from n (see the end of this function).
export function buildCards(R, late = false, firstId = 0) {
  const C = [];
  const add = (name, side, era, sym, cost, kind, eff, pre = null, prio = 1, where = "market", copies = 1) => {
    if (R.prio_override && name in R.prio_override) prio = R.prio_override[name];
    if ((R.cut_cards || []).includes(name)) return; // cards cut in testing
    if (R.copies && name in R.copies) copies = R.copies[name];  // test only: a different number of copies
    if (name === "Me 262" && (R.fix16 || []).includes("me262")) eff = [...eff, ["special", "jets"]];
    for (let i = 0; i < copies; i++) {
      C.push({ id: C.length, name, side, era, sym, cost, kind, eff, pre: pre || always, prio, where });
    }
  };

  const LO = [["ops", 1, 0, null, []]];
  // ------------------------------------------------------------------ AXIS ERA 1
  add("Local Offensive", A, 1, [1, 0, 0], [1, 0, 0], "op", LO, west, 1, "deck", 3);
  add("Army Expansion", A, 1, [0, 2, 0], [0, 1, 0], "prod", [["place", 2, 0, "industry"]], null, 1, "deck");
  add("Panzer III", A, 1, [1, 1, 0], [0, 1, 0], "prod", [["upg", 1, 1]], null, 1, "deck", 2);
  add("StuG assault guns", A, 1, [0, 2, 0], [0, 1, 0], "prod", [["place", 0, 1, "industry"]], null, 1, "deck");
  add("Type VIIC U-boat", A, 1, [1, 1, 0], [0, 1, 0], "naval", [["track", "atl", 1], ["special", "convoy"]], west, 1, "deck", 2);
  add("Fall Weiss", A, 1, [2, 2, 0], [4, 1, 0], "warplan", [["special", "fallweiss"], ["ops", 2, 1, ["E1", "E2"], ["Poland"]]],
    // weiss_after_west (TEST, 25 Dec): after Strike West first, Fall Weiss may still be played against a Poland that has joined the Allies
    (g) => g.reg.E1.ctrl === N || (!!g.R.weiss_after_west && !!g.stats.played["Strike West first"] && !g.stats.played["Fall Weiss"] && g.reg.E1.ctrl === L), 5, "row");
  // sw_cost (TEST, 25 Dec): a cheaper Strike West first
  add("Strike West first", A, 1, [2, 2, 0], R.sw_cost || [5, 1, 0], "warplan", [["special", "strikewest"], ["ops", 3, 1, ["W3", "W2"], ["LowC"]]],
    (g) => !g.flags.west_war && g.t >= (g.R.sw_from ?? g.R.gelb_from ?? 0), 4, "row");   // sw_from (TEST, 25 Dec): Strike West first from an earlier season than Fall Gelb;   // gelb_from (test): no attack in the West before that season
  add("Romanian oil grab", A, 1, [2, 0, 1], [3, 0, 0], "warplan", [["special", "oilgrab"], ["ops", 1, 1, ["E16"], ["Romania"]]],
    P((g) => g.reg.E16.ctrl === N, (g) => g.reg.E1.ctrl !== N, (g) => g.t >= (g.R.oilgrab_from ?? 0)), 3, "row");   // oilgrab_from (TEST): not before that season
  add("Danzig ultimatum", A, 1, [0, 0, 2], [0, 0, 2], "warplan", [["special", "danzig"]], P((g) => !g.flags.west_war, ctrl("G6", N)), 2, "row");
  add("German-Soviet Pact", A, 1, [1, 1, 1], [0, 0, 1], "diplo", [["special", "pact"]],
    R.pact_any ? (g) => !g.flags.ussr_war : P((g) => !g.flags.west_war, no_ussr), 5, "hand");
  add("Wasserkante", A, 1, [1, 1, 0], [1, 0, 0], "op", [["ops", 1, 1, ["E1", "E2"], []], ["op", 1]],
    (g) => g.disputed("E1") || g.disputed("E2"), 1, "unlock");
  add("Weserübung", A, 1, [2, 1, 0], [3, 0, 0], "op", [["special", "weser"], ["ops", 2, 0, ["W5"], ["Norway"]]], P(west, ctrl("W5", N)), 3);
  add("Fall Gelb", A, 1, [2, 2, 0], [5, 2, 0], "bigop", [["special", "gelb"], ["ops", 3, 1, ["W3", "W2", "W4"], ["LowC"]]],
    P(west, not_fallen, (g) => g.t >= (g.R.gelb_from ?? 0)), 5, R.gelb_row ? "row" : "market");
  add("Fall Rot", A, 1, [2, 1, 0], [3, 1, 0], "op", [["ops", 2, 1, ["W2", "W4"], []]], P(west, not_fallen), 5, "unlock");
  add("Seelöwe", A, 1, [2, 2, 0], [6, 2, 0], "bigop", [["ops", (R.seelowe_ops || [1, 0])[0], (R.seelowe_ops || [1, 0])[1], ["W1"], [], { sea: true }]],   // seelowe_ops (TEST): [battles, bonus]
    P(fallen, (g) => g.track.wair <= -(g.t >= (g.R.b4_from ?? 0) ? g.R.seelowe_air ?? 3 : 3), (g) => g.track.ch <= -(g.R.seelowe_ch ?? 2), R.seelowe_winter ? always : not_winter), 1);   // seelowe_air: 2 in the browser game
  add("Marita", A, 1, [2, 1, 0], [3, 1, 0], "op", [["special", "marita"], ["ops", 2, 0, ["M7", "M8"], ["Yugo", "Greece"]]],
    P(italy, (g) => g.reg.M7.ctrl !== A || g.reg.M8.ctrl !== A), 3, "unlock");
  add("Mercury", A, 1, [2, 1, 0], [2, 0, 0], "op", [["ops", 1, 0, ["M5"], [], { sea: true, air: true }]],
    P(ctrl("M8", A), (g) => g.track.mair <= -((g.t >= (g.R.b4_from ?? 0) ? g.R.mercury_air : null) ?? g.R.ab_lvl ?? 3), not_winter), 1, "unlock");   // mercury_air: 1 in the browser game
  add("Barbarossa", A, 1, [2, 2, 0], [6, 3, 0], "bigop", [["special", "barbarossa"], ["ops", 4, 1, EAST_L, []]],
    P(no_ussr, fallen), 5, R.barb_row ? "row" : "market");
  add("Taifun", A, 1, [2, 1, 0], [4, 0, 0], "op", [["ops", 2, 0, ["E9", "E8", "E6", "E10"], []]], ussr, 4, "unlock");
  add("Four-Power Pact", A, 1, [1, 0, 2], [0, 0, 2], "diplo", [["special", "fourpower"]],
    P(no_ussr, (g) => g.flags.dnach_seeded, once("fourpower")), 1);
  add("Italian invasion of Egypt", A, 1, [1, 1, 0], [2, 0, 0], "op", [["ops", 1, 0, ["M11"], []]], italy, 3, "unlock");
  add("Greco-Italian War", A, 1, [1, 1, 0], [2, 0, 0], "op", [["ops", 1, 0, ["M8"], ["Greece"]]], P(italy, ctrl("M8", N)), 2, "unlock");
  add("Afrika Korps", A, 1, [1, 2, 0], [2, 1, 0], "prod", [["place", 0, R.afrika_units ?? 2, ["M10"]], ["special", "afrika"]],   // (afrika_units: TEST switch)
    R.afrika_land ? P(italy, (g) => g.reg.M10.ctrl !== N && (g.reg.M10.ctrl === A || g.track.med < (R.afrika_land.med ?? 99))) : P(italy, has_units("M10", A), ctrl("M10", A)), 3, "unlock");   // (afrika_land: TEST switch, see game.js)
  add("German-Soviet Trade Agreement", A, 1, [1, 1, 0], [0, 0, 1], "diplo", [["special", "trade"]], P(pact, no_ussr), 3, "unlock");
  add("Tripartite Pact", A, 1, [0, 0, 2], [0, 0, 1], "diplo", [["op", 1]], italy);
  add("Romania joins", A, 1, [1, 0, 1], R.romania_cost || [0, 0, 2], "diplo", [["special", "romania"]], P(ctrl("E16", N), (g) => !(g.R.oilgrab_hostile && g.flags.romania_hostile),
      (g) => g.t >= (g.R.romania_from ?? 0), (g) => !g.R.romania_after_france || fallen(g)), 4);   // oilgrab_hostile: not after a failed oil grab
  //   romania_from: t (TEST) - Romania will not join before season t;  romania_after_france (TEST) - only once France has fallen.
  //   (Adam, 25 Dec 2026 "2": even out the two ways to Romania's oil. Waiting for Romania to join beat the oil grab by 7 points.)
  add("Hungary joins", A, 1, [0, 1, 1], [0, 0, 1], "diplo", [["special", "hungary"]], ctrl("E15", N), 3);
  add("Spain (Hendaye meeting)", A, 1, [0, 0, 2], [0, 0, 2], "diplo", [["special", "hendaye"]], ctrl("W7", N));
  add("America First", A, 1, [0, 0, 1], [0, 0, 1], "diplo", [["op", -1]], (g) => !g.flags.us_war, 2);
  add("Blitzkrieg", A, 1, [1, 1, 0], [1, 0, 0], "cmd", [["special", "blitz"]], west, 2);
  add("Unrestricted submarine warfare", A, 1, [1, 1, 0], [1, 0, 0], "naval", [["track", "atl", 1], ["enemy_res", [0, 0, 1]], ["op", 1]], west);
  add("Venlo incident", A, 1, [0, 0, 1], [0, 0, 1], "intel", [], null, 1, "unlock");
  add("The Blitz", A, 1, [2, 1, 0], [3, 0, 0], "op", [["enemy_res", [0, 2, 0]], ["vp", 1], ["op", 1]], west, 1, "unlock");
  add("Uranverein", A, 1, [0, 0, 2], [0, 0, 2], "research", [["nuc", 1], ["track", "ww", 1]], null, 3);
  add("Heavy water plant", A, 1, [0, 1, 1], [0, 1, 1], "research", [["nuc", 1]], P(ctrl("W5", A), (g) => g.nuc.A >= 1), 3, "unlock");

  // ------------------------------------------------------------------ ALLIES ERA 1
  add("Local Offensive", L, 1, [1, 0, 0], [1, 0, 0], "op", LO, (g) => g.flags.west_war || g.flags.ussr_war, 1, "deck", 2);
  add("Hold the Line", L, 1, [0, 1, 0], [0, 0, 0], "cmd", [["special", "hold"]], null, 1, "deck", 2);
  add("Army Expansion", L, 1, [0, 2, 0], [0, 1, 0], "prod", [["place", 2, 0, "industry"]], null, 1, "deck");
  add("A-13 Cruiser tank", L, 1, [1, 1, 0], [0, 1, 0], "prod", [["upg", 1, 1]], null, 1, "deck");
  add("Hurricane", L, 1, [1, 1, 0], [0, 1, 0], "air", [["track", "wair", 1]], null, 1, "deck");
  add("Convoy escorts", L, 1, [0, 1, 1], [0, 1, 0], "naval", [["track", "atl", 1]], null, 1, "deck");
  add("Polish air defence", L, 1, [0, 1, 0], [0, 0, 0], "cmd", [["special", "holdpoland"]], (g) => (g.R.poland_early ? g.t <= 1 && g.reg.E1.ctrl !== A : g.flags.poland_attacked && g.reg.E1.ctrl === L), 1, R.poland_early ? "hand" : "unlock");   // poland_early (TEST, 26 Dec): in the Allied hand from the start, playable before the attack
  add("Worek Plan", L, 1, [1, 0, 0], [0, 0, 0], "cmd", [["special", "holdpoland"]], (g) => (g.R.poland_early ? g.t <= 1 && g.reg.E1.ctrl !== A : g.flags.poland_attacked && g.reg.E1.ctrl === L), 1, R.poland_early ? "hand" : "unlock");   // poland_early (TEST, 26 Dec): in the Allied hand from the start, playable before the attack
  add("Peking Plan", L, 1, [1, 1, 0], [0, 0, 0], "naval", [["track", "atl", 1]], (g) => g.flags.poland_attacked, 1, "unlock");
  add("Dynamo", L, 1, [2, 0, 1], [2, 0, 0], "op", [["special", "dynamo"]], P(not_fallen, (g) => g.units("W2", A) > 0), 3, "unlock");
  add("Battle of Britain", L, 1, [1, 1, 1], [0, 2, 0], "air", [["special", "bob"]], P(fallen, once("bob")), 5);
  add("Berlin raid", L, 1, [1, 0, 1], [1, 0, 0], "air", [["track", "bomb", 1]], west, 1, "unlock");
  add("Compass", L, 1, [2, 1, 0], [2, 1, 0], "op", [["ops", R.compass_battles ?? 2, 1, ["M10"], []]], italy, 4, "unlock");   // (compass_battles: TEST switch)
  add("Greek counter-offensive", L, 1, [1, 1, 0], [1, 0, 0], "op", [["ops", 1, 1, ["M6"], []]], ctrl("M8", L), 3, "unlock");
  add("Winter War", L, 1, [1, 1, 0], [2, 0, 0], "op", [["special", "winterwar"]], P(no_ussr, ctrl("E4", N), once("winterwar")), 2, "unlock");
  add("Soviet occupation of eastern Poland", L, 1, [1, 1, 0], [0, 0, 0], "op", [["special", "eastpoland"]],
    (g) => g.flags.poland_attacked && g.flags.pact && g.reg.E2.ctrl !== A && !g.flags.soviet_E2, 5, "unlock");
  add("Baltic pressure", L, 1, [1, 0, 1], [0, 0, 1], "diplo", [["special", "baltic"]], P(pact, ctrl("E3", N)), 3, "unlock");
  add("Soviet factory evacuation", L, 1, [0, 3, 0], [0, 2, 0], "prod", [["place", 2, 0, ["E9", "E13", "E6"]]], ussr, 3, "unlock");
  add("General Winter", L, 1, [1, 1, 0], [0, 0, 0], "cmd", [["special", "genwinter"]], P(ussr, winter), 3, "unlock");
  add("Soviet counter-offensive", L, 1, [2, 2, 0], [3, 1, 0], "op", [["ops", 3, 1, [...EAST_L, ...EAST_A], []]], P(ussr, winter, ctrl("E9", L)), 4, "unlock");
  add("T-34", L, 1, [1, 2, 0], [0, 2, 0], "prod", [["upg", 2, 2]], ussr, 3, "unlock");
  add("Siberian reserves", L, 1, [1, 2, 0], [0, 2, 0], "prod", [["place", 3, 0, ["E9", "E10", "E13", "E6"]]], ussr, 4, "unlock");
  add("Soviet pre-emptive strike", L, 1, [2, 2, 0], [4, 2, 0], "bigop", [["special", "preempt"]], P(no_ussr, (g) => g.flags.dnach_seeded), 0);
  add("Balkan crisis", L, 1, [1, 0, 2], [1, 0, 2], "diplo", [["special", "balkancrisis"]], P(no_ussr, (g) => g.flags.dnach_seeded), 0);
  add("Operation Countenance", L, 1, [1, 0, 1], [1, 0, 0], "op", [["special", "countenance"]], P(ussr, ctrl("M15", N)), 3);
  add("BEF arrives in France", L, 1, [1, 1, 1], [1, 0, 0], "prod", [["place", 1, 1, ["W2"]]], P(west, not_fallen, ctrl("W2", L)), 4);
  add("Bribing Spanish generals", L, 1, [0, 0, 2], [0, 0, 3], "diplo", [["special", "bribe"]], ctrl("W7", N));
  add("Lend-Lease", L, 1, [1, 1, 1], [0, 0, 1], "diplo", [["op", 1], ["special", "lendlease"]], us_at_least(4), 4);
  add("Atlantic Charter", L, 1, [0, 0, 2], [0, 0, 1], "diplo", [["op", 1]], us_at_least(3), 3);
  add("Bombe", L, 1, [0, 0, 2], [0, 0, 2], "intel", []);
  add("Captured plans (Mechelen incident)", L, 1, [0, 0, 1], [0, 0, 1], "intel", [["special", "mechelen"]], P(west, not_fallen));
  add("Elser bomb", L, 1, [0, 0, 1], [0, 0, 0], "intel", [["special", "elser"]], west);
  add("Uranium Committee", L, 1, [0, 0, 2], [0, 0, 2], "research", [["nuc", 1]], null, 3);
  add("MAUD Report", L, 1, [0, 0, 2], [0, 0, 2], "research", [["nuc", 1]], P(west, (g) => g.nuc.L >= 1), 3, "unlock");
  add("Tizard Mission", L, 1, [0, 0, 2], [0, 0, 1], "research", [["op", 1], ["track", "wair", 1], ["special", "tizard"]], west, 2);
  add("Spitfire", L, 1, [1, 2, 0], [0, 2, 0], "air", [["track", "wair", 1], ["special", "spitfire"]], null, 3);

  // ------------------------------------------------------------------ CARDS THAT MOVE SPAIN, SWEDEN AND TURKEY
  if (R.neutral_cards) {
    const nj = (k) => (g) => g.R.strips && !g.flags["joined_" + k];
    const ncp = R.ncp ?? 3;
    add("Transit agreement", A, 1, [1, 0, 1], [0, 0, 1], "diplo", [["special", "transit"]], P(ctrl("W5", A), nj("Sweden")), ncp, "unlock");
    add("Blue Division", A, 1, [0, 1, 1], [0, 1, 0], "prod", [["special", "bluediv"], ["place", 2, 0, ["E2", "E1", "E3", "E7", "E8", "E11", "E5"]]],
      P(ussr, nj("Spain"), (g) => g.t <= 17), 2, "unlock");
    add("Clodius credits", A, 2, [0, 1, 1], [0, 0, 1], "diplo", [["special", "clodius"]],
      (g) => g.R.strips && (!g.flags.joined_Spain || !g.flags.joined_Turkey), ncp);
    add("Swedish transit ends", L, 2, [0, 0, 2], [0, 0, 1], "diplo", [["special", "swe_end"]], P(nj("Sweden"), (g) => g.t >= 16 && g.align.Sweden <= 0), ncp);
    add("Turkey stops chromite", L, 3, [0, 1, 1], [0, 0, 1], "diplo", [["special", "chrome_stop"]], P(nj("Turkey"), (g) => g.align.Turkey <= 0), ncp);
    add("Wolfram embargo", L, 3, [0, 0, 2], [0, 0, 2], "diplo", [["special", "wolfram"]], P(nj("Spain"), (g) => g.align.Spain <= 0), ncp);
    add("Turkey declares war", L, 3, [1, 0, 1], [0, 0, 1], "diplo", [["special", "turkey_war"]],
      P(nj("Turkey"), (g) => g.t >= 22 && (g.reg.E16.ctrl === L || g.reg.E17.ctrl === L)), ncp);
  }

  // ------------------------------------------------------------------ AXIS ERA 2
  add("Nordlicht", A, 2, [2, 1, 0], [3, 1, 0], "op", [["ops", 2, 1, ["E6", "E7"], []]], ussr, 3);
  add("Störfang", A, 2, [2, 1, 0], [3, 0, 0], "op", [["ops", 1, 1, ["E12"], []]], ussr, 3);
  add("Fall Blau I", A, 2, [2, 2, 0], [5, 1, 0], "bigop", [["ops", 3, 1, ["E10", "E11", "E12", "E13"], []]], P(ussr, not_winter), 5);
  add("Fall Blau II", A, 2, [2, 2, 0], [5, 1, 0], "bigop", [["ops", 2, 1, ["E13", "E14"], []]], P(ussr, not_winter), 4, R.fbii_unlock ? "unlock" : "market");
  add("Herkules", A, 2, [2, 1, 0], [3, 1, 0], "op", [["ops", 1, 1, ["M4"], [], { sea: true, air: true, reach2: !!R.herk_reach }]],
    P(italy, (g) => g.track.mair <= -(g.R.herk_lvl1 ? 1 : (g.R.ab_lvl ?? 2))), 2);
  add("Zitadelle", A, 2, [2, 2, 0], [5, 1, 0], "bigop", [["ops", 3, 1, EAST_L, []]], P(ussr, not_winter), 3);
  add("Achse", A, 2, [1, 1, 0], [1, 1, 0], "cmd", [["place", 2, 0, ["M2", "M1"]]], (g) => g.reg.M3.ctrl === L, 3);
  add("Panzer IV", A, 2, [1, 2, 0], [0, 2, 0], "prod", [["upg", 2, 2]], null, 4, "market", 2);
  add("Tiger", A, 2, [1, 2, 0], [0, 2, 0], "prod", [["place", 0, 1, "industry"], ["special", "q3"]], null, 3);
  add("Type IX U-boat", A, 2, [1, 1, 0], [0, 1, 0], "naval", [["track", "atl", 1], ["enemy_res", [0, 0, 1]]], null, 3);
  add("20th Mountain Army", A, 2, [0, 2, 0], [0, 1, 0], "prod", [["place", 2, 0, ["W5", "E4"]]], null, 1);
  add("Atlantic Wall", A, 2, [0, 3, 0], [0, 2, 0], "prod", [["special", "atlwall"]], null, 3);
  add("Sub bases", A, 2, [0, 2, 0], [0, 1, 0], "naval", [["track", "atl", 1]], null, 2);
  add("StG 44", A, 2, [0, 2, 0], [0, 1, 0], "prod", [["place", 2, 0, "industry"]], null, 2);
  add("Kammhuber Line", A, 2, [0, 2, 0], [0, 1, 0], "air", [["track", "bomb", -1]], null, 2);
  add("Uranium ore (Joachimsthal)", A, 2, [0, 1, 1], [0, 1, 1], "research", [["nuc", 1]], P(ctrl("G5", A), (g) => g.nuc.A >= 1), 3, "unlock");
  add("Kaiser Wilhelm Institute", A, 2, [0, 0, 2], [0, 0, 2], "research", [["nuc", 1]], (g) => g.nuc.A >= 2, 3, "unlock");
  add("Peenemünde conference", A, 2, [0, 0, 2], [0, 0, 1], "research", [["track", "ww", 1]], null, 1);
  add("V-1", A, 2, [1, 1, 0], [1, 1, 0], "research", [["enemy_res", [0, 1, 0]], ["track", "ww", 1]], null, 1);
  add("Captured French plans", A, 2, [0, 1, 1], [0, 0, 1], "intel", [["special", "blitz"]], null, 2);
  add("Case Anton", A, 2, [1, 1, 0], [1, 0, 0], "op", [["special", "anton"]],
    (g) => g.flags.france_fallen && g.reg.W4.ctrl === N && (g.units("M12", L) > 0 || g.t >= 14), 3);
  add("Anti-communist volunteers", A, 2, [0, 1, 1], [0, 0, 1], "diplo", [["place", 2, 0, "front"]], ussr, 2);
  add("Republic of Salò", A, 2, [0, 1, 1], [0, 0, 1], "diplo", [["place", 1, 0, ["M1", "M2"]]], null, 1);
  add("Speer: self-responsibility of industry", A, 2, [0, 2, 1], [0, 0, 1], "cmd", [["special", "speer"]], null, 4);
  add("Reorganisation of High Command", A, 2, [0, 1, 1], [0, 0, 1], "cmd", [["special", "reorg"]], null, 2);
  add("Activation of OB Süd", A, 2, [1, 1, 0], [1, 0, 0], "cmd", [["special", "holdmed"]], italy, 1);
  add("B-Dienst", A, 2, [0, 0, 2], [0, 0, 1], "intel", [["track", "atl", 1]], null, 2);
  add("Local Offensive", A, 2, [1, 0, 0], [1, 0, 0], "op", LO, null, 2, "market", 2);
  add("Army Expansion", A, 2, [0, 2, 0], [0, 1, 0], "prod", [["place", 2, 0, "industry"]], null, 3);

  // ------------------------------------------------------------------ ALLIES ERA 2
  add("Uranus", L, 2, [2, 2, 0], [4, 1, 0], "bigop", [["ops", 3, 1, [...EAST_L, ...EAST_A], []]], P(ussr, (g) => [1, 2].includes(g.t % 4)), 5);
  add("Little Saturn", L, 2, [2, 1, 0], [3, 1, 0], "op", [["ops", 2, 1, [...EAST_L, ...EAST_A], []]], P(ussr, winter), 4);
  add("Defence in depth", L, 2, [0, 2, 0], [0, 1, 0], "cmd", [["special", "holdeast"]], ussr, 3);
  add("Kutuzov", L, 2, [2, 2, 0], [4, 1, 0], "bigop", [["ops", 3, 1, [...EAST_L, ...EAST_A], []]], P(ussr, not_winter), 4);
  add("Second El Alamein", L, 2, [2, 1, 0], [3, 1, 0], "op", [["ops", 2, 1, ["M11", "M10"], []]], italy, 4);
  add("Torch", L, 2, [2, 2, 0], [4, 2, 0], "bigop", [["special", "western"], ["ops", 2, 1, ["M12", "M10"], ["Vichy"], { sea: true }]], P(uswar, not_winter), 5);
  add("Husky", L, 2, [2, 2, 0], [4, 1, 0], "bigop", [["special", "western"], ["ops", 2, 1, ["M3", "M2"], [], { sea: true }]],
    P(uswar, not_winter,
      R.husky_wide ? (g) => ["M10", "M12", "M4"].some((r) => g.reg[r].ctrl === L) : (g) => g.reg.M10.ctrl === L || g.reg.M12.ctrl === L,
      R.husky_row ? (g) => g.t >= 16 : always), 4);
  add("A-15 Crusader", L, 2, [1, 1, 0], [0, 1, 0], "prod", [["upg", 1, 1]], null, 2);
  add("M3", L, 2, [1, 2, 0], [0, 1, 0], "prod", [["place", 0, 1, ["M11", "W1"]]], null, 3);
  add("M4 Sherman", L, 2, [1, 2, 0], [0, 2, 0], "prod", [["upg", 2, 2]], uswar, 4);
  add("Il-2 Sturmovik", L, 2, [1, 2, 0], [0, 2, 0], "air", [["track", "eair", 1]], ussr, 3);
  add("Liberty ships", L, 2, [0, 2, 1], [0, 1, 0], "naval", [["track", "atl", 1], ["res", [0, 1, 0]]], uswar, 3);
  add("8th US Air Force", L, 2, [1, 1, 1], [1, 1, 0], "air", [["track", "wair", 1], ["track", "bomb", 1]], uswar, 4);
  add("Escort carriers & Hedgehog", L, 2, [0, 2, 1], [0, 1, 1], "naval", [["track", "atl", 2]], null, 4);
  add("Centimetric radar & Huff-Duff", L, 2, [0, 1, 2], [0, 0, 2], "naval", [["track", "atl", 1]], null, 3);
  add("Pointblank", L, 2, [1, 1, 1], [1, 0, 1], "air", [["track", "bomb", 2]], track_ge("wair", 1), 3);
  add("Hydra (Peenemünde)", L, 2, [1, 0, 1], [1, 0, 0], "air", [["track", "ww", -1]], null, 1);
  add("Quebec Agreement", L, 2, [0, 0, 2], [0, 0, 2], "research", [["nuc", 1]], P(uswar, (g) => g.nuc.L >= 1), 3, "unlock");
  add("Lend-Lease to the USSR", L, 2, [1, 1, 1], [0, 0, 1], "diplo", [["res", [1, 2, 0]]], ussr, 4);
  add("Unconditional surrender", L, 2, [0, 0, 2], [0, 0, 1], "diplo", [["special", "unc_surr"]], null, 2);
  add("Tehran Conference", L, 2, [0, 0, 2], [0, 0, 1], "diplo", [["special", "tehran"]], P(ussr, uswar), 3);
  add("Ultra", L, 2, [0, 0, 3], [0, 0, 1], "intel", [["track", "atl", 1]], null, 2);
  add("Heavy water sabotage", L, 2, [0, 0, 2], [0, 0, 1], "intel", [["nuc_enemy", -1]], (g) => g.nuc.A >= 1, 2);
  add("Mincemeat", L, 2, [0, 0, 2], [0, 0, 1], "intel", [["special", "deception"]], null, 2);
  add("Double Cross", L, 2, [0, 0, 2], [0, 0, 1], "intel", [["special", "deception"]], null, 1);
  add("Russian partisans", L, 2, [0, 1, 1], [0, 0, 1], "intel", [["special", "partisans_e"]], ussr, 2);
  add("Tito's partisans", L, 2, [0, 1, 1], [0, 0, 1], "intel", [["special", "partisans_y"]], ctrl("M7", A), 2);
  add("No Step Back", L, 2, [0, 2, 0], [0, 0, 0], "cmd", [["special", "holdeast"]], ussr, 3);
  add("Recalled to active duty", L, 2, [1, 1, 0], [0, 0, 1], "cmd", [["special", "recalled"]], null, 2);
  add("Local Offensive", L, 2, [1, 0, 0], [1, 0, 0], "op", LO, null, 2);

  // ------------------------------------------------------------------ AXIS ERA 3
  add("Wacht am Rhein", A, 3, [2, 2, 0], [5, 1, 0], "bigop", [["ops", R.war_ops ?? 3, 1, ["W3", "W2", "W4"], []]],
    R.war_winter ? (g) => g.t === 22 : R.war_row ? (g) => g.t >= 21 : null, 3);
  add("Nordwind", A, 3, [1, 1, 0], [2, 0, 0], "op", [["ops", 1, 0, ["W4", "W2"], []]], null, 2);
  add("Frühlingserwachen", A, 3, [2, 1, 0], [3, 1, 0], "op", [["ops", 2, 1, [...EAST_L, "E15", "E16", "E1"], []]], null, 2);
  add("Panther", A, 3, [1, 2, 0], [0, 2, 0], "prod", [["upg", 2, 3]], null, 4);
  add("Type XXI", A, 3, [1, 2, 0], [0, 2, 0], "naval", [["track", "atl", 2]], null, 2);
  add("Me 262", A, 3, [1, 2, 0], [1, 2, 0], "air", [["track", "wair", 1]], null, 2);
  add("Volkssturm", A, 3, [0, 2, 0], [0, 0, 0], "prod", [["place", 2, 0, ["G1", "G2", "G3"]]], null, 4, "market", 2);
  add("Underground factories", A, 3, [0, 3, 0], [0, 2, 0], "prod", [["special", "dispersed"]], null, 3);
  add("Schnorchel", A, 3, [1, 1, 0], [0, 1, 0], "naval", [["track", "atl", 1]], null, 1);
  add("V-2", A, 3, [1, 1, 1], [1, 1, 1], "research", [["enemy_res", [0, 2, 0]], ["track", "ww", 1]], null, 2);
  add("V-3 London Gun", A, 3, [0, 2, 0], [0, 2, 0], "research", [["track", "ww", 1]], null, 1);
  add("Jet engines", A, 3, [0, 1, 2], [0, 0, 2], "research", [["track", "wair", 1]], null, 2);
  add("Elektroboot research", A, 3, [0, 1, 1], [0, 0, 1], "research", [["track", "atl", 1]], null, 1);
  add("German nuclear programme", A, 3, [0, 0, 3], [0, 0, 3], "research", [["nuc", 1]], (g) => g.nuc.A >= 3 && g.t >= 18, 3, "unlock");
  add("Activation of OB West", A, 3, [1, 1, 0], [1, 0, 0], "cmd", [["special", "holdwest"]], null, 3);
  add("Fortress order", A, 3, [0, 2, 0], [0, 1, 0], "cmd", [["special", "holdany"]], null, 3);
  add("Gothic Line", A, 3, [0, 2, 0], [0, 1, 0], "cmd", [["special", "holdmed"]], null, 2);
  add("Plot exposed", A, 3, [0, 1, 1], [0, 0, 1], "cmd", [["special", "plotexposed"]], null, 2);
  add("Margarethe / Panzerfaust", A, 3, [1, 1, 0], [1, 0, 0], "diplo", [["special", "margarethe"]], null, 2);
  add("Dispersed production", A, 3, [0, 2, 0], [0, 1, 0], "prod", [["special", "dispersed"]], null, 3);
  add("Hedgehog defence", A, 3, [0, 2, 0], [0, 0, 0], "cmd", [["special", "holdany"]], null, 3, "market", 2);
  add("Army Expansion", A, 3, [0, 2, 0], [0, 1, 0], "prod", [["place", 2, 0, "industry"]], null, 3);
  add("Local Offensive", A, 3, [1, 0, 0], [1, 0, 0], "op", LO, null, 1);

  // ------------------------------------------------------------------ ALLIES ERA 3
  // (rules v41: Anzio lands a beachhead and unlocks Buffalo / Diadem)
  add("Shingle (Anzio)", L, 3, [2, 1, 0], [3, 1, 0], "op", [["special", "western"], ["special", "anzio"]],
    P(uswar, not_winter, (g) => g.track.med >= 1 && ["M1", "M2", "M3"].some((r) => g.units(r, L) > 0 || g.reg[r].ctrl === L) && g.reg.M2.ctrl === A),
    R.anzio_prio ?? 3, "unlock");
  add("Buffalo / Diadem", L, 3, [2, 1, 0], [3, 1, 0], "op", [["special", "western"], ["ops", 2, R.buffalo_bonus ?? 1, ["M2", "M1"], []]],
    P(not_winter, (g) => g.units("M2", L) > 0), 4, "unlock");
  add("Overlord", L, 3, [2, 2, 0], [6, 2, 0], "bigop", [["special", "western"], ["ops", 3, 1, ["W2", "W3", "W4"], [], { sea: true }]],
    P(uswar, not_winter, (g) => g.track.ch >= (g.R.landing_lvl ?? 2)), 5);
  add("Fortitude", L, 3, [0, 1, 2], [0, 0, 1], "intel", [["special", "deception"]], null, 3);
  add("Cobra", L, 3, [2, 1, 0], [3, 0, 0], "op", [["ops", 2, 1, ["W2", "W3", "W4"], []]], (g) => g.units("W2", L) > 0, 4);
  add("Dragoon", L, 3, [2, 1, 0], [3, 1, 0], "op", [["special", "western"], ["ops", 2, 0, ["W4"], ["Vichy"], { sea: true }]], P(uswar, not_winter), 3);
  add("Market Garden", L, 3, [2, 1, 0], [3, 0, 0], "op",
    [["ops", 2, 1, ["W3", "G2", ...(R.mg_jump && !R.mg_limit ? ["G1"] : [])], [], { jump: !!R.mg_jump }]],
    (g) => g.reg.W2.ctrl === L && (!g.R.ab_allied || g.track.wair >= (g.R.mg_air ?? g.R.ab_lvl ?? 3)) && !g.winter(), 3);   // mg_air (TEST, 26 Dec): Market Garden's own air level
  add("Plunder / Varsity", L, 3, [2, 2, 0], [4, 1, 0], "bigop", [["ops", 2, 1, ["G2", "G1", "G3"], []]],
    (g) => !g.R.ab_allied || g.track.wair >= (g.R.ab_lvl ?? 3), 4);
  add("Bagration", L, 3, [2, 2, 0], [5, 1, 0], "bigop", [["ops", 4, 1, [...EAST_L, ...EAST_A], []]], P(ussr, not_winter), 5);
  add("Vistula–Oder", L, 3, [2, 2, 0], [4, 1, 0], "bigop", [["ops", 3, 1, EAST_A, []]], ussr, 4);
  add("Berlin offensive", L, 3, [2, 2, 0], [5, 1, 0], "bigop", [["ops", 3, 1, ["G1", "G4", "G5", "G3"], []]], ussr, 4);
  add("Sherman Firefly", L, 3, [1, 2, 0], [0, 2, 0], "prod", [["upg", 2, null]], null, 3);
  add("A-34 Comet", L, 3, [1, 2, 0], [0, 2, 0], "prod", [["place", 0, 1, ["W1", "W2"]]], null, 3);
  add("T-34/85", L, 3, [1, 2, 0], [0, 2, 0], "prod", [["upg", 2, 3]], ussr, 4);
  add("IS-2", L, 3, [1, 2, 0], [0, 2, 0], "prod", [["place", 0, 2, ["E9", "E8", "E11", "E6"]]], ussr, 4);
  add("P-51 Mustang", L, 3, [1, 2, 0], [1, 2, 0], "air", [["track", "wair", 2]], null, 4);
  add("Gloster Meteor", L, 3, [1, 1, 0], [0, 1, 0], "air", [["track", "wair", 1]], null, 2);
  add("Transportation Plan", L, 3, [1, 1, 1], [1, 0, 1], "air", [["track", "bomb", 1]], null, 3);
  add("Oil campaign", L, 3, [1, 1, 1], [1, 0, 1], "air", [["special", "oilcampaign"]], null, 4);
  add("Crossbow", L, 3, [1, 0, 1], [1, 0, 0], "air", [["track", "ww", -1]], null, 1);
  add("Alsos", L, 3, [0, 0, 2], [0, 0, 1], "research", [["nuc_enemy", -1], ["nuc", 1]], R.alsos_free ? always : (g) => g.nuc.A >= 1, 2);
  add("Manhattan Project", L, 3, [0, 1, 3], [0, 1, 3], "research", [["nuc", R.manh_step ?? 1]],
    P(uswar, (g) => g.nuc.L >= (g.R.manh_nuc ?? 3) && g.t >= 18), 3, "unlock");
  add("Royal coup in Romania", L, 3, [0, 1, 2], [0, 0, 1], "diplo", [["special", "coup_ro"]], P(ussr, ctrl("E16", A)), 4);
  add("Finland surrenders", L, 3, [0, 1, 2], [0, 0, 1], "diplo", [["special", "fin_out"]], ctrl("E4", A), 3);
  add("Hungary defects", L, 3, [0, 1, 2], [0, 0, 1], "diplo", [["special", "hu_out"]], ctrl("E15", A), 2);
  add("Operation Most III", L, 3, [0, 0, 2], [0, 0, 1], "intel", [["track", "ww", -1]], null, 1);
  add("July plot", L, 3, [0, 1, 2], [0, 0, 1], "intel", [["special", "julyplot"]], null, 2);
  add("French Resistance & Jedburghs", L, 3, [0, 1, 1], [0, 0, 1], "intel", [["special", "resistance"]], ctrl("W2", A), 3);
  add("Warsaw Uprising", L, 3, [0, 1, 1], [0, 0, 1], "intel", [["special", "warsaw"]], ctrl("E1", A), 1);
  add("Local Offensive", L, 3, [1, 0, 0], [1, 0, 0], "op", LO, null, 2);

  // ------------------------------------------------------------------ COUNTRY PACKS (playtest report 29)
  if (R.packs) {
    const axc = (c) => (g) => g.flags["joined_" + c] === A;
    const alc = (c) => (g) => g.flags["joined_" + c] === L;
    add("Romanian armies", A, 1, [0, 1, 1], [0, 1, 0], "prod", [["place", 2, 0, "front"]], P(axc("Romania"), ussr), 3, "unlock");
    add("Ploiesti oil", A, 1, [1, 0, 0], [0, 0, 0], "prod", [["res", [2, 0, 0]]], axc("Romania"), 2, "unlock");
    add("Hungarian Second Army", A, 1, [0, 1, 1], [0, 1, 0], "prod", [["place", 2, 0, "front"]], P(axc("Hungary"), ussr), 3, "unlock");
    add("Hungarian bauxite", A, 1, [0, 1, 0], [0, 0, 0], "prod", [["res", [0, 2, 0]]], axc("Hungary"), 2, "unlock");
    add("Bulgarian occupation zone", A, 1, [0, 1, 1], [0, 1, 0], "prod", [["place", 2, 0, ["M7", "M8", "E17"]]], axc("Bulgaria"), 3, "unlock");
    add("Black Sea ports", A, 1, [1, 0, 0], [0, 0, 0], "prod", [["res", [1, 1, 0]]], axc("Bulgaria"), 2, "unlock");
    add("Continuation War", A, 1, [1, 1, 0], [1, 0, 0], "op", [["ops", 1, 1, ["E5", "E6", "E7"], []]], P(axc("Finland"), ussr), 3, "unlock");
    add("Finnish ski troops", A, 1, [0, 1, 0], [0, 1, 0], "prod", [["place", 2, 0, ["E4", "E5"]]], axc("Finland"), 3, "unlock");
    add("Polish forces in exile", L, 1, [0, 1, 1], [0, 1, 0], "prod", [["place", 1, 0, ["W1", "W2", "M11"]]], (g) => g.reg.E1.ctrl === A, 3, "unlock");
    add("Norwegian merchant fleet", L, 1, [0, 0, 1], [0, 0, 0], "naval", [["track", "atl", 1]], alc("Norway"), 3, "unlock");
    add("Dutch merchant fleet", L, 1, [0, 0, 1], [0, 0, 0], "naval", [["track", "atl", 1]], alc("LowC"), 3, "unlock");
    add("Belgian Congo uranium", L, 1, [0, 1, 1], [0, 0, 1], "research", [["special", "congo"]], alc("LowC"), 3, "unlock");
    // (R.epirus_greece, Adam 25 Dec 2026 "1") the card prints "Greece defends +1": with the switch the +1 goes to Greece (M8), not to
    // the most threatened Allied region wherever it is
    add("Army of Epirus", L, 1, [0, 1, 0], [0, 0, 0], "cmd", [["place", 1, 0, ["M8"]], ["special", R.epirus_greece ? "holdgreece" : "hold"]], (g) => g.reg.M8.ctrl === L, 3, "unlock");
    add("Greek fleet to Alexandria", L, 1, [0, 0, 1], [0, 0, 0], "naval", [["track", "med", 1]], alc("Greece"), 3, "unlock");
    add("Royal Yugoslav Army", L, 1, [0, 1, 0], [0, 1, 0], "prod", [["place", 1, 0, ["M7"]]], (g) => g.reg.M7.ctrl === L, 3, "unlock");
    add("Resistance in the mountains", L, 1, [0, 0, 1], [0, 0, 0], "intel", [["special", "fric_axis"]], (g) => g.reg.M7.ctrl === A, 3, "unlock");
  }
  // test only: extra cards to try out, each { name, side, era, sym, cost, kind, eff, pre: "west" or null, prio, where }
  //   pre may also be "ussr", "us", "holds_soviet" (the Axis holds a Soviet region), "neutral_left" (Spain, Sweden or
  //   Turkey has not joined a side), "ctrl:E16:A" (that side controls that region), or a list of these (all must hold).
  //   life: "one-shot" or "lasting" overrides the usual rule for the card's lifespan.
  //   where: "successor" = not in the game at the start; it replaces a finished card (see successors in game.js).
  const PRE = { afrika: (g) => !!g.flags.afrika, axis_africa: (g) => g.units("M10", A) + g.units("M11", A) > 0, west, ussr, us: uswar, italy, fallen, not_fallen, not_us: (g) => !g.flags.us_war,   // (italy ... not_us: added 24 Dec 2026 for the test cards)
    holds_soviet: (g) => EAST_L.some((r) => g.reg[r].ctrl === A),
    neutral_left: (g) => ["Spain", "Sweden", "Turkey"].some((k) => !g.flags["joined_" + k]) };
  const preOf = (p) => (!p ? null : Array.isArray(p) ? P(...p.map(preOf)) : p.startsWith("ctrl:") ? ctrl(p.split(":")[1], p.split(":")[2]) : PRE[p]);
  //   Successor cards are added by lateCards() below, AFTER the region cards, so that every older card keeps its
  //   number: saved games store cards by number.
  // deck_to_market (a TEST switch, off in the game; Adam, 24 Dec 2026: "should more cards start in market than deck"): { name: n }
  // = n copies of that Axis Era I starting-deck card begin in the Axis market's supply instead of in the deck.
  if (R.deck_to_market && !late) for (const [name, n] of Object.entries(R.deck_to_market)) { let k = n; for (const c of C) if (k > 0 && c.side === A && c.era === 1 && c.name === name && c.where === "deck") { c.where = "market"; k--; } }
  // (signals, a TEST switch) the code-breaking cards already in the game also move the Signals track one step
  if (R.signals && !late) for (const c of C) if (["Bombe", "Ultra", "B-Dienst"].includes(c.name)) c.eff = [...c.eff, ["track", "sig", 1]];
  const before = C.length;
  for (const x of R.extra_cards || []) {
    if (late !== (x.where === "successor")) continue;
    const n0 = C.length;
    add(x.name, x.side, x.era, x.sym, x.cost, x.kind, x.eff, preOf(x.pre), x.prio ?? 1, x.where ?? "deck");
    if (x.life) for (let i = n0; i < C.length; i++) C[i].life = x.life;
  }
  // card_where (rules version 27): a card that starts somewhere other than where the pack puts it, e.g. { "Plot exposed": "unlock" }
  for (const [n, w] of Object.entries(R.card_where || {})) for (const c of C) if (c.name === n) c.where = w;
  // card_eff (TEST, 26 Dec 2026): a card with a different effect list, e.g. { Ultra: [["track", "atl", 2]] }
  for (const [n, e] of Object.entries(R.card_eff || {})) for (const c of C) if (c.name === n) c.eff = e;
  if (late) { const out = C.slice(before); out.forEach((c, k) => { c.id = firstId + k; }); return out; }
  return C;
}

// A card's value is the total of its symbols.
export const value = (c) => c.sym[0] + c.sym[1] + c.sym[2];
