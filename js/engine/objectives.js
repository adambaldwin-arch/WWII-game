// objectives.js — fixed, public and secret objectives, scored against history at each era end.
// Ported from the Python simulator (objv2.py), rules v41.
//
// VP is stored as one number: positive = towards the Axis, negative = towards the Allies.
// NOTE: the stored number is 2 higher than the board shows (stored 1 = "Allied 1" on the board).
// See vpLabel() at the end of game.js for the conversion.

import { A, L } from "./map.js";
import { sortBy } from "./util.js";

// Fixed objectives: region -> [label, VP, historical holder at the end of 1941 / 1943 / 1945].
const FIXED = {
  W1: ["London", 3, [L, L, L]], E9: ["Moscow", 3, [L, L, L]], G1: ["Berlin", 3, [A, A, A]],
  W2: ["Paris", 2, [A, A, L]], M2: ["Rome", 2, [A, A, L]],
};

// Public objective pool: [region or track, label, VP, history].
// For the two track objectives, history is the track position (negative = Axis).
const PUBLIC = [
  ["E1", "Warsaw", 1, [A, A, L]], ["E6", "Leningrad", 2, [L, L, L]], ["E11", "Kyiv", 1, [A, L, L]],
  ["E13", "Stalingrad", 2, [L, L, L]], ["M11", "Cairo", 2, [L, L, L]], ["M4", "Malta", 1, [L, L, L]],
  ["M7", "Belgrade", 1, [A, A, L]], ["M8", "Athens", 1, [A, A, L]], ["E16", "Ploesti", 1, [A, A, L]],
  ["W5", "Narvik", 1, [A, A, A]], ["M10", "Tobruk", 1, [A, L, L]], ["E14", "Baku", 2, [L, L, L]],
  ["M5", "Crete", 1, [A, A, A]], ["W3", "Brussels", 1, [A, A, L]], ["E8", "Minsk", 1, [A, A, L]],
  ["atl", "Battle of the Atlantic", 1, [-1, 1, 2]], ["mair", "Mediterranean control", 1, [0, 1, 2]],
  ["race", "Race for the bomb", 2, null],
];

// Secret objectives and their VP (before the rules settings adjust some of them).
const SECRET = {
  A: { med: 3, oil: 2, atl: 2, fortress: 2, neutral: 2, wonder: 2, race: 3, lebens: 2, lenin: 2, knock: 2, air: 1, balkans: 2 },
  L: { periph: 2, arsenal: 1, balkan: 2, deep: 2, bomber: 2, paris: 2, race: 3, holdmed: 2, atlwin: 2, second: 3, neutral: 1, motherland: 2 },
};

// secret_keep (TEST switch, off; 28 Dec 2026, for the secret objectives screen): how the computer decides which secret
// objectives to keep. Unset = the ones worth most VP (as always). "random" = any of those drawn. "worth" = the ones worth
// most in practice: VP x how often the objective is scored when held (g.R.secret_worth[side][key], measured in computer games).
// Each rule draws one random number per card, as the old one did, so the rest of the game's dice are not disturbed more than needed.
// How often each secret objective is scored when it is held: measured on 28 Dec 2026 in 1,500 computer games (rules version 40,
// the computer keeping at random so that every objective was held about equally often). claude/secret-objectives-screen-plan.md.
export const SECRET_RATE = {
  A: { fortress: 0.38, neutral: 0.65, oil: 0.47, lenin: 0.40, balkans: 0.14, knock: 0.26, lebens: 0.12, race: 0.03, wonder: 0.02, atl: 0.02, med: 0.01, air: 0.01 },
  L: { second: 0.60, periph: 0.44, deep: 0.81, paris: 0.35, neutral: 0.54, race: 0.26, holdmed: 0.45, balkan: 0.22, arsenal: 0.42, atlwin: 0.18, motherland: 0.34, bomber: 0.30 },
};
// The VP a secret objective scores (the bomb race has its own).
export const secretVpOf = (g, s, k) => (k === "race" ? (s === A ? 3 : g.R.race_L ?? 2) : g.secretVp[s][k]);
// What an objective is worth in practice: its VP x how often it is scored (rounded to 3 places, as the tests were).
export const secretWorth = (g, s, k) => ((g.R.secret_worth || {})[s] || {})[k] ?? +(secretVpOf(g, s, k) * (SECRET_RATE[s][k] ?? 0)).toFixed(3);
const keepKey = (g, s, k) => {
  const r = g.rng.random(), m = g.R.secret_keep;
  if (m === "random") return r;
  if (m === "worth") return -secretWorth(g, s, k) + 0.001 * r;
  return -g.secretVp[s][k] + r;
};

