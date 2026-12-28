// THE DESERT WAR CARDS: six cards added to the game with rules version 19 (Adam, 25 Dec 2026: "1" = put the six cards in).
//
// Why they exist: the Axis had no card that moves the Mediterranean naval track, so it never contested that sea, and after the
// Italian attack on Egypt and Compass there were no more desert operations. With these (and the sea-move rule of version 18)
// the desert goes from about 3 battles a game to nearly 5. Tested on the main balance test, 4,000 games: Allied 43.5 / Axis 46.7
// (44.8 / 45.1 without them): about 3 points to the Axis, accepted for a livelier North Africa. See claude/report-25-dec.md.
//
// The format is the engine's "extra card" record (R.extra_cards), like a VB array of records, one record a card.
// Do not change the ORDER: saved games know cards by their place in the list.
export const DESERT_CARDS = [
  // Axis, Era I market, one use: the Italian battle fleet puts to sea.
  { name: "Regia Marina", side: "A", era: 1, sym: [1, 1, 0], cost: [0, 1, 0], kind: "naval", eff: [["track", "med", 1]], pre: "italy", prio: 3, life: "one-shot", where: "market" },
  // Axis, Era I market, one use: the Luftwaffe's anti-shipping corps in Sicily.
  { name: "Fliegerkorps X", side: "A", era: 1, sym: [1, 0, 1], cost: [1, 0, 0], kind: "air", eff: [["track", "med", 1]], pre: "italy", prio: 3, life: "one-shot", where: "market" },
  // Axis, unlocked by Afrika Korps: Rommel's first offensive.
  { name: "Sonnenblume", side: "A", era: 1, sym: [1, 1, 0], cost: [2, 0, 0], kind: "op", eff: [["ops", 2, 0, ["M10", "M11"], []]], pre: ["italy", "afrika"], prio: 3, life: "one-shot", where: "unlock" },
  // Allies, unlocked when the Axis plays Afrika Korps: the relief of Tobruk.
  { name: "Operation Crusader", side: "L", era: 1, sym: [1, 1, 0], cost: [2, 1, 0], kind: "op", eff: [["ops", 2, 0, ["M10", "M11"], []]], pre: "italy", prio: 3, life: "one-shot", where: "unlock" },
  // Axis, Era II, unlocked by Sonnenblume: Gazala and the fall of Tobruk.
  { name: "Gazala", side: "A", era: 2, sym: [1, 1, 0], cost: [2, 1, 0], kind: "op", eff: [["ops", 2, 1, ["M10", "M11"], []]], pre: ["italy", "afrika", "axis_africa"], prio: 3, life: "one-shot", where: "unlock" },
  // Allies, unlocked when the Axis plays Regia Marina: the Fleet Air Arm's night attack on the Italian fleet in harbour.
  { name: "Taranto raid", side: "L", era: 1, sym: [1, 0, 1], cost: [1, 0, 0], kind: "naval", eff: [["track", "med", 1]], pre: "italy", prio: 3, life: "one-shot", where: "unlock" },
];
// "when this card is played, these come" (side, card)
export const DESERT_UNLOCKS = { "Afrika Korps": [["A", "Sonnenblume"], ["L", "Operation Crusader"]], "Sonnenblume": [["A", "Gazala"]], "Regia Marina": [["L", "Taranto raid"]] };
export const DESERT_NAMES = DESERT_CARDS.map((c) => c.name);
