// THE POLISH GUESSING GAME: one new card, added with rules version 38 (Adam, 27 Dec 2026).
//
// Three Polish cards now form a set, each ready for one way in: Polish air defence (air), Plan West (land, NEW) and Worek Plan
// (sea). At set-up the Allies lay ONE of them face down; the other two are put aside. When the Axis play Fall Weiss they choose
// its way in. A match: Poland defends at +1 that season and the Axis lose 1 more unit in the first battle.
// Plan West (Polish: Plan Zachód) was the Polish Army's plan for defence against a German invasion (history checked 27 Dec 2026).
//
// The format is the engine's "extra card" record (R.extra_cards). The card is appended to the end of the card list, so saved
// games of earlier rules versions, which do not have it, are untouched.
export const PLAN_WEST = { name: "Plan West", side: "L", era: 1, sym: [0, 1, 0], cost: [0, 0, 0], kind: "cmd", eff: [["special", "holdpoland"]], pre: null, prio: 1, life: "one-shot", where: "setup" };
// The two Polish cards already in the pack leave the unlock list of Fall Weiss and join the set-up set.
export const POLISH_SETUP = { "Polish air defence": "setup", "Worek Plan": "setup" };