// (rules version 41, secret_choice) A PERSON CHOOSES THEIR OWN SECRET OBJECTIVES. The engine stops and asks, the same way it
// asks for any other choice: g.ask({ kind: "secretpick", options: [keys drawn], n: how many to keep }) and the answer is the
// list of keys kept. Like VB:  kept = InputBox("Keep 3 of these 5")  except that the page answers, not a box.
function askSecret(g, s, drawn, n) {
  const ans = g.ask({ kind: "secretpick", side: s, options: [...drawn], n, era: g.era() });
  const pick = Array.isArray(ans) ? [...ans] : [ans];   // a COPY: the answer belongs to the saved list of choices and must never be changed (the Era II pick is added to the hand later)
  if (pick.length !== n || new Set(pick).size !== n || !pick.every((k) => drawn.includes(k))) throw new Error(`That choice is not possible: keep ${n} of the objectives drawn`);
  return pick;
}
// Set-up, once the opening hand has been dealt: the person keeps 3 of the 5 drawn (the computer's own pick stands until then).
export function setupSecretChoice(g) {
  if (!g.R.secret_choice || !g.human || !g.secDrawn) return;
  // (two players: the Axis choose first, then the Allies. secChosen is for the screen: this side has made its choice.)
  for (const s of [A, L]) if (g.isH(s)) { g.secHand[s] = askSecret(g, s, g.secDrawn[s], 3); (g.secChosen ||= {})[s] = true; }
}


// Deal the public objectives and each side's secret objectives at the start of the game.
export function setupObjectives(g) {
  g.secretVp = { A: { ...SECRET.A }, L: { ...SECRET.L } };
  for (const s of [A, L]) Object.assign(g.secretVp[s], (g.R.secret_vp || {})[s] || {});
  const pool = PUBLIC.filter((x) => !(g.R.cairo_fixed && x[0] === "M11"));
  g.pub2 = g.rng.sample(pool, g.R.n_public ?? 6);
  g.secHand = {}; g.secDeck = {}; g.secDone = new Set(); g.holdmedOk = true; g.racePublic = false;
  for (const s of [A, L]) {
    const deck = Object.keys(g.secretVp[s]);
    g.rng.shuffle(deck);
    let drawn = [];
    for (let i = 0; i < 5; i++) drawn.push(deck.pop());
    // The computer keeps the 3 worth most (with a small random nudge to break ties).
    drawn = sortBy(drawn, (k) => keepKey(g, s, k));
    g.secHand[s] = drawn.slice(0, 3);
    g.secDeck[s] = deck;
    (g.secDrawn ??= {})[s] = [...drawn];          // (secret_choice) the five drawn, best first by the computer's rule
    (g.secSeen ??= { A: [], L: [] });             // (intel_objectives) secSeen[s] = the ENEMY's secret objectives that side s has seen
  }
}

// New era: each side draws 3 secret objectives and keeps 1.
export function newEraObjectives(g) {
  for (const s of [A, L]) {
    const d = g.secDeck[s];
    let drawn = [];
    for (let i = 0, n = Math.min(3, d.length); i < n; i++) drawn.push(d.pop());
    if (drawn.length) {
      drawn = sortBy(drawn, (k) => keepKey(g, s, k));
      // (secret_choice) a person keeps the one they choose of the three; the computer keeps its best
      g.secHand[s].push(g.R.secret_choice && g.isH(s) ? askSecret(g, s, drawn, 1)[0] : drawn[0]);
    }
  }
}

