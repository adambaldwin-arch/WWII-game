// THE TECHNOLOGY TREE (Adam, 23 Dec 2026: "6 yes, and any other tech trees, look across production cards for other
// logical chains"). Each entry reads: later card <- the card that must have been played as an event first.
// TECH_DESIGN are the links the card design pack already lists under "unlocks" (the simulator never wired them);
// TECH_EXTRA are further logical chains suggested by Claude. The nuclear chains were already wired in cards.js.
// How a missing step bites is set by R.tech_tree.mode (see game.js techNeeds):
//   "strict"  the later card's event cannot be played (it can still be played for its resources)
//   "cost"    the later card's event costs 1 more materials ("skipping a generation")
export const TECH_DESIGN = {
  "Panzer IV": "Panzer III", "Panther": "Panzer IV",
  "Type IX U-boat": "Type VIIC U-boat", "Type XXI": "Type IX U-boat",
  "V-1": "Peenemünde conference", "V-2": "V-1",
  "A-15 Crusader": "A-13 Cruiser tank", "A-34 Comet": "A-15 Crusader",
  "Spitfire": "Hurricane",
  "T-34/85": "T-34",
  "Ultra": "Bombe",
  "Sherman Firefly": "M4 Sherman",
};
export const TECH_EXTRA = {
  "M4 Sherman": "M3",                                             // American tanks: M3 Lee/Grant, then the Sherman
  "Centimetric radar & Huff-Duff": "Convoy escorts",              // the anti-submarine war
  "Escort carriers & Hedgehog": "Centimetric radar & Huff-Duff",
  "Pointblank": "8th US Air Force",                               // the combined bomber offensive
  "Underground factories": "Dispersed production",                // German industry goes to ground
  "Crossbow": "Hydra (Peenemünde)",                               // the campaign against the V-weapons
  "Tiger": "Panzer III",                                          // heavy tanks follow the medium tanks
  "IS-2": "T-34",
};

// The tree the game uses: every chain above except Bombe -> Ultra (Bombe's own event does nothing until the
// Intelligence rules are built, so making Ultra wait for it would only be a tax).
export const TECH = Object.fromEntries(Object.entries({ ...TECH_DESIGN, ...TECH_EXTRA }).filter(([later]) => later !== "Ultra"));
// the other way round: earlier card -> the cards it leads to
export const TECH_NEXT = Object.entries(TECH).reduce((m, [later, first]) => { (m[first] ??= []).push(later); return m; }, {});

// ANSWER CARDS (Adam, 24 Dec 2026, "Decision 2: 1"): a card that brings the OTHER side's reply into their market.
// Each entry reads: the answer card <- the card that fetches it. Used with R.unlock_market (rules version 6): the answer
// card is not dealt into the market with the rest; it arrives when the card it answers is played as an event.
export const ANSWER_LINKS = {
  "Second El Alamein": "Afrika Korps", "Heavy water sabotage": "Heavy water plant", "Swedish transit ends": "Transit agreement",
  "Uranus": "Fall Blau I", "Kutuzov": "Zitadelle", "Hydra (Peenemünde)": "Peenemünde conference", "Crossbow": "V-1",
  "Tito's partisans": "Republic of Salò", "Case Anton": "Torch", "Achse": "Husky", "Activation of OB West": "Overlord", "Plot exposed": "July plot",
};
