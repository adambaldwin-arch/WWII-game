// SUCCESSOR CARDS (Adam, 22 Dec 2026). When a card's event can never happen again, the card leaves the game and a
// named successor takes its place (see "SUCCESSOR CARDS" in game.js). Each successor is worth the same resources
// as the card it replaces. First drafts: the effects are Claude's suggestions, tested in test/successors.mjs.
// prio 0 on the Allied five = the COMPUTER never buys them from the market (when it did, the Allies lost about 3 points:
// it spent purchases on them that better cards deserved). They still arrive in hands, and a person may buy them.
// For VB programmers: this file is just two tables of data, like two Const arrays, shared by the game and the tests.
const E = ["E9", "E10", "E13", "E6"];                       // Moscow and the regions behind it
export const SUCCESSORS = {
  "Four-Power Pact": "Anti-Comintern Pact renewed",
  "America First": "Second Happy Time",
  "German-Soviet Trade Agreement": "Exploiting the East",
  "Romania joins": "Ploesti under occupation",
  "Dynamo": "Free French",
  "Soviet pre-emptive strike": "Stavka reserve",
  "Balkan crisis": "Anglo-Soviet Agreement",
  "Captured plans (Mechelen incident)": "Battle of the Beams",
  "BEF arrives in France": "Home Guard",
};
export const SUCCESSOR_CARDS = [
  // ---- Axis
  { name: "Anti-Comintern Pact renewed", side: "A", era: 1, sym: [1, 0, 2], cost: [0, 0, 1], kind: "diplo", eff: [["special", "anticomintern"]],
    pre: ["ussr", "neutral_left"], prio: 2, where: "successor", life: "one-shot" },
  { name: "Second Happy Time", side: "A", era: 1, sym: [0, 0, 1], cost: [1, 0, 0], kind: "naval", eff: [["track", "atl", 1], ["enemy_res", [0, 0, 1]]],
    pre: "us", prio: 2, where: "successor", life: "one-shot" },
  { name: "Exploiting the East", side: "A", era: 1, sym: [1, 1, 0], cost: [0, 0, 1], kind: "prod", eff: [["res", [0, 2, 0]]],
    pre: "holds_soviet", prio: 2, where: "successor", life: "lasting" },
  { name: "Ploesti under occupation", side: "A", era: 1, sym: [1, 0, 1], cost: [0, 0, 1], kind: "prod", eff: [["res", [2, 0, 0]]],
    pre: "ctrl:E16:A", prio: 2, where: "successor", life: "lasting" },
  // ---- Allies
  { name: "Free French", side: "L", era: 1, sym: [2, 0, 1], cost: [0, 1, 0], kind: "prod", eff: [["place", 2, 0, ["M11", "M13", "M12", "M14"]]],
    pre: "west", prio: 0, where: "successor", life: "lasting" },
  { name: "Stavka reserve", side: "L", era: 1, sym: [2, 2, 0], cost: [0, 1, 0], kind: "prod", eff: [["place", 1, 1, E]],
    pre: "ussr", prio: 0, where: "successor", life: "lasting" },
  { name: "Anglo-Soviet Agreement", side: "L", era: 1, sym: [1, 0, 2], cost: [0, 0, 0], kind: "diplo", eff: [["res", [0, 0, 1]], ["op", 1]],
    pre: "ussr", prio: 0, where: "successor", life: "one-shot" },
  { name: "Battle of the Beams", side: "L", era: 1, sym: [0, 0, 1], cost: [0, 0, 0], kind: "intel", eff: [["track", "wair", 1]],
    pre: "west", prio: 0, where: "successor", life: "one-shot" },
  { name: "Home Guard", side: "L", era: 1, sym: [1, 1, 1], cost: [0, 0, 0], kind: "prod", eff: [["place", 2, 0, ["W1"]]],
    pre: "west", prio: 0, where: "successor", life: "one-shot" },
];