// Score points for a side. Fixed and public objectives worth 2-3 VP score 1 less at the end of 1941.
function add(g, side, pts, why) {
  const mode = g.R.era1_scale;
  if (mode && g._scoringEra === 1 && !why.startsWith("secret")) {
    if (mode === "minus1") pts = pts > 1 ? Math.max(1, pts - 1) : pts;
    if (pts === 0) return;
  }
  g.vp += side === A ? pts : -pts;
  g.say(`  objective: ${why} (${side === A ? "Axis" : "Allies"} +${pts})`);
  (g.stats.obj ||= []).push([side, why, pts, g.t]);
}

// Called the moment a side completes its nuclear chain.
export function onNuclearComplete(g, s) {
  if (g.pub2.some((p) => p[0] === "race") && !g.racePublic) {
    g.racePublic = true; add(g, s, 2, "public Race for the bomb");
  }
  if (g.secHand[s].includes("race") && !g.secDone.has(s + "|race")) {
    g.secDone.add(s + "|race");
    add(g, s, s === A ? 3 : (g.R.race_L ?? 2), "secret Race for the bomb");
  }
}

// A region objective scores when its holder differs from history (disputed regions score nothing).
function regionObjective(g, r, lab, vp, h) {
  if (g.disputed(r)) return;
  const c = g.reg[r].ctrl;
  if (c === A && h === L) add(g, A, vp, lab);
  else if (c === L && h === A) add(g, L, vp, lab);
}

// Era-end scoring. era is 1, 2 or 3.
export function scoreObjectives(g, era) {
  g._scoringEra = era;
  const i = era - 1;
  const fixed = { ...FIXED };
  if (g.R.cairo_fixed) fixed.M11 = ["Cairo", g.R.cairo_fixed, [L, L, L]];
  for (const [r, [lab, vp0, hist]] of Object.entries(fixed)) {
    let vp = vp0;
    if (r === "M2" && era === 2 && g.R.rome_e2 != null) vp = g.R.rome_e2;
    regionObjective(g, r, lab, vp, hist[i]);
  }
  for (const [rid, lab, vp, hist] of g.pub2) {
    if (rid === "atl" || rid === "mair") {
      const v = g.track[rid];
      if (v < hist[i]) add(g, A, vp, lab);
      else if (v > hist[i]) add(g, L, vp, lab);
    } else if (rid === "race") continue;
    else regionObjective(g, rid, lab, vp, hist[i]);
  }
  const ctrl = (r) => (g.disputed(r) ? "D" : g.reg[r].ctrl);
  const u = (r, s) => g.units(r, s);
  const f = g.flags, al = g.align;
  const conds = {
    A: {
      med: era === 2 && ctrl("M11") === A && ctrl("M4") === A,
      oil: ["E14", "M14", "M15"].some((r) => ctrl(r) === A),
      atl: era === 2 && g.track.atl <= -2,
      fortress: era === 3 && u("W2", L) + u("W4", L) === 0,
      neutral: ["Spain", "Sweden", "Turkey"].filter((c) => al[c] < 0 || f["joined_" + c] === A).length >= 2,
      wonder: era === 3 && g.track.ww >= 4,
      lebens: era === 2 && ctrl("E11") === A && ctrl("E8") === A,
      lenin: era === 2 && ctrl("E6") !== L,
      knock: era === 1 && (ctrl("M11") === A || ctrl("W8") === A),
      air: era === 1 && g.track.wair <= -2,
      balkans: era === 3 && ["M8", "M7", "E16"].every((r) => ctrl(r) === A),
    },
    L: {
      periph: ctrl("M2") === L && ctrl("W2") !== L,
      arsenal: era === 1 && f.us_war,
      balkan: era === 3 && u("M7", L) + u("M8", L) > 0,
      deep: era === 3 && ["G1", "G2", "G3", "G4", "G5"].some((r) => u(r, L) > 0),
      bomber: era === 3 && g.track.bomb >= 6,
      paris: era === 2 && ctrl("W2") === L,
      holdmed: false,
      atlwin: era === 2 && g.track.atl >= 2,
      second: era === 2 && ["W2", "W4", "M1", "M2"].some((r) => u(r, L) > 0),
      neutral: era === 3 && (al.Spain > 0 || al.Turkey > 0 || f.joined_Spain === L || f.joined_Turkey === L),
      motherland: era === 2 && ["E9", "E6", "E13"].every((r) => u(r, A) === 0),
    },
  };
  // "Hold the Mediterranean" needs Egypt and Malta Allied at every era end.
  if (!(ctrl("M11") === L && ctrl("M4") === L)) g.holdmedOk = false;
  if (era === 3 && g.holdmedOk) conds.L.holdmed = true;
  for (const s of [A, L]) {
    for (const k of g.secHand[s]) {
      if (k === "race" || g.secDone.has(s + "|" + k)) continue;
      if (conds[s][k]) { g.secDone.add(s + "|" + k); add(g, s, g.secretVp[s][k], `secret ${k}`); }
    }
  }
}

// ============================================================ for the screen (read-only; never changes the game)
// Is a secret objective's condition true on the map RIGHT NOW, whatever era it is checked in? (For the choice screen.)
export function secretNow(g, s, k) {
  const ctrl = (r) => (g.disputed(r) ? "D" : g.reg[r].ctrl), u = (r, x) => g.units(r, x), f = g.flags, al = g.align;
  const now = {
    A: { med: () => ctrl("M11") === A && ctrl("M4") === A, oil: () => ["E14", "M14", "M15"].some((r) => ctrl(r) === A), atl: () => g.track.atl <= -2,
      fortress: () => u("W2", L) + u("W4", L) === 0, neutral: () => ["Spain", "Sweden", "Turkey"].filter((c) => al[c] < 0 || f["joined_" + c] === A).length >= 2,
      wonder: () => g.track.ww >= 4, lebens: () => ctrl("E11") === A && ctrl("E8") === A, lenin: () => ctrl("E6") !== L, knock: () => ctrl("M11") === A || ctrl("W8") === A,
      air: () => g.track.wair <= -2, balkans: () => ["M8", "M7", "E16"].every((r) => ctrl(r) === A), race: () => g.secDone.has("A|race") },
    L: { periph: () => ctrl("M2") === L && ctrl("W2") !== L, arsenal: () => !!f.us_war, balkan: () => u("M7", L) + u("M8", L) > 0,
      deep: () => ["G1", "G2", "G3", "G4", "G5"].some((r) => u(r, L) > 0), bomber: () => g.track.bomb >= 6, paris: () => ctrl("W2") === L,
      holdmed: () => g.holdmedOk && ctrl("M11") === L && ctrl("M4") === L, atlwin: () => g.track.atl >= 2, second: () => ["W2", "W4", "M1", "M2"].some((r) => u(r, L) > 0),
      neutral: () => al.Spain > 0 || al.Turkey > 0 || f.joined_Spain === L || f.joined_Turkey === L, motherland: () => ["E9", "E6", "E13"].every((r) => u(r, A) === 0), race: () => g.secDone.has("L|race") },
  };
  return !!(now[s][k] && now[s][k]());
}
// Everything the screen shows about one secret objective of side s.
export const secretInfo = (g, s, k) => ({ key: k, name: SECRET_TEXT[s][k][0], condition: SECRET_TEXT[s][k][1], when: SECRET_TEXT[s][k][2],
  vp: secretVpOf(g, s, k), done: g.secDone.has(s + "|" + k), now: secretNow(g, s, k), rate: SECRET_RATE[s][k] ?? 0, worth: secretWorth(g, s, k) });


// The printed text of each secret objective: key -> [name, condition, when it is checked].
export const SECRET_TEXT = {
  A: {
    med: ["Mediterranean strategy", "Hold Egypt and Malta", "End of Era 2"],
    oil: ["Oil first", "Hold the Caucasus, Iraq or Iran", "Any era end"],
    atl: ["Atlantic stranglehold", "Atlantic naval track at Axis 2+", "End of Era 2"],
    fortress: ["Fortress Europe", "No Allied units in Northern or Southern France", "End of Era 3"],
    neutral: ["Neutral partners", "Two of Spain, Sweden, Turkey leaning Axis or Axis allies", "Any era end"],
    wonder: ["Wonder weapons", "Wonder Weapons track at 4+", "End of Era 3"],
    race: ["Race for the bomb", "Complete the Axis nuclear chain", "When completed"],
    lebens: ["Lebensraum", "Hold Ukraine and Belarus", "End of Era 2"],
    lenin: ["Starve Leningrad", "Leningrad Axis or disputed", "End of Era 2"],
    knock: ["Knock Britain out early", "Hold Egypt or Gibraltar", "End of Era 1"],
    air: ["Command of the air", "Western air track at Axis 2+", "End of Era 1"],
    balkans: ["Hold the Balkans", "Greece, Yugoslavia and Romania all Axis", "End of Era 3"],
  },
  L: {
    periph: ["Peripheral strategy", "Rome Allied while Paris is not Allied", "Any era end"],
    arsenal: ["Arsenal of Democracy", "US at war", "End of Era 1"],
    balkan: ["Balkan option", "Allied units in Greece or Yugoslavia", "End of Era 3"],
    deep: ["Deep battle", "Soviet units in a German home region", "End of Era 3"],
    bomber: ["Bomber offensive", "Strategic bombing track at its top level", "End of Era 3"],
    paris: ["Liberate Paris early", "Paris Allied", "End of Era 2"],
    race: ["Race for the bomb", "Complete the Allied nuclear chain", "When completed"],
    holdmed: ["Hold the Mediterranean", "Egypt and Malta Allied at every era end", "End of Era 3"],
    atlwin: ["Win the Atlantic", "Atlantic naval track at Allied 2+", "End of Era 2"],
    second: ["Second front in 1943", "Allied units in France or mainland Italy", "End of Era 2"],
    neutral: ["Neutral friends", "Spain or Turkey leaning Allied or an Allied ally", "End of Era 3"],
    motherland: ["Defend the motherland", "No Axis units in Moscow, Leningrad or Don-Volga", "End of Era 2"],
  },
};

// The objectives as a list for the screen, with who would score each one if the current era ended now.
// It uses the same tests as scoreObjectives() above but only looks; it never moves the VP marker.
export function objectiveBoard(g) {
  const era = g.era(), i = era - 1;
  const scale = (pts) => (g.R.era1_scale === "minus1" && era === 1 && pts > 1 ? Math.max(1, pts - 1) : pts);
  const regionRow = (group, r, label, vp, hist) => {
    const holder = g.disputed(r) ? "D" : g.reg[r].ctrl;
    const scorer = holder === A && hist === L ? A : holder === L && hist === A ? L : null;
    return { group, label, region: r, vp: scale(vp), history: hist, holder, scorer };
  };
  const rows = [];
  const fixed = { ...FIXED };
  if (g.R.cairo_fixed) fixed.M11 = ["Cairo", g.R.cairo_fixed, [L, L, L]];
  for (const [r, [lab, vp0, hist]] of Object.entries(fixed)) {
    const vp = r === "M2" && era === 2 && g.R.rome_e2 != null ? g.R.rome_e2 : vp0;
    rows.push(regionRow("fixed", r, lab, vp, hist[i]));
  }
  for (const [rid, lab, vp, hist] of g.pub2) {
    if (rid === "atl" || rid === "mair") {
      const v = g.track[rid];
      rows.push({ group: "public", label: lab, track: rid, vp: scale(vp), history: hist[i], value: v, scorer: v < hist[i] ? A : v > hist[i] ? L : null });
    } else if (rid === "race") rows.push({ group: "public", label: lab, race: true, vp: 2, done: g.racePublic, scorer: null });
    else rows.push(regionRow("public", rid, lab, vp, hist[i]));
  }
  const secret = {};
  for (const s of [A, L]) {
    secret[s] = g.secHand[s].map((k) => ({
      key: k, name: SECRET_TEXT[s][k][0], condition: SECRET_TEXT[s][k][1], when: SECRET_TEXT[s][k][2],
      vp: k === "race" ? (s === A ? 3 : g.R.race_L ?? 2) : g.secretVp[s][k], done: g.secDone.has(s + "|" + k),
    }));
  }
  return { era, rows, secret };
}
