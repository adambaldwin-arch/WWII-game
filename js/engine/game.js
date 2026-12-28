// game.js — the rules engine: game state, combat, supply, cards, the season loop and the computer player.
//
// This is a faithful port of the Python simulator (engine.py + play.py, rules v41). It is checked
// against Python move by move: the same seed must give the same game log, line for line.
// For now the computer plays both sides (as in the simulator). The next step is to let a person
// make the choices the computer makes here.
//
// For VB programmers:
//   - "this.reg.W1" is like a field of a class; "this.reg[r]" looks a region up by its id (a Dictionary).
//   - "[a, b] = f()" unpacks a 2-item result into two variables.
//   - "===" means "equals"; "!==" means "not equal"; "&&" is And, "||" is Or, "!" is Not.
//   - "x ?? y" means "x, unless x is missing, then y".
//
// Units in a region are stored as [light, heavy] for each side: reg.u.A = [2, 1] is 2 light + 1 heavy Axis.
// Resources are [oil, materials, cash]. Tracks run from -3 (Axis 3) to +3 (Allied 3).

import { Rng } from "./rng.js";
import {
  A, L, N, OTHER, DICE, AVG, REGIONS, FRONTAGE, INCOME, NATION, COUNTRIES, REGION_COUNTRY, CAPITAL,
  HOME, INDUSTRY, THEATRE_AIR, ADJ, SEAADJ, SEASON_NAMES, ERA_OF, ERA_END,
} from "./map.js";
import { buildCards, LIFESPAN, value } from "./cards.js";
import { setupObjectives, newEraObjectives, onNuclearComplete, scoreObjectives, setupSecretChoice, secretWorth, SECRET_TEXT, SECRET_RATE } from "./objectives.js";
import { maxBy, minBy, sortBy, removeFirst, sum, pySum } from "./util.js";
import { HEADLINE, headlinePhase, hlOpFirst, hlBattle, hlCost, hlMoveBlocked, hlMoveOil, hlFallWeiss } from "./headlines.js";

// THE HUMAN PLAYER'S CHOICES. The engine runs straight through and cannot stop to wait for a tap on the
// screen. So a human's game is run like this: the engine is given the list of every choice the player has
// made so far (game.choices). Each time it reaches a decision for the human side it takes the next choice
// from the list; when the list runs out it stops by throwing a NeedChoice, which says what is being asked.
// The screen shows the question, adds the answer to the list, and runs the game again from the start
// (a whole game takes a few thousandths of a second). The same seed and the same choices always give the
// same game, so a saved game is just the seed and the list.
// (VB: like replaying a recorded macro and stopping where the recording ends.)
const DICE2 = { M: [2, 2, 2, 2, 3, 3] };      // (q2 test switch: the in-between heavy die)
// Cards whose events need France still standing (see deadCard).
const NEEDS_FRANCE = new Set(["Fall Gelb", "Fall Rot", "Dynamo", "BEF arrives in France", "Captured plans (Mechelen incident)"]);
// Other cards whose events can become impossible for good (Adam, 21 Dec 2026: "Romania joins" after the Axis has
// invaded Romania). Each entry gives the reason once that has happened, or "" while the event could still be played.
// Checked in test/over-all.mjs: once a reason appears, the card's condition is never met again.
const gone = (r, text) => (g) => (g.reg[r].ctrl !== N ? text : "");
const ussrIn = (g) => (g.flags.ussr_war ? "The USSR is at war" : "");
const OVER_IF = {
  // (oilgrab_hostile, rules version 11) after a failed Romanian oil grab the card is finished too: Romania will not join
  "Romania joins": (g) => (g.R.oilgrab_hostile && g.flags.romania_hostile ? "Romania was attacked and will not join the Axis" : gone("E16", "Romania is no longer neutral")(g)),
  "Hungary joins": gone("E15", "Hungary is no longer neutral"),
  "Spain (Hendaye meeting)": gone("W7", "Spain is no longer neutral"),
  "Bribing Spanish generals": gone("W7", "Spain is no longer neutral"),
  "Weserübung": gone("W5", "Norway is no longer neutral"),
  "Greco-Italian War": gone("M8", "Greece is no longer neutral"),
  "Operation Countenance": gone("M15", "Iran is no longer neutral"),
  "Baltic pressure": (g) => ussrIn(g) || gone("E3", "The Baltic States are no longer neutral")(g),
  "Winter War": (g) => ussrIn(g) || gone("E4", "Finland is no longer neutral")(g),
  "German-Soviet Pact": ussrIn, "German-Soviet Trade Agreement": ussrIn, "Four-Power Pact": ussrIn, "Barbarossa": ussrIn,
  "Soviet pre-emptive strike": ussrIn, "Balkan crisis": ussrIn,
  "America First": (g) => (g.flags.us_war ? "The US is at war" : ""),
};

export class NeedChoice extends Error {
  constructor(ask) { super("The game is waiting for the player's choice"); this.ask = ask; }
}

export const FRICTION = "FRICTION"; // a Friction card (they are all alike, so one text value stands for each)
// A DEFENCE CARD: a card whose only effect is "+1 defence" somewhere (Hold the Line, No Step Back, Gothic Line and their kind).
// With R.planted these are laid face down. (Army of Epirus also places a unit, so it is not one of them.)
const HOLD_KINDS = ["hold", "holdany", "holdeast", "holdmed", "holdwest", "holdpoland"];
// SECRET PROJECTS (R.secret_projects, rules version 37): the bomb ("nuc", each side's own) and the Axis rockets ("ww").
// A project card is a research card that moves its owner's project forward; it is laid face down. STRIKE cards set an enemy
// project back and need it FOUND first; MISSION cards set it back and find it themselves.
const STRIKE = { "Heavy water sabotage": "nuc", "Hydra (Peenemünde)": "ww", Crossbow: "ww" };
const MISSION = { Alsos: "nuc", "Operation Most III": "ww" };
export const projectOf = (c, s) => (!c || c === FRICTION || c.kind !== "research" || MISSION[c.name] ? null
  : c.eff.some((e) => e[0] === "nuc" && e[1] > 0) ? "nuc" : s === A && c.eff.some((e) => e[0] === "track" && e[1] === "ww" && e[2] > 0) ? "ww" : null);
// THE POLISH GUESSING GAME (R.polish_guess, rules version 38; Adam, 26 Dec 2026: "a bit of rock paper scissors"). At set-up the
// Allies lay ONE of three Polish cards face down; each prepares against one way in. When Fall Weiss is played the Axis choose
// its way in. A match: Poland defends at +1 that season and the Axis lose 1 more unit in the first battle. Otherwise nothing.
export const POLISH = { "Polish air defence": "air", "Plan West": "land", "Worek Plan": "sea" };
export const WAY_IN = { air: "by air", land: "overland", sea: "from the sea" };
export const PROJECT_NAME = { nuc: "bomb project", ww: "rocket project" };
// (rules version 39) a deception card: Mincemeat, Double Cross, Fortitude. Laid face down like a defence card (deception_laid).
export const isDeceptionCard = (c) => !!c && c !== FRICTION && c.eff.some((e) => e[0] === "special" && e[1] === "deception");
export const isDefenceCard = (c) => !!c && c !== FRICTION && c.eff.length === 1 && c.eff[0][0] === "special" && HOLD_KINDS.includes(c.eff[0][1]);
const SIDE = { A: "Axis", L: "Allies" };

// Upgrade cards replace an older card in your deck when bought.
const UPGRADES = {
  "Panzer IV": "Panzer III", "Panther": "Panzer IV", "Type IX U-boat": "Type VIIC U-boat", "Type XXI": "Type IX U-boat",
  "Spitfire": "Hurricane", "A-15 Crusader": "A-13 Cruiser tank", "M4 Sherman": "M3", "Sherman Firefly": "M4 Sherman",
  "T-34/85": "T-34", "Ultra": "Bombe", "Gloster Meteor": "Spitfire", "A-34 Comet": "A-15 Crusader",
};
const GENERIC = new Set(["Local Offensive", "Army Expansion", "Hold the Line", "Hedgehog defence", "Volkssturm"]);
const CAPITALS3 = ["W1", "E9", "G1"]; // London, Moscow, Berlin

// Country packs: cards a side receives when a country joins it.
// minor_strips variant: the neutral minors that get a strip, and the cards that bring one of them in.
const MINOR_STRIPS = ["Poland", "LowC", "Norway", "Baltic", "Finland", "Hungary", "Romania", "Bulgaria", "Greece", "Yugo", "Iran"];
const JOIN_CARDS = { "Romania joins": "Romania", "Hungary joins": "Hungary", "Marita": "Bulgaria" };
const PACKS = {
  "Romania|A": ["Romanian armies", "Ploiesti oil"], "Hungary|A": ["Hungarian Second Army", "Hungarian bauxite"],
  "Bulgaria|A": ["Bulgarian occupation zone", "Black Sea ports"], "Finland|A": ["Continuation War", "Finnish ski troops"],
  "Poland|L": ["Polish forces in exile"], "Norway|L": ["Norwegian merchant fleet"],
  "LowC|L": ["Dutch merchant fleet", "Belgian Congo uranium"],
  "Greece|L": ["Army of Epirus", "Greek fleet to Alexandria"], "Yugo|L": ["Royal Yugoslav Army", "Resistance in the mountains"],
};

// A card's lifespan: [is it removed from the game once its event is played?, the last season it can be drawn (or null)].
// "Play by" dates such as "By spring 1940" are read whatever the capitals when the life_fix setting is on (rules v45).
// With it off they are never recognised, which is how rules v41 behaved.
function lifespan(c, fix) {
  if (c.life) return [c.life === "one-shot", null];      // an extra card that states its own lifespan
  let txt;
  if (c.era === 1 && c.name in LIFESPAN) txt = LIFESPAN[c.name];
  else if (GENERIC.has(c.name) || (["prod", "naval", "air"].includes(c.kind) && !c.eff.some((e) => e[0] === "special"))) txt = "Lasting";
  else txt = "One-shot";
  if (!fix) {
    const i = txt.indexOf("by "), at = i >= 0 ? SEASON_NAMES.indexOf(txt.slice(i + 3)) : -1;
    return [txt.includes("One-shot"), at >= 0 ? at : null];
  }
  const low = txt.toLowerCase(), i = low.indexOf("by ");
  const at = i >= 0 ? SEASON_NAMES.map((n) => n.toLowerCase()).indexOf(low.slice(i + 3).trim()) : -1;
  return [low.includes("one-shot"), at >= 0 ? at : null];
}

const argmax3 = (v) => (v[0] >= v[1] && v[0] >= v[2] ? 0 : v[1] >= v[2] ? 1 : 2); // first largest of three
const tot = (u) => u[0] + u[1];

// The cards the design pack marks as Italy's (power: "Italy"), for the Italian pool test (R.italy_pool).
const ITALIAN = new Set(["Italian invasion of Egypt", "Greco-Italian War", "Herkules", "Achse", "Republic of Salò", "Activation of OB Süd"]);

// a number from 0 to 1 worked out from the game number alone (the "mulberry" mixing step): the same game always gives the same answer
const seedShare = (n) => { let x = (n | 0) + 0x6d2b79f5; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
export class Game {
  constructor(seed, R) {
    this.rng = new Rng(seed);
    // bot_wait_romania: p (a TEST switch; Adam, 25 Dec 2026 "1"): in this share of games the COMPUTER Axis leaves the Romanian oil
    // grab alone and waits for Romania to join. Decided from the game number by its own little formula, so it uses none of the
    // game's dice and changes nothing else. A person playing the Axis always keeps the choice.
    this.botWaits = !!(R.bot_wait_romania && seedShare(seed) < R.bot_wait_romania);
    // FOR THE SCREEN'S UNDO BUTTON ONLY (Adam, 22 Dec 2026: "undo... if no hidden information has been revealed").
    // this.seen counts everything that shows the player something new: every use of the dice or the shuffle, every
    // card drawn or dealt into a market, every action by the computer. If the count is the same at two questions in
    // a row, nothing new was revealed between them, so the choice between them may be taken back. The count changes
    // no rule and no random number: the wrappers below call the same functions and pass the same answers on.
    this.seen = 0;
    // OVER-EXTENSION (R.overext, a TEST switch, off in the game; Adam chose to test it on 22 Dec 2026).
    // struckFrom[region] = the season in which an attack was launched from it; struckInto[region] = the season in
    // which it was captured. While that is the current season, the enemy attacks that region at a bonus (see mods()).
    this.struckFrom = {}; this.struckInto = {};
    for (const k of ["random", "randbelow", "randrange", "choice", "shuffle", "sample"]) {
      const f = this.rng[k].bind(this.rng);
      this.rng[k] = (...a) => { this.seen++; return f(...a); };
    }
    this.R = R;
    this.log = [];
    this.nuc = { A: 0, L: 0 };

    // ---- the map
    this.reg = {};
    for (const r of REGIONS) {
      const c = r.start.startsWith("Axis") ? A : r.start.startsWith("Allies") || r.start === "USSR" ? L : N;
      this.reg[r.id] = { name: r.name, terr: r.terrain, ctrl: c, u: { A: [r.axisL, r.axisH], L: [r.alliedL, r.alliedH] }, gar: r.garrison, hold: 0 };
    }
    this.reg.W4.gar = 1; this.reg.M12.gar = 1; // Vichy garrisons
    if (R.libya_start) this.reg.M10.u.A[0] += R.libya_start;
    // axis_units (test switch, 22 Dec 2026): extra Axis units at the start, { region: [light, heavy] }
    for (const [r, [l, h]] of Object.entries(R.axis_units || {})) { this.reg[r].u.A[0] += l; this.reg[r].u.A[1] += h; }
    // start_extra (test switch, 23 Dec 2026; Adam: "would more units on both sides add more agency?"):
    // { own: n } = n more light units in every region that starts with units; { gar: n } = n more in every neutral garrison.
    // start_add (test switch): extra starting units by region: [[region, side, light, heavy]], or [region, "N", n] for a neutral garrison
    for (const [r, s, l, h] of R.start_add || []) { if (s === N) this.reg[r].gar += l; else { this.reg[r].u[s][0] += l; this.reg[r].u[s][1] += h || 0; } }
    if (R.start_extra) for (const d of Object.values(this.reg)) {
      for (const s of [A, L]) if (d.u[s][0] + d.u[s][1] > 0) d.u[s][0] += R.start_extra.own || 0;
      if (d.ctrl === N && d.gar) d.gar += R.start_extra.gar || 0;
    }
    if (R.egypt_start) this.reg.M11.u.L[0] += R.egypt_start;

    // ---- resources: Axis, Western Allies, and the separate Soviet pool used until the USSR is at war
    this.res = { A: [...(R.axis_start || [3, 6, 2])], L: [5, 5, 6], S: [3, 4, 1] };
    this.t = 0;                       // season number, 0 = Summer 1939
    this.vp = R.vp_start ?? 0;
    this.flags = {
      west_war: false, ussr_war: false, us_war: false, france_fallen: false, italy_war: false, pact: false, trade: false,
      persian: false, poland_attacked: false, barbarossa: false, winterwar: false, dnach_seeded: false, fourpower: 0,
      afrika: false, blitz_season: -1, genwinter: -1, elser: -1, atlantic_wall: false, speer: false, dispersed: false,
      ussr_how: "", hendaye: 0, sudden: null,
    };
    this.track = { wair: R.wair_start ?? 0, eair: 0, mair: 1, ch: 2, med: 1, atl: 1, bomb: 0, ww: 0 };
    // SIGNALS (a TEST switch, off in the game; Adam, 24 Dec 2026: "the back and forth of breaking the code and axis making
    // advances on its code"). signals = { atl: n }: a tug-of-war track like the air tracks, -3 (Axis) to +3 (Allied),
    // moved by code-breaking cards (["track", "sig", 1]) and pulled back by counter-measures (["sigcut"]: if the enemy
    // leads, back to level; if not, one step your way). What the marker does:
    //   - READING: the side that leads sees the other's Reserve card, so a prepared offensive of the side behind gets
    //     no +1; one of the side ahead always gets it; level, it is the usual 1 in 4 (see prepSeen);
    //   - THE ATLANTIC (if atl is set): at the start of a season the side that leads by atl or more moves the Atlantic
    //     one step its way.
    if (R.signals) { this.track.sig = R.signals.start ?? 0; this.sigStats = { led: { A: 0, L: 0 }, atl: { A: 0, L: 0 }, cut: { A: 0, L: 0 } }; }
    this.quality = { A: 1, L: 1 };    // armour quality
    this.us = 0;                      // US opinion track
    this.usMilestones = new Set();
    this.forced = [];                 // Forced cards waiting: [name, side, seeded season, deadline season]
    this.decks = { A: [], L: [] }; this.disc = { A: [], L: [] }; this.hand = { A: [], L: [] };
    this.market = { A: [], L: [] }; this.eraPool = { A: [], L: [] }; this.row = { A: [], L: [] };
    this.allCards = buildCards(R);
    if (R.drop_cards) for (const c of this.allCards) if (R.drop_cards.includes(c.name)) c.where = "dropped";
    // unlock_market (a TEST switch, off in the game; Adam, 24 Dec 2026: "making another card playable is different to
    // unlocks ... by default cards should go in market" and "1 all 16 to test"). A market card that another card leads
    // to (every tech-tree link, plus the links in unlock_market.extra) is NOT dealt into the market with the rest. It
    // is fetched into its side's market at the moment the earlier card is played as an event; if its era has not begun
    // it comes into the market when that era starts. lockedBy = later card's name -> the card that fetches it.
    this.lockedBy = {};
    if (R.unlock_market) {
      const links = { ...(R.tech_tree ? R.tech_tree.chains : {}), ...(R.unlock_market.extra || {}) };
      for (const [later, earlier] of Object.entries(links)) if (this.allCards.some((c) => c.name === later && c.where === "market") && !(R.unlock_free || []).includes(later)) this.lockedBy[later] = earlier;
    }
    this.fetchStats = { fetched: 0, never: 0 }; this.xbuys = { A: 0, L: 0 }; this.rowPlaced = { A: 0, L: 0 }; this.slid = { A: 0, L: 0 }; this.fallen = { A: [], L: [] }; this.pileTaken = { A: 0, L: 0 };
    this.usedOnce = new Set();
    // The computer player values these regions a little more (a leftover from an earlier objective system).
    this.naStats = { landed: 0, suezSeasons: 0 };   // (North Africa test counters; no effect on play)
    this.printStats = { marita: 0, fourpower: 0, stug: 0, convoy: 0, compass: 0 };   // (how often each "printed" test rule bit; no effect on play)
    this.objectives = new Set(["W2", "M2"]);
    const oldPool = ["E1", "E6", "E11", "E13", "M11", "M4", "M7", "M8", "E16", "W5", "M10", "E14", "M5", "W3", "E8", "E3"].sort();
    for (const p of this.rng.sample(oldPool, 6)) this.objectives.add(p);
    this.rng.sample([0, 1, 2, 3], 3); this.rng.sample([0, 1, 2, 3], 3); // (keeps the random sequence in step with Python)
    this.stats = { battles: 0, played: {} };
    this.setupDecks();
    this.forced.push(["War in the West", L, 0, R.wiw_dl ?? 3]);

    // ---- region cards: one per resource region, in the deck of whoever controls the region
    this.autoWeeks = { A: 0, L: 0 };      // (auto_region: weeks used by region cards cashed at the draw)
    this.cashedNow = { A: [], L: [] };
    this.swappedNow = { A: [], L: [] };
    this.headlinesLive = [];              // (headlines expansion: the names of the headlines in effect this game)
    this.headlineLog = [];                // (for the screen: each deal, what was removed and what took effect)
    this.regionCards = {};
    for (const [r, inc] of Object.entries(INCOME)) {
      const c = { id: this.allCards.length, name: "Region " + r, side: null, era: 1, sym: [...inc], cost: [0, 0, 0], kind: "region", eff: [], pre: () => true, prio: 0, where: "none" };
      this.regionCards[r] = c; this.allCards.push(c);
      const own = this.reg[r].ctrl;
      if (own === A || own === L) { c.side = own; this.decks[own].push(c); }
    }
    // successor cards come last, so that every older card keeps its number (saved games store cards by number)
    if ((R.extra_cards || []).some((x) => x.where === "successor")) this.allCards.push(...buildCards(R, true, this.allCards.length));
    for (const s of [A, L]) this.rng.shuffle(this.decks[s]);
    if (R.west_chain) {
      for (const c of this.allCards) if (["Cobra", "Dragoon", "Market Garden", "Shingle (Anzio)"].includes(c.name)) c.where = "unlock";
    }
    for (const c of this.allCards) [c.oneShot, c.expiry] = c.kind === "region" ? [false, null] : lifespan(c, R.life_fix);
    // TEST switches for the review of the never-played cards (Adam, 25 Dec 2026), all off in the live game:
    //   card_expiry: { "Card": last season it may be played }   drop_cards: ["Card", ...] = the card is not in the game
    for (const [n, t] of Object.entries(R.card_expiry || {})) for (const c of this.allCards) if (c.name === n) c.expiry = t;
    for (const [n, v] of Object.entries(R.card_cost || {})) for (const c of this.allCards) if (c.name === n) c.cost = [...v];   // card_cost: its price before the discount
    for (const [n, v] of Object.entries(R.card_prio || {})) for (const c of this.allCards) if (c.name === n) c.prio = v;   // card_prio: how keen the computer is to BUY it
    this.turns = 0;
    setupObjectives(this);
    this.reserve = { A: null, L: null };       // the card in each side's Strategic Reserve
    this.revealedRes = { A: null, L: null };   // (R.intel) the id of a side's Reserve card that the enemy's Intelligence has seen
    this.intelStats = { actions: 0, prepared: 0, caught: 0 };   // (for tests)
    this.found = { A: {}, L: {} };              // (secret_projects) found[s][project] = side s has found the enemy's project
    this.projCards = { A: [], L: [] };          // (secret_projects, for the screen) the project cards each side has played: { card, proj, t }
    this.looks = [];                            // (spy_looks, for the screen) what a spy card showed: { t, s, kind, by, cards }
    this.venloT = -9;                           // (venlo) the season the Venlo incident was played
    this.intelLog = [];                         // (for the screen) what each Intelligence action found: { t, s, r, found }
    this.bcStats = { doubt: 0, att: 0, def: 0, both: 0, swung: 0, dynamo: 0, saved: 0 };   // (for tests: battle cards)
    this.reactStats = {};                      // (for tests: reaction cards played, by name)
    this.decStats = { ops: 0, holds: 0, wall: 0, fought: 0 };   // (deception TEST: operations under a deception card, battles where it cancelled a defence card / the Atlantic Wall)
    this._plantNo = 0;                          // (planted "wait": a number for each face-down card, so that all its regions turn up together)
    this.plantStats = { laid: 0, sprung: 0, returned: 0, kept: 0, dropped: 0, byCard: {} }; this._plants = [];   // (for tests: defence cards played face down, and battles fought against one)
    this.mechStats = { switched: 0, kept: 0, bitten: 0 };   // (for tests: the Mechelen card)
    this.itStats = { in: [0, 0, 0], out: [0, 0, 0], top: [0, 0, 0], events: 0, builds: 0 };   // (for tests: the Italian pool)
    this.res.I = [0, 0, 0];
    if (R.italy_pool) { const st = R.italy_pool.start ?? [1, 2, 1]; this.res.I = [...st]; if (R.italy_pool.carve !== false) for (let i = 0; i < 3; i++) this.res.A[i] = Math.max(0, this.res.A[i] - st[i]); }
    this.shStats = { n: 0, event: 0, res: 0, big: 0, first: { A: [0, 0, 0], L: [0, 0, 0] }, seasons: [0, 0, 0], cards: {} };   // (for tests: season headlines)
    this.resT = {};                            // season each side's Reserve card was placed
    this.actionsCount = { A: {}, L: {} };      // standard actions used this season
    this.capturedNow = { A: null, L: null };    // advance variant: regions each side captured this season
    // the human player (see NeedChoice at the top of this file). null = the computer plays both sides.
    this.human = null;                         // "A" or "L": the side a person plays; "B": BOTH sides are people (a two-player game)
    this.turnOpen = null; this.turnSide = null; // (screen only) the action under way: where in the log it began, and whose it is
    this.choices = [];                         // every choice that person has made so far, in order
    this.ci = 0;                               // how many of them have been used in this run
    this.westernOp = false;
    this.removed = [];                         // cards removed from the game
    this.align = { Spain: 0, Sweden: 0, Turkey: 0 }; // -2 Axis ally .. 0 neutral .. +2 Allied ally
    // VARIANT UNDER TEST (minor_strips, 20 Dec 2026): every other neutral country gets a strip too. See influence().
    if (R.minor_strips) for (const c of MINOR_STRIPS) this.align[c] = 0;
    this.got = new Set();                      // unlock cards already handed out
    this._src = null; this._pendingBt = null; this._inBt = false; this._prep = false; this._usPush = 0;
    this._scoringEra = null; this._tc = 1;
    this.result = null;
  }

  // ============================================================ small helpers
  say(msg) { this.log.push(`[${SEASON_NAMES[this.t]}] ${msg}`); }
  era() { return ERA_OF[this.t]; }
  winter() { return this.t % 4 === 2; }
  units(rid, s) { const u = this.reg[rid].u[s]; return u[0] + u[1]; }
  disputed(rid) { return this.units(rid, A) > 0 && this.units(rid, L) > 0; }
  controlled(s) { return Object.keys(this.reg).filter((r) => this.reg[r].ctrl === s); }
  pay(s, cost) {
    const pool = this.res[s];
    if (pool[0] >= cost[0] && pool[1] >= cost[1] && pool[2] >= cost[2]) { for (let i = 0; i < 3; i++) pool[i] -= cost[i]; return true; }
    return false;
  }
  canPay(s, cost, reserve = [0, 0, 0]) { return [0, 1, 2].every((i) => this.res[s][i] - reserve[i] >= cost[i]); }
  gain(s, sym) { for (let i = 0; i < 3; i++) this.res[s][i] += sym[i]; }
  trackDir(s) { return s === L ? 1 : -1; }
  moveTrack(tr, s, steps) {
    if (tr === "bomb" || tr === "ww") this.track[tr] = Math.max(0, Math.min(6, this.track[tr] + steps));
    else this.track[tr] = Math.max(-3, Math.min(3, this.track[tr] + steps * this.trackDir(s)));
  }
  // Is side s's prepared offensive (card c, played from the Reserve) seen by the enemy before it starts?
  prepSeen(s, c) {
    const R = this.R;
    if (R.intel) return this.revealedRes[s] === c.id;
    if (R.signals) { const lead = this.track.sig * this.trackDir(s); if (lead > 0) return false; if (lead < 0) return true; }
    return this.rng.random() < (R.prep_reveal ?? 0.25);
  }
  // what a region card pays (oilgrab_damaged, test: Ploesti pays less to the Axis after it was taken by force)
  regionPay(s, c) { return s === A && this.flags.ploesti_damaged && c.name === "Region E16" ? [Math.max(0, c.sym[0] - this.flags.ploesti_damaged), c.sym[1], c.sym[2]] : c.sym; }
  holds(s, tr, lvl) { const v = this.track[tr]; return s === L ? v >= lvl : v <= -lvl; }
  addFriction(s, n = 1) { for (let i = 0; i < n; i++) this.decks[s].push(FRICTION); this.rng.shuffle(this.decks[s]); }
  takeLosses(u, n) {
    for (let i = 0; i < n; i++) {
      if (u[0] > 0) u[0] -= 1;
      else if (u[1] > 0) { u[1] -= 1; u[0] += 1; } // a heavy unit steps down to light
      else return;
    }
  }

  // US opinion: events can push it at most us_cap steps a season.
  opinion(k, why = "") {
    if (this.flags.us_war || k === 0) return;
    const cap = this.R.us_cap ?? 2;
    if (k > 0) {
      k = Math.min(k, Math.max(0, cap - this._usPush));
      if (k === 0) return;
      this._usPush += k;
    }
    this.us = Math.max(0, Math.min(this.R.us_war_at ?? 12, this.us + k));
    if (why) this.say(`US opinion ${k > 0 ? "+" : ""}${k} (${why}) -> ${this.us}`);
  }

  // ============================================================ war status
  // Can side att attack from one region into an enemy-controlled one?
  atWar(att, from, to) {
    if (this.reg[to].ctrl !== OTHER[att]) return false;
    const natTo = NATION[to], natFrom = NATION[from], f = this.flags;
    if ((natTo === "IT" || natFrom === "IT") && !f.italy_war) return false;
    if (att === A) {
      if (natTo === "SU" || (["E2", "E3", "E5"].includes(to) && f["soviet_" + to])) return f.ussr_war;
      return f.west_war;
    }
    if (natFrom === "SU" || f["soviet_" + from]) return f.ussr_war;
    return f.west_war;
  }

  // ============================================================ supply
  // The set of regions side s can trace a supply path to.
  suppliedSet(s) {
    const f = this.flags;
    let sources = HOME[s].filter((r) => this.reg[r].ctrl === s);
    sources = sources.filter((r) => !(s === L && (r === "W2" || r === "W4") && f.france_fallen));
    for (const [c, cap] of Object.entries(CAPITAL)) {
      if (this.reg[cap].ctrl === s && !HOME[OTHER[s]].includes(cap) && f["joined_" + c] === s) sources.push(cap);
    }
    if (s === L && this.R.cape_route) for (const r of ["M11", "M14"]) if (this.reg[r].ctrl === L) sources.push(r);
    const seen = new Set(sources), stack = [...sources];
    while (stack.length) {
      const r = stack.pop();
      if (this.disputed(r) && !sources.includes(r)) continue; // a path can end in a disputed region but not pass through
      for (const n of ADJ[r]) if (!seen.has(n) && this.reg[n].ctrl === s) { seen.add(n); stack.push(n); }
      for (const [n, tr] of SEAADJ[r]) {
        if (seen.has(n) || this.reg[n].ctrl !== s) continue;
        if (["ch", "atl", "med"].includes(tr) && this.holds(OTHER[s], tr, 2)) continue;
        if (tr === "baltic" && s === L) continue;
        seen.add(n); stack.push(n);
      }
    }
    return seen;
  }

  // Is there a move path from a to b through side s's own undisputed regions (at most move_range regions)?
  pathExists(s, a, b, maxd = this.R.move_range ?? 99) {
    if (a === b) return true;
    const seen = new Set([a]), queue = [[a, 0]];
    while (queue.length) {
      const [r, dpt] = queue.shift();
      if (dpt >= maxd) continue;
      const nbrs = [...ADJ[r].map((n) => [n, null]), ...SEAADJ[r]];
      for (const [n, tr] of nbrs) {
        if (seen.has(n)) continue;
        // move_sea_open (TEST switch, off; 24 Dec 2026, the 1942 desert question): a list of sea tracks ("med" ...) across which
        // units may MOVE unless the enemy holds that track at 2+, the same test as supply. As the game stands a move by sea needs
        // your own side at 1+ on the track, so the Axis (the Mediterranean starts at Allied 1) cannot ship units to Libya at all.
        const open = (this.R.move_sea_open || []).includes(tr);
        if (["ch", "atl", "med"].includes(tr) && (open ? this.holds(OTHER[s], tr, 2) : !this.holds(s, tr, 1))) continue;
        if (tr === "baltic" && s === L) continue;
        const d = this.reg[n];
        if (n === b && (d.ctrl === s || (this.disputed(n) && this.units(n, s) > 0))) return true;
        if (d.ctrl === s && !this.disputed(n)) { seen.add(n); queue.push([n, dpt + 1]); }
      }
    }
    return false;
  }

  // ============================================================ neutrals
  // A country joins a side: its printed garrison is placed as that side's light units.
  join(country, s, why = "") {
    if (this.flags["joined_" + country]) return;
    this.flags["joined_" + country] = s;
    for (const r of COUNTRIES[country]) {
      const d = this.reg[r];
      if (d.ctrl === N) { d.ctrl = s; d.u[s][0] += d.gar; }
    }
    this.say(`${country} joins the ${SIDE[s]}${why ? " (" + why + ")" : ""}`);
    if (this.R.packs) for (const name of PACKS[country + "|" + s] || []) this.unlock(s, name);
  }

  neutralViolation(invader, country) {
    if (country === "Greece") this.flags.greece_fought = true;
    if (invader === A && country !== "Poland") this.opinion(1, `Axis invades ${country}`);
  }

  // Move Spain, Sweden or Turkey along its alignment strip.
  shift(c, side, n = 1, canJoin = false, why = "") {
    if (!this.R.strips || this.flags["joined_" + c]) return;
    const d = side === A ? -n : n, lim = canJoin ? 2 : 1, old = this.align[c];
    let nw = Math.abs(old) <= lim ? Math.max(-lim, Math.min(lim, old + d)) : old;
    if ((side === A && nw > old) || (side === L && nw < old)) nw = old;
    this.align[c] = nw;
    if (nw !== old) this.say(`${c} alignment ${old} -> ${nw} (${why})`);
    if (Math.abs(nw) === 2) this.join(c, nw < 0 ? A : L, why);
  }

  // End of season: the three strip countries drift by their two printed conditions.
  stripDrift() {
    if (!this.R.strips) return;
    const c_ = (r) => (this.disputed(r) ? "D" : this.reg[r].ctrl), f = this.flags;
    const conds = {
      Spain: [f.france_fallen && ["W2", "W4", "M12"].every((r) => c_(r) !== L), f.france_fallen && ["M12", "W4", "W2"].some((r) => c_(r) === L)],
      Sweden: [c_("W5") === A, c_("W5") === L || c_("E4") === L || (this.t >= 20 && c_("E3") === L && !!this.R.swe44)],
      Turkey: [c_("M8") === A || c_("E14") === A, c_("E16") === L || c_("E17") === L || (c_("M8") === L && !!f.greece_fought)],
    };
    for (const [c, [ax, al]] of Object.entries(conds)) {
      if (f["joined_" + c]) continue;
      if (ax && !al) this.shift(c, A, 1, false, "drift");
      else if (al && !ax) this.shift(c, L, 1, false, "drift");
      else if (this.R.strip_back && this.align[c] !== 0) this.shift(c, this.align[c] < 0 ? L : A, 1, false, "drift back");
    }
  }

  // Leaning effects: returns [oil, materials, cash] for the coming season.
  stripIncome(s) {
    if (!this.R.strips) return [0, 0, 0];
    const a = this.align, j = (c) => this.flags["joined_" + c];
    let m = 0, cs = 0;
    if (s === A) {
      for (const c of ["Spain", "Sweden", "Turkey"]) {
        // Leaning Axis = paid trade: 1 cash buys 1 materials.
        if (!j(c) && a[c] === -1 && this.res.A[2] >= 1) { this.res.A[2] -= 1; m += 1; }
      }
      if (!j("Sweden") && a.Sweden === 1) m -= 1;
    } else {
      if (!j("Spain") && a.Spain === 1) cs += 1;
      if (!j("Turkey") && a.Turkey === 1) m += 1;
    }
    return [0, m, cs];
  }

  // ============================================================ combat
  // Roll for one side: one die per unit up to the frontage, heavy units first. Returns [total, stars].
  // egypt_light_dice (Adam, 24 Dec 2026): the card "Italian invasion of Egypt" prints "Italian heavy units roll Light dice".
  // While that card's battle is being fought (or weighed up), the Axis heavy units in it roll the light die.
  // Like VB:  If rule is on And side = Axis And the operation is this card Then count heavy units as light for the dice.
  lightOnly(s) { return !!this.R.egypt_light_dice && s === A && this._opLabel === "Italian invasion of Egypt"; }
  roll(s, l, h, frontage) {
    if (this.lightOnly(s)) { l += h; h = 0; }       // Italian invasion of Egypt: heavy units roll light dice
    const n = Math.min(l + h, frontage), hh = Math.min(h, n), ll = n - hh;
    const hd = this.quality[s] >= 3 ? "E" : "H";
    // q2 (test switch, 22 Dec 2026; Adam's question): something small for armour quality 2, which changes nothing today.
    //   "die"    - heavy units roll a die with no 1 on it: 2, 2, 2, 2, 3, 3
    //   "one"    - one heavy unit in the battle rolls the better die (2, 2, 2, 3, 3, 3)
    //   "reroll" - one heavy die that shows a 1 is rolled again
    // The browser game uses "reroll" (Adam, 22 Dec 2026). q2_from = the first season it applies (for games saved before it).
    const q2 = this.quality[s] === 2 && this.t >= (this.R.q2_from ?? 0) ? this.R.q2 : null;
    let total = 0, stars = 0, again = q2 === "reroll";
    // (this._dice, when set, notes each die for the screen's battle display; it changes nothing)
    for (let i = 0; i < hh; i++) {
      const d = q2 === "die" ? "M" : q2 === "one" && i === 0 ? "E" : hd;
      let v = this.rng.choice(DICE2[d] || DICE[d]);
      let re = false;
      if (v === 1 && again) { again = false; re = true; v = this.rng.choice(DICE[d]); }
      total += v; if (v === 3) stars++; if (this._dice) this._dice.push(re ? [d, v, true] : [d, v]);   // (true = rolled again, for the screen)
    }
    for (let i = 0; i < ll; i++) { const v = this.rng.choice(DICE.L); total += v; if (this._dice) this._dice.push(["L", v]); }
    return [total, stars];
  }
  expRoll(s, l, h, frontage) {
    if (this.lightOnly(s)) { l += h; h = 0; }       // Italian invasion of Egypt: heavy units roll light dice
    const n = Math.min(l + h, frontage), hh = Math.min(h, n), ll = n - hh;
    const q2 = this.quality[s] === 2 && this.t >= (this.R.q2_from ?? 0) ? this.R.q2 : null, H = AVG[this.quality[s] >= 3 ? "E" : "H"];
    const extra = !hh || !q2 ? 0 : q2 === "die" ? hh * (14 / 6 - H) : q2 === "one" ? AVG.E - H : (1 - (5 / 6) ** hh) * (H - 1);
    return hh * H + extra + ll * AVG.L;
  }

  // Battle modifiers for the attacker (capped at +/-3).
  mods(att, rid, bonus) {
    let m = bonus;
    const d = this.reg[rid], f = this.flags, R = this.R;
    if (R.headlines) m += hlBattle(this, att, rid);                   // headlines expansion (the computer and the tips count it too)
    // over-extension (test): R.overext = { src: n, tgt: n }. The attacker gets +src against a region that itself launched
    // an attack this season, and +tgt against a region that was captured this season.
    if (R.overext && d.ctrl !== att) {
      if (this.struckFrom[rid] === this.t) m += R.overext.src || 0;
      if (this.struckInto[rid] === this.t) m += R.overext.tgt || 0;
    }
    // planted (TEST switch, off; Adam, 26 Dec 2026: "some cards are pre planted and can only be used as a reaction if already
    // played face down"): a defence card is played FACE DOWN. The attacker cannot see it, so the computer's own sums and the
    // tips leave it out (d.plant = the side that planted it); it counts only when the battle is really fought (_realBattle).
    //   planted: "hidden" = lasts the season, as now;  "stay" = stays until a battle is fought there, then it is used up.
    // deception (TEST switch, off; step 4 of the Intelligence plan): as printed, "the Axis can't use defensive bonuses from cards
    // against your next operation this season". While that operation is fought (_deceive) the Axis defence cards do not count;
    // deception_wall: nor does the Atlantic Wall.
    const fooled = this._deceive && att === L;
    if (fooled && this._realBattle) { this.decStats.fought++; if (d.hold && d.ctrl !== att) this.decStats.holds++; if ((rid === "W2" || rid === "W3") && f.atlantic_wall && d.ctrl === A && R.deception_wall) this.decStats.wall++; }
    if (d.hold && d.ctrl !== att && !fooled && !(R.planted && R.planted !== "open" && d.plant && !d.plantSeen && !this._realBattle)) m -= 1;   // ("open" = face up as now, only counted)
    if (R.capital_rule && (R.capital_bonus_regions || []).includes(rid) && d.ctrl !== att) m -= 1;
    if (att === A && THEATRE_AIR[rid] === "eair" && this.winter()) { m -= 1; if (f.genwinter === this.t) m -= 1; }
    if (att === A && ["M10", "M11", "M12"].includes(rid) && f.afrika) m += 1;
    if (att === L && (rid === "W2" || rid === "W3") && f.atlantic_wall && d.ctrl === A && !(fooled && R.deception_wall)) m -= 1;
    if (att === L && rid === "G2" && R.westwall && d.ctrl === A) m -= 1;
    if (att === A && R.maginot && (rid === "W2" || rid === "W4") && (this._src === "G2" || this._src === "G3") && !f.france_fallen) m -= 1;
    return Math.max(-3, Math.min(3, m));
  }

  // A copy of every region's controller, garrison and units (for the screen's battle display).
  snap() {
    const o = {};
    for (const [id, d] of Object.entries(this.reg)) o[id] = { ctrl: d.ctrl, gar: d.gar, u: { A: [...d.u.A], L: [...d.u.L] } };
    return o;
  }

  // THE ODDS OF A BATTLE, worked out exactly (Adam, 22 Dec 2026: "was I just unlucky not to take Poland?").
  // Nothing here rolls a die or changes the game: it lists every way the dice can fall and adds up the chances.
  // (For VB programmers: rollDist returns a table "total -> chance" for one side's dice; battleOdds compares the
  // attacker's table with the defender's and sorts every pair into captured / disputed / held / repulsed, by the
  // same rules as battle() below.)
  rollDist(s, l, h, frontage) {
    if (this.lightOnly(s)) { l += h; h = 0; }       // Italian invasion of Egypt: heavy units roll light dice
    const n = Math.min(l + h, frontage), hh = Math.min(h, n), ll = n - hh;
    const hd = this.quality[s] >= 3 ? "E" : "H";
    const q2 = this.quality[s] === 2 && this.t >= (this.R.q2_from ?? 0) ? this.R.q2 : null;
    // each state is "total so far" and "is the one re-roll still unused?"; key = total * 2 + (1 if unused)
    let st = new Map([[q2 === "reroll" ? 1 : 0, 1]]);
    const step = (faces, heavy) => {
      const nx = new Map(), put = (k, p) => nx.set(k, (nx.get(k) || 0) + p);
      for (const [k, p] of st) {
        const tot = k >> 1, again = k & 1;
        for (const v of faces) {
          if (heavy && v === 1 && again) for (const w of DICE[hd]) put((tot + w) * 2, p / faces.length / DICE[hd].length);   // a 1 is rolled again, once
          else put((tot + v) * 2 + again, p / faces.length);
        }
      }
      st = nx;
    };
    for (let i = 0; i < hh; i++) step(q2 === "die" ? DICE2.M : q2 === "one" && i === 0 ? DICE.E : DICE[hd], true);
    for (let i = 0; i < ll; i++) step(DICE.L, false);
    const out = new Map();
    for (const [k, p] of st) out.set(k >> 1, (out.get(k >> 1) || 0) + p);
    return out;
  }
  // The chances for an attack by side s from src on t with commit = [light, heavy]. isAction = the attack is made by
  // the units already inside a disputed region. asked = this is for a choice not yet made (so a neutral has not yet
  // joined the other side, and the Halt order is not yet in the bonus). Returns chances that add up to 1:
  //   cap (captured), dis (disputed), held (your last unit is lost), rep (repulsed); and the average rolls ea, ed.
  battleOdds(s, src, t, commit, bonus = 0, isAction = false, asked = true) {
    const d = this.reg[t], o = OTHER[s], fr = FRONTAGE[d.terr] ?? 3, F = this.R.air_die, tr = THEATRE_AIR[t];
    const [dl, dh] = d.ctrl === N ? [d.gar, 0] : d.u[o];
    if (asked && s === A && this.flags.halt === this.t && (t === "W2" || t === "W3")) bonus -= 1;     // Halt order
    const keep = this._src; this._src = isAction ? t : src;
    const mod = this.mods(s, t, bonus); this._src = keep;
    const withAir = (dist, on) => { if (!on) return dist; const nx = new Map(); for (const [k, p] of dist) for (const v of F) nx.set(k + v, (nx.get(k + v) || 0) + p / F.length); return nx; };
    const jets = this.flags.jets === this.t && tr === "wair";
    const a = withAir(this.rollDist(s, commit[0], commit[1], fr), F && this.holds(s, tr, 1) && !(jets && s === L));
    const b = withAir(this.rollDist(o, dl, dh, fr), F && d.ctrl !== N && this.holds(o, tr, 1) && !(jets && o === L));
    const inside = isAction || src === t;
    const mine = inside ? commit[0] + commit[1] : this.units(t, s) + commit[0] + commit[1];   // your units in the region during the battle
    const mineLight = inside ? commit[0] : d.u[s][0] + commit[0];
    const capital = this.R.capital_rule && (CAPITALS3.includes(t) || (this.R.paris_two && t === "W2" && !this.flags.france_fallen)) && !inside;
    const M = this.R.capture_margin ?? 2;                 // (test switch: the margin needed to capture; 2 in the game)
    const r = { cap: 0, dis: 0, held: 0, rep: 0, ea: 0, ed: 0, mod, fr };
    for (const [x, p] of a) r.ea += (x + mod) * p;
    for (const [y, q] of b) r.ed += y * q;
    for (const [x, p] of a) for (const [y, q] of b) {
      let diff = x + mod - y; const pq = p * q;
      if (dl + dh === 0) diff = Math.max(diff, M);
      if (capital && diff >= M) diff = M - 1;
      if (diff >= M) r.cap += pq;
      else if (diff >= 0) { if (dl + dh === 1 && dl === 1) r.cap += pq; else if (mine === 1 && mineLight === 1) r.held += pq; else r.dis += pq; }
      else r.rep += pq;
    }
    return r;
  }
  // The force with the best chance: the most likely to capture; if that ties, the least likely to be thrown back;
  // if that ties too, the fewest units (units beyond the frontage roll no dice). max = [light, heavy] available.
  // HOME GARRISON (R.leave_one; adopted 23 Dec 2026 as part of "rule set B"): an attack may not empty the region it
  // comes from. "home" = only a side's own home regions (Germany and Italy; Britain, France and the Soviet Union);
  // true = every region. commitCap = the most units that may leave src (no limit = Infinity).
  commitCap(s, src) {
    const on = this.R.leave_one && (this.R.leave_one !== "home" || HOME[s].includes(src));
    return on ? this.units(src, s) - 1 : Infinity;
  }
  bestCommit(s, src, t, bonus, max) {
    let best = null; const cap = src === t ? Infinity : this.commitCap(s, src);
    for (let h = 0; h <= max[1]; h++) for (let l = 0; l <= max[0]; l++) {
      if (l + h < 1 || l + h > cap) continue;
      const o = this.battleOdds(s, src, t, [l, h], bonus, false), n = l + h;
      if (!best || o.cap > best.o.cap + 1e-9 || (Math.abs(o.cap - best.o.cap) <= 1e-9 && (o.rep < best.o.rep - 1e-9 || (Math.abs(o.rep - best.o.rep) <= 1e-9 && n < best.n)))) best = { commit: [l, h], o, n };
    }
    return best;
  }

  // Fight one battle. src may equal tgt (an attack inside a disputed region). commit = [light, heavy].
  // Returns "captured", "disputed", "held" or "repulsed".
  battle(att, src, tgt, commit, bonus = 0, defenderDiceCap = null, label = "") {
    const g = this.reg[tgt], dfd = OTHER[att];
    const fr = FRONTAGE[g.terr] ?? 3;
    const du = g.u[dfd], dl = du[0], dh = du[1];
    this._src = src;
    if (this.R.overext && src !== tgt) this.struckFrom[src] = this.t;        // over-extension: this region has attacked
    if (this.R.battle_cards && defenderDiceCap === null && label !== "Counter-attack" && label !== "Wacht am Rhein" && dl + dh > 0) {
      const od = this.battleOdds(att, src, tgt, commit, bonus, src === tgt, false);
      if (od.cap >= 0.15 && od.cap <= 0.85) this.bcStats.doubt++;
      const ca = this.battleCard(att, att, src, tgt, commit, od, label), cd = this.battleCard(dfd, att, src, tgt, commit, od, label);
      for (const [s, c] of [[att, ca], [dfd, cd]]) if (c) { removeFirst(this.hand[s], c); this.disc[s].push(c); }
      const swing = (ca ? this.cardBonus(ca) : 0) - (cd ? this.cardBonus(cd) : 0);
      if (ca) this.bcStats.att++; if (cd) this.bcStats.def++; if (ca && cd) this.bcStats.both++;
      if (ca || cd) { this.seen++; this.say(`  Battle cards: ${SIDE[att]} ${ca ? ca.name + " (+" + this.cardBonus(ca) + ")" : "none"}, ${SIDE[dfd]} ${cd ? cd.name + " (+" + this.cardBonus(cd) + ")" : "none"}`); }
      bonus += swing; this._bcSwing = swing;
    } else this._bcSwing = 0;
    if (this.R.reactions && defenderDiceCap === null && dl + dh > 0 && g.ctrl === dfd) {
      const skip = this.reactOpt("skip") || [];
      const hc = this.reactRoom(dfd) ? this.reactFind(dfd, (c) => c.name !== "Worek Plan" && !skip.includes(c.name) && this.holdCovers(dfd, c, tgt)) : null;
      if (hc) {
        const od = this.battleOdds(att, src, tgt, commit, bonus, src === tgt, false);
        // the computer reacts when the attack has a real chance and is not already a certainty
        const yes = this.isH(dfd) ? this.reactAsk(dfd, hc, "defend", tgt, { cap: od.cap, src, commit: [...commit] }) : od.cap >= 0.2 && od.cap <= 0.97;
        if (yes) { this.reactPlay(dfd, hc, `${g.name} defends +1`); bonus -= 1; if (this.reactOpt("week") && this.season) this.season.clock[dfd] += this.reactOpt("week"); }
      }
    }
    const tr = THEATRE_AIR[tgt];
    // FOR THE SCREEN ONLY: when game.battleLog is a list, each battle is written down in full (the forces, every
    // die, the losses, and the map before and after) so the screen can show it. Nothing here affects play.
    const rec = this.battleLog && this.log.length >= (this.battleFrom || 0)
      ? { att, src, tgt, label, at: this.log.length, commit: [...commit], def: [dl, dh], fr, aLoss: 0, dLoss: 0, before: this.snap() } : null;
    const strength = (u) => u[0] + 2 * u[1];            // a loss takes 1 off this: a light unit goes, or a heavy becomes light
    const lose = (u, n, who) => { const b = strength(u); this.takeLosses(u, n); if (rec) rec[who] += b - strength(u); };
    this._dice = rec ? [] : null;
    const [aRaw, stars] = this.roll(att, commit[0], commit[1], fr);
    this._realBattle = true; const mod = this.mods(att, tgt, bonus); this._realBattle = false;
    // (rules version 39) THE DECEPTION CARD IS TURNED UP in the first battle of the operation it fools, and an Axis face-down
    // defence card on the region attacked is turned up and discarded with no effect (Adam, 27 Dec 2026: "1").
    if (this._deceive && att === L && this._decPlant && !this._decPlant.sprung) {
      const p = this._decPlant; p.sprung = true; this.plantStats.sprung++;
      this.say(`  Allies turn up a face-down card: ${p.card.name}. The Axis are fooled: their defence cards and the Atlantic Wall do not count against this operation, and its first battle is +1`);
      if (this.cardsNow) this.cardsNow.push(["played", L, p.card, this.log.length]);
      for (const e of p.card.eff) if (e[0] === "special" && e[1] !== "deception") this.special(L, e[1], p.card);   // Double Cross: its look at the Axis Reserve card, now
    }
    if (this._deceive && att === L && this._decPlant && g.plant && g.hold && g.ctrl !== att) {
      const no = g.plantNo;
      for (const p of this._plants) if (p.no === no && !p.sprung && !p.polish) { p.sprung = true; p.fooled = true; this.decStats.fooled = (this.decStats.fooled || 0) + 1; this.say(`  ${SIDE[p.side]} turn up a face-down card: ${p.card.name}. It was fooled, and is discarded with no effect`); }
      for (const d of Object.values(this.reg)) if (d.plant && d.plantNo === no) { d.hold = 0; d.plant = null; d.plantNo = 0; d.plantSeen = false; }
    }
    if (this.R.planted && g.plant && g.hold && g.ctrl !== att && !(this._deceive && att === L)) {            // the face-down card is turned over (not when a deception card has fooled it: it stays face down)
      this.plantStats.sprung++;
      for (const p of this._plants) if (p.no === g.plantNo && !p.sprung) {
        p.sprung = true;
        if (this.R.plant_return) this.say(`  ${SIDE[p.side]} turn up a face-down card: ${p.card.name} (+1 defence)`);
      }
      // the card is face up now: the attacker can count it from here on
      if (this.R.planted === "hidden" && this.R.plant_return) for (const d of Object.values(this.reg)) if (d.plantNo === g.plantNo) d.plantSeen = true;
      if (this.R.planted === "stay") { g.hold = 0; g.plant = null; }        // "stay": this region's +1 is used up by the one battle
      // "wait": the CARD is turned face up; it now works as defence cards always have (every region it protects, to the end of the season)
      if (this.R.planted === "wait") { const no = g.plantNo; for (const d of Object.values(this.reg)) if (d.plant && d.plantNo === no) { d.plant = null; d.plantNo = 0; } }
      // "once": the card is turned up, gives its +1 in THIS battle only, and is gone (every region it protected loses the cover)
      if (this.R.planted === "once") { const no = g.plantNo; for (const d of Object.values(this.reg)) if (d.plant && d.plantNo === no) { d.plant = null; d.plantNo = 0; d.hold = 0; } }
    }
    let aRoll = aRaw + mod, dRoll = 0;
    if (rec) { rec.aDice = this._dice; rec.mod = mod; this._dice = []; }
    if (defenderDiceCap !== null) { for (let i = 0, n = Math.min(dl + dh, defenderDiceCap); i < n; i++) { const v = this.rng.choice(DICE.L); dRoll += v; if (this._dice) this._dice.push(["L", v]); } }
    else dRoll = this.roll(dfd, dl, dh, fr)[0];
    if (rec) rec.dDice = this._dice;
    this._dice = null;
    // Air die: a side with air superiority in the theatre adds it (0, 0, 0, +1, +1, +2).
    const F = this.R.air_die;
    if (F) {
      const jets = this.flags.jets === this.t && tr === "wair";
      if (this.holds(att, tr, 1) && !(jets && att === L)) { const v = this.rng.choice(F); aRoll += v; if (rec) rec.aAir = v; }
      if (this.holds(dfd, tr, 1) && !(label === "Wacht am Rhein" && this.R.war_noair && this.winter()) && !(jets && dfd === L)) { const v = this.rng.choice(F); dRoll += v; if (rec) rec.dAir = v; }
    }
    let diff = aRoll - dRoll;
    this.stats.battles += 1;
    const au = g.u[att];
    if (src !== tgt) {
      const su = this.reg[src].u[att];
      su[0] -= commit[0]; su[1] -= commit[1];
      au[0] += commit[0]; au[1] += commit[1];
    }
    const M = this.R.capture_margin ?? 2;               // (test switch: the margin needed to capture; 2 in the game)
    if (dl + dh === 0) diff = Math.max(diff, M);
    // London, Moscow and Berlin can't fall to a single attack: they become disputed first.
    // R.paris_two (test, 22 Dec 2026): until France has fallen, Northern France (Paris) is taken in two steps like the
    // three capitals: a win from outside only breaks in (disputed). That is the moment for Dynamo (Dunkirk).
    if (this.R.capital_rule && (CAPITALS3.includes(tgt) || (this.R.paris_two && tgt === "W2" && !this.flags.france_fallen)) && diff >= M && src !== tgt) diff = M - 1;
    let res;
    if (this._bcSwing && (diff >= M) !== (diff - this._bcSwing >= M)) this.bcStats.swung++;
    if (this.R.reactions && diff >= M && att === A && (tgt === "E1" || tgt === "E2") && dfd === L && this.reg[tgt === "E1" ? "E2" : "E1"].ctrl !== L) {
      const wk = this.reactFind(L, (c) => c.name === "Worek Plan");
      if (wk && (this.isH(L) ? this.reactAsk(L, wk, "worek", tgt) : true)) { this.reactPlay(L, wk, `${g.name} holds out: disputed, not captured`); diff = M - 1; }
    }      // (the cards decided whether it was captured)
    if (diff >= M) {
      lose(du, 1, "dLoss");
      // R.dynamo_react (test): DUNKIRK. When Northern France is captured and France has not yet fallen, the Allies may
      // at once play Dynamo from their hand (paying its cost): up to 3 of the beaten units reach Britain as light units.
      if (this.R.dynamo_react && tgt === "W2" && att === A && !this.flags.france_fallen && tot(du)) {
        // (dynamo_react: true = Dynamo must be in the Allied hand; "any" = wherever it is once unlocked: hand, deck,
        //  discard pile or Reserve, as if it lay face up beside the board waiting for its moment)
        const piles = this.R.dynamo_react === "any" ? [this.hand[L], this.decks[L], this.disc[L]] : [this.hand[L]];
        let dy = null, pile = null;
        for (const pl of piles) { const c = pl.find((x) => x !== FRICTION && x.name === "Dynamo"); if (c) { dy = c; pile = pl; break; } }
        if (!dy && this.R.dynamo_react === "any" && this.reserve[L] && this.reserve[L].name === "Dynamo") dy = this.reserve[L];
        if (dy && this.canPay(L, this.effectiveCost(L, dy)) && (!this.isH(L) || this.ask({ kind: "react", side: L, card: dy.id, when: "dunkirk", t: tgt }))) {
          this.pay(L, this.effectiveCost(L, dy)); if (pile) removeFirst(pile, dy); else this.reserve[L] = null; this.removed.push(dy);
          let moved = 0;
          while (moved < 3 && tot(du) > 0) { if (du[1]) du[1] -= 1; else du[0] -= 1; this.reg.W1.u.L[0] += 1; moved++; }
          this.bcStats.dynamo++; this.bcStats.saved += moved;
          this.say(`  Dunkirk! The Allies play Dynamo: ${moved} units reach Britain`);
        }
      }
      if (tot(du)) {
        const opts = ADJ[tgt].filter((n) => this.reg[n].ctrl === dfd && !this.disputed(n));
        if (opts.length) {
          const dest = maxBy(opts, (n) => this.units(n, dfd));
          this.reg[dest].u[dfd][0] += du[0]; this.reg[dest].u[dfd][1] += du[1];
          if (rec) rec.retreat = dest;
        } else if (rec) rec.wiped = du[0] + du[1];
        du[0] = du[1] = 0; // units with nowhere to retreat are lost
      }
      g.ctrl = att; res = "captured";
      if (this.R.overext) this.struckInto[tgt] = this.t;                     // over-extension: just taken, not yet dug in
      this.onCapture(att, tgt);
      if (this.R.reactions && att === A && src !== tgt && !this._inBt && !this._pendingBt && !(this.R.breakthrough && stars >= 2) && label !== "Breakthrough") {
        const bz = this.reactFind(A, (c) => c.name === "Blitzkrieg");
        const o2 = OTHER[att], room = bz && ADJ[tgt].some((t) => this.reg[t].ctrl === o2 && !this.disputed(t) && this.atWar(att, tgt, t));
        if (room && (this.isH(A) ? this.reactAsk(A, bz, "blitz", tgt) : ADJ[tgt].some((t) => this.reg[t].ctrl === o2 && !this.disputed(t) && this.evalAttack(att, tgt, t, 0, false)[0] > 0.3))) {
          this.reactPlay(A, bz, `exploitation from ${g.name}`); this._pendingBt = [att, tgt];
        }
      }
      if (this.R.breakthrough && stars >= 2 && src !== tgt && !this._inBt) {
        this.stats.breakthroughs = (this.stats.breakthroughs || 0) + 1;
        this._pendingBt = [att, tgt];
      }
    } else if (diff >= 0) {
      lose(du, 1, "dLoss"); lose(au, 1, "aLoss");
      res = "disputed";
      if (tot(du) === 0) { g.ctrl = att; res = "captured"; this.onCapture(att, tgt); }
      else if (tot(au) === 0) res = "held";
    } else {
      lose(au, Math.max(1, -diff), "aLoss");
      res = "repulsed";
      if (src !== tgt && tot(au) > 0 && tot(du) !== 0) { // survivors fall back to where they came from
        const su = this.reg[src].u[att];
        su[0] += au[0]; su[1] += au[1]; au[0] = au[1] = 0;
      }
    }
    if (rec) {
      Object.assign(rec, { aRoll, dRoll, res, after: this.snap() });
      // a counter-attack is fought with control lent to the other side for a moment: show the real owner
      if (label === "Counter-attack") { rec.before[tgt].ctrl = att; rec.after[tgt].ctrl = att; }
      this.battleLog.push(rec);
    }
    this.say(`${SIDE[att]} ${label ? label + ": " : ""}${this.reg[src].name} -> ${g.name} (${aRoll} v ${dRoll}) ${res}`);
    return res;
  }

  onCapture(s, rid) {
    const d = this.reg[rid];
    if (this.R.advance) (this.capturedNow[s] ||= new Set()).add(rid);   // advance variant: captured this season
    if (rid === "W2" && s === A && !this.flags.france_fallen) this.franceFalls();
    if (rid === "E1" && s === A && this.R.east_poland_auto === "falls" && this.flags.pact && !this.flags.soviet_E2) this.special(L, "eastpoland", null);
    if (CAPITALS3.includes(rid)) this.say(`${SIDE[s]} take ${d.name} (capital objective, no sudden death)`);
    else if (rid === "M15" && s === L && this.flags.countenance) this.flags.persian = true;
    // Captured stocks: 1 token of the region's main resource at once.
    if (this.R.stocks && rid in INCOME) {
      const inc = INCOME[rid], i = argmax3(inc), one = [0, 0, 0];
      one[i] = 1;
      this.gain(s, one);
    }
  }

  franceFalls() {
    this.flags.france_fallen = true;
    this.say("FRANCE FALLS");
    // ch_france (TEST, 26 Dec 2026, Seelöwe redesign): with the Channel ports in Axis hands the Channel naval track moves
    // this many steps towards the Axis when France falls.
    if (this.R.ch_france) { this.moveTrack("ch", A, this.R.ch_france); this.say(`The Channel ports: Channel naval ${this.R.ch_france} towards the Axis`); }
    for (const r of ["W4", "M12"]) { // Vichy: Southern France and French North Africa become neutral
      const d = this.reg[r];
      if (d.ctrl === L && !this.disputed(r)) { d.u.L = [0, 0]; d.ctrl = N; }
    }
    this.opinion(2, "Fall of France");
    this.seed("Italy enters the war", A, 1);
    this.seed("Arsenal of Democracy", L, 2);
    if (this.R.reserve_clear === "rot_all" && this.t >= (this.R.reserve_clear_from ?? 0)) {     // Fall Rot is over: out of the game, wherever it is
      for (const c of this.allCards.filter((c) => c.name === "Fall Rot")) {
        this.got.add(c.id);                       // (if it was not unlocked yet, it never will be)
        for (const pile of [this.decks.A, this.disc.A, this.hand.A]) if (pile.includes(c)) { removeFirst(pile, c); this.removed.push(c); }
      }
    }
    this.clearReserve();
  }

  // Seed a Forced card with a deadline some seasons ahead.
  seed(name, s, deadlineIn) {
    if (this.forced.some((f) => f[0] === name) || this.usedOnce.has(name)) return;
    this.forced.push([name, s, this.t, this.t + deadlineIn]);
  }

  // ============================================================ decks
  setupDecks() {
    for (const c of this.allCards) {
      if (c.where === "deck") this.decks[c.side].push(c);
      else if (c.where === "row") this.row[c.side].push(c);
      else if (c.where === "hand") this.hand[c.side].push(c);
      else if (c.where === "market" && c.era === 1 && !this.lockedBy[c.name]) this.eraPool[c.side].push(c);
    }
    for (const s of [A, L]) { this.rng.shuffle(this.decks[s]); this.rng.shuffle(this.eraPool[s]); this.refillMarket(s); }
  }
  refillMarket(s) {
    while (this.market[s].length < (this.R.market_size ?? 5) && this.eraPool[s].length) {
      const c = this.eraPool[s].pop(); this.seen++;      // (a new card is shown: see this.seen)
      this.market[s].push(this.swapIn(s, c, "market") || c);
    }
  }

  // An unlocked card goes on top of its side's draw pile (or into the operations row).
  unlock(s, name) {
    for (const c of this.allCards) {
      if (c.name === name && c.side === s && c.where === "unlock" && !this.got.has(c.id)) {
        this.got.add(c.id);
        // unlock_wait_era (a TEST switch; Adam, 23 Dec 2026: "you can't put it onto the top of the deck if it's an era
        // two card and you're in era one"): a card of a later era is set aside when unlocked and comes in when its era
        // starts. As the game stands there is no such rule: a later-era card goes into the deck at once.
        if (this.R.unlock_wait_era && c.era > this.era()) { (this.heldUnlocks ??= []).push([s, c]); this.say(`  ${c.name} is set aside until Era ${c.era}`); continue; }
        if ((this.R.row_unlocks || []).includes(name)) { this.row[s].push(c); continue; }
        if (name === "Manhattan Project" && this.R.manh_row) { this.row[s].push(c); continue; }
        // unlock_to_market (a TEST switch, off in the game; Adam, 24 Dec 2026: "do cheap country cards route ... might not work
        // putting country cards in market"): the cards named arrive in their side's market instead of on top of its deck, so
        // they have to be bought (or taken as the free card). They stay in the market when a new era begins.
        if ((this.R.unlock_to_market || []).includes(name)) { this.market[s].push(c); this.say(`  ${c.name} comes into the ${SIDE[s]} market`); continue; }
        // ops_row (a TEST switch, off in the game; Adam, 24 Dec 2026: "what if all operation cards were never in hand
        // but in operations row"): an unlocked operation goes face up into the row; with "all", a bought one too
        // (see buy). The two Local Offensives of the starting deck stay deck cards.
        if (this.R.ops_row && ["op", "bigop", "warplan"].includes(c.kind)) { this.row[s].push(c); continue; }
        // unlock_hand (TEST, Adam 26 Dec 2026: "Do we need to make some cards be added to hand, they seem to arrive too late to make
        // a difference?"): true = every unlocked card goes straight into the hand; "answers" = only a card unlocked by a card the
        // OTHER side played (this._unlockBy is the side playing the card that unlocks); a list = only the cards named.
        const uh = this.R.unlock_hand;
        if (uh === true || (uh === "answers" && this._unlockBy && this._unlockBy !== s) || (Array.isArray(uh) && uh.includes(name))) { this.hand[s].push(c); continue; }
        if (this.R.unlock_top) this.decks[s].push(c); else this.disc[s].push(c);
      }
    }
  }

  // Era-end clean-up: shuffle hand, discard and draw pile together; new market; operations rows.
  newEra() {
    const e = this.era();
    if (this.heldUnlocks) {                                  // (unlock_wait_era) cards set aside for this era come in now
      const now = this.heldUnlocks.filter(([, c]) => c.era <= e); this.heldUnlocks = this.heldUnlocks.filter(([, c]) => c.era > e);
      for (const [s, c] of now) {
        if ((this.R.row_unlocks || []).includes(c.name) || (c.name === "Manhattan Project" && this.R.manh_row)) this.row[s].push(c); else this.disc[s].push(c);
      }
    }
    for (const s of [A, L]) {
      this.decks[s] = [...this.decks[s], ...this.disc[s], ...this.hand[s]];
      this.disc[s] = []; this.hand[s] = [];
      this.rng.shuffle(this.decks[s]);
      const packKept = this.R.unlock_to_market ? this.market[s].filter((c) => c.where === "unlock" && !this.finished(c)) : [];   // (unlock_to_market) unbought pack cards stay
      this.market[s] = [...packKept];
      this.eraPool[s] = this.allCards.filter((c) => c.side === s && c.where === "market" && c.era === e && !this.lockedBy[c.name]);
      this.rng.shuffle(this.eraPool[s]);
      // (unlock_market) cards already fetched whose era starts now go straight into the market, before it is filled up
      for (const c of this.allCards.filter((c) => c.side === s && c.where === "market" && c.era === e && this.lockedBy[c.name] && this.stats.played[this.lockedBy[c.name]])) {
        this.market[s].push(this.swapIn(s, c, "market") || c); this.fetchStats.fetched++;
        this.say(`  ${c.name} comes into the ${SIDE[s]} market (fetched by ${this.lockedBy[c.name]})`);
      }
      this.refillMarket(s);
    }
    const names = new Set(this.R.allied_row || []); // cards that sit face up in an operations row
    for (const s of [A, L]) {
      for (const pile of [this.eraPool[s], this.market[s]]) {
        for (const c of pile.filter((c) => names.has(c.name))) { removeFirst(pile, c); this.row[s].push(c); }
      }
      this.refillMarket(s);
    }
  }

  // auto_region (test switch, 21 Dec 2026; Adam's idea): a region card can only ever be played for its resources,
  // so it is cashed in the moment it is drawn, with no choice to make. Two settings:
  //   replace: true  - another card is drawn in its place      (false: the hand is one card smaller)
  //   weeks:   true  - each one still uses its week on the time track (false: it costs no time)
  // Cashed cards wait beside the deck until the draw is over, so a reshuffle cannot deal the same card twice.
  // Cashing a region card this way does not give a market purchase (a purchase follows a card PLAYED for resources).
  // The browser game uses { replace: true, weeks: true } (Adam, 21 Dec 2026).
  // auto_region_from = the first season in which it applies (for games saved before the rule: see reserve_clear_from).
  // cashedNow = the cards cashed at this season's draw, for the screen to show (no effect on play).
  draw(s, n) {
    if (n > 0) this.seen++;                              // (cards are drawn: see this.seen)
    let got = 0, guard = 0;
    const ar = this.t >= (this.R.auto_region_from ?? 0) ? this.R.auto_region : null, aside = [];
    while (got < n && guard < 60) {
      guard++;
      if (!this.decks[s].length) {
        if (!this.disc[s].length) break;
        this.decks[s] = this.disc[s]; this.disc[s] = [];
        this.rng.shuffle(this.decks[s]);
      }
      let c = this.decks[s].pop();
      if (this.expired(c)) { this.removed.push(c); continue; }   // past its "play by" date: out of the game
      c = this.swapIn(s, c, "drawn") || c;                       // a finished card: its successor is drawn instead
      if (ar && c.kind === "region") {
        aside.push(c); this.cashedNow[s].push(c);
        this.gain(this.incomePool(s, c), this.regionPay(s, c));
        this.say(`${SIDE[s]} cash in ${this.reg[c.name.slice(7)].name} (region card)`);
        if (ar.weeks && !(this.marketOn() && this.R.market_phase.free_regions)) this.autoWeeks[s] += this.tcost("resources");
        if (this.autoCount) this.autoCount[s]++;
        if (!ar.replace) got++;
        continue;
      }
      this.hand[s].push(c);
      got++;
    }
    this.disc[s].push(...aside);
  }

  handSize(s) {
    const e = this.era();
    let hs = { A: [6, 5, 4], L: [4, 5, 6] }[s][e - 1];
    if (s === A && this.flags.elser === this.t) hs -= 1;
    if (s === L && this.flags.chamberlain === this.t) hs += 1;
    if (this.R.hand_plus && e >= 2) hs += 1;
    return hs + ((this.R.hand_bonus || {})[s] || 0);
  }

  // ============================================================ playing a card's event
  playEvent(s, c) {
    this.stats.played[c.name] = (this.stats.played[c.name] || 0) + 1;
    // (rules version 39, deception_laid; Adam, 27 Dec 2026) a deception card is laid face down as well, and looks the same to the
    // enemy as a defence card. Nothing happens yet: it is turned up, and does its work, when the next Allied operation of the
    // season fights its first battle (battle()). Like VB:  If IsDeception(card) Then FaceDownRow.Add(card) Else DoEffects(card)
    const dec = !!(this.R.deception_laid && this.R.planted && this.R.plant_return && isDeceptionCard(c));
    const laid = dec || !!(this.R.planted && this.R.plant_return && isDefenceCard(c));   // (rules version 36) a defence card is laid face down: not named
    const proj = this.R.secret_projects ? projectOf(c, s) : null;                  // (rules version 37) a secret project card: not named
    if (proj) this.projCards[s].push({ card: c, proj, t: this.t });
    this.say(laid ? `${SIDE[s]} lay a ${this.R.deception_laid ? "" : "defence "}card face down` : proj ? `${SIDE[s]} play a secret project card` : `${SIDE[s]} play ${c.name}`);
    if (this.R.unlock_market && this.stats.played[c.name] === 1) {                       // (unlock_market) fetch what this card leads to
      for (const x of this.allCards.filter((x) => x.where === "market" && this.lockedBy[x.name] === c.name && x.era <= this.era())) {
        this.market[x.side].push(this.swapIn(x.side, x, "market") || x); this.fetchStats.fetched++;
        this.say(`  ${x.name} comes into the ${SIDE[x.side]} market (fetched by ${c.name})`);
      }
    }
    if (this.cardsNow) this.cardsNow.push([laid ? "laid" : proj ? "secret" : "played", s, c, this.log.length]);   // for the screen: which card to show (no effect on play)
    // stug_defence (TEST): "That region defends +1 this season": the region where the StuG card's heavy unit lands
    const stugBefore = c.name === "StuG assault guns" && this.R.stug_defence ? Object.fromEntries(Object.entries(this.reg).map(([r, d]) => [r, d.u[s][1]])) : null;
    if (dec) { this.plantLaid(s, c); this._plants[this._plants.length - 1].decep = true; }
    for (const e of dec ? [] : c.eff) {
      const k = e[0];
      if (k === "ops") this.doOps(s, e[1], e[2], e[3], e[4], e[5] || {}, c.name);
      else if (k === "place") this.place(s, e[1], e[2], e[3]);
      else if (k === "upg") this.upgrade(s, e[1], e[2]);
      else if (k === "track") this.moveTrack(e[1], s, e[2]);
      else if (k === "op") this.opinion(e[1], c.name);
      else if (k === "res") this.gain(s, e[1]);
      else if (k === "enemy_res") { const o = OTHER[s]; for (let i = 0; i < 3; i++) this.res[o][i] = Math.max(0, this.res[o][i] - e[1][i]); }
      else if (k === "vp") this.vp += s === A ? e[1] : -e[1];
      else if (k === "special") this.special(s, e[1], c);
      else if (k === "nuc") this.nucStep(s, e[1]);
      else if (k === "sigcut") {                                                        // (signals, test) a counter-measure
        const lead = this.track.sig * this.trackDir(s);
        if (lead < 0) { this.track.sig = 0; this.say("  Signals: the enemy's lead is wiped out (back to level)"); } else this.moveTrack("sig", s, 1);
        this.sigStats.cut[s]++;
      }
      else if (k === "nuc_enemy") { const o = OTHER[s]; this.nuc[o] = Math.max(0, this.nuc[o] + e[1]); this.say(`  ${SIDE[o]} nuclear track -> ${this.nuc[o]}`); }
    }
    // mercury_losses (a TEST switch, off in the game; Adam, 24 Dec 2026: "2 and test" = apply only the extra unit lost, drop the
    // oil penalty). The printed card says "Heavy losses: the Axis loses 1 extra unit". After Mercury's battle the Axis lose one
    // more unit: from Crete if they hold it with two or more, otherwise from Greece if two or more stand there. A region is
    // never emptied by it.
    // ROMANIA (TEST switches, off in the game; Adam, 24 Dec 2026: "look at Romania cards and recommended options to balance").
    // The computer plays the Romanian oil grab in Summer 1939, straight after Fall Weiss, in every game.
    //   oilgrab_damaged: n  - after a successful oil grab the Ploesti region card pays n oil less (the printed "comes to the Axis damaged")
    //   oilgrab_hostile     - after a FAILED oil grab Romania will not join the Axis: Romania joins can no longer be played
    //   oilgrab_from: t     - the oil grab cannot be played before season t (cards.js)
    if (c.name === "Romanian oil grab") { if (this.reg.E16.ctrl === A) { if (this.R.oilgrab_damaged) this.flags.ploesti_damaged = this.R.oilgrab_damaged; } else if (this.R.oilgrab_hostile) { this.flags.romania_hostile = true; this.say("  Romania holds: it will not join the Axis now"); } }
    if (this.R.mercury_losses && c.name === "Mercury") {
      const from = ["M5", "M8"].find((r) => this.reg[r].ctrl === A && this.units(r, A) >= 2);
      if (from) { this.takeLosses(this.reg[from].u.A, 1); this.mercuryLost = (this.mercuryLost || 0) + 1; this.say(`  Heavy losses among the airborne troops: the Axis lose 1 more unit in ${this.reg[from].name}`); }
    }
    if (stugBefore) for (const [r, d] of Object.entries(this.reg)) if (d.u[s][1] > stugBefore[r]) { d.hold = 1; this.printStats.stug++; }
    // convoy_friction (TEST): Convoy escorts "Remove 1 ... Friction from your hand from the game" (this game has one kind of Friction)
    if (c.name === "Convoy escorts" && this.R.convoy_friction && this.hand[s].includes(FRICTION)) { removeFirst(this.hand[s], FRICTION); this.printStats.convoy++; this.say("  Convoy escorts: 1 Friction card removed for good"); }
    if (this.R.halt_order && (c.name === "Fall Gelb" || c.name === "Strike West first")) this.seed("Halt order", A, 1);
    if (this.R.secret_projects && MISSION[c.name]) { this.found[s][MISSION[c.name]] = true; this.say(`  The ${SIDE[OTHER[s]]} ${PROJECT_NAME[MISSION[c.name]]} is found`); }
    if (this.R.secret_projects && STRIKE[c.name]) { this.found[s][STRIKE[c.name]] = false; this.say(`  The ${SIDE[OTHER[s]]} ${PROJECT_NAME[STRIKE[c.name]]} goes dark: it must be found again`); }
    // (between_react: the cards were already unlocked after the first battle, so not again here)
    if (this._earlyUnlock === c.name) this._earlyUnlock = null;
    else { this._unlockBy = s; this.unlocksAfter(c.name); this._unlockBy = null; }   // (_unlockBy: who played the unlocking card, for the unlock_hand test)
  }

  // (planted, TEST) one more face-down defence card has been laid: number the regions it protects
  plantLaid(s, c) {
    this.plantStats.laid++; this._plantNo++; for (const d of Object.values(this.reg)) if (d.plant && !d.plantNo) d.plantNo = this._plantNo;
    const p = { no: this._plantNo, side: s, card: c, sprung: false, seen: false, pile: null };   // sprung = a battle has turned it up; seen = the enemy's Intelligence has seen it
    // The card lies on the table, not in the discard pile (where the enemy could look at it): it is taken out of the pile it was
    // just put in, and goes back there, or into the hand, at the season's end (plantsHome).
    if (this.R.plant_return) for (const [name, pile] of [["disc", this.disc[s]], ["removed", this.removed]]) { const i = pile.lastIndexOf(c); if (i >= 0) { pile.splice(i, 1); p.pile = name; break; } }
    this._plants.push(p);
  }
  // (polish_guess) SET-UP: the Allies choose one of the three Polish cards and lay it face down; the other two are put aside.
  // THE HUMAN chooses; the computer takes one at random.
  // Is side s played by a person? (28 Dec 2026, for the two-player game: `human` may be "A", "L", or "B" for both.)
  // Every place that used to compare a side with this.human now asks this. Like VB:  Function IsHuman(s) As Boolean
  isH(s) { return this.human === s || (this.human === "B" && (s === A || s === L)); }
  layPolishCard() {
    const set = this.allCards.filter((c) => c.side === L && POLISH[c.name] && c.where === "setup");
    if (!set.length) return;
    const pick = this.isH(L) ? this.allCards[this.ask({ kind: "polishcard", side: L, options: set.map((c) => c.id) })] : set[Math.floor(this.rng.random() * set.length)];
    if (!set.includes(pick)) throw new Error("That choice is not possible: not one of the Polish cards");
    for (const c of set) c.where = c === pick ? "laid" : "aside";
    this._plantNo++;
    this._plants.push({ no: this._plantNo, side: L, card: pick, sprung: false, seen: false, pile: "removed", polish: true });
    this.say("The Allies lay one Polish defence card face down");
    if (this.cardsNow) this.cardsNow.push(["laid", L, pick, this.log.length]);
  }
  // The Polish card still lying face down, if any.
  polishCard() { return this.R.polish_guess ? this._plants.find((x) => x.polish && !x.sprung) || null : null; }
  // (polish_guess) Fall Weiss is played: the Axis choose its way in, and the Polish card is turned up.
  polishReveal(s) {
    const p = this.polishCard(); if (!p) return;
    const dom = POLISH[p.card.name], ways = ["air", "land", "sea"], others = ways.filter((w) => w !== dom);
    const way = this.isH(s) ? this.ask({ kind: "wayin", side: s, options: ways, seen: p.seen ? p.card.id : null })
      : p.seen ? others[Math.floor(this.rng.random() * 2)] : ways[Math.floor(this.rng.random() * 3)];
    if (!ways.includes(way)) throw new Error("That choice is not possible");
    p.sprung = true; this.polishResult = { card: p.card.id, way, match: way === dom };
    // polish_aside: "hand" (TEST): the two cards that were put aside come into the Allied hand now, good for their resources only
    // (before the guessing game these two cards arrived in the hand at this moment, too late to matter, and that small burden
    // on the Allies was part of the balance).
    if (this.R.polish_aside === "hand") for (const c of this.allCards) if (c.side === L && POLISH[c.name] && c.where === "aside") { c.where = "spent"; this.hand[L].push(c); }
    // (polish_effect: false, TEST: a match does nothing, to measure what the match itself is worth)
    if (way === dom && this.R.polish_effect !== false) {
      for (const r of ["E1", "E2"]) this.reg[r].hold = 1;
      this._weissLoss = true;
      this.say(`  Fall Weiss comes ${WAY_IN[way]}. The Poles were ready: ${p.card.name}. Poland defends at +1 this season and the Axis lose 1 more unit in the first battle`);
    } else this.say(`  Fall Weiss comes ${WAY_IN[way]}. The Poles had prepared for an attack ${WAY_IN[dom]}: ${p.card.name} has no effect`);
  }
  // A defence card takes effect: +1 defence in these regions for the season. With R.planted the card is FACE DOWN: the regions are
  // marked (plant = whose card, plantNo = which card) so that the attacker's sums leave the +1 out until the card is seen.
  // always = count the card as laid even when it covers no region just now (the area cards).
  layHold(s, c, regs, always = false) {
    const face = this.R.planted && isDefenceCard(c);
    for (const r of regs) { const d = this.reg[r], fresh = !d.hold; d.hold = 1; if (face && (fresh || this.R.planted !== "hidden" || !this.R.plant_return)) { d.plant = s; if (fresh) d.plantSeen = false; } }
    if (face && (regs.length || always)) this.plantLaid(s, c);
  }
  // THE HUMAN chooses which region a one-region defence card (Hold the Line, Hedgehog defence, Fortress order) protects.
  askHoldSpot(s, c) {
    const options = this.controlled(s), suggest = this.holdSpot(s) || this.mostThreatened(s, null, true);
    const r = this.ask({ kind: "holdspot", side: s, card: c.id, options, suggest });
    if (!options.includes(r)) throw new Error("That choice is not possible: not one of your regions");
    return r;
  }
  // For the screen: a side's face-down defence cards this season: [{ card, regions, sprung, seen }].
  faceDown(s) { return this._plants.filter((p) => p.side === s).map((p) => ({ card: p.card, sprung: p.sprung, seen: p.seen, polish: !!p.polish, decep: !!p.decep, fooled: !!p.fooled, regions: p.polish ? ["E1", "E2"] : Object.keys(this.reg).filter((r) => this.reg[r].plantNo === p.no) })); }
  // The enemy's face-down cards that side s has not yet seen (not turned up by a battle, not found by Intelligence).
  enemyFaceDown(s) { return this._plants.filter((p) => p.side === OTHER[s] && !p.sprung && !p.seen); }
  // plant_bot: "thrifty" (TEST): the computer lays a defence card only where it can do some good: a region of its own that has no
  // cover yet and has an enemy AT WAR next door stronger than its garrison. (Without it the computer lays whenever any enemy
  // army is near, at war or not, and lays a second card on a region that is already covered: 12% of its cards are ever attacked.)
  holdArea(s, c) {
    const k = c.eff[0][1];
    return k === "holdeast" ? Object.keys(this.reg).filter((r) => NATION[r] === "SU") : k === "holdmed" ? ["M1", "M2", "M3", "M10"] : k === "holdwest" ? ["W2", "W3", "W4", "G2"]
      : k === "holdpoland" ? ["E1", "E2"] : this.controlled(s);
  }
  holdNeed(s, r) { return this.reg[r].ctrl === s && this.warThreat(r, s) > this.units(r, s); }
  holdWorth(s, c, ignoreCover = false) { return this.holdArea(s, c).some((r) => (ignoreCover || !this.reg[r].hold) && this.holdNeed(s, r)); }
  holdSpot(s) { const c = this.controlled(s).filter((r) => !this.reg[r].hold && this.holdNeed(s, r)); return c.length ? maxBy(c, (r) => this.warThreat(r, s) - this.units(r, s)) : null; }
  // plant_return (TEST, with planted "hidden"; Adam, 27 Dec 2026: "it lasts a season and if not activated it goes back in hand,
  // so could be played again"): at the end of the season a face-down defence card that no battle turned up returns to its
  // owner's hand, from wherever it lies. One that was turned up stays discarded as usual.
  plantsHome() {
    for (const p of this._plants) {
      if (!p.card || (p.polish && !p.sprung)) continue;                        // (the Polish card waits for Fall Weiss, however long)
      const pile = p.pile === "removed" ? this.removed : this.disc[p.side];
      if (p.sprung) { if (p.pile) pile.push(p.card); continue; }                // it was turned up and used: discarded as usual
      if (!p.pile) {                                                           // (the older test modes: the card already lies in a pile)
        if (this.R.plant_keep === "never") continue;
        for (const q of [this.disc[p.side], this.removed, this.decks[p.side]]) { const i = q.indexOf(p.card); if (i >= 0) { q.splice(i, 1); this.hand[p.side].push(p.card); this.plantStats.returned++; break; } }
        continue;
      }
      // plant_keep (Adam, 27 Dec 2026: "consider it optional getting the card back"). THE HUMAN chooses. The computer:
      //   "never" = always lets it go;  "smart" = takes it back if it would lay it again today;  "hot" = only if the enemy is pressing
      //   (a region it protects is disputed, or faces more than twice its garrison);  "fight" = only if a battle is already under
      //   way in a region it protects (the live rule, Adam 27 Dec: "1");  default = always.
      const area = () => this.holdArea(p.side, p.card).filter((r) => this.reg[r].ctrl === p.side);
      const regions = Object.keys(this.reg).filter((r) => this.reg[r].plantNo === p.no);
      const keep = this.isH(p.side) ? !!this.ask({ kind: "plantkeep", side: p.side, card: p.card.id, regions, decep: !!p.decep })
        : p.decep ? false : this.R.plant_keep === "never" ? false : this.R.plant_keep === "smart" ? this.holdWorth(p.side, p.card, true)
        : this.R.plant_keep === "hot" ? area().some((r) => this.disputed(r) || this.warThreat(r, p.side) > 2 * this.units(r, p.side))
        : this.R.plant_keep === "fight" ? area().some((r) => this.disputed(r)) : true;
      this.plantStats[keep ? "kept" : "dropped"]++; const bc = (this.plantStats.byCard[p.card.name] = this.plantStats.byCard[p.card.name] || [0, 0]); bc[keep ? 0 : 1]++;
      if (keep) { this.hand[p.side].push(p.card); this.plantStats.returned++; this.say(`${SIDE[p.side]} take an unused face-down card back into their hand`); }
      else { pile.push(p.card); this.say(`${SIDE[p.side]} let an unused face-down card go: ${p.card.name}`); }
    }
    this._plants = this._plants.filter((p) => p.polish && !p.sprung);
  }

  // BETWEEN BATTLES (R.between_react, TEST switch, off in the game; Adam, 26 Dec 2026: "it seems as though the 2 battles locks
  // out some cards. How about the opponent is allowed to play 1 reaction card between battles?").
  // When an operation fights more than one battle, then after a battle and before the next one:
  //   1. the cards this operation unlocks arrive at once (not after the last battle), and
  //   2. the OTHER side may play one defence card from its hand (a card whose only effect is "+1 defence"), paying its cost.
  // Values: "answers" = only a defence card unlocked by this very operation (the Polish pair after Fall Weiss);
  //         "hold"    = any defence card in the hand.          between_react_each: true = one card in EVERY gap, not one an operation.
  //         between_skip: [names] = cards that may not be used this way.
  // The computer plays the card only when it covers the region the attacker would strike next. A person is not asked yet.
  // Like VB:  If BattleNumber > 1 And Not AlreadyReacted Then card = FirstDefenceCardThatCovers(NextTarget) : If Not card Is Nothing Then Play card
  betweenBattles(s, label, targets, neutrals, extra, b) {
    const R = this.R, o = OTHER[s];
    // (a card whose answer needs a battle first keeps that rule: nothing arrives before one has been fought)
    if (this._earlyUnlock !== label && (this._fought || !(R.answer_needs_battle || []).includes(label))) { this._earlyUnlock = label; this._unlockBy = s; this.unlocksAfter(label); this._unlockBy = null; }
    if (this.isH(o) || (this._reacted && !R.between_react_each)) return;
    const opts = this.attackOptions(s, targets, neutrals, extra).filter((x) => this.reg[x[1]].ctrl === o && !this.reg[x[1]].hold);
    if (!opts.length) return;
    const [best] = this.bestAttack(s, opts, b);            // where the next blow is most likely to fall
    if (!best) return;
    const t = best[1], skip = R.between_skip || [];
    const c = this.hand[o].find((c) => c !== FRICTION && !skip.includes(c.name) && (R.between_react !== "answers" || (this._earlyUnlock === label && (this._lastUnlocked || []).includes(c.name)))
      && this.holdCovers(o, c, t) && this.cardOk(o, c) && this.canPay(o, this.effectiveCost(o, c)));
    if (!c) return;
    this.reactPlay(o, c, `${this.reg[t].name} is ready for the next attack`);
    this.stats.played[c.name] = (this.stats.played[c.name] || 0) + 1;
    const k = c.eff[0][1];
    if (k === "hold" || k === "holdany") this.reg[t].hold = 1; else this.special(o, k, c);
    this._reacted = true;
  }

  // Cards unlocked by playing a card: [side, card name].
  unlocksAfter(name) {
    const U = {
      "Fall Weiss": [[A, "Wasserkante"], [L, "Polish air defence"], [L, "Worek Plan"], [L, "Peking Plan"]],
      "Strike West first": [[L, "Dynamo"], [A, "Fall Rot"]], "Fall Gelb": [[L, "Dynamo"], [A, "Fall Rot"]],
      "German-Soviet Pact": [[A, "German-Soviet Trade Agreement"], [L, "Soviet occupation of eastern Poland"], [L, "Baltic pressure"]],
      "Baltic pressure": [[L, "Winter War"]],
      "Barbarossa": [[A, "Taifun"], [L, "T-34"], [L, "General Winter"], [L, "Soviet counter-offensive"]],
      "Italian invasion of Egypt": [[L, "Compass"]], "Compass": [[A, "Afrika Korps"]],
      "Greco-Italian War": [[L, "Greek counter-offensive"]], "Greek counter-offensive": [[A, "Marita"]],
      "Marita": [[A, "Mercury"]], "Uranverein": [[A, "Heavy water plant"], [A, "Uranium ore (Joachimsthal)"]],
      "Uranium ore (Joachimsthal)": [[A, "Kaiser Wilhelm Institute"]], "Heavy water plant": [[A, "Kaiser Wilhelm Institute"]],
      "Kaiser Wilhelm Institute": [[A, "German nuclear programme"]], "Uranium Committee": [[L, "MAUD Report"]],
      "MAUD Report": [[L, "Quebec Agreement"]], "Quebec Agreement": [[L, "Manhattan Project"]],
      "Elser bomb": [[A, "Venlo incident"]], "Berlin raid": [[A, "The Blitz"]],
    };
    if (this.R.west_chain) {
      U["Overlord"] = [[L, "Cobra"], [L, "Dragoon"], [A, "Activation of OB West"]];
      U["Cobra"] = [[L, "Market Garden"]];
      U["Husky"] = [[L, "Shingle (Anzio)"], [A, "Achse"]];
      if (this.R.anzio_chain) U["Shingle (Anzio)"] = [[L, "Buffalo / Diadem"]];
      if (this.R.dragoon_torch) U["Torch"] = [[L, "Dragoon"]];
    }
    if (this.R.fbii_unlock) U["Fall Blau I"] = [[A, "Fall Blau II"]];
    // afrika_early (TEST switch, off): the Afrika Korps is unlocked by the Italian attack on Egypt, not only by Compass.
    if (this.R.afrika_early) U["Italian invasion of Egypt"] = [...U["Italian invasion of Egypt"], [A, "Afrika Korps"]];
    // extra_unlocks (TEST switch, off): { "card played": [[side, "card unlocked"], ...] } for test cards
    for (const [k, v] of Object.entries(this.R.extra_unlocks || {})) U[k] = [...(U[k] || []), ...v];
    // answer_needs_battle (Adam, 24 Dec 2026: "Historically I guess Compass is only unlocked because of the battle"): a list of
    // operation cards whose answer card is unlocked ONLY if the operation fought a battle. Played with no attack made (the
    // Parallel war rule can force the card on Italy), nothing is unlocked.
    // Like VB:  If the card is in the list And no battle was fought Then Exit Sub
    if ((this.R.answer_needs_battle || []).includes(name) && !this._fought) { this.say(`  No attack was made: ${(U[name] || []).map((x) => x[1]).join(", ")} is not unlocked`); return; }
    this._lastUnlocked = (U[name] || []).map((x) => x[1]);                                                      // (for between_react "answers")
    for (const [side, n] of U[name] || []) this.unlock(side, n);                                                 // (see unlockFor below)
  }

  removeOneFriction(s) { // from the draw pile first, then the discard pile
    for (const pile of [this.decks[s], this.disc[s]]) {
      const i = pile.indexOf(FRICTION);
      if (i >= 0) { pile.splice(i, 1); return; }
    }
  }

  // Card effects that need their own code.
  special(s, key, c) {
    const f = this.flags, R = this.R, reg = this.reg;
    switch (key) {
      case "fallweiss": f.poland_attacked = true;
        if (R.polish_guess) this.polishReveal(s);
        if (!f.west_war) this.say("Guarantee triggered: Britain and France declare war");   // not said again after Strike West first (weiss_after_west)
        f.west_war = true;
        if (this.R.headlines) hlFallWeiss(this);                      // headlines expansion (Gleiwitz incident)
        // east_poland_auto (test switch, 23 Dec 2026): the Soviet occupation of eastern Poland happens by itself under the
        // pact, without the Allied card: "weiss" = the moment Poland is invaded; "falls" = the moment Poland is captured.
        if (this.R.east_poland_auto === "weiss" && f.pact && !f.soviet_E2) this.special(L, "eastpoland", c);
        break;
      case "strikewest": f.west_war = true;
        // sw_poland_neutral (TEST, 25 Dec): Poland stays neutral when the Axis strike West first, so Fall Weiss can follow later
        if (!R.sw_poland_neutral) { this.join("Poland", L, "eastern front opens"); f.poland_attacked = true; }
        this.say("Britain and France at war");
        // sw_removes_gelb (a TEST switch; Adam, 23 Dec 2026, card 7): the printed card says "Fall Gelb is removed from the
        // war plan row". The game has never done it: both are played in about half the games that see Strike West first.
        if (R.sw_removes_gelb) for (const pile of [this.row.A, this.market.A, this.eraPool.A, this.hand.A, this.decks.A, this.disc.A]) {
          const i = pile.findIndex((x) => x !== FRICTION && x && x.name === "Fall Gelb");
          if (i >= 0) { this.removed.push(pile.splice(i, 1)[0]); this.say("  Fall Gelb leaves the game (Strike West first was the early version of it)"); }
        }
        if (R.sw_removes_gelb && this.reserve.A && this.reserve.A.name === "Fall Gelb") { this.removed.push(this.reserve.A); this.reserve.A = null; }
        break;
      case "oilgrab": f.west_war = true; f.oilgrab = true; this.say("Guarantee triggered: Britain and France at war");
        // oilgrab_removes_fpp (a TEST switch, off in the game; Adam, 24 Dec 2026: "1 and test"): the printed card says "The USSR is
        // alarmed: Four-Power Pact can no longer be played". The game has never done it. With the switch, the Four-Power Pact
        // leaves the game wherever it lies, as Fall Gelb does when Strike West first is played.
        if (R.oilgrab_removes_fpp) {
          for (const pile of [this.row.A, this.market.A, this.eraPool.A, this.hand.A, this.decks.A, this.disc.A]) {
            const i = pile.findIndex((x) => x !== FRICTION && x && x.name === "Four-Power Pact");
            if (i >= 0) { this.removed.push(pile.splice(i, 1)[0]); this.say("  Four-Power Pact leaves the game (the USSR is alarmed by the seizure of Romania)"); if (pile === this.market.A) this.refillMarket(A); }
          }
          if (this.reserve.A && this.reserve.A.name === "Four-Power Pact") { this.removed.push(this.reserve.A); this.reserve.A = null; }
        }
        break;
      case "congo": if (this.nuc.L >= 1) this.nucStep(L, 1); else this.gain(L, [0, 1, 1]); break;
      case "fric_axis": this.addFriction(A, 1); break;
      case "fric_allies": this.addFriction(L, 1); break;                // (TEST card "Brandenburgers") the Allies take a Friction card
      case "stuka": f.stuka_season = this.t; break;                     // (TEST card "Stuka") +1 in the Axis's first battle this season
      case "danzig": reg.G6.ctrl = A; f.danzig = true; this.gain(L, [0, R.danzig_gift ?? 1, 0]); f.danzig_t = this.t; break;   // danzig_gift (TEST): the materials the Allies gain
      case "pact": f.pact = true; break;
      case "trade": f.trade = true; break;
      case "weser": this.seed("Chamberlain resigns", L, 2); this.shift("Sweden", A, 1, false, "Weserübung"); if (R.neutral_cards) this.unlock(A, "Transit agreement"); break;
      case "gelb": this.seed("Chamberlain resigns", L, 2); break;
      case "marita": f.marita_t = this.t; if (reg.E17.ctrl === N) this.join("Bulgaria", A, "transit for Marita"); break;
      case "barbarossa":
        this.ussrEnters("Barbarossa"); f.barb_t = this.t;
        if (R.neutral_cards) this.unlock(A, "Blue Division");
        f.barbarossa = true; this.addFriction(L, 2); this.track.eair = -2; break;
      case "fourpower":
        this.usedOnce.add("fourpower");
        for (const fc of this.forced) if (fc[0] === "Drang nach Osten") fc[3] += 2;
        f.fourpower = 2; break;
      case "redeploy": if (this.actionMove(s, { free: true, range: 1, max: 3 }) && this.moveCount) this.moveCount[s].card++; break;
      case "anticomintern": {                      // Anti-Comintern Pact renewed: an Axis flag on one neutral
        const open = ["Spain", "Turkey", "Sweden"].filter((k) => !f["joined_" + k] && this.align[k] > -1);
        const k = open.find((x) => this.align[x] > 0) || open[0];   // one leaning Allied first (its flag comes off)
        if (k) this.shift(k, A, 1, false, "Anti-Comintern Pact renewed");
        break;
      }
      // join_ploesti: n (TEST): a Romania that JOINS also pays n oil less from Ploesti (the oil is sold, not seized)
      case "romania": this.join("Romania", A); if (R.join_ploesti && this.reg.E16.ctrl === A) f.ploesti_damaged = R.join_ploesti; break;
      case "hungary": this.join("Hungary", A); break;
      case "transit": this.shift("Sweden", A, 1, false, "Transit agreement"); if (R.transit_m) this.gain(A, [0, 1, 0]); break;
      case "bluediv": this.shift("Spain", A, 1, false, "Blue Division"); break;
      case "clodius": {
        const cand = ["Spain", "Turkey"].filter((k) => !f["joined_" + k]);
        const k = maxBy(cand, (k) => [this.align[k] > -1, this.align[k]]);
        this.shift(k, A, 1, false, "Clodius credits"); this.gain(A, [0, 1, 0]); break;
      }
      case "swe_end": this.shift("Sweden", L, 1, false, "Swedish transit ends"); break;
      case "chrome_stop": this.shift("Turkey", L, 1, false, "Turkey stops chromite"); break;
      case "wolfram": this.shift("Spain", L, 1, false, "Wolfram embargo"); break;
      case "turkey_war": this.align.Turkey = 2; f.joined_Turkey = L; this.say("Turkey declares war (symbolic)"); break;
      case "bribe": this.shift("Spain", L, 1, false, "Bribing Spanish generals"); break;
      case "hendaye": {
        f.hendaye += f.france_fallen ? 2 : 1;
        const k = f.france_fallen ? 2 : 1;
        if (this.align.Spain - k <= -2 && this.res.A[0] >= 2 && this.res.A[1] >= 2) { // Franco's demands: 2 oil + 2 materials
          this.res.A[0] -= 2; this.res.A[1] -= 2; this.shift("Spain", A, k, true, "Hendaye");
        } else this.shift("Spain", A, k, false, "Hendaye");
        break;
      }
      case "blitz": f.blitz_season = this.t; break;
      case "convoy": if (this.track.atl <= -1) this.res.L[2] = Math.max(0, this.res.L[2] - 1); break;
      case "afrika":
        f.afrika = true;
        // afrika_land (TEST switch, off; Adam, 24 Dec 2026: "a good North Africa battle"): the Afrika Korps can come even when
        // Libya has been lost. Its 2 heavy units land at Tripoli: Libya becomes disputed (or Axis again if nobody is there).
        if (this.R.afrika_land && this.reg.M10.ctrl !== A) {
          const d = this.reg.M10, n = Math.max(0, Math.min(this.R.afrika_units ?? 2, this.room("M10", A), this.cubeRoom(A)[1]));
          d.u.A[1] += n; this.naStats.landed++;
          this.say(`  The Afrika Korps lands at Tripoli: ${n} heavy units`);
          if (this.units("M10", L) === 0 && n > 0) { d.ctrl = A; this.onCapture(A, "M10"); }
        }
        break;
      // THE SPY CARDS (rules version 37). What is seen is kept in this.looks for the screen until the season ends; the log
      // does not name the cards.
      case "look_hand": { const o = OTHER[s]; this.looks.push({ t: this.t, s, kind: "hand", by: c.name, cards: this.hand[o].map((x) => (x === FRICTION ? "F" : x.id)) }); this.say(`  ${SIDE[s]} look at the ${SIDE[o]} hand (${this.hand[o].length} cards)`); break; }
      case "look_deck": { const o = OTHER[s], top = this.decks[o].slice(-3).reverse(); this.looks.push({ t: this.t, s, kind: "deck", by: c.name, cards: top.map((x) => (x === FRICTION ? "F" : x.id)) }); this.say(`  ${SIDE[s]} look at the top ${top.length} cards of the ${SIDE[o]} deck`); break; }
      case "look_res": {
        const o = OTHER[s], x = this.reserve[o];
        if (x && this.revealedRes[o] !== x.id) { this.revealedRes[o] = x.id; this.intelLog.push({ t: this.t, s, r: "RES", found: x.id }); this.say(`  ${SIDE[s]} see the ${SIDE[o]} Reserve card: ${x.name}`); }
        else this.say(`  The ${SIDE[o]} Reserve holds nothing new to look at`);
        break;
      }
      case "bombe": {                                   // look at 2 cards of the enemy hand, or turn up 2 enemy face-down defence cards
        const o = OTHER[s], fd = this.venloBlocks(s) ? [] : this.enemyFaceDown(s), options = [...(this.hand[o].length ? ["hand"] : []), ...(fd.length ? ["facedown"] : [])];
        if (!options.length) { this.say("  Nothing to look at"); break; }
        const pick = options.length === 1 ? options[0] : this.isH(s) ? this.ask({ kind: "bombe", side: s, options }) : "facedown";
        if (!options.includes(pick)) throw new Error("That choice is not possible");
        const two = (list) => { const a = [...list], out = []; while (a.length && out.length < 2) out.push(a.splice(Math.floor(this.rng.random() * a.length), 1)[0]); return out; };
        if (pick === "facedown") { for (const q of two(fd)) { q.seen = true; for (const d of Object.values(reg)) if (d.plantNo === q.no) d.plantSeen = true; this.say(`  ${SIDE[s]} see a face-down card: ${q.card.name}`); } }
        else { const seen = two(this.hand[o]); this.looks.push({ t: this.t, s, kind: "hand2", by: c.name, cards: seen.map((x) => (x === FRICTION ? "F" : x.id)) }); this.say(`  ${SIDE[s]} look at ${seen.length} cards of the ${SIDE[o]} hand`); }
        break;
      }
      case "venlo": this.venloT = this.t; this.say("  For this season and the next an Allied Intelligence action costs 2 cards; this season the Allies cannot name a region, find a project or turn up face-down cards"); break;
      case "hold": case "holdany": {                                                     // +1 defence in ONE region
        const face = R.planted && isDefenceCard(c);
        const r = face && this.isH(s) ? this.askHoldSpot(s, c) : R.plant_bot ? this.holdSpot(s) || this.mostThreatened(s, null, true) : this.mostThreatened(s, null, true);
        if (r) this.layHold(s, c, [r]); break;
      }
      case "holdpoland": this.layHold(s, c, ["E1", "E2"].filter((r) => reg[r].ctrl === L || (R.poland_early && reg[r].ctrl === N)), true); break;   // (poland_early, TEST: neutral Poland may prepare)
      case "holdgreece": if (reg.M8.ctrl === s) reg.M8.hold = 1; break;                    // Army of Epirus (R.epirus_greece)
      case "holdeast": this.layHold(s, c, Object.keys(reg).filter((r) => reg[r].ctrl === L && NATION[r] === "SU"), true); break;
      case "holdmed": this.layHold(s, c, ["M1", "M2", "M3", "M10"].filter((r) => reg[r].ctrl === A), true); break;
      case "holdwest": this.layHold(s, c, ["W2", "W3", "W4", "G2"].filter((r) => reg[r].ctrl === A), true); break;
      case "dynamo": {
        let moved = 0;
        for (const r of ["W2", "W3"]) {
          const u = reg[r].u.L;
          while (moved < 3 && u[0] + u[1] > 0) {
            if (u[1]) u[1] -= 1; else u[0] -= 1;
            reg.W1.u.L[0] += 1; moved++;
          }
        }
        this.say(`Dynamo evacuates ${moved} units to Britain`); break;
      }
      case "bob": this.usedOnce.add("bob"); this.moveTrack("wair", L, f.spitfire ? 3 : 2); this.seed("Bombs on London", A, 2); break;
      case "spitfire": f.spitfire = true; break;
      case "winterwar": {
        this.usedOnce.add("winterwar");
        const att = reg.E6.u.L;
        let commit = [Math.max(0, att[0] - 1), att[1]];
        if (commit[0] + commit[1] === 0) commit = [att[0], att[1]];
        const fin = reg.E5;
        fin.u.A = [Math.max(1, fin.gar || 1), 0]; fin.ctrl = A;
        // winterwar_full (Adam, 24 Dec 2026, card 108 "option 1 and test"): the three printed lines the game left out:
        // up to 2 battles, Finnish defence +1 in winter (the attack is at -1), and Barbarossa +1 more (see doOps).
        const wwFull = !!this.R.winterwar_full, wwB = wwFull && this.winter() ? -1 : 0;
        let res = this.battle(L, "E6", "E5", commit, wwB, null, "Winter War");
        if (wwFull && res !== "captured" && this.units("E5", A) > 0) {              // the second battle
          if (this.units("E5", L) > 0) res = this.battle(L, "E5", "E5", [...fin.u.L], wwB, null, "Winter War");
          else { const a2 = reg.E6.u.L; let c2 = [Math.max(0, a2[0] - 1), a2[1]]; if (c2[0] + c2[1] > 0) res = this.battle(L, "E6", "E5", c2, wwB, null, "Winter War"); }
        }
        if (res !== "captured") {
          fin.u.A = [0, 0]; fin.ctrl = L; // Treaty of Moscow: Karelia is ceded anyway
          if (fin.u.L[0] === 0 && fin.u.L[1] === 0) fin.u.L = [1, 0];
        }
        f.soviet_E5 = true; this.addFriction(L, 1);
        this.say("Treaty of Moscow: Karelia to the USSR"); break;
      }
      case "eastpoland": {
        const d = reg.E2;
        if ((d.ctrl === N || d.ctrl === L) && this.units("E2", A) === 0) {
          d.ctrl = L; d.u.L = [d.u.L[0] + 1, d.u.L[1]]; f.soviet_E2 = true;
          this.say("USSR occupies eastern Poland");
          // east_poland_gift (TEST, 27 Dec 2026): a cleaner lever for the Axis than the dead Allied card. When the USSR takes its
          // share of Poland under the pact, the Axis receive Soviet deliveries: [oil, materials, cash], once.
          if (R.east_poland_gift && f.pact) { const gft = R.east_poland_gift; this.res.A = this.res.A.map((x, i) => x + (gft[i] || 0)); this.say(`  Soviet deliveries under the pact: Axis +${gft[0] || 0} oil, +${gft[1] || 0} materials, +${gft[2] || 0} cash`); }
        }
        break;
      }
      case "baltic": { const d = reg.E3; d.ctrl = L; d.u.L[0] += 1; f.soviet_E3 = true; f.joined_Baltic = L; this.say("USSR annexes the Baltic states"); break; }
      case "genwinter": f.genwinter = this.t; break;
      case "preempt": this.ussrEnters("Soviet pre-emptive strike"); for (const k of ["Spain", "Sweden", "Turkey"]) this.shift(k, A, 1, false, "Soviet aggression"); break;
      case "balkancrisis": this.ussrEnters("Balkan crisis"); this.shift("Turkey", A, 1, false, "Balkan crisis"); break;
      case "countenance": {
        f.countenance = true;
        const d = reg.M15;
        const src = this.units("M14", L) ? "M14" : this.units("E14", L) ? "E14" : null;
        if (!src) return;
        d.u.A = [d.gar, 0]; d.ctrl = A; // Iran's garrison fights (rolling 1 Light die) but never joins the Axis
        const su = reg[src].u.L;
        const commit = src === "M14" ? [su[0], su[1]] : [Math.max(0, su[0] - 1), su[1]];
        if (commit[0] + commit[1] === 0) return;
        this.battle(L, src, "M15", commit, 0, 1, "Countenance");
        if (d.ctrl !== L) { d.u.A = [0, 0]; d.ctrl = N; }
        else { f.persian = true; this.say("Persian Corridor opens"); }
        break;
      }
      case "tizard": if (this.nuc.L >= 1) this.nucStep(L, 1); break;
      case "lendlease": f.ll_card = true; break;
      case "mechelen": f.mechelen = true; f.mechelen_t = this.t;
        // mechelen_v2 (a TEST switch; Adam, 23 Dec 2026: "2 but test"): the historical version. The Allies have the
        // plans, so if Fall Gelb comes this season or next its first battle loses the +1 (only that). But the Axis may
        // answer at once: pay 1 cash to tear the plan up. Then Fall Gelb cannot be played until the season after next
        // (the real attack was put off from January to May 1940), and when it comes it is the Manstein plan: +1 in
        // every battle, whatever the date, and no penalty. The computer Axis pay whenever they can and still have
        // Fall Gelb to play. (No screen question yet: a human Axis gets the computer's choice while this is a test.)
        if (R.mechelen_v2) {
          const gelbLeft = !this.stats.played["Fall Gelb"] && !this.removed.some((x) => x && x.name === "Fall Gelb");
          if (gelbLeft && this.canPay(A, [0, 0, 1])) {
            this.pay(A, [0, 0, 1]); f.manstein_early = true; f.gelb_block = this.t + 1; this.mechStats.switched++;
            this.say("  The Axis pay 1 cash and tear up the plan: Fall Gelb waits a season, then the Manstein plan, +1 in every battle");
          } else if (gelbLeft) this.mechStats.kept++;
        }
        break;
      case "elser": f.elser = this.t + 1; break;
      case "q3": this.quality[s] = Math.max(this.quality[s], 3); break;
      case "atlwall": f.atlantic_wall = true; break;
      case "speer": f.speer = true; break;
      // dispersed_stack (TEST switch, off): Underground factories has the same effect as Dispersed production, which must be
      // played before it, so it changed nothing. With the switch the second card STACKS: bombing discards 2 fewer cards (not 1)
      // and no longer cuts Axis deliveries at all (not half).
      case "dispersed": f.dispersed = R.dispersed_stack ? (f.dispersed | 0) + 1 : true; break;
      case "western": this.westernOp = true; break;
      case "deception": f.deception = this.t; break;
      case "partisans_e":
        for (const r of ["E8", "E11", "E2", "E1"]) if (reg[r].ctrl === A && this.units(r, A) > 1) { this.takeLosses(reg[r].u.A, 1); break; }
        break;
      case "partisans_y": if (this.units("M7", A) > 0) this.takeLosses(reg.M7.u.A, 1); break;
      case "oilcampaign": f.oilcampaign = true; break;
      case "coup_ro":
        if (this.adjacentUnits("E16", L) > 0 && !f.margarethe) {
          const d = reg.E16; d.u.A = [0, 0]; d.ctrl = L; d.u.L[0] += 1;
          this.say("Royal coup: Romania changes sides");
        }
        break;
      case "fin_out":
        if (this.adjacentUnits("E4", L) > 0) {
          const d = reg.E4;
          if (!this.disputed("E4")) { d.u.A = [0, 0]; d.ctrl = N; }
          this.say("Finland leaves the war");
        }
        break;
      case "hu_out":
        if (this.adjacentUnits("E15", L) > 0 && !f.margarethe) {
          const d = reg.E15; d.u.A[0] = Math.max(0, d.u.A[0] - 1);
          this.say("Hungary attempts to defect (weakened)");
        }
        break;
      case "margarethe": f.margarethe = true; break;
      case "julyplot": case "unc_surr": this.addFriction(A, 1); break;
      case "jets": f.jets = this.t; break;
      case "resistance": reg.W2.hold = 0; f.resistance = this.t; break;
      case "tehran": f.tehran = true; break;
      case "reorg": f.extra_scout = this.t; break;
      case "plotexposed":
        this.removeOneFriction(A);
        if (this.hand.L.length) {
          const x = minBy(this.hand.L, (c) => (c !== FRICTION ? value(c) : -1));
          removeFirst(this.hand.L, x); this.disc.L.push(x);
        }
        break;
      case "recalled": this.upgrade(L, 1, null); this.removeOneFriction(L); break;
      case "anton": { const d = reg.W4; if (d.ctrl === N) { d.ctrl = A; d.u.A = [d.u.A[0] + 1, d.u.A[1]]; this.say("Case Anton: the Axis occupies Southern France"); } break; }
      case "anzio": { const u = reg.M2.u.L; u[0] += 1; u[1] += 1; this.say("  Anzio: Allied beachhead in Southern Italy (disputed)"); break; }
      case "warsaw": if (this.adjacentUnits("E1", L) > 0) reg.E1.u.L[0] += 1; break;
      default: throw new Error("unknown special effect: " + key);
    }
  }

  // Extra results of battles fought by particular cards.
  afterBattle(s, src, t, res, label) {
    const R = this.R;
    // compass_italian (TEST): "Italian units lose 1 extra on defeat (mass surrender)": a Compass battle that ends disputed
    // costs the defenders 1 more unit; if none are left the region falls.
    if (label === "Compass" && R.compass_italian && !this.flags.afrika && res === "disputed" && this.units(t, A) > 0) {
      this.takeLosses(this.reg[t].u.A, 1); this.printStats.compass++;
      if (this.units(t, A) === 0) { this.reg[t].ctrl = s; this.onCapture(s, t); }
    }
    if (label === "Market Garden" && R.mg_gamble && res !== "captured") { // a bridge too far
      const where = this.units(t, s) > 0 ? t : src;
      this.takeLosses(this.reg[where].u[s], 1);
    }
    if (label === "Wacht am Rhein") {
      if (R.war_gamble && res === "repulsed" && this.units(src, s) > 0) this.takeLosses(this.reg[src].u[s], 1);
      if (R.war_fuel && res === "captured") (this.flags.war_fuel ||= []).push(t); // fuel shortage next season
    }
    // (polish_guess) the Poles had guessed the way in: the Axis lose 1 more unit in the first battle of Fall Weiss
    if (this._weissLoss && label === "Fall Weiss") {
      this._weissLoss = false; const u = this.reg[this.reg[t].ctrl === s ? t : src].u[s];
      if (u[0] + u[1] > 1) { this.takeLosses(u, 1); this.say("  The prepared defence costs the Axis 1 more unit"); }
    }
  }

  // The worst n cards leave a hand (bombing, Wonder Weapons).
  discardWorst(s, n) {
    let hand = this.hand[s].filter((c) => c !== FRICTION);
    hand = sortBy(hand, (c) => [["bigop", "warplan", "op"].includes(c.kind), c.prio, value(c)]);
    for (const c of hand.slice(0, n)) { removeFirst(this.hand[s], c); this.disc[s].push(c); }
  }

  // Start-of-season effects.
  seasonHooks() {
    const R = this.R, f = this.flags;
    if (R.ww_drain) { // Wonder Weapons: the Allies discard 1 card at 3+, 2 at 5+
      const lv = this.track.ww, n = lv >= R.ww_drain[1] ? 2 : lv >= R.ww_drain[0] ? 1 : 0;
      if (n) this.discardWorst(L, n);
    }
    const fuel = f.war_fuel || []; delete f.war_fuel;
    for (const r of fuel) if (this.units(r, A) > 0) this.takeLosses(this.reg[r].u.A, 1);
    if (R.mg_unlock && this.reg.W2.ctrl === L && f.us_war && this.t >= 18) this.unlock(L, "Market Garden");
    if (R.anzio_unlock && ["M1", "M2", "M3"].some((r) => this.units(r, L) > 0 || this.reg[r].ctrl === L)) this.unlock(L, "Shingle (Anzio)");
    if (R.dragoon_port && this.reg.W4.ctrl === L && f.france_fallen && !this.disputed("W4")) this.res.L[1] += 1; // Marseille
    // afrika_upkeep (TEST switch, off): the line printed on Afrika Korps that the game leaves out: "Upkeep +1 oil each season
    // while Mediterranean naval is Allied 2+" (Malta cutting the supply line). If the oil can't be paid, the Axis lose 1 unit in Africa.
    if (R.afrika_upkeep && f.afrika && this.track.med >= 2 && ["M10", "M11", "M12"].some((r) => this.units(r, A) > 0)) {
      if (this.res.A[0] > 0) this.res.A[0] -= 1;
      else { const r = ["M11", "M10", "M12"].find((x) => this.units(x, A) > 0); this.takeLosses(this.reg[r].u.A, 1); }
      this.naStats.upkeep = (this.naStats.upkeep || 0) + 1;
    }
    // suez (TEST switch, off; Adam, 24 Dec 2026: incentives for North Africa): { oil, cash } = each season the Axis hold Egypt
    // undisputed, the Axis gain that much oil (the road to the Middle East's oil) and the Allies lose that much cash
    // (convoys go the long way round the Cape).
    if (R.suez && this.reg.M11.ctrl === A && !this.disputed("M11")) {
      this.res.A[0] += R.suez.oil || 0; this.res.L[2] = Math.max(0, this.res.L[2] - (R.suez.cash || 0)); this.naStats.suezSeasons++;
      this.say(`  Suez is closed to the Allies: Axis +${R.suez.oil || 0} oil, Allies -${R.suez.cash || 0} cash`);
    }
  }

  // Italy's "parallel war": it must attack Egypt or Greece, free.
  parallelWar() {
    let best = null, bv = -99;
    for (const name of ["Italian invasion of Egypt", "Greco-Italian War"]) {
      const c = this.allCards.find((c) => c.name === name && c.side === A);
      if (!c || name in this.stats.played || !c.pre(this, A)) continue;
      const e = c.eff[0];
      for (const [src, t, act] of this.attackOptions(A, e[3], e[4], {})) {
        const [v] = this.evalAttack(A, src, t, 0, act);
        if (v > bv) { best = c; bv = v; }
      }
    }
    if (!best) return;
    for (const pile of [this.hand.A, this.decks.A, this.disc.A, this.market.A]) {
      const i = pile.indexOf(best);
      if (i >= 0) pile.splice(i, 1);
    }
    this.say(`Parallel war: Italy must attack (${best.name})`);
    this._forced = true; this.playEvent(A, best); this._forced = false;
    this.disc.A.push(best);
  }

  nucStep(s, k) {
    if (this.nuc[s] >= 5) return;
    this.nuc[s] = Math.min(5, this.nuc[s] + k);
    this.say(this.R.secret_projects && this.nuc[s] < 5 ? `  (a secret project advances)` : `  ${SIDE[s]} nuclear track -> ${this.nuc[s]}`);
    if (this.nuc[s] >= 5) {
      const nv = this.R.nuc_vp ?? 3;
      this.vp += s === A ? nv : -nv;
      this.flags["bomb_" + s] = true;
      onNuclearComplete(this, s);
      if (this.R.atomic) { // Atomic diplomacy
        for (const c of ["Spain", "Sweden", "Turkey"]) this.shift(c, s, 2, true, "Atomic diplomacy");
        if (!this.flags.us_war) { if (s === L) this.us += 2; else this.flags.us_stall = this.t + 1; }
      }
      this.say(`*** ${SIDE[s]} complete nuclear research ***`);
    }
  }

  adjacentUnits(rid, s) { return sum(ADJ[rid].map((n) => this.units(n, s))); }

  ussrEnters(how) {
    const f = this.flags;
    if (f.ussr_war) return;
    f.ussr_war = true; f.ussr_how = how; f.pact = false; f.trade = false;
    for (let i = 0; i < 3; i++) this.res.L[i] += this.res.S[i]; // the Soviet pool merges into the Allied pool
    this.res.S = [0, 0, 0];
    this.say(`USSR AT WAR (${how})`);
    // balkan_no_finland (TEST): the Balkan crisis card names only Bulgaria; the game also brings Finland in
    if (this.reg.E4.ctrl === N && !(how === "Balkan crisis" && this.R.balkan_no_finland)) this.join("Finland", A, "continuation war");
    if (how === "Balkan crisis" && this.reg.E17.ctrl === N) this.join("Bulgaria", A);
    if (how === "Soviet pre-emptive strike") for (const c of ["Romania", "Hungary"]) if (this.reg[COUNTRIES[c][0]].ctrl === N) this.join(c, A);
    for (const n of ["Soviet factory evacuation", "Siberian reserves", "T-34", "General Winter", "Soviet counter-offensive"]) this.unlock(L, n);
    this.unlock(A, "Taifun");
  }

  usEnters(why) {
    if (this.flags.us_war) return;
    this.flags.us_war = true;
    this.say(`US AT WAR (${why})`);
    this.seed("Second front demanded", L, 4);
  }

  // ============================================================ placing and upgrading units
  // How threatened a region is: enemy units next door (and across sea links, counted less).
  threat(rid, s) {
    const o = OTHER[s];
    let e = sum(ADJ[rid].map((n) => this.units(n, o))) + this.units(rid, o) * 1.5;
    e += pySum(SEAADJ[rid].map(([n]) => this.units(n, o) * 0.6));
    if (CAPITALS3.includes(rid) && s === this.reg[rid].ctrl) e += 1.5;
    return e;
  }
  frontRegions(s) {
    return Object.keys(this.reg).filter((r) => this.reg[r].ctrl === s && (this.threat(r, s) > 0 || this.disputed(r)));
  }
  // (R.threat_at_war, a TEST switch, Adam 25 Dec 2026 "1") The same measure, but an enemy army next door only counts if it could
  // attack this region today: its country is at war with the region's holder. Without it, Italian units count against France
  // in 1939 and Soviet units against Germany before Barbarossa.
  warThreat(rid, s) {
    const o = OTHER[s], can = (n) => this.reg[n].ctrl === o && this.reg[rid].ctrl === s && this.atWar(o, n, rid);
    let e = sum(ADJ[rid].map((n) => (can(n) ? this.units(n, o) : 0))) + this.units(rid, o) * 1.5;
    e += pySum(SEAADJ[rid].map(([n]) => (can(n) ? this.units(n, o) * 0.6 : 0)));
    if (CAPITALS3.includes(rid) && s === this.reg[rid].ctrl) e += 1.5;
    return e;
  }
  // forHold = the question comes from a "hold" card (Hold the Line and its kind). threat_at_war: true = every use of
  // "most threatened" (hold cards and where new units are placed); "hold" = the hold cards only.
  mostThreatened(s, cands = null, forHold = false) {
    if (!cands || !cands.length) cands = this.controlled(s);
    const w = this.R.threat_at_war, war = w === true || (w === "hold" && forHold);
    let best = null, bv = -99;
    for (const r of cands) { const v = (war ? this.warThreat(r, s) : this.threat(r, s)) - this.units(r, s); if (v > bv) { best = r; bv = v; } }
    return best;
  }
  cubeRoom(s) { // cubes left in the supply: [light, heavy]
    const cap = this.R.cubes[s];
    let tl = 0, th = 0;
    for (const d of Object.values(this.reg)) { tl += d.u[s][0]; th += d.u[s][1]; }
    return [cap[0] - tl, cap[1] - th];
  }
  room(r, s) { // stacking limit: 6 per side, 8 in the five capitals
    const [a, b] = this.R.stack;
    return (["W1", "E9", "G1", "M2", "W2"].includes(r) ? b : a) - this.units(r, s);
  }

  place(s, l, h, where) {
    const [rl, rh] = this.cubeRoom(s);
    l = Math.max(0, Math.min(l, rl)); h = Math.max(0, Math.min(h, rh));
    if (l + h === 0) return;
    const sup = this.suppliedSet(s);
    let cands;
    if (where === "industry") {
      cands = INDUSTRY.filter((r) => this.reg[r].ctrl === s && sup.has(r));
      if (s === L && !this.flags.ussr_war) { const w = cands.filter((r) => NATION[r] !== "SU"); if (w.length) cands = w; }
    } else if (where === "front") cands = this.frontRegions(s).filter((r) => sup.has(r));
    else cands = where.filter((r) => this.reg[r].ctrl === s);
    cands = cands.filter((r) => this.room(r, s) > 0);
    if (!cands.length) return;
    const r = where === "industry" || where === "front" ? this.mostThreatened(s, cands) : cands[0];
    const rm = this.room(r, s);
    h = Math.min(h, rm); l = Math.min(l, rm - h);
    if (l + h === 0) return;
    this.reg[r].u[s][0] += l; this.reg[r].u[s][1] += h;
    this.say(`  ${SIDE[s]} place ${l}L ${h}H in ${this.reg[r].name}`);
  }

  upgrade(s, n, q) {
    if (q) this.quality[s] = Math.max(this.quality[s], q);
    const sup = this.suppliedSet(s);
    const cands = sortBy(this.controlled(s).filter((r) => sup.has(r) && this.reg[r].u[s][0] > 0), (r) => -this.threat(r, s));
    for (const r of cands) {
      const u = this.reg[r].u[s];
      while (n && u[0]) { u[0] -= 1; u[1] += 1; n -= 1; }
      if (!n) break;
    }
  }

  // ============================================================ operations (battles from cards)
  // Every legal attack for an operation: [from, to, isAttackInsideDisputedRegion].
  attackOptions(s, targets, neutrals, extra) {
    const opts = [];
    for (const [t, d] of Object.entries(this.reg)) {
      if (targets !== null && !targets.includes(t)) continue;
      const neutralOk = d.ctrl === N && neutrals.includes(REGION_COUNTRY[t]);
      if (d.ctrl !== OTHER[s] && !neutralOk) continue;
      if (d.ctrl === OTHER[s] && this.disputed(t) && this.units(t, s) > 0) { opts.push([t, t, true]); continue; }
      const own = (n) => this.reg[n].ctrl === s && this.units(n, s) > 0;
      const srcs = ADJ[t].filter(own);
      if (extra.sea) { // landings: need naval level landing_lvl in that sea (airborne ignores it); never in winter
        for (const [n, tr] of SEAADJ[t]) {
          if (own(n) && (extra.air || tr === "baltic" || tr === "black" || this.holds(s, tr, this.R.landing_lvl ?? 2)) && !this.winter()) srcs.push(n);
        }
      }
      if (extra.reach2) { // Herkules: up to 2 sea links away
        for (const [m] of SEAADJ[t]) for (const [n] of SEAADJ[m]) if (n !== t && !srcs.includes(n) && own(n) && !this.winter()) srcs.push(n);
      }
      if (extra.jump) { // Market Garden: airborne jump over one region
        for (const m of ADJ[t]) for (const n of ADJ[m]) if (n !== t && !srcs.includes(n) && own(n) && !this.disputed(n)) srcs.push(n);
      }
      for (const src of srcs) if (neutralOk || this.atWar(s, src, t)) opts.push([src, t, false]);
    }
    return opts;
  }

  // THE SEASON HEADLINE (R.season_headline = { weeks: true|false }; a TEST switch, computer players only so far).
  // The design project's spec of 22 Dec 2026 (rules step 4): each season after the first, each side places one card
  // from its hand or Strategic Reserve face down; both are turned over; the higher card VALUE takes the initiative
  // (a tie goes to the side behind on VP, measured from the starting space; level = whoever had it last season).
  // Then each headline's event happens if it can be played and paid for, the initiative winner's first; otherwise
  // the card is played for its resources. weeks: true = the side starts the season with that time already used
  // (the card's own weeks for an event, 1 week for resources); false = the headline costs no time.
  // The computer (spec section 3): an affordable event it would play anyway, the highest-value one; otherwise its
  // highest-value card for the resources; never a card it is saving (an operation it cannot yet play).
  headlinePick(s) {
    const hand = this.hand[s].filter((c) => c !== FRICTION && c.kind !== "region"), res = this.reserve[s];
    const ready = (c) => this.cardOk(s, c) && this.canPay(s, this.effectiveCost(s, c)) && this.opValue(s, c) >= 1;
    const ev = [...hand.map((c) => [c, "hand"]), ...(res ? [[res, "res"]] : [])].filter(([c]) => ready(c));
    if (ev.length) { const [c, w] = maxBy(ev, ([c]) => [value(c), this.opValue(s, c)]); return { c, w, mode: "event" }; }
    const spare = hand.filter((c) => !(["op", "bigop", "warplan"].includes(c.kind) && c.prio >= 4) && !this.deadCard(c));
    const pool = spare.length ? spare : hand;
    return pool.length ? { c: maxBy(pool, (c) => [value(c)]), w: "hand", mode: "res" } : null;
  }
  seasonHeadline() {
    const R = this.R, st = this.shStats, era = this.era() - 1;
    const pick = { A: this.isH(A) ? null : this.headlinePick(A), L: this.isH(L) ? null : this.headlinePick(L) };
    const val = (s) => (pick[s] ? value(pick[s].c) : -1), board = this.vp - 2;
    const first = val(A) > val(L) ? A : val(L) > val(A) ? L : board > -1 ? L : board < -1 ? A : this.lastFirst ?? A;
    st.first[first][era]++; st.seasons[era]++;
    this.say(`Headlines: Axis ${pick.A ? pick.A.c.name + " (" + val(A) + ")" : "none"}, Allies ${pick.L ? pick.L.c.name + " (" + val(L) + ")" : "none"}: ${SIDE[first]} take the initiative`);
    for (const s of [first, OTHER[first]]) {
      const p = pick[s]; if (!p) continue;
      const c = p.c;
      // the first headline may have taken this card away (a forced discard, a card that leaves when France falls)
      if (p.w === "hand" ? !this.hand[s].includes(c) : this.reserve[s] !== c) { this.say(`${SIDE[s]}'s headline ${c.name} is lost`); continue; }
      st.n++; (st.cards[c.name] ??= { n: 0, side: s }).n++; (this.shGame ??= []).push([c.name, s]);
      const asEvent = p.mode === "event" && this.cardOk(s, c) && this.canPay(s, this.effectiveCost(s, c));
      if (p.w === "hand") removeFirst(this.hand[s], c); else this.reserve[s] = null;
      if (asEvent) {
        st.event++; if (this.tcost("card", c) >= 4) st.big++;
        this.pay(s, this.effectiveCost(s, c));
        (!(R.lifespans && c.oneShot) ? this.disc[s] : this.removed).push(c);
        if (R.season_headline.weeks) this.season.clock[s] += this.tcost("card", c);
        this._prep = false;
        if (p.w === "res" && R.prep && (this.resT[s] ?? this.t) < this.t) { const seen = this.prepSeen(s, c); this._prep = !seen; }
        this.playEvent(s, c); this._prep = false; this.doBreakthrough();
      } else {
        st.res++;
        this.afterResources(s, c); this.gain(s, c.sym);
        if (R.season_headline.weeks) this.season.clock[s] += this.tcost("resources");
        this.say(`${SIDE[s]} headline ${c.name} for its resources`);
      }
    }
    return first;
  }

  // REACTION CARDS (R.reactions; Adam, 23 Dec 2026: "2 yes", playable both ways). A few cards may ALSO be played from
  // the hand at the moment something happens, paying their cost but no weeks. Played in your own turn they work as before.
  //   a "hold" card (Hold the Line, Polish air defence, and the later ones of the same kind for either side):
  //       when one of the regions it covers is attacked: that battle is at -1 for the attacker
  //   Worek Plan: when the last Polish region would be captured: it is disputed instead
  //   Blitzkrieg: when an Axis operation captures a region: one free follow-up attack from it (a breakthrough)
  //   Dynamo: when Northern France falls (see dynamo_react)
  // reactAsk: a person is asked (question kind "react"); the computer decides with the rule given at each use.
  holdCovers(s, c, r) {
    const k = c.eff.length === 1 && c.eff[0][0] === "special" ? c.eff[0][1] : null, d = this.reg[r];
    if (!k || d.ctrl !== s) return false;
    return k === "hold" || k === "holdany" || (k === "holdpoland" && (r === "E1" || r === "E2")) || (k === "holdgreece" && r === "M8") || (k === "holdeast" && NATION[r] === "SU")
      || (k === "holdmed" && ["M1", "M2", "M3", "M10"].includes(r)) || (k === "holdwest" && ["W2", "W3", "W4", "G2"].includes(r));
  }
  // Limits to test (R.reactions may be true, or an object): per_season = most defensive reactions a side may make in a
  // season; fee = extra resources a reaction costs, e.g. [0, 0, 1]; burn = a card played as a reaction leaves the game.
  reactOpt(k) { const o = this.R.reactions; return o && typeof o === "object" ? o[k] : undefined; }
  // week = weeks of the reacting side's own season a defensive reaction uses up (none left: no reaction);
  // skip = names of hold cards that may not be played as reactions (they stay ordinary cards).
  reactRoom(s) {
    const n = this.reactOpt("per_season"), w = this.reactOpt("week") || 0, sc = this.season;
    if (w && sc && sc.clock[s] + w > sc.limit[s]) return false;
    return n == null || ((this.reactSeason ??= {})[s + this.t] || 0) < n;
  }
  reactCost(s, c) { const f = this.reactOpt("fee") || [0, 0, 0]; return this.effectiveCost(s, c).map((x, i) => x + f[i]); }
  reactFind(s, test) { return this.hand[s].find((c) => c !== FRICTION && test(c) && this.cardOk(s, c) && this.canPay(s, this.reactCost(s, c))) || null; }
  reactPlay(s, c, what) {
    this.pay(s, this.reactCost(s, c)); removeFirst(this.hand[s], c);
    (this.reactSeason ??= {})[s + this.t] = ((this.reactSeason)[s + this.t] || 0) + 1;
    ((this.R.lifespans && c.oneShot) || this.reactOpt("burn") ? this.removed : this.disc[s]).push(c);
    this.stats.played[c.name] = (this.stats.played[c.name] || 0) + 1;
    this.reactStats[c.name] = (this.reactStats[c.name] || 0) + 1; this.seen++;
    this.say(`  Reaction: ${SIDE[s]} play ${c.name}: ${what}`);
  }
  reactAsk(s, c, when, t, extra = {}) { return !!this.ask({ kind: "react", side: s, card: c.id, when, t, ...extra }); }

  // BATTLE CARDS (R.battle_cards, a TEST switch, off in the game; Claude's suggestion, Adam chose to test it 22 Dec 2026).
  // In a battle each side may add ONE card from its hand, face down; both are turned over together. A card is worth +1
  // to its side (+2 if it carries 3 or more resource symbols) and is then discarded. So every card is a three-way choice
  // (event, resources, or battle), and the defender has something to decide.
  //   R.battle_cards = { lo, hi, prio }: the computer adds a card only when the battle is in doubt (its chance to
  //   capture is between lo and hi), the region matters, and it can spare a card of priority prio or lower.
  cardBonus(c) { return sum(c.sym) >= 3 ? 2 : 1; }
  battleCard(s, att, src, tgt, commit, od, label) {
    const hand = this.hand[s].filter((c) => c !== FRICTION && c.kind !== "region");
    if (!hand.length) return null;
    if (this.isH(s)) {
      const id = this.ask({ kind: "battlecard", side: s, role: s === att ? "attack" : "defend", src, t: tgt, commit: [...commit], label, cap: od.cap, rep: od.rep + od.held, options: hand.map((c) => c.id) });
      return id === null || id === undefined ? null : hand.find((c) => c.id === id) || null;
    }
    const B = this.R.battle_cards, lo = B.lo ?? 0.15, hi = B.hi ?? 0.85;
    const matters = this.objectives.has(tgt) || tgt in INCOME || CAPITALS3.includes(tgt) || tgt === "W2" || HOME[A].includes(tgt) || HOME[L].includes(tgt);
    if (!(od.cap >= lo && od.cap <= hi) || !matters) return null;
    const spare = hand.filter((c) => c.kind !== "bigop" && c.kind !== "warplan" && c.kind !== "op" && c.prio <= (B.prio ?? 3));
    return spare.length ? minBy(spare, (c) => [this.cardBonus(c) === 2 ? 1 : 0, c.prio]) : null;
  }

  // INTELLIGENCE (R.intel, a TEST switch, off in the game; rules draft: "Intelligence: discard 1 card, reveal one
  // face-down card of the opponent"). Here the face-down card is the enemy's Strategic Reserve card. Once it has been
  // seen, it gets no prepared-offensive bonus. With R.intel on, this replaces the 25% chance (prep_reveal).
  // Once a season for each power at war; it costs the card and the time of one action (time_track.cost.intel, 1 week).
  // intel_regions (rules version 36; Adam, 27 Dec 2026: "1"): the action may instead NAME ONE ENEMY REGION, and the enemy must show
  // any face-down defence card that protects it (or say "none"). intel_once: once a season for the side (not once for each power).
  // Venlo incident (R.venlo): in the season it is played the Allies cannot name a region, find a project or use Bombe's reveal;
  // in that season and the next an Allied Intelligence action costs 2 cards.
  venloBlocks(s) { return !!this.R.venlo && s === L && this.t === this.venloT; }
  intelCost(s) { return this.R.venlo && s === L && this.t <= this.venloT + 1 ? 2 : 1; }
  // What may be looked at: { res: the enemy Reserve card, regions: enemy regions that may be named, projects: enemy secret projects }.
  intelTargets(s) {
    const o = OTHER[s], c = this.reserve[o], R = this.R, open = !this.venloBlocks(s);
    const started = (p) => (p === "nuc" ? this.nuc[o] > 0 : this.track.ww > 0) || this.projCards[o].some((x) => x.proj === p);
    return { res: !!(c && this.revealedRes[o] !== c.id),
      regions: open && R.intel_regions && this.enemyFaceDown(s).length ? [...this.controlled(o), ...(s === A && this.polishCard() ? ["E1", "E2"].filter((r) => this.reg[r].ctrl !== o) : [])] : [],
      projects: open && R.secret_projects ? (s === L ? ["nuc", "ww"] : ["nuc"]).filter((p) => !this.found[s][p] && started(p)) : [],
      // (rules version 41, intel_objectives; Adam, 28 Dec 2026) one enemy secret objective, not yet seen. For a person only: the
      // computer cannot plan around what it would see, so it is never offered this (and computer games stay as they were).
      objectives: open && R.intel_objectives && this.isH(s) ? this.secHand[o].filter((k) => !this.secSeen[s].includes(k)).length : 0 };
  }
  intelPossible(s) {
    if (!this.R.intel || !this.canAct(s, "intel") || this.hand[s].filter((x) => x !== FRICTION).length < this.intelCost(s)) return false;
    const it = this.intelTargets(s);
    return it.res || it.regions.length > 0 || it.projects.length > 0 || it.objectives > 0;
  }
  // r: "RES" = the enemy Reserve card; "Pnuc" / "Pww" = an enemy secret project; otherwise the id of an enemy region.
  actionIntel(s, discard, r = "RES", discard2 = null) {
    const o = OTHER[s];
    for (const x of [discard, discard2]) if (x) { removeFirst(this.hand[s], x); this.disc[s].push(x); }
    const gave = discard2 ? `${discard.name} and ${discard2.name}` : discard.name;
    this.used(s, "intel"); this.intelStats.actions++; this.seen++;
    if (r === "RES" || r === undefined || r === null) {
      const c = this.reserve[o];
      this.revealedRes[o] = c.id;
      this.intelLog.push({ t: this.t, s, r: "RES", found: c.id });
      this.say(`${SIDE[s]} Intelligence (discard ${gave}): the ${SIDE[o]} Reserve card is ${c.name}`);
      return;
    }
    if (r === "OBJ") {                                    // (rules version 41) one enemy secret objective, picked at random from those not yet seen
      const left = this.secHand[o].filter((k) => !this.secSeen[s].includes(k)), k = left[Math.floor(this.rng.random() * left.length)];
      this.secSeen[s].push(k); this.intelStats.objectives = (this.intelStats.objectives || 0) + 1;
      this.intelLog.push({ t: this.t, s, r, found: k });
      this.say(`${SIDE[s]} Intelligence (discard ${gave}): one ${SIDE[o]} secret objective is ${SECRET_TEXT[o][k][0]} (${SECRET_TEXT[o][k][1]})`);
      return;
    }
    if (r === "Pnuc" || r === "Pww") {
      const p = r.slice(1);
      this.found[s][p] = true; this.intelStats.projects = (this.intelStats.projects || 0) + 1;
      this.intelLog.push({ t: this.t, s, r, found: true });
      this.say(`${SIDE[s]} Intelligence (discard ${gave}): the ${SIDE[o]} ${PROJECT_NAME[p]} is found`);
      return;
    }
    const d = this.reg[r], pol = (r === "E1" || r === "E2") && s === A ? this.polishCard() : null;        // (polish_guess) the card lying over Poland
    const p = pol || (d.ctrl === o && d.hold && d.plant === o ? this._plants.find((x) => x.no === d.plantNo && !x.sprung) : null);
    if (p) { p.seen = true; for (const x of Object.values(this.reg)) if (x.plantNo === p.no) x.plantSeen = true; this.intelStats.found = (this.intelStats.found || 0) + 1; }
    this.intelStats.regions = (this.intelStats.regions || 0) + 1;
    this.intelLog.push({ t: this.t, s, r, found: p ? p.card.id : null });
    this.say(`${SIDE[s]} Intelligence (discard ${gave}): ${d.name} is ${p ? `protected by ${p.card.name}` : "not protected by any face-down card"}`);
  }
  // The computer spends an Intelligence action on r if it can spare the cards (intel_bot = the highest card priority it will give up).
  botIntelDo(s, r, spare, limit = this.R.intel_bot) {
    const n = this.intelCost(s), cs = [...spare].sort((x, y) => this.opValue(s, x) - this.opValue(s, y) || x.prio - y.prio).slice(0, n);
    if (cs.length < n || !(limit === "always" || cs.every((c) => c.prio <= limit))) return false;
    this.actionIntel(s, cs[0], r, cs[1] || null); this._tc = this.tcost("intel"); return true;
  }
  // The computer finds a project when it holds a strike card that is only waiting for that (and is otherwise ready).
  botProjectToFind(s) {
    const open = this.intelTargets(s).projects;
    for (const c of this.hand[s]) {
      const p = c !== FRICTION && STRIKE[c.name]; if (!p || !open.includes(p)) continue;
      this.found[s][p] = true; const ready = this.cardOk(s, c) && this.canPayCard(s, c, this.effectiveCost(s, c)); this.found[s][p] = false;
      if (ready) return { p, card: c };
    }
    return null;
  }
  // The computer names the region its biggest ready operation would strike first (intel_bot).
  botIntelTarget(s) {
    const o = OTHER[s];
    const ops = [...this.hand[s], ...this.row[s]].filter((c) => c !== FRICTION && (c.kind === "bigop" || c.kind === "warplan") && this.cardOk(s, c) && this.canPayCard(s, c, this.effectiveCost(s, c)));
    for (const c of sortBy(ops, (c) => -this.opValue(s, c))) {
      const e = c.eff.find((x) => x[0] === "ops"); if (!e) continue;
      const opts = this.attackOptions(s, e[3], e[4], e[5] || {}), [best] = opts.length ? this.bestAttack(s, opts, e[2]) : [null];
      const t = best && best[1];
      if (t && this.reg[t].ctrl === o && !this.reg[t].plantSeen && !(this.reg[t].hold && !this.reg[t].plant)) return t;
    }
    return null;
  }

  // COMPUTER PLAYER: how many units to send from src against t (keeping a guard behind).
  // R.bot_commit (a TEST switch, off in the game): how boldly the computer commits. Found 22 Dec 2026 from Adam's game
  // 47770: the computer keeps a large guard at home, so it attacks with too little.
  //   "keep1"  never keeps more than 1 unit behind (no special guard for the four capitals)
  //   "keep0"  keeps nothing behind
  //   "best"   keeps nothing behind and sends the smallest force with the best chance to capture (bestCommit)
  //   "best1"  as "best", but 1 unit stays where the old rule kept any
  // R.bot_commit_side ("A" or "L") limits the switch to one side.
  commitFor(s, src, t, bonus = 0, forceMode = undefined) {       // forceMode: null = the cautious rule whatever the switch says (used by the tips)
    const u = this.reg[src].u[s], total = u[0] + u[1], o = OTHER[s];
    const mode = forceMode !== undefined ? forceMode : this.R.bot_commit && (!this.R.bot_commit_side || this.R.bot_commit_side === s) ? this.R.bot_commit : null;
    const exposed = ADJ[src].some((n) => this.reg[n].ctrl === o && this.units(n, o) > 0 && n !== t);
    let keep = (exposed || HOME[s].includes(src)) && total > 1 ? 1 : 0;
    if (mode === "keep0" || mode === "best") keep = 0;
    // R.leave_one (test): an attack may not empty the region it comes from: one unit must stay behind.
    // "home" = only in a side's own home regions; true = everywhere.
    if (this.R.leave_one && (this.R.leave_one !== "home" || HOME[s].includes(src))) keep = Math.max(keep, 1);
    if (keep >= total) return [0, 0];
    if (mode === "best" || mode === "best1") {
      let h = Math.min(u[1], total - keep), l = Math.min(u[0], total - keep - h);
      if (l + h < 1) return [l, h];
      return this.bestCommit(s, src, t, bonus, [l, h]).commit;
    }
    if (!mode && ["W1", "E9", "G1", "M2"].includes(src)) {
      const danger = sum(ADJ[src].map((n) => this.units(n, o) + (this.reg[n].ctrl === N && n !== t ? this.reg[n].gar : 0)));
      keep = Math.max(keep, Math.min(total - 1, Math.max(2, danger)));
    }
    const fr = FRONTAGE[this.reg[t].terr] ?? 3;
    let h = Math.min(u[1], total - keep), l = Math.min(u[0], total - keep - h);
    const cap = fr + 2; // frontage plus 2 in reserve
    while (l + h > cap && l > 0) l--;
    while (l + h > cap && h > 0) h--;
    return [l, h];
  }

  // COMPUTER PLAYER: how good is this attack? Returns [score, units to commit].
  evalAttack(s, src, t, bonus, isAction = false) {
    const d = this.reg[t], fr = FRONTAGE[d.terr] ?? 3, o = OTHER[s];
    const [dl, dh] = d.ctrl === N ? [d.gar, 0] : d.u[o];
    let commit = isAction ? [...d.u[s]] : this.commitFor(s, src, t, bonus);
    // bot_better_force (a TEST switch; Adam, 25 Dec 2026 "1"): the rule that makes the tips beat the computer. When a different
    // force has a clearly better chance to capture (more than 1 point, from the exact odds), the computer sends that force
    // instead of the one its commit rule gives. true = both sides, "A" or "L" = that side only.
    // bot_better_force_guard: false also lets it attack where its commit rule keeps every unit at home (as the tips do).
    const bf = this.R.bot_better_force;
    if (!isAction && bf && (bf === true || bf === s) && (commit[0] + commit[1] > 0 || this.R.bot_better_force_guard === false)) {
      const bc = this.bestCommit(s, src, t, bonus, [...this.reg[src].u[s]]);
      if (bc && (commit[0] + commit[1] < 1 || bc.o.cap > this.battleOdds(s, src, t, commit, bonus, false).cap + 0.01)) commit = bc.commit;
    }
    if (commit[0] + commit[1] === 0) return [-99, commit];
    let ea = this.expRoll(s, commit[0], commit[1], fr);
    if (d.ctrl !== N) {
      ea += this.mods(s, t, bonus);
      const F = this.R.air_die;
      if (F) ea += (sum(F) / F.length) * ((this.holds(s, THEATRE_AIR[t], 1) ? 1 : 0) - (this.holds(o, THEATRE_AIR[t], 1) ? 1 : 0));
    } else ea += bonus;
    const ed = this.expRoll(o, dl, dh, fr);
    let v = ea - ed;
    if (dl + dh === 0) v = 3;
    let val = 0.0;
    if (this.objectives.has(t)) val += 0.6;
    if (t in INCOME) val += 0.3;
    if (CAPITALS3.includes(t)) val += 2;
    if (this.R.desert_pull && (t === "M11" || t === "M10")) val += this.R.desert_pull;   // (TEST) the computer cares more about Egypt and Libya
    if (commit[0] + commit[1] < 2 && dl + dh > 0) val -= 0.5;
    return [v + val, commit];
  }

  bestAttack(s, opts, b) {
    let best = null, bv = -99;
    for (const [src, t, act] of opts) {
      const [v, commit] = this.evalAttack(s, src, t, b, act);
      if (v > bv) { best = [src, t, act, commit]; bv = v; }
    }
    return [best, bv];
  }

  // Fight up to n battles for an operation card.
  doOps(s, n, bonus, targets, neutrals, extra, label) {
    const f = this.flags, R = this.R;
    let first = true;
    this._opLabel = label;             // (which card's operation is under way: see lightOnly)
    this._fought = 0;                  // (battles fought in this operation: see unlocksAfter, answer_needs_battle)
    this._reacted = false;             // (between_react: has the other side played its reaction card in this operation?)
    // deception (TEST): the card works on the NEXT Allied operation of the season it was played in, and is then used up
    // (deception_span: 1 = it waits for an operation into the next season as well)
    this._deceive = !!(R.deception && s === L && f.deception !== undefined && f.deception >= this.t - (R.deception_span || 0));
    if (this._deceive) { f.deception = undefined; this.decStats.ops++; }
    // (rules version 39, deception_laid) the deception card lies face down: the first one still unused fools this operation
    this._decPlant = R.deception_laid && s === L ? this._plants.find((p) => p.decep && !p.sprung) || null : null;
    if (R.deception_laid) { this._deceive = !!this._decPlant; if (this._deceive) this.decStats.ops++; }
    for (let i = 0; i < n; i++) {
      let b = first || (label === "Barbarossa" && R.barb_each) ? bonus : 0;   // from v45 Barbarossa keeps its +1 in every battle
      if (label === "Fall Gelb" && R.gelb_all_bonus && this.t >= (R.manstein_from ?? 0)) b = bonus; // Manstein plan
      if (first && s === A && f.blitz_season === this.t) b += 1;                                      // Blitzkrieg
      if (label === "Barbarossa" && R.winterwar_full && this.usedOnce.has("winterwar")) b += 1;       // Winter War: "Hitler underrates the Red Army"
      // compass_italian (TEST): "+1 against Italian units" = every Compass battle is +1 while the Afrika Korps has not come
      // (the game has no Italian units as such: before the Afrika Korps the units in Libya are taken to be Italian)
      if (label === "Compass" && R.compass_italian && !first && !f.afrika) b += 1;
      // PRINTED BUT NOT APPLIED, as TEST switches (all off; Adam, 24 Dec 2026: "testing each being applied in turn"):
      // marita_delay: "If Barbarossa is played in the same year [as Marita], its first-season bonus drops by 1". A year runs
      // from its winter (season 2, 6 ...) to its autumn.
      if (label === "Barbarossa" && R.marita_delay && f.marita_t !== undefined && Math.floor((f.marita_t + 2) / 4) === Math.floor((this.t + 2) / 4)) { b -= 1; this.printStats.marita++; }
      if (first && s === A && f.stuka_season === this.t) b += 1;                                      // (TEST card "Stuka") close air support: adds to Blitzkrieg
      if (first && this._prep) b += 1;                                                               // prepared offensive
      if (first && R.headlines) b += hlOpFirst(this, s, label);                                      // headlines expansion
      if (label === "Fall Weiss" && !first && R.danzig_b2 && f.danzig) { b += 1; f.corr_applied = true; } // Corridor attack
      // (deception_all: the +1 in EVERY battle of the fooled operation; deception_plus: the size of the bonus, 1 unless given)
      if (R.deception) { if ((first || R.deception_all) && this._deceive && R.deception === "both") b += R.deception_plus || 1; }              // (TEST) "both": the +1 as well, in that operation's first battle
      else if (first && f.deception !== undefined && f.deception >= this.t - 1 && s === L) b += 1;    // deception cards
      if (label === "Fall Gelb" && f.mechelen && !R.mechelen_v2) b = Math.max(0, b - 1);              // captured plans
      if (label === "Fall Gelb" && f.mechelen && R.mechelen_v2) {                                      // (test) the historical version
        if (f.manstein_early) b = Math.max(b, bonus + (first && s === A && f.blitz_season === this.t ? 1 : 0));   // the Manstein plan, early
        else if (first && this.t <= f.mechelen_t + 1) { b = Math.max(0, b - 1); this.mechStats.bitten++; }       // the captured plan costs the first battle its +1
      }
      // (TEST: a reaction card between battles; between_react_first = also before the first battle, when the operation is announced)
      if (R.between_react && ((i > 0 && this._fought > 0) || (i === 0 && R.between_react_first))) this.betweenBattles(s, label, targets, neutrals, extra, b);
      let best, bv;
      if (this.isH(s)) {            // THE HUMAN chooses where to attack and with what, or stops the operation
        best = this.humanBattle(s, label, i, n, b, targets, neutrals, extra);
        if (!best) break;
      } else {                           // THE COMPUTER picks the best attack, and stops if none is good enough
      let opts = this.attackOptions(s, targets, neutrals, extra);
      [best, bv] = this.bestAttack(s, opts, b);
      let thresh = this.reg[best ? best[1] : "W1"].ctrl === N ? -1.5 : -0.3;
      if (best && label === "Local Offensive") thresh = 0.6;
      // Phoney War: in Era 1 the Western Allies can't use Local Offensive against German home regions.
      if (best && label === "Local Offensive" && s === L && R.phoney_war && this.era() === 1 && HOME.A.includes(best[1]) && best[0] !== best[1]) {
        opts = opts.filter((o) => !HOME.A.includes(o[1]) || o[0] === o[1]);
        [best, bv] = this.bestAttack(s, opts, b);
      }
      if (best && s === L && HOME.A.includes(best[1]) && this.era() === 1) thresh = Math.max(thresh, 1.5);
      // parallel_must_attack (rules version 13; Adam, 24 Dec 2026: "I'll go with your recommendation of both"): "Italy must attack" is taken at its word: when the Parallel war rule
      // forces the card, the first battle is fought if any attack is possible at all, however poor the odds.
      if (best && first && this._forced && R.parallel_must_attack) thresh = -99;
      if (!best || bv < thresh) break;
      }
      const [src, t, act, commit] = best;
      if (s === A && f.halt === this.t && (t === "W2" || t === "W3")) b -= 1; // Halt order
      const d = this.reg[t];
      if (d.ctrl === N) { // invading a neutral: it joins the other side, then the battle is fought
        const ctry = REGION_COUNTRY[t];
        this.join(ctry, OTHER[s], `invaded by the ${SIDE[s]}`);
        this.neutralViolation(s, ctry);
      }
      const res = act ? this.battle(s, t, t, [...d.u[s]], b, null, label) : this.battle(s, src, t, commit, b, null, label);
      this.afterBattle(s, src, t, res, label);
      this._fought++;
      this.doBreakthrough();
      first = false;
    }
    this._opLabel = null; this._deceive = false; this._decPlant = null;
  }

  // Breakthrough: a capture with 2+ stars allows one free follow-up attack.
  doBreakthrough() {
    const pb = this._pendingBt; this._pendingBt = null;
    if (!pb) return;
    const [s, src] = pb, o = OTHER[s];
    if (this.isH(s)) { this.humanBreakthrough(s, src); return; }
    let best = null, bv = -0.3;
    for (const t of ADJ[src]) {
      if (this.reg[t].ctrl !== o || this.disputed(t)) continue;
      const [v, commit] = this.evalAttack(s, src, t, 0, false);
      if (v > bv) { best = [t, commit]; bv = v; }
    }
    if (best) {
      this._inBt = true;
      try { this.battle(s, src, best[0], best[1], 0, null, "Breakthrough"); } finally { this._inBt = false; }
    }
  }

  // ============================================================ standard actions (as the computer plays them)
  actionAttack(s) {
    let best = null, bv = 0.4;
    for (const t of Object.keys(this.reg)) {
      if (!this.disputed(t)) continue;
      const d = this.reg[t], o = OTHER[s], fr = FRONTAGE[d.terr] ?? 3;
      const v = this.expRoll(s, d.u[s][0], d.u[s][1], fr) - this.expRoll(o, d.u[o][0], d.u[o][1], fr) + this.mods(s, t, 0) + (this.objectives.has(t) ? 0.5 : 0);
      if (v > bv) { best = t; bv = v; }
    }
    if (!best) return false;
    if (!this.pay(s, [1, 0, 0])) return false;
    const d = this.reg[best];
    if (d.ctrl === s) { // the controller attacks to clear intruders
      d.ctrl = OTHER[s];
      this.battle(s, best, best, [...d.u[s]], 0, null, "Counter-attack");
      d.ctrl = s;
    } else {
      this.battle(s, best, best, [...d.u[s]], 0, null, "Attack action");
      this.doBreakthrough();
    }
    return true;
  }

  actionBuild(s) {
    const sup = this.suppliedSet(s);
    const cands = [...INDUSTRY, "M2"].filter((r) => this.reg[r].ctrl === s && sup.has(r) && !this.disputed(r));
    const westC = s === L ? cands.filter((r) => NATION[r] !== "SU") : cands; // the USSR builds separately (sovietBuild)
    if (!cands.length) return false;
    const r = westC.length ? this.mostThreatened(s, westC) : null;
    if (r === null) return false;
    if (this.res[s][1] < 2) return false;
    const what = this.buildIn(s, r, s, this.R.build_units[s]);
    this.say(`  ${SIDE[s]} build ${what} in ${this.reg[r].name}`);
    return true;
  }

  // Build up to n units in region r, paid in materials from the given pool (light 1, heavy 2).
  buildIn(s, r, pool, n) {
    n = Math.max(0, Math.min(n, this.room(r, s)));
    const fr = FRONTAGE[this.reg[r].terr] ?? 3;
    const [rl, rh] = this.cubeRoom(s);
    let l = 0, h = 0, budget = this.res[pool][1];
    if (n <= 0) return "0L 0H";
    if (n <= 2) {
      if (n === 2 && this.units(r, s) + 2 <= fr && budget >= 2 && rl >= 2) l = 2;
      else if (budget >= 2 && rh >= 1) h = 1;
    } else {
      while (l + h < n && budget >= 1) {
        if (budget >= 2 && h < rh && (this.units(r, s) + l + h >= fr || l >= rl)) { h++; budget -= 2; }
        else if (l < rl) { l++; budget -= 1; }
        else break;
      }
    }
    this.res[pool][1] -= l + 2 * h;
    this.reg[r].u[s][0] += l; this.reg[r].u[s][1] += h;
    return `${l}L ${h}H`;
  }

  // The USSR's own Build each season (from the Soviet pool until it is at war).
  // ITALY AS ITS OWN POWER, STEP 1 (R.italy_pool, a TEST switch; Adam, 23 Dec 2026: "5 medium test"): an Italian
  // resource pool, this.res.I, like the Soviet pool this.res.S.
  //   IN:  the Northern Italy region card, and the Italian cards when they are played for their resources.
  //        start = what Italy begins with (default 1 oil, 2 materials, 1 cash), taken out of the Axis start unless carve is false.
  //   OUT: the cost of the Italian cards' events, and one build a season in Italy (2 materials), like the Soviet build.
  //        topup (default true): Germany's pool pays whatever Italy cannot (German oil for Italian operations);
  //        with topup false Italy must pay for its own cards alone.
  //   Germany can never spend Italy's pool. The pool is lost when neither half of Italy is Axis-held.
  italyOn() { return !!this.R.italy_pool && (this.reg.M1.ctrl === A || this.reg.M2.ctrl === A); }
  italian(s, c) { return s === A && this.italyOn() && ITALIAN.has(c.name); }
  incomePool(s, c) {
    if (c.kind === "region" && s === L && !this.flags.ussr_war && this.sovietZone(c.name.slice(7))) return "S";   // before the USSR is at war
    if (s === A && this.italyOn() && (ITALIAN.has(c.name) || (c.kind === "region" && NATION[c.name.slice(7)] === "IT"))) { for (let i = 0; i < 3; i++) this.itStats.in[i] += c.sym[i]; return "I"; }
    return s;
  }
  canPayCard(s, c, cost, reserve = [0, 0, 0]) {
    if (!this.italian(s, c)) return this.canPay(s, cost, reserve);
    const top = this.R.italy_pool.topup !== false;
    return [0, 1, 2].every((i) => this.res.I[i] + (top ? Math.max(0, this.res.A[i] - reserve[i]) : 0) >= cost[i]);
  }
  payCard(s, c, cost) {
    if (!this.italian(s, c)) return this.pay(s, cost);
    if (!this.canPayCard(s, c, cost)) return false;
    for (let i = 0; i < 3; i++) { const own = Math.min(this.res.I[i], cost[i]); this.res.I[i] -= own; this.res.A[i] -= cost[i] - own; this.itStats.out[i] += own; this.itStats.top[i] += cost[i] - own; }
    this.itStats.events++;
    return true;
  }
  italianBuild() {
    if (!this.italyOn() || this.res.I[1] < 2 || this.R.italy_pool.build === false) return;   // build: false = no automatic Italian build
    const sup = this.suppliedSet(A), cands = ["M1", "M2"].filter((r) => this.reg[r].ctrl === A && sup.has(r) && !this.disputed(r) && this.room(r, A) > 0);
    if (!cands.length) return;
    const r = this.mostThreatened(A, cands), before = this.res.I[1];
    const what = this.buildIn(A, r, "I", 1);
    if (before === this.res.I[1]) return;                          // nothing could be built (no counters left)
    this.itStats.out[1] += before - this.res.I[1]; this.itStats.builds++;
    this.say(`  Italian build ${what} in ${this.reg[r].name}`);
  }

  sovietBuild() {
    const sup = this.suppliedSet(L);
    const cands = ["E6", "E9", "E11", "E13", "E8"].filter((r) => this.reg[r].ctrl === L && sup.has(r) && !this.disputed(r));
    const pool = this.flags.ussr_war ? L : "S";
    if (!cands.length || this.res[pool][1] < 2) return;
    const r = this.mostThreatened(L, cands);
    const what = this.buildIn(L, r, pool, this.R.soviet_build_units ?? 2);
    this.say(`  Soviet build ${what} in ${this.reg[r].name}`);
  }

  actionUpgrade(s) {
    if (this.res[s][1] < 2) return false;
    const sup = this.suppliedSet(s);
    const cands = this.frontRegions(s).filter((r) => sup.has(r) && this.reg[r].u[s][0] > 0);
    if (!cands.length) return false;
    const r = maxBy(cands, (r) => this.threat(r, s));
    const u = this.reg[r].u[s];
    const n = Math.min(2, u[0], this.res[s][1], Math.max(0, this.cubeRoom(s)[1]));
    if (n <= 0) return false;
    u[0] -= n; u[1] += n; this.res[s][1] -= n;
    this.say(`  ${SIDE[s]} upgrade ${n} in ${this.reg[r].name}`);
    return true;
  }

  // MOVE VARIANTS (test switches, 22 Dec 2026; Adam's ideas). opt.free: costs no oil; opt.range: how many regions
  // away (1 = adjacent only); opt.max: at most that many units; opt.dry: only say whether a worthwhile move exists.
  //   move_phase: { when: "start" | "end", n: 1 | 2 | "power", range, max } - a move step each season in which each side
  //     may make n free moves (no weeks, no oil); the Move action stays as it is. COMPUTER ONLY so far.
  //   move_cost: { weeks, oil } - a cheaper Move action.
  //   the "redeploy" special effect: a card that makes one free move ("Rail movement": 3 units, adjacent only).
  // The browser game uses move_phase { when: "start", n: 1, range: 1, max: 3 } (Adam, 22 Dec 2026): after the market
  // step each side may move up to 3 units from one of its regions to an ADJACENT one, free. move_phase_from = the first
  // season it applies (for games saved before it). A person is asked a "redeploy" question:
  //   { kind: "redeploy", options: [{ from, to: [{ r, room }] }], max, left }  ->  { from, to, l, h } or null (no move).
  moveOn() { return !!this.R.move_phase && this.t >= (this.R.move_phase_from ?? 0); }
  movePhase() {
    const m = this.R.move_phase;
    for (const s of this.season.first === A ? [A, L] : [L, A]) {
      // (test switches: n_axis and range_axis give the Axis a different number of free moves or reach)
      const n0 = s === A && m.n_axis ? m.n_axis : m.n, n = n0 === "power" ? this.powers(s) : n0;
      const range = s === A && m.range_axis ? m.range_axis : m.range;
      if (!this.isH(s)) {
        this.seen++;                                     // (the computer acts: see this.seen)
        // (for the screen: the computer's free moves are written down like one of its actions, see stepAction)
        const tr = this.turnLog && this.log.length >= (this.battleFrom || 0) ? { side: s, from: this.log.length, before: this.snap() } : null;
        for (let i = 0; i < n; i++) { if (!this.actionMove(s, { free: true, range, max: m.max })) break; if (this.moveCount) this.moveCount[s].free++; }
        if (tr && this.log.length > tr.from) { tr.to = this.log.length; tr.weeks = 0; tr.after = this.snap(); this.turnLog.push(tr); }
        continue;
      }
      // (FOR THE SCREEN ONLY, two-player game: a person's free moves are written down like one action, so the OTHER player's
      // screen can show them; while they are being chosen the "action under way" marks are set, see stepAction)
      const trH = this.human === "B" && this.turnLog && this.log.length >= (this.battleFrom || 0) ? { side: s, from: this.log.length, before: this.snap() } : null;
      const doneH = () => { this.turnOpen = null; if (trH && this.log.length > trH.from) { trH.to = this.log.length; trH.weeks = 0; trH.after = this.snap(); this.turnLog.push(trH); } };
      if (this.human === "B") { this.turnOpen = this.log.length; this.turnSide = s; }
      for (let i = 0; i < n; i++) {
        const options = this.moveSources(s).map((a) => ({ from: a, to: this.moveTargets(s, a, range) })).filter((x) => x.to.length);
        if (!options.length) break;
        const max = m.max ?? 99;
        const p = this.ask({ kind: "redeploy", side: s, options, max, left: n - i });
        if (p === null || p === undefined) break;
        const no = (why) => { throw new Error("That choice is not possible: " + why); };
        const o = options.find((x) => x.from === p.from) || no("nothing to move from there");
        const to = o.to.find((x) => x.r === p.to) || no("can't move there");
        const l = p.l | 0, h = p.h | 0, ua = this.reg[p.from].u[s], ub = this.reg[p.to].u[s];
        if (l < 0 || h < 0 || l + h < 1 || l > ua[0] || h > ua[1] || l + h > to.room || l + h > max) no("too many units");
        ua[0] -= l; ua[1] -= h; ub[0] += l; ub[1] += h;
        this.say(`  ${SIDE[s]} move ${l + h} ${this.reg[p.from].name} -> ${this.reg[p.to].name} (free)`);
      }
      doneH();
    }
  }
  actionMove(s, opt = {}) {
    const oil = opt.free ? 0 : (this.R.move_cost || {}).oil ?? 1;
    if (this.res[s][0] < oil) return false;
    const o = OTHER[s], prewarSoviet = s === L && !this.flags.ussr_war, hl = !!this.R.headlines;
    let best = null, bv = 0.9;
    const mine = this.controlled(s);
    const need = {};
    for (const r of mine) need[r] = this.threat(r, s) * (s === A ? 1.0 : 1.1) - this.units(r, s);
    const mineW = prewarSoviet ? mine.filter((r) => NATION[r] !== "SU") : mine;
    for (const a of mineW) {
      let spare = this.units(a, s) - Math.max(["W1", "E9", "G1", "M2"].includes(a) ? 1 : 0, this.threat(a, s));
      if (HOME[s].includes(a) && ADJ[a].some((n) => this.units(n, o) > 0)) spare = Math.min(spare, this.units(a, s) - 2);
      if (this.disputed(a) || spare < 1) continue;
      for (const b of mine) {
        if (b === a || need[b] <= 0) continue;
        if (hl && (hlMoveBlocked(this, s, b) || (!opt.free && this.res[s][0] < oil + hlMoveOil(this, s, b)))) continue;   // headlines expansion
        if (prewarSoviet && (NATION[a] === "SU") !== (NATION[b] === "SU")) continue;
        const v = Math.min(spare, need[b] + 0.5) + (this.objectives.has(b) ? 0.5 : 0);
        if (v > bv && this.pathExists(s, a, b, opt.range ?? undefined)) { best = [a, b, Math.trunc(spare)]; bv = v; }
      }
    }
    if (!best) return false;
    const [a, b] = best;
    const ua = this.reg[a].u[s], ub = this.reg[b].u[s];
    let n = Math.max(1, Math.min(best[2], ua[0] + ua[1]));
    n = Math.min(n, this.room(b, s), opt.max ?? 99);
    if (n <= 0) return false;
    if (opt.dry) { const hv = Math.min(ua[1], n); return { from: a, to: b, l: n - hv, h: hv }; }
    const h = Math.min(ua[1], n), l = n - h;
    ua[1] -= h; ua[0] -= l; ub[1] += h; ub[0] += l;
    this.res[s][0] -= oil + (hl && !opt.free ? hlMoveOil(this, s, b) : 0);
    this.say(`  ${SIDE[s]} move ${n} ${this.reg[a].name} -> ${this.reg[b].name}${opt.free ? " (free)" : ""}`);
    return true;
  }

  // ADVANCE VARIANT (test only, R.advance; off in the rules): for the cost of a Move (1 oil, the Move action),
  // units step into an ADJACENT EMPTY region held by an enemy you are at war with. Never a neutral; no battle.
  //   R.advance = "adjacent"       from any region you hold
  //   R.advance = "after_capture"  only from a region you captured this season (exploiting a win)
  advanceOptions(s) {
    const o = OTHER[s], R = this.R, out = [];
    for (const a of this.controlled(s)) {
      if (this.disputed(a) || this.units(a, s) < 1 || this.sovietLocked(s, a)) continue;
      if (R.advance === "after_capture" && !(this.capturedNow[s] && this.capturedNow[s].has(a))) continue;
      for (const t of ADJ[a]) {
        const d = this.reg[t];
        if (d.ctrl !== o || this.units(t, o) > 0 || this.units(t, s) > 0 || !this.atWar(s, a, t)) continue;
        out.push([a, t]);
      }
    }
    return out;
  }
  actionAdvance(s) {
    let best = null, bv = 0.4;
    for (const [a, t] of this.advanceOptions(s)) {
      const spare = this.units(a, s) - Math.max(["W1", "E9", "G1", "M2"].includes(a) ? 1 : 0, this.threat(a, s));
      if (spare < 1) continue;
      let v = 0.5 + (t in INCOME ? 1 : 0) + (this.objectives.has(t) ? 1 : 0) + (CAPITALS3.includes(t) ? 2 : 0) - 0.3 * this.threat(t, s);
      if (v > bv) { best = [a, t, Math.min(2, Math.trunc(spare))]; bv = v; }
    }
    if (!best) return false;
    const [a, t, n] = best, ua = this.reg[a].u[s], ut = this.reg[t].u[s];
    const l = Math.min(ua[0], n), h = Math.min(ua[1], n - l);
    ua[0] -= l; ua[1] -= h; ut[0] += l; ut[1] += h;
    this.res[s][0] -= 1;
    this.reg[t].ctrl = s;
    this.say(`  ${SIDE[s]} advance ${l + h} ${this.reg[a].name} -> ${this.reg[t].name} (empty, taken without a battle)`);
    this.stats.advances = (this.stats.advances || 0) + 1;
    this.onCapture(s, t);
    return true;
  }

  actionInvest(s, reserve) {
    let pri = [];
    const tr = this.track, f = this.flags;
    if (s === L) {
      if (f.west_war && tr.wair < 2) pri.push("wair");
      if (tr.atl < 2) pri.push("atl");
      if (f.ussr_war && tr.eair < 1) pri.push("eair");
      if ((f.us_war || (this.R.invest_ch && f.west_war) || this.sealionWindow()) && tr.ch < 2) pri.push("ch");
      if (tr.wair >= 2 && f.west_war) pri.push("bomb");
      if (f.italy_war && tr.mair < 2) pri.push("mair");
      if (this.investMed() && tr.med < 1) pri.push("med");                      // keep the crossings open
    } else {
      // invest_med / invest_ch (test switches, 22 Dec 2026): the Mediterranean naval track can be invested in by both
      // sides once Italy is at war; the Channel by the Allies from the start of the war and by the Axis once France has fallen.
      // The browser game has invest_med on (Adam, 22 Dec 2026). invest_med_bot: "supply" = the computer Axis only
      // invest there to get their supply back (the track at Allied 2 or 3 while they have units in Africa);
      // "sea" = that, and to reach Allied... even, so that Italy can ship units (while it holds Libya).
      // invest_med_from = the first season it applies (for games saved before it).
      if (this.investMed()) {
        const mode = this.R.invest_med_bot, africa = ["M10", "M11", "M12"].some((r) => this.units(r, A) > 0);
        if (!mode ? tr.med > -1 : africa && (tr.med >= 2 || (mode === "sea" && tr.med >= 1))) pri.push("med");
      }
      if (this.R.invest_ch && f.france_fallen && tr.ch > 0) pri.push("ch");
      if (this.sealionPlan()) { if (tr.ch > -2) pri.push("ch"); if (tr.wair > -(this.R.seelowe_air ?? 3) && !pri.includes("wair")) pri.push("wair"); }
      if (f.west_war && tr.atl > -2) pri.push("atl");
      if (f.ussr_war && tr.eair > -1) pri.push("eair");
      if (f.italy_war && tr.mair > -1) pri.push("mair");
      if (tr.wair > -1 && f.west_war) pri.push("wair");
    }
    // bot_ignore_tracks (TEST, 26 Dec 2026, Seelöwe): { L: ["wair", "ch"] } = a careless computer that never puts effort into those tracks
    if (this.R.bot_ignore_tracks && this.R.bot_ignore_tracks[s]) pri = pri.filter((k) => !this.R.bot_ignore_tracks[s].includes(k));
    if (!pri.length) return false;
    if (this.R.smart_invest) {
      const targets = { wair: 2, atl: 1, eair: 1, ch: 2, mair: 1, bomb: 99, med: 1 };
      const deficit = (k) => (k === "bomb" ? 0.5 : (s === A && k === "ch" ? 0 : s === A && k === "med" && this.R.invest_med_bot ? 0 : targets[k] ?? 1) - this.track[k] * this.trackDir(s));
      pri = sortBy(pri, (k) => -deficit(k));
    }
    if (s === A && this.sealionPlan()) { const want = ["ch", "wair"].filter((k) => pri.includes(k) && (k === "ch" ? tr.ch > -2 : tr.wair > -(this.R.seelowe_air ?? 3))); pri = [...want, ...pri.filter((k) => !want.includes(k))]; }
    const spare = [0, 1, 2].map((i) => Math.max(0, this.res[s][i] - reserve[i]));
    if (sum(spare) < 2 + 2) return false;
    let need = 2; // a track step costs 2 of any resources
    for (const i of sortBy([0, 1, 2], (i) => -spare[i])) {
      const x = Math.min(need, spare[i]);
      this.res[s][i] -= x; need -= x;
      if (!need) break;
    }
    const k = pri[0];
    this.moveTrack(k, s, 1);
    this.say(`  ${SIDE[s]} invest: ${k} -> ${this.track[k]}`);
    return true;
  }

  // ============================================================ the computer player's turn
  cardOk(s, c) {
    if (c !== FRICTION && c.name === "Fall Gelb" && this.flags.gelb_block !== undefined && this.t <= this.flags.gelb_block) return false;   // (mechelen_v2) put off a season
    if (c !== FRICTION && this.R.secret_projects && STRIKE[c.name] && !this.found[s][STRIKE[c.name]]) return false;   // the project has not been found
    if (c !== FRICTION && this.R.polish_guess && POLISH[c.name]) return false;                                        // a Polish card is never played as an event: it is laid at set-up
    return c !== FRICTION && c.pre(this, s) && !(this.R.tech_tree && this.R.tech_tree.mode === "strict" && this.techNeeds(c));
  }
  // TECH TREE (R.tech_tree = { mode, chains }; see techtree.js). techNeeds = the earlier card this one still waits
  // for (its name), or null. "Played" means played as an event at any time in the game, by anyone holding it.
  techNeeds(c) {
    const T = this.R.tech_tree; if (!T || c === FRICTION) return null;
    const p = T.chains[c.name];
    return p && !this.stats.played[p] ? p : null;
  }

  // Has a card's "play by" date passed? Such cards are removed when they would be drawn or scouted,
  // and cleared from the decks and discard piles at set points (see clearExpired).
  expired(c) { return c !== FRICTION && !!this.R.lifespans && c.expiry != null && this.t > c.expiry; }
  // reserve_clear (test switch, 21 Dec 2026). A card leaves the Strategic Reserve only by being played as an
  // event, so one whose event can never happen again blocks the slot for the rest of the game (Fall Rot after
  // France has fallen: Adam's question). With the switch on, such a card is put away, out of the game:
  //   "france"  - a Reserve card that needs France still standing, once France has fallen (the browser game)
  //   "dates"   - a Reserve card past its play-by date
  //   "dead"    - both of those
  //   "rot_all" - both, and Fall Rot leaves the game wherever it is when France falls
  // reserve_clear_from = the first season (0 to 23) in which the rule applies: a game saved before the rule
  // existed is replayed from its choices, so for that game the rule must only start after the point it had reached.
  // eventOver(c): can this card's event never be played again? (it does not depend on the switch: the screen uses it)
  // overReason(c) says why ("" = the event could still be played).
  overReason(c) {
    if (!c || c === FRICTION) return "";
    if (NEEDS_FRANCE.has(c.name)) return this.flags.france_fallen ? "France has fallen" : "";
    return OVER_IF[c.name] ? OVER_IF[c.name](this) : "";
  }
  eventOver(c) { return this.overReason(c) !== ""; }
  // over_all (21 Dec 2026): the rules for finished cards cover every card in OVER_IF, not only those that need France;
  // the computer stops buying them. over_all_from = the first season it applies (for games saved before it).
  // over_market: finished cards in a market are put away at the start of a season and replaced.
  overAll() { return !!this.R.over_all && this.t >= (this.R.over_all_from ?? 0); }
  finished(c) { return this.eventOver(c) && (NEEDS_FRANCE.has(c.name) || this.overAll()); }
  // will this card leave the game when it is played for its resources?
  leavesGame(c) { return !!this.R.over_removed && this.t >= (this.R.over_removed_from ?? 0) && this.finished(c); }
  // SUCCESSOR CARDS (Adam, 22 Dec 2026). R.successors = { "finished card": "its successor" }. When a card whose
  // event is over shows face up, it leaves the game and its successor takes its place:
  //   - at the start of a season, in a market, a hand or the Strategic Reserve (from the Reserve the successor
  //     goes to the discard pile);
  //   - when it is drawn, or dealt from the market pile into the market;
  //   - when it is played for its resources (the successor goes to the discard pile).
  // Successor cards are extra cards with where: "successor". successors_from = the first season this applies.
  // swappedNow = this season's swaps for the screen, [old card, new card, where] (no effect on play).
  successorOf(c) {
    const name = c && c !== FRICTION && (this.R.successors || {})[c.name];
    if (!name || this.t < (this.R.successors_from ?? 0) || !this.finished(c)) return null;
    return this.allCards.find((x) => x.name === name && x.side === c.side && x.where === "successor" && !this.got.has(x.id)) || null;
  }
  swapIn(s, c, where) {
    const nx = this.successorOf(c);
    if (!nx) return null;
    this.got.add(nx.id); this.removed.push(c);
    this.say(`${SIDE[s]}: ${nx.name} replaces ${c.name} (${this.overReason(c).replace(/^./, (x) => x.toLowerCase())})`);
    if (this.swappedNow) this.swappedNow[s].push([c, nx, where]);
    return nx;
  }
  swapFinished() {
    if (!this.R.successors) return;
    for (const s of [A, L]) {
      for (const [pile, where] of [[this.market[s], "market"], [this.hand[s], "hand"]]) {
        for (let i = 0; i < pile.length; i++) { const nx = this.swapIn(s, pile[i], where); if (nx) pile[i] = nx; }
      }
      const nx = this.swapIn(s, this.reserve[s], "reserve");
      if (nx) { this.reserve[s] = null; this.disc[s].push(nx); }
    }
  }
  clearMarkets() {
    if (!this.R.over_market || !this.overAll()) return;
    for (const s of [A, L]) {
      for (let guard = 0; guard < 60; guard++) {
        const c = this.market[s].find((x) => this.finished(x));
        if (!c) break;
        removeFirst(this.market[s], c); this.removed.push(c); this.refillMarket(s);
        this.say(`${c.name} leaves the ${SIDE[s]} market: it can no longer be played`);
      }
    }
  }
  // over_removed (on in the browser game; Adam, 21 Dec 2026): a card whose event is over, once played for its resources,
  // leaves the game instead of going to the discard pile. over_removed_from = the first season it applies.
  afterResources(s, c) {
    const out = this.leavesGame(c);
    const nx = out ? this.swapIn(s, c, "played") : null;       // (swapIn puts the finished card away itself)
    if (nx) this.disc[s].push(nx); else (out ? this.removed : this.disc[s]).push(c);
    return out;
  }
  deadCard(c) {
    const m = this.R.reserve_clear;
    if (!m || !c || c === FRICTION || this.t < (this.R.reserve_clear_from ?? 0)) return false;
    return (m !== "france" && this.expired(c)) || (m !== "dates" && this.finished(c));
  }
  clearReserve() {
    if (!this.R.reserve_clear) return;
    for (const s of [A, L]) {
      const c = this.reserve[s];
      if (!this.deadCard(c)) continue;
      this.reserve[s] = null; this.removed.push(c);
      this.say(`${SIDE[s]} put away ${c.name} from the Strategic Reserve: it can no longer be played`);
    }
  }
  clearExpired() {
    for (const s of [A, L]) {
      for (const pile of [this.decks[s], this.disc[s]]) {
        for (const c of pile.filter((c) => this.expired(c))) { removeFirst(pile, c); this.removed.push(c); }
      }
    }
  }

  // What a card's event costs right now: [oil, materials, cash].
  effectiveCost(s, c) {
    const over = (this.R.cost_override || {})[c.name];
    const cost = [...(over || c.cost)];
    if (c.name === "Overlord" && this.flags.tehran) cost[0] = Math.max(0, cost[0] - 1);
    if (this.R.headlines) hlCost(this, c, cost);                      // headlines expansion
    if (this.R.tech_tree && this.R.tech_tree.mode === "cost" && this.techNeeds(c)) cost[1] += this.R.tech_tree.extra ?? 1;   // tech tree: a skipped step costs materials
    // Cards-only rule: any event costing 2 or more costs 1 less (taken off its largest part).
    if (this.R.discount === "minus1" && c.kind !== "region" && !over && sum(cost) >= 2) cost[argmax3(cost)] -= 1;
    // minor_strips variant: a card that brings a neutral in costs extra while that neutral leans to the other side
    const ms = this.R.minor_strips, target = ms && JOIN_CARDS[c.name];
    if (target && !this.flags["joined_" + target] && (c.side === A ? this.align[target] > 0 : this.align[target] < 0)) {
      (ms.surcharge ?? [0, 0, 1]).forEach((v, i) => { cost[i] += v; });
    }
    return cost;
  }

  // (bot_wait_romania) a card the COMPUTER has decided not to play this game: the Romanian oil grab, when it is waiting for Romania
  botShuns(s, c) {
    // TEST (bot_west_first, Adam 25 Dec 2026, the never-played cards): the computer Axis leaves Fall Weiss alone while
    // "Strike West first" still lies on its row and can still be played, so that it opens the war in the West instead.
    if (this.R.bot_west_first && s === A && !this.isH(s) && c && c.name === "Fall Weiss" && !this.flags.west_war &&
        this.row.A.some((x) => x && x.name === "Strike West first" && !this.expired(x))) return true;
    return !!this.botWaits && !this.isH(s) && c && c.name === "Romanian oil grab";
  }
  // COMPUTER PLAYER: how much is playing this card's event worth right now? (-99 = can't or shouldn't)
  opValue(s, c) {
    if (!this.cardOk(s, c)) {
      // (secret_projects) a strike card that waits ONLY for its project to be found cannot be played yet, but it is worth buying
      // and keeping: it is valued as it will be once the project is found. (Playing it is still stopped by cardOk.)
      const p = c !== FRICTION && this.R.secret_projects ? STRIKE[c.name] : null;
      if (!p || this.found[s][p] || this._valuingFound) return -99;
      this.found[s][p] = true; this._valuingFound = true;
      try { return this.opValue(s, c); } finally { this.found[s][p] = false; this._valuingFound = false; }
    }
    if (this.botShuns(s, c)) return -99;   // bot_wait_romania: this game the computer waits
    if (!this.canPayCard(s, c, this.effectiveCost(s, c))) return -99;
    let best = 0;
    for (const e of c.eff) {
      const k = e[0];
      if (k === "ops") {
        if (c.kind === "warplan" || c.name === "Barbarossa") { best += 5; continue; }
        const opts = this.attackOptions(s, e[3], e[4], e[5] || {});
        const vals = opts.map(([a, t, act]) => this.evalAttack(s, a, t, e[2], act)[0]).sort((x, y) => y - x);
        if (!vals.length || vals[0] < -0.3) { if (!c.eff.some((x) => x[0] === "special")) return -99; }
        else best += pySum(vals.slice(0, e[1]).map((v) => Math.max(0, v) + 0.5));
      } else if (k === "place") best += 1.5 + 0.5 * (e[1] + 2 * e[2]);
      else if (k === "upg") best += 1.3 * e[1] + (e[2] && e[2] > this.quality[s] ? 1 : 0);
      else if (k === "track") {
        if (e[1] === "bomb" || e[1] === "ww") best += 1.6;
        else best += this.track[e[1]] * this.trackDir(s) < 3 ? 1.5 : 0;
      } else if (k === "op") best += s === L ? (e[1] > 0 ? 1.5 : 0) : e[1] < 0 ? 1.5 : -0.8;
      else if (k === "enemy_res" || k === "res") best += 0.5 + 0.5 * sum(e[1]);
      else if (k === "nuc") {
        const left = 5 - this.nuc[s], seasonsLeft = 23 - this.t;
        const feasible = left * 2.5 <= seasonsLeft ? 1.0 : 0.3;
        best += 0.5 + (1.0 + 0.5 * this.nuc[s]) * feasible * (this.R.nuc_appeal ?? 1.0);
      } else if (k === "nuc_enemy") best += 1.0 + 0.6 * this.nuc[OTHER[s]];
      else if (k === "sigcut") { const lead = this.track.sig * this.trackDir(s); best += lead < 0 ? 1.5 - 0.7 * lead : lead < 3 ? 1.2 : 0; }   // (signals, test)
      else if (k === "vp") best += 2.5;
      else if (k === "special") {
        const key = e[1];
        if (["pact", "romania", "hungary", "trade", "bob", "barbarossa", "eastpoland", "baltic", "countenance", "speer", "atlwall",
          "fallweiss", "strikewest", "oilgrab", "gelb", "coup_ro"].includes(key)) best += 4;
        else if (key === "dynamo") best += this.units("W2", L) > 0 && this.units("W2", A) > 0 && this.units("W2", L) <= 2 ? 3 : -99;
        else if (key === "danzig") best += this.R.danzig_val ?? 0.5;
        else if (key === "winterwar") best += 1.5;
        else if (key === "preempt") best += this.R.preempt_val ?? -99;
        else if (key === "balkancrisis") best += this.R.balkan_val ?? -99;
        else best += this.specialValue(s, key, c);
      }
    }
    if (c.kind === "warplan") best += 2;
    if (this.R.card_val && this.R.card_val[c.name]) best += this.R.card_val[c.name];   // TEST: make the computer want a card
    return best;
  }

  // COMPUTER PLAYER: value of the smaller special effects, by situation.
  specialValue(s, key, c = null) {
    const f = this.flags, tr = this.track;
    const threatened = (regs) => regs.some((r) => this.reg[r].ctrl === s && this.threat(r, s) > this.units(r, s));
    const handOps = this.hand[s].some((x) => x !== FRICTION && (x.kind === "op" || x.kind === "bigop"));
    switch (key) {
      case "hold": case "holdany": { if (this.R.plant_bot) return c && this.holdWorth(s, c) ? 2.0 : -99; if (this.R.reactions && !(c && (this.reactOpt("skip") || []).includes(c.name))) return 0.2; const m = this.mostThreatened(s, null, true); return m && threatened([m]) ? 2.0 : 0.3; }
      case "holdeast": if (this.R.plant_bot) return c && this.holdWorth(s, c) ? 2.0 : -99; return threatened(Object.keys(this.reg).filter((r) => NATION[r] === "SU")) ? 2.0 : 0.3;
      case "holdmed": if (this.R.plant_bot) return c && this.holdWorth(s, c) ? 1.8 : -99; return threatened(["M1", "M2", "M3", "M10"]) ? 1.8 : 0.3;
      case "holdwest": if (this.R.plant_bot) return c && this.holdWorth(s, c) ? 1.8 : -99; return threatened(["W2", "W3", "W4", "G2"]) ? 1.8 : 0.3;
      case "holdpoland": if (this.R.plant_bot) return c && this.holdWorth(s, c) ? 1.8 : -99; return this.R.reactions ? 0.2 : threatened(["E1", "E2"]) ? 1.8 : 0.3;
      case "holdgreece": return this.R.reactions ? 0.2 : threatened(["M8"]) ? 1.8 : 0.3;
      case "blitz": return handOps ? 2.0 : 0.5;
      case "redeploy": return this.actionMove(s, { free: true, range: 1, max: 3, dry: true }) ? 1.5 : -99;
      case "hendaye": return 1.6;
      case "transit": case "bluediv": case "clodius": case "swe_end": case "chrome_stop": case "wolfram": case "turkey_war": return this.R.ncv ?? 2.5;
      case "bribe": return this.R.strips && this.align.Spain <= 0 ? 1.2 : 0;
      case "afrika": case "genwinter": return 2.0;
      case "stuka": return handOps ? 2.0 : 0.5;                         // (TEST cards) like Blitzkrieg: worth it with an operation in hand
      case "fric_allies": return 1.5;
      case "mechelen": return !f.france_fallen ? 1.6 : 0;
      case "elser": return 1.4;
      case "deception": return handOps ? 1.8 : 0.6;
      case "partisans_e": case "partisans_y": return 1.6;
      case "oilcampaign": return 2.5;
      case "look_hand": case "look_deck": return 0;                 // (a look at a hand or deck does nothing for the computer)
      case "look_res": { const x = this.reserve[OTHER[s]]; return x && this.revealedRes[OTHER[s]] !== x.id ? 0.6 : 0; }
      case "bombe": return !this.venloBlocks(s) && this.enemyFaceDown(s).length ? 1.4 : -99;          // worth it when there is a face-down card to turn up
      case "venlo": return !this.R.intel ? -99 : this.reserve[s] && this.revealedRes[s] !== this.reserve[s].id ? 1.5 : 0.5;   // worth it to shield a card waiting in the Reserve
      case "dispersed": return this.R.dispersed_stack && this.flags.dispersed >= 2 ? 0 : tr.bomb >= 3 ? 2.0 : 0.5;   // (dispersed_stack, TEST: nothing more to gain after the second card)
      case "margarethe": case "julyplot": return 1.6;
      case "jets": return 1.0;
      case "resistance": return this.adjacentUnits("W2", L) > 0 ? 2.0 : 0.5;
      case "warsaw": return 1.5;
      case "tizard": return this.nuc.L >= 1 ? 1.6 : 0.8;
      case "lendlease": return 2.0;
      case "fin_out": case "hu_out": return 2.5;
      case "q3": return 2.0;
      case "convoy": return tr.atl <= -1 ? 1.4 : 0.4;
      case "spitfire": case "fourpower": return 1.6;
      case "weser": case "marita": case "western": return 0.5;
      case "tehran": return [...this.row.L, ...this.hand.L].some((x) => x !== FRICTION && x.name === "Overlord") ? 2.0 : 1.2;
      case "unc_surr": case "plotexposed": case "recalled": return 1.6;
      case "reorg": return 1.5;
      case "anton": return this.reg.W4.ctrl === N ? 2.0 : -99;
      default: return 1.3;
    }
  }

  // COMPUTER PLAYER: resources to hold back for the best big operation it can't yet afford.
  bigOpReserve(s) {
    let best = null;
    const cards = [...this.hand[s], ...this.row[s], ...(this.reserve[s] ? [this.reserve[s]] : [])];
    for (const c of cards) {
      if (c === FRICTION) continue;
      const big = c.kind === "bigop" || c.kind === "warplan" || (this.R.research_save && c.kind === "research" && sum(this.effectiveCost(s, c)) >= 4);
      if (this.botShuns(s, c)) continue;                                     // (bot_wait_romania) nothing is kept back for a card the computer will not play
      if (big && c.pre(this, s) && !this.canPayCard(s, c, this.effectiveCost(s, c))) { if (!best || c.prio > best.prio) best = c; }
    }
    return best ? this.effectiveCost(s, best) : [0, 0, 0];
  }

  // market_phase (test switch, 21 Dec 2026; Adam's idea): buying no longer follows a card played for resources.
  // Each side instead gets a market phase, { when: "start" | "end", n: 1 | 2 | "power" }: at the start of the season
  // (after the draw) or at its end (before unspent resources are cut), it may buy up to n cards ("power" = one for
  // each of its powers at war), the side with the initiative first. Buying there costs no weeks. COMPUTER ONLY so far.
  // The browser game uses { when: "start", n: "power", free_regions: true } (Adam, 21 Dec 2026):
  //   free_regions: a region card cashed at the draw uses no week (the version tested as "free").
  //   market_phase_from = the first season in which all this applies (for games saved before it: see reserve_clear_from).
  // A person is asked the same "buy" question as before, with phase: true and how many purchases are left.
  marketOn() { return !!this.R.market_phase && this.t >= (this.R.market_phase_from ?? 0); }
  // What a market card costs to buy now. With market_slide (rules version 8) the market is a row from the oldest card
  // to the newest and the price follows the card's place: prices[i] is added for place i (never below 1).
  marketPrice(s, c) {
    const ms = this.R.market_slide; if (!ms) return value(c);
    const sp = Array.isArray(ms.prices) ? ms.prices : ms.prices[s], i = this.market[s].indexOf(c);
    return Math.max(1, value(c) + (i < 0 ? 0 : sp[Math.min(i, sp.length - 1)] || 0));
  }
  // A person's offers. price = what a buy costs now; full = the card's printed value, which is what a SWAP costs
  // (the swap pays the full price whatever the card's place); swap = that full price can be paid.
  marketOffers(s) { return this.market[s].filter((c) => this.payAny(s, this.marketPrice(s, c)) !== null).map((c) => ({ id: c.id, price: this.marketPrice(s, c), full: value(c), swap: this.payAny(s, value(c)) !== null })); }
  marketPhase() {
    const m = this.R.market_phase, cap = this.R.buy_cap || 99;
    for (const s of this.season.first === A ? [A, L] : [L, A]) {
      const n = m.n === "power" ? this.powers(s) : m.n;
      if (!this.isH(s)) { this.seen++;
        let hb = this.R.hand_buy, i0 = 0;                                           // (hand_buy, test) once a season: as one of the buys, or on top
        if (hb && hb.only && hb.only !== s) hb = null;                              // hand_buy.only = a side: only that side may swap (Adam, 24 Dec: Allies swap, Axis take free cards)
        if (hb && !hb.extra && n > 0 && this.buy(s, { hand: true })) { this.used(s, "buy"); i0 = 1; }
        for (let i = i0; i < n; i++) { if (!this.buy(s)) break; this.used(s, "buy"); }
        // (onlyCards, not "only": discard_buy and hand_buy already use "only" for a SIDE. Using "only" here switched the Axis free card off
        //  for an hour on 26 Dec 2026; caught by the old-save test.)
        // support_buy (TEST, 26 Dec 2026, the rarely played cards): { cards: [names], side } = one more buy a season that can
        // only be spent on one of these cards, so that a small support card does not cost a tank or a factory.
        const sb = this.R.support_buy;
        if (sb && (!sb.side || sb.side === s) && this.buy(s, { onlyCards: sb.cards })) this.used(s, "buy");
        if (hb && hb.extra) this.buy(s, { hand: true });
        const db = this.R.discard_buy; if (db && (!db.only || db.only === s)) for (let i = 0; i < db.n; i++) if (!this.buy(s, db)) break;       // (discard_buy, test) the extra, cheaper buys
        continue; }
      // ---- a PERSON's market turn. Three rules of 24 Dec 2026 (rules version 7) give it three steps:
      //   1. row_place: move operations from the hand, face up, into the operations row (see startSeason);
      //   2. the buys; with hand_buy, ONE of them may be a SWAP: give up a card from the hand (never Friction), pay the
      //      full price, and the market card comes straight into the hand. The answer is then { swap: id, give: id };
      //   3. discard_buy: the extra card(s), free for the side named in `free`, to the top of the deck (`top`) or the discard pile.
      this.placePhase(s);
      const swapOn = this.R.hand_buy && (!this.R.hand_buy.only || this.R.hand_buy.only === s); let swapped = false;
      for (let i = 0; i < Math.min(n, cap); i++) {
        const offers = this.marketOffers(s);
        if (!offers.length) break;
        const q = { kind: "buy", side: s, options: offers, phase: true, left: Math.min(n, cap) - i };
        if (swapOn && !swapped) { const give = this.hand[s].filter((x) => x !== FRICTION && x.kind !== "region").map((x) => x.id); if (give.length) q.give = give; }
        const b = this.ask(q);
        if (b === null || b === undefined) break;
        const swap = typeof b === "object", id = swap ? b.swap : b;
        const offer = offers.find((x) => x.id === id);
        if (!offer) throw new Error("That choice is not possible: that card can't be bought");
        if (swap) {
          const give = (q.give || []).includes(b.give) && this.hand[s].find((x) => x !== FRICTION && x.id === b.give);
          if (!give || !offer.swap) throw new Error("That choice is not possible: that card can't be given up");
          removeFirst(this.hand[s], give); this.disc[s].push(give); swapped = true; this.xbuys[s]++;
          this.say(`  ${SIDE[s]} discard ${give.name} to take ${this.allCards[id].name} from the market into the hand`);
        }
        this.pay(s, this.payAny(s, swap ? offer.full : offer.price));
        this._toHand = swap; this.takeFromMarket(s, this.allCards[id]); this._toHand = false;
        this.used(s, "buy");
      }
      const db = this.R.discard_buy;
      if (db && (!db.only || db.only === s)) for (let i = 0; i < db.n; i++) {
        const price = (c) => (db.free === s ? 0 : Math.max(1, value(c) - (db.off || 0)));
        const offers = this.market[s].filter((c) => this.payAny(s, price(c)) !== null).map((c) => ({ id: c.id, price: price(c) }));
        if (!offers.length) break;
        const b = this.ask({ kind: "buy", side: s, options: offers, phase: true, left: db.n - i, bonus: true, top: !!db.top });
        if (b === null || b === undefined) break;
        const offer = offers.find((x) => x.id === b);
        if (!offer) throw new Error("That choice is not possible: that card can't be taken");
        if (offer.price) this.pay(s, this.payAny(s, offer.price));
        this._toDiscard = !db.top; this.takeFromMarket(s, this.allCards[b]); this._toDiscard = false; this.xbuys[s]++;
      }
    }
  }
  // row_place for a person (the computer places in startSeason): asked one card at a time, { kind: "place", options:
  // the operations in the hand, left: free places }; the answer is a card's id, or null to stop. Then the hand is filled up.
  placePhase(s) {
    const rp = this.R.row_place; if (!rp) return;
    const cap = rp[s] || 0; let placed = this.row[s].filter((c) => c._placed).length, any = false;
    while (placed < cap) {
      const ops = this.hand[s].filter((c) => c !== FRICTION && ["op", "bigop", "warplan"].includes(c.kind));
      if (!ops.length) break;
      const b = this.ask({ kind: "place", side: s, options: ops.map((c) => c.id), left: cap - placed });
      if (b === null || b === undefined) break;
      const c = ops.find((x) => x.id === b);
      if (!c) throw new Error("That choice is not possible: that card can't be placed in the row");
      removeFirst(this.hand[s], c); c._placed = true; this.row[s].push(c); placed++; any = true; this.rowPlaced[s]++;
      this.say(`  ${SIDE[s]} place ${c.name} face up in their operations row`);
    }
    if (any) this.draw(s, Math.max(0, this.handSize(s) - this.hand[s].length));
  }
  // Buy one market card (price = its value, in any resources, cash first). At most buy_cap a season.
  // discard_buy and buy_smart (TEST switches, off in the game; Adam, 24 Dec 2026: "something that helps get cards out of
  // the market into people's discard piles ... a discount where it can go into your discard pile" and "is there any way
  // to get a computer test to consider dilution vs card power in deck").
  //   discard_buy: { n, off, smart }  after its normal buys a side may buy up to n MORE cards, each `off` cheaper (never
  //                                   below 1), which go to its DISCARD pile instead of the top of its deck.
  //   smart (there, or R.buy_smart for every buy): the computer buys a card only if the computer's own rating of it
  //   (its priority, 1 to 5) is above the average rating of the cards it already owns, so the buy does not dilute the deck.
  buy(s, extra = null) {
    const cap = this.R.buy_cap, ac = this.actionsCount[s];
    if (!extra && cap && (ac._buys || 0) >= cap) return false;
    const smart = extra ? extra.smart : this.R.buy_smart;
    const own = [...this.decks[s], ...this.disc[s], ...this.hand[s]].filter((x) => x !== FRICTION && x.kind !== "region");
    const avgPrio = own.length ? sum(own.map((x) => x.prio)) / own.length : 0;
    const reserve = this.bigOpReserve(s);
    // seelowe_smart (22 Dec 2026): the computer Axis used to buy Seelöwe in 98% of games and never once play it.
    // With the switch on they buy it only when its two track conditions are already met.
    const noSeelowe = (c) => s === A && c.name === "Seelöwe" && this.R.seelowe_smart && this.t >= (this.R.seelowe_smart_from ?? 0) && !(this.track.ch <= -(this.R.seelowe_ch ?? 2) && this.track.wair <= -(this.R.seelowe_air ?? 3));   // (26 Dec: the card's own numbers, not a fixed 2 and 3)
    const pool = sortBy(this.market[s].filter((c) => c.prio > 0 && !noSeelowe(c) && !(this.overAll() && this.finished(c)) && (!smart || c.prio > avgPrio) && (!extra || !extra.onlyCards || extra.onlyCards.includes(c.name))), (c) => [-(c.name === "Seelöwe" && s === A && this.sealionPlan() ? 9 : c.prio), value(c)]);
    for (const c of pool) {
      // (discard_buy.free = a side, Adam 24 Dec 2026: "Axis getting free access to the market ... they still have to pay to play the cards")
      // market_slide (a TEST switch, off in the game; Adam, 24 Dec 2026: "a sliding scale of cost for market places and they
      // slide across at the end of each season with either the end card being discarded or added to discard"). The
      // market is a row from oldest to newest. prices[i] is added to the price of the card in place i (oldest first),
      // so the longer a card has lain there the cheaper it is; the price is never below 1. At the start of each season
      // (not when an era begins and the whole market changes) the oldest card of a full market falls off the end: into
      // its side's discard pile (end "discard") or out of the game (end "remove"), and a new card comes in at the dear end.
      // (24 Dec, looking for an Axis counterweight) `prices` and `end` may each be given by side: { A: ..., L: ... }.
      const sp = this.R.market_slide ? (Array.isArray(this.R.market_slide.prices) ? this.R.market_slide.prices : this.R.market_slide.prices[s]) : null;
      const slide = sp ? (sp[Math.min(this.market[s].indexOf(c), sp.length - 1)] || 0) : 0;
      const price = extra ? (extra.free === s ? 0 : Math.max(1, value(c) - (extra.off || 0))) : Math.max(1, value(c) + slide);
      const spare = [0, 1, 2].map((i) => Math.max(0, this.res[s][i] - reserve[i]));
      let cost;
      if (this.res[s][2] >= price) cost = [0, 0, price];
      else if (sum(spare) >= price) {
        let need = price; cost = [0, 0, 0];
        for (const i of [2, ...sortBy([0, 1], (i) => -spare[i])]) { const x = Math.min(need, spare[i]); cost[i] += x; need -= x; }
        if (need) continue;
      } else continue;
      // hand_buy (a TEST switch, off in the game; Adam, 24 Dec 2026: "discarding a card to add a market card to hand ... no
      // friction card swaps. I'd say you must buy it. But not sure if it counts towards market limit or not, to be tested").
      // extra.hand: the side discards a card from its hand (never Friction, never a region card), pays the full price and
      // takes the market card straight into its hand. The computer gives up its weakest card, and only for a better one.
      if (extra && extra.hand) {
        const key = (x) => [this.opValue(s, x), x.prio, value(x)], less = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
        const give = sortBy(this.hand[s].filter((x) => x !== FRICTION && x.kind !== "region"), key)[0];
        if (!give || !less(key(give), key(c))) continue;
        removeFirst(this.hand[s], give); this.disc[s].push(give);
        this.say(`  ${SIDE[s]} discard ${give.name} to take ${c.name} from the market into the hand`);
      }
      this.pay(s, cost);
      // (discard_buy.top, test; Adam 24 Dec: "consider whether market cards should go on top of the deck rather than on the discard")
      this._toDiscard = !!extra && !extra.hand && !extra.top; this._toHand = !!(extra && extra.hand); this.takeFromMarket(s, c); this._toDiscard = false; this._toHand = false;
      if (extra) this.xbuys[s]++;
      return true;
    }
    return false;
  }

  // Scout: look at the top 3 cards, take 1, put the other 2 on the bottom.
  // A bought card leaves the market for the buyer's deck (the market refills; an upgrade replaces its older card).
  takeFromMarket(s, c) {
    const ac = this.actionsCount[s];
    removeFirst(this.market[s], c); this.refillMarket(s);
    const pred = UPGRADES[c.name]; // an upgrade replaces the older card
    if (pred && this.R.upgrade_replace) {
      for (const pile of [this.decks[s], this.disc[s], this.hand[s]]) {
        const old = pile.find((x) => x !== FRICTION && x.name === pred);
        if (old) { removeFirst(pile, old); this.removed.push(old); break; }
      }
    }
    if (this.R.ops_row === "all" && ["op", "bigop", "warplan"].includes(c.kind)) this.row[s].push(c);       // (ops_row, test) a bought operation lies in the row
    else if (this._toHand) this.hand[s].push(c);
    else if (this.R.buy_to_top && !this._toDiscard) this.decks[s].push(c); else this.disc[s].push(c);
    ac._buys = (ac._buys || 0) + 1;
    this.say(`  ${SIDE[s]} buy ${c.name}`);
    if (this.cardsNow) this.cardsNow.push(["bought", s, c, this.log.length]);  // for the screen (no effect on play)
  }

  scout(s) {
    if (this.decks[s].length < 3) {
      this.decks[s] = [...this.disc[s], ...this.decks[s]]; this.disc[s] = [];
      this.rng.shuffle(this.decks[s]);
    }
    const deck = this.decks[s];
    const top = deck.slice(-3).filter((c) => c !== FRICTION && !this.expired(c));
    if (!top.length) return false;
    const best = maxBy(top, (c) => [this.opValue(s, c), c.prio, value(c)]);
    // (market_slide end "pile", test) the Scout may search the cards that fell off the market instead: the computer does so
    // when the best card lying there beats the best of the three on top of its deck
    const pile = this.fallen[s].filter((c) => !this.expired(c) && !this.finished(c));
    if (pile.length) {
      const pb = maxBy(pile, (c) => [this.opValue(s, c), c.prio, value(c)]), key = (c) => [this.opValue(s, c), c.prio, value(c)];
      const a = key(pb), b = key(best); const better = a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
      if (better) { removeFirst(this.fallen[s], pb); this.hand[s].push(pb); this.pileTaken[s]++; this.say(`  ${SIDE[s]} scout the market's fallen cards: take ${pb.name}`); return true; }
    }
    if (this.opValue(s, best) <= 1.2 && best.kind === "region" && value(best) < 2) return false;
    removeFirst(deck, best); this.hand[s].push(best);
    const rest = deck.length >= 2 ? deck.slice(-2) : [];
    for (const c of rest) removeFirst(deck, c);
    deck.unshift(...rest);
    this.say(`  ${SIDE[s]} scout: keep ${best.name}`);
    return true;
  }

  powers(s) { // how many major powers a side has at war (each has its own standard actions)
    const f = this.flags;
    return s === A ? 1 + (f.italy_war ? 1 : 0) : 1 + (f.ussr_war ? 1 : 0) + (f.us_war ? 1 : 0);
  }
  canAct(s, k) {
    // test only (buy_per_side): buying is limited per SIDE (buy_cap a season), as the rules are written, and not per power
    if (k === "buy" && this.R.buy_per_side) return true;
    // test only (no_move_action, 22 Dec 2026): the paid Move action is taken out; only the free move step moves units
    if (k === "move" && this.R.no_move_action) return false;
    if (k === "intel" && this.R.intel_once) return (this.actionsCount[s].intel || 0) < 1;   // (rules version 36: once a season for the side)
    return (this.actionsCount[s][k] || 0) < this.powers(s);
  }
  used(s, k) { this.actionsCount[s][k] = (this.actionsCount[s][k] || 0) + 1; }

  // Weeks an action costs on the time track.
  tcost(what, c = null) {
    const T = this.R.time_track, tab = T.cost || {};
    if (what !== "card") return tab[what] ?? 1;
    let k;
    if (c.kind === "bigop" || c.kind === "warplan") k = "bigop";
    else if (c.kind === "op") { const n = Math.max(...c.eff.filter((e) => e[0] === "ops").map((e) => e[1]), 0) || 1; k = n >= 2 ? "op2" : "op1"; }
    else k = "event";
    const over = (this.R.card_weeks || {})[c.name] ?? (T.card_over || {})[c.name];   // card_weeks (rules version 26): a card with its own number of weeks
    // minor_strips variant, "weeks" form: the card takes longer (instead of costing more) while its country leans away
    const ms = this.R.minor_strips, target = ms && ms.weeks && JOIN_CARDS[c.name];
    const slow = target && !this.flags["joined_" + target] && (c.side === A ? this.align[target] > 0 : this.align[target] < 0) ? ms.weeks : 0;
    return (over ?? tab[k] ?? 1) + slow;
  }

  // COMPUTER PLAYER: take one action for side s. Returns false if it stops for the season.
  takeTurn(s) {
    const hand = this.hand[s], R = this.R;
    if (hand.includes(FRICTION)) {
      removeFirst(hand, FRICTION); this.disc[s].push(FRICTION);
      this.say(`${SIDE[s]} clear a Friction card`);
      this._tc = this.tcost("friction"); return true;
    }
    // 0. Intelligence before the cards are played (intel_bot):
    //    (rules version 37) find a secret project when a strike card in the hand is only waiting for that;
    //    (rules version 36) name the region the biggest ready operation would strike first, if the enemy has a face-down card out.
    if (R.intel && R.intel_bot && R.intel_bot !== "reserve" && this.canAct(s, "intel")) {
      const notOps = (c) => c !== FRICTION && c.kind !== "bigop" && c.kind !== "warplan" && c.kind !== "op";
      const pf = R.secret_projects ? this.botProjectToFind(s) : null;
      // (a strike card is waiting on this, so it gives up its least useful card whatever that is: intel_bot_find, default "always")
      if (pf && this.botIntelDo(s, "P" + pf.p, hand.filter((c) => notOps(c) && c !== pf.card), R.intel_bot_find ?? "always")) return true;
      if (R.intel_regions && this.enemyFaceDown(s).length && !this.venloBlocks(s)) {
        const t = this.botIntelTarget(s);
        if (t && this.botIntelDo(s, t, hand.filter(notOps))) return true;
      }
    }
    // 1. the best event from the hand, the war plan / operations row or the Strategic Reserve
    const options = [...hand.map((c) => [c, "hand"]), ...this.row[s].map((c) => [c, "row"])];
    if (this.reserve[s]) options.push([this.reserve[s], "res"]);
    const scored = sortBy(options.map(([c, w]) => [this.opValue(s, c), c, w]), (x) => -x[0]);
    const reserve = this.bigOpReserve(s);
    for (const [v, c, w] of scored) {
      if (v <= 1.2) break;
      if (R.secret_projects && !this.cardOk(s, c)) continue;         // (a strike still waiting for its project to be found)
      const cost = this.effectiveCost(s, c);
      // don't spend what is being saved for a big operation on minor events
      if (c.kind !== "bigop" && c.kind !== "warplan" && !this.canPayCard(s, c, cost, reserve) && v < 4) continue;
      if (s === A && c.name === "Fall Weiss" && this.t === 0 && this.rng.random() < 0.3) continue; // sometimes wait a season
      this.payCard(s, c, cost);
      const keep = !(R.lifespans && c.oneShot);
      if (w === "hand") { removeFirst(hand, c); (keep ? this.disc[s] : this.removed).push(c); }
      else if (w === "row") removeFirst(this.row[s], c);
      else { this.reserve[s] = null; (keep ? this.disc[s] : this.removed).push(c); }
      this._tc = this.tcost("card", c);
      this._prep = false;
      // Prepared offensive: a card played from the Reserve in a later season gets +1, unless it was revealed.
      if (w === "res" && R.prep && (this.resT[s] ?? this.t) < this.t) {
        const revealed = this.prepSeen(s, c);
    this.intelStats.prepared++; if (revealed) this.intelStats.caught++;
        this._prep = !revealed;
      }
      this.playEvent(s, c);
      this._prep = false;
      return true;
    }
    // 1b. Scout (once a season per side)
    const ac = this.actionsCount[s];
    if (R.scout && (ac.scout || 0) < (R.scout_n ?? 1) + (this.flags.extra_scout === this.t && s === A ? 1 : 0)) {
      if (this.scout(s)) { ac.scout = (ac.scout || 0) + 1; this._tc = this.tcost("scout"); return true; }
    }
    // 1c. minor_strips variant: diplomatic influence (once a season per side)
    if (R.minor_strips && !(ac.influence || 0) && this.influence(s)) { ac.influence = 1; this._tc = this.tcost("influence"); return true; }
    if (s === A && this.sealionPlan() && this.canAct(s, "invest")) { this.used(s, "invest"); if (this.actionInvest(s, [0, 0, 0])) { this._tc = this.tcost("invest"); return true; } }
    // (R.intel, test) Intelligence: the enemy's Reserve card has lain there since an earlier season, so it may be a
    // prepared offensive. intel_bot: "always", or a number = only if a card worth no more than that can be spared.
    if (R.intel && R.intel_bot && this.intelPossible(s) && this.intelTargets(s).res && this.resT[OTHER[s]] < this.t) {
      const spare = hand.filter((c) => c !== FRICTION && c.kind !== "bigop" && c.kind !== "warplan" && c.kind !== "op");
      const c = spare.length ? minBy(spare, (c) => [this.opValue(s, c), c.prio]) : null;
      if (this.intelCost(s) === 2) { if (this.botIntelDo(s, "RES", spare)) return true; }           // (Venlo incident: two cards)
      else if (c && (R.intel_bot === "always" || c.prio <= R.intel_bot)) { this.actionIntel(s, c); this._tc = this.tcost("intel"); return true; }
    }
    // 2. standard actions
    if (this.canAct(s, "attack")) { this.used(s, "attack"); if (this.actionAttack(s)) { this._tc = this.tcost("attack"); return true; } }
    if (this.canAct(s, "build")) {
      this.used(s, "build");
      if (this.res[s][1] - reserve[1] >= 2 || (s === L && this.res.S[1] >= 2)) { if (this.actionBuild(s)) { this._tc = this.tcost("build"); return true; } }
    }
    // advance variant: walk into an empty enemy region (uses the Move action)
    if (R.advance && this.canAct(s, "move") && this.res[s][0] - reserve[0] >= 1 && this.actionAdvance(s)) { this.used(s, "move"); this._tc = this.tcost("move"); return true; }
    if (this.canAct(s, "move")) { this.used(s, "move"); if (this.res[s][0] - reserve[0] >= ((R.move_cost || {}).oil ?? 1) && this.actionMove(s)) { if (this.moveCount) this.moveCount[s].paid++; this._tc = (R.move_cost || {}).weeks ?? this.tcost("move"); return true; } }
    if (this.canAct(s, "upgrade") && !hand.length) { this.used(s, "upgrade"); if (this.res[s][1] - reserve[1] >= 3 && this.actionUpgrade(s)) { this._tc = this.tcost("upgrade"); return true; } }
    if (this.canAct(s, "invest") && !hand.length) { this.used(s, "invest"); if (this.actionInvest(s, reserve)) { this._tc = this.tcost("invest"); return true; } }
    // 3. put a good operation in the Reserve, or play the least useful card for its resources (and buy)
    if (hand.length) {
      const kp = R.prep_bot_prio ?? 4;
      const keep = hand.filter((c) => c !== FRICTION && (c.kind === "bigop" || c.kind === "op") && c.prio >= kp && !this.deadCard(c));
      if (keep.length && this.reserve[s] === null) {
        const c = keep[0];
        removeFirst(hand, c); this.reserve[s] = c; this.resT[s] = this.t;
        this.say(`${SIDE[s]} put a card in the Strategic Reserve`);
        this._tc = this.tcost("reserve"); return true;
      }
      // (R.decoy_bot = n, test) a DECOY: with nothing worth preparing, the computer puts a card of priority n or lower
      // in its empty Reserve, so the enemy cannot tell a prepared offensive from a bluff. Once a season.
      if (R.intel && R.decoy_bot && this.reserve[s] === null && !(ac.decoy === this.t)) {
        const sp = hand.filter((c) => c !== FRICTION && c.kind !== "region" && c.kind !== "bigop" && c.kind !== "warplan" && c.kind !== "op" && c.prio <= R.decoy_bot && !this.deadCard(c));
        if (sp.length) {
          const c = minBy(sp, (c) => [c.prio]);
          removeFirst(hand, c); this.reserve[s] = c; this.resT[s] = this.t; ac.decoy = this.t; this.intelStats.decoys = (this.intelStats.decoys || 0) + 1;
          this.say(`${SIDE[s]} put a card in the Strategic Reserve`);
          this._tc = this.tcost("reserve"); return true;
        }
      }
      const c = minBy(hand, (c) => [this.opValue(s, c), c.prio]);
      removeFirst(hand, c); this.afterResources(s, c);
      // before the USSR is at war, Soviet region cards pay into the Soviet pool
      this.gain(this.incomePool(s, c), this.regionPay(s, c));
      if (!this.marketOn() && this.canAct(s, "buy")) { if (this.buy(s)) this.used(s, "buy"); }
      this._tc = this.tcost("resources"); return true;
    }
    if (this.canAct(s, "upgrade")) { this.used(s, "upgrade"); if (this.res[s][1] - reserve[1] >= 3 && this.actionUpgrade(s)) { this._tc = this.tcost("upgrade"); return true; } }
    if (this.canAct(s, "invest")) { this.used(s, "invest"); if (this.actionInvest(s, reserve)) { this._tc = this.tcost("invest"); return true; } }
    return false;
  }
  sovietZone(r) { return NATION[r] === "SU" || r.startsWith("E"); }

  // ============================================================ THE HUMAN PLAYER
  // Everything here runs only for the side named in game.human (null = the computer plays both sides).
  // The rules are the same ones the computer plays by; only WHO DECIDES changes.
  //
  // Decided by the player:  which action to take; which card to play and how; each battle of an operation
  //                         (from where, against what, with how many units, or stop); a breakthrough attack;
  //                         what to build and where; what to move; what to upgrade; which track to invest in;
  //                         which card to buy; which scouted card to keep.
  // Still done for the player, as the computer would (to be opened up later): where a card's free units are
  //                         placed or upgraded, the choices inside a few special cards, which cards are
  //                         discarded to bombing, and the 3 cards retired at the end of an era.

  // The next choice from the list, or stop the game here and say what is being asked.
  ask(q) {
    if (this.ci < this.choices.length) return this.choices[this.ci++];
    throw new NeedChoice(q);
  }

  // How to pay `need` resources "of any kind": cash first, then whichever of oil and materials there is more of.
  // Returns the cost as [oil, materials, cash], or null if the side has too little.
  payAny(s, need, cashFirst = true) {
    const have = this.res[s];
    if (sum(have) < need) return null;
    const cost = [0, 0, 0];
    const order = cashFirst ? [2, ...sortBy([0, 1], (i) => -have[i])] : sortBy([0, 1, 2], (i) => -have[i]);
    for (const i of order) { const x = Math.min(need, have[i]); cost[i] += x; need -= x; }
    return cost;
  }

  // ---- what the human side may do right now (the screen shows these; humanTurn carries one out)
  buildSites(s) {
    const sup = this.suppliedSet(s), [rl, rh] = this.cubeRoom(s);
    return [...INDUSTRY, "M2"].filter((r) => this.reg[r].ctrl === s && sup.has(r) && !this.disputed(r) && !(s === L && NATION[r] === "SU"))
      .map((r) => ({ r, n: Math.max(0, Math.min(this.R.build_units[s], this.room(r, s))), light: Math.max(0, rl), heavy: Math.max(0, rh) }))   // (the supply can be overdrawn by cards: never below 0 here)
      .filter((x) => x.n > 0 && (rl > 0 || rh > 0));
  }
  // Before the USSR is at war its units are not the Western Allies' to move.
  sovietLocked(s, r) { return s === L && !this.flags.ussr_war && NATION[r] === "SU"; }
  moveSources(s) { return this.controlled(s).filter((r) => this.units(r, s) > 0 && !this.disputed(r) && !this.sovietLocked(s, r)); }
  moveTargets(s, a, range = undefined) {
    return this.controlled(s).filter((b) => b !== a && this.room(b, s) > 0 && !this.sovietLocked(s, b) && this.pathExists(s, a, b, range) && !(this.R.headlines && hlMoveBlocked(this, s, b)))
      .map((b) => ({ r: b, room: this.room(b, s) }));
  }
  upgradeSites(s) {
    const sup = this.suppliedSet(s), heavy = Math.max(0, this.cubeRoom(s)[1]);
    return this.controlled(s).filter((r) => sup.has(r) && this.reg[r].u[s][0] > 0 && !this.sovietLocked(s, r))
      .map((r) => ({ r, n: Math.min(2, this.reg[r].u[s][0], this.res[s][1], heavy) })).filter((x) => x.n > 0);
  }
  // sealion_window (test switch, 22 Dec 2026): Seelöwe needs the Channel at Axis 2, and nothing could move it there.
  // With the switch on, BOTH sides may invest in the Channel while France has fallen and the US is neutral.
  // The computer Allies then keep it at Allied 2. sealion_bot (test only): the computer Axis also go for it
  // (Channel to Axis 2, Western air to Axis 3, buy and play Seelöwe) while the card can still be played.
  sealionWindow() { return !!this.R.sealion_window && this.flags.france_fallen && !this.flags.us_war && this.t >= (this.R.sealion_window_from ?? 0); }
  sealionPlan() {
    if (!this.R.sealion_bot || !this.sealionWindow() || this.reg.W1.ctrl !== L) return false;
    const c = this.allCards.find((x) => x.name === "Seelöwe");
    return !!c && !this.expired(c) && !this.removed.includes(c) && this.t <= (c.expiry ?? 99);
  }
  investMed() { return !!this.R.invest_med && this.flags.italy_war && this.t >= (this.R.invest_med_from ?? 0); }
  investTracks(s) {      // the tracks a side may push, by who is at war (the same list the computer chooses from)
    const tr = this.track, f = this.flags, out = [];
    if (s === L) {
      if (f.west_war && tr.wair < 3) out.push("wair");
      if (tr.atl < 3) out.push("atl");
      if (f.ussr_war && tr.eair < 3) out.push("eair");
      if ((f.us_war || (this.R.invest_ch && f.west_war) || this.sealionWindow()) && tr.ch < 3) out.push("ch");
      if (this.investMed() && tr.med < 3) out.push("med");
      if (tr.wair >= 2 && f.west_war && tr.bomb < 6) out.push("bomb");
      if (f.italy_war && tr.mair < 3) out.push("mair");
    } else {
      if (f.west_war && tr.atl > -3) out.push("atl");
      if (f.ussr_war && tr.eair > -3) out.push("eair");
      if (f.italy_war && tr.mair > -3) out.push("mair");
      if (f.west_war && tr.wair > -3) out.push("wair");
      if (this.investMed() && tr.med > -3) out.push("med");
      if ((this.sealionWindow() || (this.R.invest_ch && f.france_fallen)) && tr.ch > -3) out.push("ch");
    }
    return out;
  }
  buyOffers(s) {         // market cards the side could pay for right now: [{ id, price }]
    const cap = this.R.buy_cap, ac = this.actionsCount[s];
    if (this.marketOn() || !this.canAct(s, "buy") || (cap && (ac._buys || 0) >= cap)) return [];
    return this.market[s].filter((c) => this.payAny(s, value(c)) !== null).map((c) => ({ id: c.id, price: value(c) }));
  }
  scoutAllowed(s) {
    const ac = this.actionsCount[s], R = this.R;
    return !!R.scout && (ac.scout || 0) < (R.scout_n ?? 1) + (this.flags.extra_scout === this.t && s === A ? 1 : 0) && this.decks[s].length + this.disc[s].length > 0;
  }

  // Everything the human side may do as its next action.
  humanOptions(s) {
    const hand = this.hand[s];
    const o = { side: s, events: [], resources: [], reserve: [], friction: hand.includes(FRICTION) };
    const ev = (c, from) => {
      const cost = this.effectiveCost(s, c), pre = this.cardOk(s, c), pay = this.canPayCard(s, c, cost);
      o.events.push({ id: c.id, from, cost, weeks: this.tcost("card", c), ok: pre && pay, why: !pre ? "needs" : !pay ? "cost" : "" });
    };
    for (const c of hand) if (c !== FRICTION && c.kind !== "region") ev(c, "hand");
    for (const c of this.row[s]) ev(c, "row");
    if (this.reserve[s]) ev(this.reserve[s], "res");
    o.resources = hand.filter((c) => c !== FRICTION).map((c) => c.id);
    o.reserve = this.reserve[s] === null ? hand.filter((c) => c !== FRICTION && c.kind !== "region" && !this.deadCard(c)).map((c) => c.id) : [];
    o.intel = this.intelPossible(s) ? hand.filter((c) => c !== FRICTION).map((c) => c.id) : [];   // (R.intel) cards that may be discarded for Intelligence
    if (o.intel.length) { const it = this.intelTargets(s); o.intelRes = it.res; o.intelRegions = it.regions; o.intelProjects = it.projects; o.intelObjectives = it.objectives; o.intelCost = this.intelCost(s); }
    o.scout = this.scoutAllowed(s);
    o.attack = this.canAct(s, "attack") && this.res[s][0] >= 1 ? Object.keys(this.reg).filter((r) => this.disputed(r)) : [];
    o.build = this.canAct(s, "build") && this.res[s][1] >= 1 ? this.buildSites(s) : [];
    o.move = this.canAct(s, "move") && this.res[s][0] >= 1 ? this.moveSources(s) : [];
    o.upgrade = this.canAct(s, "upgrade") ? this.upgradeSites(s) : [];
    o.invest = this.canAct(s, "invest") && sum(this.res[s]) >= 2 ? this.investTracks(s) : [];
    o.weeks = { ...(this.R.time_track.cost || {}) };
    return o;
  }

  // ONE ACTION BY THE HUMAN. Returns false when the player ends their season.
  // The answer p is a small object, for example { a: "event", id: 12 } or { a: "build", r: "G1", l: 1, h: 1 }.
  humanTurn(s) {
    const o = this.humanOptions(s), hand = this.hand[s], R = this.R;
    const p = this.ask({ kind: "action", ...o });
    const bad = (why) => { throw new Error("That choice is not possible: " + why); };
    const c = p.id === undefined ? null : this.allCards[p.id];
    switch (p.a) {
      case "pass":
        this.say(`${SIDE[s]} end their season`);
        return false;
      case "friction":
        if (!o.friction) bad("no Friction card");
        removeFirst(hand, FRICTION); this.disc[s].push(FRICTION);
        this.say(`${SIDE[s]} clear a Friction card`);
        this._tc = this.tcost("friction"); return true;
      case "event": {
        const e = o.events.find((x) => x.id === p.id);
        if (!e || !e.ok) bad("that card can't be played now");
        this.payCard(s, c, e.cost);
        const keep = !(R.lifespans && c.oneShot);
        if (e.from === "hand") { removeFirst(hand, c); (keep ? this.disc[s] : this.removed).push(c); }
        else if (e.from === "row") removeFirst(this.row[s], c);
        else { this.reserve[s] = null; (keep ? this.disc[s] : this.removed).push(c); }
        this._tc = e.weeks;
        this._prep = false;
        // Prepared offensive: a card played from the Reserve in a later season gets +1, unless it was revealed.
        if (e.from === "res" && R.prep && (this.resT[s] ?? this.t) < this.t) {
          const revealed = this.prepSeen(s, c);
    this.intelStats.prepared++; if (revealed) this.intelStats.caught++;
          this._prep = !revealed;
        }
        const weeks = this._tc;
        this.playEvent(s, c);
        this._prep = false;
        this._tc = weeks; return true;
      }
      case "res": {
        if (!o.resources.includes(p.id)) bad("that card is not in the hand");
        removeFirst(hand, c); this.afterResources(s, c);
        this.say(`${SIDE[s]} play ${c.kind === "region" ? this.reg[c.name.slice(7)].name + " (region card)" : c.name} for its resources`);
        // before the USSR is at war, Soviet region cards pay into the Soviet pool
        this.gain(this.incomePool(s, c), this.regionPay(s, c));
        // with the resources in hand, the player may buy one market card
        const offers = this.buyOffers(s);
        if (offers.length) {
          const b = this.ask({ kind: "buy", side: s, options: offers });
          if (b !== null && b !== undefined) {
            const offer = offers.find((x) => x.id === b) || bad("that card can't be bought");
            this.pay(s, this.payAny(s, offer.price));
            this.takeFromMarket(s, this.allCards[b]);
            this.used(s, "buy");
          }
        }
        this._tc = this.tcost("resources"); return true;
      }
      case "intel": {                                    // (R.intel) discard a card to see the enemy's Reserve card
        if (!o.intel.includes(p.id)) bad("that card can't be discarded for Intelligence");
        const it = this.intelTargets(s), r = p.r === undefined || p.r === null ? "RES" : p.r;
        if (r === "RES" ? !it.res : r === "OBJ" ? !it.objectives : r === "Pnuc" || r === "Pww" ? !it.projects.includes(r.slice(1)) : !it.regions.includes(r)) bad("that can't be looked at");
        const c2 = this.intelCost(s) === 2 ? hand.find((x) => x !== FRICTION && x.id === p.id2 && x !== c) : null;
        if (this.intelCost(s) === 2 && !c2) bad("the Venlo incident: Intelligence costs 2 cards");
        this.actionIntel(s, c, r, c2); this._tc = this.tcost("intel"); return true;
      }
      case "reserve":
        if (!o.reserve.includes(p.id)) bad("that card can't go in the Reserve");
        removeFirst(hand, c); this.reserve[s] = c; this.resT[s] = this.t;
        this.say(`${SIDE[s]} put a card in the Strategic Reserve`);
        this._tc = this.tcost("reserve"); return true;
      case "scout": {
        if (!o.scout) bad("no Scout left this season");
        const ac = this.actionsCount[s];
        if (this.humanScout(s)) { ac.scout = (ac.scout || 0) + 1; this._tc = this.tcost("scout"); return true; }
        ac.scout = (ac.scout || 0) + 1; this._tc = this.tcost("scout"); return true;
      }
      case "attack": {
        if (!o.attack.includes(p.r)) bad("no fight there");
        this.used(s, "attack"); this.pay(s, [1, 0, 0]);
        const d = this.reg[p.r];
        if (d.ctrl === s) { // the controller attacks to clear intruders
          d.ctrl = OTHER[s];
          this.battle(s, p.r, p.r, [...d.u[s]], 0, null, "Counter-attack");
          d.ctrl = s;
        } else {
          this.battle(s, p.r, p.r, [...d.u[s]], 0, null, "Attack action");
          this.doBreakthrough();
        }
        this._tc = this.tcost("attack"); return true;
      }
      case "build": {
        const site = o.build.find((x) => x.r === p.r) || bad("can't build there");
        const l = p.l | 0, h = p.h | 0;
        if (l < 0 || h < 0 || l + h < 1 || l + h > site.n || l > site.light || h > site.heavy || l + 2 * h > this.res[s][1]) bad("that build is too big");
        this.used(s, "build");
        this.res[s][1] -= l + 2 * h;
        this.reg[p.r].u[s][0] += l; this.reg[p.r].u[s][1] += h;
        this.say(`  ${SIDE[s]} build ${l}L ${h}H in ${this.reg[p.r].name}`);
        this._tc = this.tcost("build"); return true;
      }
      case "move": {
        const l = p.l | 0, h = p.h | 0;
        if (!o.move.includes(p.from)) bad("nothing to move from there");
        const to = this.moveTargets(s, p.from).find((x) => x.r === p.to) || bad("can't move there");
        const ua = this.reg[p.from].u[s], ub = this.reg[p.to].u[s];
        if (l < 0 || h < 0 || l + h < 1 || l > ua[0] || h > ua[1] || l + h > to.room) bad("too many units");
        const moveOil = 1 + (this.R.headlines ? hlMoveOil(this, s, p.to) : 0);
        if (this.res[s][0] < moveOil) bad("not enough oil for that move");
        this.used(s, "move");
        ua[0] -= l; ua[1] -= h; ub[0] += l; ub[1] += h;
        this.res[s][0] -= moveOil;
        this.say(`  ${SIDE[s]} move ${l + h} ${this.reg[p.from].name} -> ${this.reg[p.to].name}`);
        this._tc = this.tcost("move"); return true;
      }
      case "upgrade": {
        const site = o.upgrade.find((x) => x.r === p.r) || bad("can't upgrade there");
        const n = p.n | 0;
        if (n < 1 || n > site.n) bad("too many upgrades");
        this.used(s, "upgrade");
        const u = this.reg[p.r].u[s];
        u[0] -= n; u[1] += n; this.res[s][1] -= n;
        this.say(`  ${SIDE[s]} upgrade ${n} in ${this.reg[p.r].name}`);
        this._tc = this.tcost("upgrade"); return true;
      }
      case "invest": {
        if (!o.invest.includes(p.k)) bad("can't invest in that track");
        this.used(s, "invest");
        this.pay(s, this.payAny(s, 2, false));       // a track step costs 2 of any resources
        this.moveTrack(p.k, s, 1);
        this.say(`  ${SIDE[s]} invest: ${p.k} -> ${this.track[p.k]}`);
        this._tc = this.tcost("invest"); return true;
      }
    }
    return bad("unknown action");
  }

  // One battle of an operation, chosen by the human: from where, against what, with how many units.
  // Returns [source, target, fight inside a disputed region?, units committed], or null to stop the operation.
  humanBattle(s, label, i, n, b, targets, neutrals, extra) {
    let opts = this.attackOptions(s, targets, neutrals, extra);
    // Phoney War: in Era 1 the Western Allies can't use Local Offensive against German home regions.
    if (label === "Local Offensive" && s === L && this.R.phoney_war && this.era() === 1) opts = opts.filter((x) => !HOME.A.includes(x[1]) || x[0] === x[1]);
    const seen = new Set();
    opts = opts.filter((x) => { const k = x[0] + ">" + x[1]; if (seen.has(k)) return false; seen.add(k); return true; });
    opts = opts.filter((x) => x[2] || this.commitCap(s, x[0]) >= 1);      // home garrison: the last unit may not leave
    if (!opts.length) return null;
    // (cap = the most units that may be sent, when the home garrison rule limits it; otherwise absent)
    const capOf = (src, act) => { const c = act ? Infinity : this.commitCap(s, src); return Number.isFinite(c) ? c : undefined; };
    // parallel_must_attack (rules version 13; Adam, 24 Dec 2026): when the Parallel war rule forces the card on Italy, the
    // first battle MUST be fought (must: true). The screen then offers no "Don't attack".
    const must = !!(i === 0 && this._forced && this.R.parallel_must_attack);
    const p = this.ask({ kind: "battle", side: s, label, i: i + 1, n, bonus: b, ...(must ? { must: true } : {}),
      options: opts.map(([src, t, act]) => ({ src, t, act, max: [...this.reg[act ? t : src].u[s]], cap: capOf(src, act), suggest: act ? [...this.reg[t].u[s]] : this.commitFor(s, src, t) })) });
    if (!p && must) throw new Error("Parallel war: Italy must attack");
    if (!p) return null;
    const x = opts.find((y) => y[0] === p.src && y[1] === p.t);
    if (!x) throw new Error("That attack is not possible");
    const u = this.reg[x[2] ? p.t : p.src].u[s];
    const commit = x[2] ? [...u] : [Math.max(0, Math.min(p.l | 0, u[0])), Math.max(0, Math.min(p.h | 0, u[1]))];
    if (commit[0] + commit[1] < 1) throw new Error("An attack needs at least one unit");
    if (!x[2] && commit[0] + commit[1] > this.commitCap(s, p.src)) throw new Error("One unit must stay behind in a home region");
    return [p.src, p.t, x[2], commit];
  }

  // Breakthrough (a capture with 2+ stars): the human may make one free follow-up attack from the captured region.
  humanBreakthrough(s, src) {
    const o = OTHER[s], u = this.reg[src].u[s];
    const targets = ADJ[src].filter((t) => this.reg[t].ctrl === o && !this.disputed(t) && this.atWar(s, src, t));
    if (!targets.length || u[0] + u[1] < 1) return;
    const btCap = this.commitCap(s, src);
    if (btCap < 1) return;
    const p = this.ask({ kind: "breakthrough", side: s, src, max: [...u], cap: Number.isFinite(btCap) ? btCap : undefined, options: targets.map((t) => ({ t, suggest: this.commitFor(s, src, t) })) });
    if (!p) return;
    if (!targets.includes(p.t)) throw new Error("That breakthrough is not possible");
    const commit = [Math.max(0, Math.min(p.l | 0, u[0])), Math.max(0, Math.min(p.h | 0, u[1]))];
    if (commit[0] + commit[1] < 1) return;
    if (commit[0] + commit[1] > btCap) throw new Error("One unit must stay behind in a home region");
    this._inBt = true;
    try { this.battle(s, src, p.t, commit, 0, null, "Breakthrough"); } finally { this._inBt = false; }
  }

  // ADVICE FOR THE PLAYER (the Tip button, Easy mode). Up to 3 suggestions for the question q, each with a short
  // reason. They come from the computer player's own way of judging a position (opValue, evalAttack, threat),
  // so a tip is "what the computer would do in your place". This only READS the game: no dice, no changes.
  // Each tip is { text, why, act, card, pick }: act is the screen button it leads to, card a card id to show,
  // pick the exact choice the tip means (used by the test that plays a whole game by following the tips).
  hints(s, q) {
    const out = [], nm = (r) => this.reg[r].name, o = OTHER[s];
    const add = (text, why, act = null, card = null, pick = undefined) => { if (out.length < 3) out.push({ text, why, act, card, pick }); };
    if (q.kind === "secretpick") {                                    // (rules version 41) which secret objectives to keep: those that score most in practice
      const best = [...q.options].sort((x, y) => secretWorth(this, s, y) - secretWorth(this, s, x)).slice(0, q.n);
      const nm = (k) => SECRET_TEXT[s][k][0], pc = (k) => Math.round(100 * (SECRET_RATE[s][k] ?? 0));
      add(`Keep ${best.map(nm).join(", ")}`, best.map((k) => `${nm(k)} scores in about ${pc(k)}% of computer games`).join("; "), null, null, best);
      return out;
    }
    if (q.kind === "bombe") {                                         // Bombe: 2 cards of the Axis hand, or 2 Axis face-down defence cards
      const backs = this.enemyFaceDown(s).length;
      if (q.options.includes("facedown") && backs) add("Look at the Axis face-down cards", `They have ${backs} you have not seen, and you learn where they are`, null, null, "facedown");
      else add("Look at 2 cards of the Axis hand", "They have no face-down card for you to turn", null, null, q.options.includes("hand") ? "hand" : q.options[0]);
      return out;
    }
    if (q.kind === "polishcard") {                                    // set-up: which Polish card to lay face down
      const id = q.options[Math.floor(q.options.length / 2)];
      add(`Lay ${this.allCards[id].name}`, "Any of the three is as good as another: the Axis must guess, and are right 1 time in 3 unless they spend an Intelligence action to look", null, id, id);
      return out;
    }
    if (q.kind === "wayin") {                                         // Fall Weiss: its way in
      const dom = q.seen !== null && q.seen !== undefined ? POLISH[this.allCards[q.seen].name] : null, way = q.options.find((w) => w !== dom);
      add(`Go in ${WAY_IN[dom ? way : "land"]}`, dom ? `Your Intelligence saw ${this.allCards[q.seen].name}: the Poles are ready for an attack ${WAY_IN[dom]}` : "A blind guess: the Poles are ready for one of the three, so this is safe 2 times in 3", null, null, dom ? way : "land");
      return out;
    }
    if (q.kind === "holdspot") {                                      // where a one-region defence card goes
      const r = q.suggest;
      add(`Protect ${nm(r)}`, this.holdNeed(s, r) ? `A stronger enemy at war stands next to it (${Math.round(this.warThreat(r, s))} against your ${this.units(r, s)})` : "No region of yours is in real danger; this is the most exposed", "spot:" + r, null, r);
      return out;
    }
    if (q.kind === "plantkeep") {                                     // an unused face-down card: back into the hand, or let it go
      const nmc = this.allCards[q.card].name, hot = !q.decep && this.holdArea(s, this.allCards[q.card]).some((r) => this.reg[r].ctrl === s && this.disputed(r));
      if (q.decep) {                                                  // (rules version 39) a deception card: worth keeping for an operation still to come
        const ops = this.hand[s].some((x) => x !== FRICTION && (x.kind === "op" || x.kind === "bigop")) || !!this.reserve[s];
        if (ops) add(`Take ${nmc} back`, "You hold an operation it can fool next season", null, null, true);
        else add(`Let ${nmc} go`, "You hold no operation for it to fool, and it would fill a place in your hand", null, null, false);
        return out;
      }
      if (hot) add(`Take ${nmc} back`, "A battle is already under way where it protects, so an attack next season is likely", null, null, true);
      else add(`Let ${nmc} go`, "It would fill a place in your hand (one new card fewer) and cost another week to lay; most laid cards are never attacked", null, null, false);
      return out;
    }
    if (q.kind === "react") {
      const nmc = this.allCards[q.card].name;
      if (q.when === "defend") { if (q.cap >= 0.2) add(`Play ${nmc}`, `The attack on ${nm(q.t)} is ${Math.round(100 * q.cap)}% to capture; this makes it 1 harder`, null, null, true); else add("Keep the card", `The attack is only ${Math.round(100 * q.cap)}% to capture as it is`, null, null, false); }
      else if (q.when === "worek") add(`Play ${nmc}`, `${nm(q.t)} is disputed instead of captured`, null, null, true);
      else if (q.when === "blitz") add(`Play ${nmc}`, `One free attack from ${nm(q.t)} while the enemy is off balance`, null, null, true);
      else add("Play Dynamo", "Up to 3 of your beaten units reach Britain as light units; otherwise they retreat or are lost when France falls", null, null, true);
      return out;
    }
    if (q.kind === "headline") {                                      // headlines expansion: which headline to remove
      const theirs = q.options.filter((n) => HEADLINE[n].side !== s).sort((a, b) => HEADLINE[b].stars - HEADLINE[a].stars);
      const own = q.options.filter((n) => HEADLINE[n].side === s).sort((a, b) => HEADLINE[a].stars - HEADLINE[b].stars);
      if (theirs.length) add(`Remove ${theirs[0]}`, `It is the strongest headline on the table for the ${SIDE[o]} (${HEADLINE[theirs[0]].effect})`, null, null, theirs[0]);
      else add(`Remove ${own[0]}`, "Every headline left helps you, so give up the weakest", null, null, own[0]);
      return out;
    }
    const force = (c) => [c[0] ? `${c[0]} light` : "", c[1] ? `${c[1]} heavy` : ""].filter(Boolean).join(" and ");
    // what an attack can expect to roll: [attacker, defender]
    const expect = (src, t, commit, bonus) => {
      const d = this.reg[t], fr = FRONTAGE[d.terr] ?? 3, [dl, dh] = d.ctrl === N ? [d.gar, 0] : d.u[o];
      return [this.expRoll(s, commit[0], commit[1], fr) + (d.ctrl === N ? bonus : this.mods(s, t, bonus)), this.expRoll(o, dl, dh, fr)];
    };
    const oddsWhy = (src, t, commit, bonus) => {
      const [a, d] = expect(src, t, commit, bonus);
      return `You can expect to roll about ${a.toFixed(1)} against ${d.toFixed(1)}. Winning by 2 captures it.`;
    };
    // the big operation the side is short of resources for (the computer saves up for it)
    const saving = () => {
      let best = null;
      for (const c of [...this.hand[s], ...this.row[s], ...(this.reserve[s] ? [this.reserve[s]] : [])]) {
        if (c === FRICTION) continue;
        if (!this.botShuns(s, c) && (c.kind === "bigop" || c.kind === "warplan") && c.pre(this, s) && !this.canPayCard(s, c, this.effectiveCost(s, c)) && (!best || c.prio > best.prio)) best = c;
      }
      return best;
    };
    const short = (c) => { const cost = this.effectiveCost(s, c); return ["oil", "materials", "cash"].map((k, i) => (cost[i] > this.res[s][i] ? `${cost[i] - this.res[s][i]} more ${k}` : "")).filter(Boolean).join(" and "); };

    if (q.kind === "battle" || q.kind === "breakthrough") {
      // From 22 Dec 2026 the tip works from the exact odds (battleOdds) and suggests the force with the best chance
      // (bestCommit), not the smaller force the computer player would send: in Adam's game 47770 the old tip said
      // "2 heavy" into Poland (24% to capture) when all four units were 87%. The computer's own play is unchanged.
      const bonus = q.kind === "battle" ? q.bonus : 0, pc = (v) => Math.round(100 * v) + "%";
      // tip_battle: "bot" (+ tip_battle_side) — a TEST switch, 25 Dec 2026. The tip picks the battle the way the computer picks
      // its own (bestAttack, with the same "good enough" lines), so it leads with the strong stack, attacks on into a capital
      // that falls in two steps, and stops where the computer would stop. The force is the computer's, unless a different
      // force has a clearly better chance to capture (the lesson of 22 Dec: never advise 24% when 87% is on offer).
      if (q.kind === "battle" && this.R.tip_battle === "bot" && (!this.R.tip_battle_side || this.R.tip_battle_side === s)) {
        const [bb, bv] = this.bestAttack(s, q.options.map((x) => [x.src, x.t, !!x.act]), bonus);
        let thresh = bb && this.reg[bb[1]].ctrl === N ? -1.5 : -0.3;
        if (bb && q.label === "Local Offensive") thresh = 0.6;
        if (bb && s === L && HOME.A.includes(bb[1]) && this.era() === 1) thresh = Math.max(thresh, 1.5);
        if (q.must) thresh = -99;
        if (bb && bv >= thresh) {
          const [src, t, act] = bb, i = q.options.findIndex((x) => x.src === src && x.t === t), x = q.options[i];
          let commit = act ? [...this.reg[t].u[s]] : [Math.min(bb[3][0], x.max[0]), Math.min(bb[3][1], x.max[1])];
          if (!act) {
            const bc = this.bestCommit(s, src, t, bonus, x.max);
            if (commit[0] + commit[1] < 1 || bc.o.cap > this.battleOdds(s, src, t, commit, bonus, false).cap + 0.01) commit = bc.commit;
            const cap = this.commitCap(s, src); while (commit[0] + commit[1] > cap && commit[0] > 0) commit[0]--; while (commit[0] + commit[1] > cap && commit[1] > 0) commit[1]--;
          }
          const od = this.battleOdds(s, src, t, commit, bonus, act), left = act ? 1 : this.units(src, s) - commit[0] - commit[1];
          add(`Attack ${nm(t)}${act ? "" : " from " + nm(src)} with ${force(commit)}`, `${pc(od.cap)} to capture, ${pc(od.dis)} disputed, ${pc(od.rep + od.held)} thrown back.${left === 0 ? ` It leaves ${nm(src)} empty.` : ""}`, "opt:" + i, null, { src, t, l: commit[0], h: commit[1] });
        } else add("Stop here", bb ? `Your best attack, on ${nm(bb[1])}, is more likely to cost you units than to gain ground.` : "There is nothing worth attacking.", "stop", null, null);
        return out;
      }
      const scored = q.options.map((x, i) => {
        const src = q.kind === "battle" ? x.src : q.src, act = !!x.act;
        let commit = act ? [...this.reg[x.t].u[s]] : this.bestCommit(s, src, x.t, bonus, q.kind === "battle" ? x.max : q.max).commit;
        // tip_commit: "strong" (a TEST switch, 25 Dec 2026, found by the tip-follower test). bestCommit sends the SMALLEST force with
        // the best chance, so a certain capture was advised with one unit: the Axis walked into the Low Countries with 1 light
        // unit, could not go on into France and lost the Low Countries again. With the switch, when the larger force the
        // cautious computer would send (commitFor) captures just as surely, the tip advises that force instead.
        if (!act && this.R.tip_commit === "strong" && (!this.R.tip_commit_side || this.R.tip_commit_side === s)) {      // tip_commit_side: for that side only
          const mx = q.kind === "battle" ? x.max : q.max, cz = this.commitFor(s, src, x.t, bonus, null).map((v, i) => Math.min(v, mx[i]));
          if (cz[0] + cz[1] > commit[0] + commit[1]) {
            const oc = this.battleOdds(s, src, x.t, cz, bonus, false), ob = this.battleOdds(s, src, x.t, commit, bonus, false);
            if (oc.cap >= ob.cap - 0.01 && oc.rep <= ob.rep + 0.01) commit = cz;
          }
        }
        const od = this.battleOdds(s, src, x.t, commit, bonus, act);
        const left = act ? 1 : this.units(src, s) - commit[0] - commit[1];
        return { x, i, src, commit, od, left, v: od.cap - od.rep - 0.5 * od.held + (this.objectives.has(x.t) ? 0.15 : 0) + (x.t in INCOME ? 0.08 : 0) };
      }).sort((a, b) => b.v - a.v);
      const why = (b) => `${pc(b.od.cap)} to capture, ${pc(b.od.dis)} disputed, ${pc(b.od.rep + b.od.held)} thrown back.${b.left === 0 ? ` It leaves ${nm(b.src)} empty.` : ""}`;
      // tip_two_step (TEST): a capital that falls in two steps (London, Moscow, Berlin, and Paris until France falls)
      // cannot be captured from outside in one battle, so "disputed" IS the first step. Such an attack is worth advising when it
      // is more likely than not to get in. Before, the tip said "Stop here" at the gates of Paris with 62% to get in.
      const twoStep = (b) => this.R.tip_two_step && !b.x.act && b.src !== b.x.t && this.R.capital_rule && (CAPITALS3.includes(b.x.t) || (this.R.paris_two && b.x.t === "W2" && !this.flags.france_fallen));
      const worth = (b) => b.od.cap >= 0.35 || (b.od.cap + b.od.dis >= 0.65 && b.od.rep + b.od.held <= 0.2) || (twoStep(b) && b.od.dis >= 0.5);
      const act = (b) => (q.kind === "battle" ? "opt:" + b.i : "bt:" + b.x.t), pick = (b) => ({ src: b.src, t: b.x.t, l: b.commit[0], h: b.commit[1] });
      const best = scored[0];
      if (best && (worth(best) || q.must)) {
        add(`Attack ${nm(best.x.t)}${best.x.act ? "" : " from " + nm(best.src)} with ${force(best.commit)}`, why(best), act(best), null, pick(best));
        const next = scored[1];
        if (next && next.od.cap >= 0.5) add(`Or attack ${nm(next.x.t)}${next.x.act ? "" : " from " + nm(next.src)} with ${force(next.commit)}`, why(next), act(next), null, pick(next));
      } else add(q.kind === "battle" ? "Stop here" : "No breakthrough", best ? `Your best attack, on ${nm(best.x.t)} with ${force(best.commit)}, is only ${pc(best.od.cap)} to capture and ${pc(best.od.rep + best.od.held)} to be thrown back: more likely to cost you units than to gain ground.` : "There is nothing worth attacking.", "stop", null, null);
      return out;
    }
    if (q.kind === "buy") {
      const save = saving(), cash = this.res[s][2];
      const pool = sortBy(q.options.map((x) => ({ ...x, c: this.allCards[x.id] })).filter((x) => x.c.prio > 0 && !this.eventOver(x.c)), (x) => [-x.c.prio, x.price]);
      const spare = save ? sum(this.res[s]) - sum(this.effectiveCost(s, save)) : 99;
      const pick = pool.find((x) => cash >= x.price || spare >= x.price);
      // rules version 7: the free card (q.bonus), and the swap (q.give) when the weakest card in the hand is worse than the card on offer
      const key = (x) => [this.opValue(s, x), x.prio, value(x)], less = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
      const weak = q.give && pick ? sortBy(q.give.map((id) => this.allCards[id]), key)[0] : null;
      if (q.bonus) {
        const free = pool[0];
        if (free) add(free.price ? `Take ${free.c.name} for ${free.price}` : `Take ${free.c.name} for nothing`, `The most useful card on offer. It goes ${q.top ? "on top of your deck, so you draw it next" : "to your discard pile"}.`, null, free.id, free.id);
        else add("Take nothing", "Nothing on offer is worth a place in your deck.", null, null, null);
      }
      // (fixed 25 Dec 2026, found by the tip-follower test) only when THIS offer may be swapped (x.swap: the full price can be paid),
      // and the tip names the full price a swap costs. Before, the tip could suggest a swap the game then refused.
      else if (weak && pick.swap && less(key(weak), key(pick.c))) add(`Swap ${weak.name} for ${pick.c.name} (${pick.full ?? pick.price})`, `${pick.c.name} comes straight into your hand, to play this season; ${weak.name} is your weakest card and goes to your discard pile. One swap a season.`, null, pick.id, { swap: pick.id, give: weak.id });
      else if (pick) add(`Buy ${pick.c.name} for ${pick.price}`, "The most useful card on offer that you can afford. It goes on top of your deck, so you draw it next.", null, pick.id, pick.id);
      else add("Don't buy", save ? `Keep your resources for ${save.name}: you still need ${short(save)}.` : "Nothing on offer is worth its price right now.", null, null, null);
      return out;
    }
    if (q.kind === "place") {                                         // rules version 7: operations into the open row
      const ops = sortBy(q.options.map((id) => this.allCards[id]), (c) => -c.prio), c = ops[1];
      if (c) add(`Place ${c.name} in your operations row`, `You hold ${ops.length} operations. In the row it can still be played, and its place in your hand is filled with a new card at once. The ${SIDE[o]} can see it; keep ${ops[0].name} in hand as your surprise.`, null, c.id, c.id);
      else add("Place nothing", `${ops[0].name} is your only operation: in your hand the ${SIDE[o]} cannot see it coming.`, null, null, null);
      return out;
    }
    if (q.kind === "redeploy") {
      const m = this.R.move_phase, b = this.actionMove(s, { free: true, range: m.range, max: m.max, dry: true });
      if (b) add(`Move ${force([b.l, b.h])} from ${nm(b.from)} to ${nm(b.to)}`, `${nm(b.to)} is under more threat than it can hold, and ${nm(b.from)} can spare them.`, null, null, b);
      else add("Make no move", "No region next to your spare units needs them.", null, null, null);
      return out;
    }
    if (q.kind === "scout" && q.pile) {                              // rules version 8: the fallen pile, before the deck
      const best = maxBy(q.options.map((id) => this.allCards[id]), (c) => [this.opValue(s, c), c.prio, value(c)]);
      if (this.opValue(s, best) > 1.2 || best.prio >= 4) add(`Take ${best.name} from the fallen pile`, "A card you can see and choose beats three you cannot: it comes straight into your hand.", null, best.id, best.id);
      else add("Look at your deck instead", "Nothing in the fallen pile is worth a Scout right now.", null, null, null);
      return out;
    }
    if (q.kind === "scout") {
      const best = maxBy(q.options.map((id) => this.allCards[id]), (c) => [this.opValue(s, c), c.prio, value(c)]);
      add(`Keep ${best.kind === "region" ? nm(best.name.slice(7)) + " (region card)" : best.name}`, this.opValue(s, best) > 1.2 ? "Its event is worth playing now." : "The most useful of the three: the strongest card, or the one worth most as resources.", null, best.id, best.id);
      return out;
    }

    // ---- q.kind === "action"
    const hand = this.hand[s].filter((c) => c !== FRICTION), R = this.R, save = saving(), reserve = save ? this.effectiveCost(s, save) : [0, 0, 0];
    if (q.friction) add("Clear the Friction card", "It sits in your hand doing nothing and takes the place of a real card. 1 week.", "ask:friction", null, { a: "friction" });
    // 1. the best events (at most two)
    const holds = (name) => [...this.hand[s], ...this.decks[s], ...this.disc[s], this.reserve[s]].some((c) => c && c !== FRICTION && c.name === name);
    const events = q.events.filter((e) => e.ok).map((e) => ({ e, c: this.allCards[e.id], v: this.opValue(s, this.allCards[e.id]) }))
      .filter((x) => x.v > 1.2)
      .filter((x) => x.c.kind === "bigop" || x.c.kind === "warplan" || this.canPayCard(s, x.c, x.e.cost, reserve) || x.v >= 4)   // don't spend what a big operation needs
      .filter((x) => !(x.c.name === "Romanian oil grab" && holds("Romania joins")))                                    // Romania can be had without a war
      .sort((a, b) => b.v - a.v);
    for (const x of events.slice(0, 2)) {
      const free = sum(x.e.cost) === 0;
      add(`Play ${x.c.name}`, `${x.v >= 4 ? "A strong play now" : x.v >= 2.5 ? "A good play now" : "Worth playing now"}${free ? ", and it is free" : ""}. ${x.e.weeks} week${x.e.weeks === 1 ? "" : "s"}.`, "tipcard:" + x.c.id, x.c.id, { a: "event", id: x.c.id });
    }
    // 2. a fight already under way
    let fight = null, fv = 0.4;
    for (const t of q.attack) {
      const d = this.reg[t], fr = FRONTAGE[d.terr] ?? 3;
      const v = this.expRoll(s, d.u[s][0], d.u[s][1], fr) - this.expRoll(o, d.u[o][0], d.u[o][1], fr) + this.mods(s, t, 0) + (this.objectives.has(t) ? 0.5 : 0);
      if (v > fv) { fight = t; fv = v; }
    }
    if (fight) add(`Attack in ${nm(fight)}`, `Both sides have units there and the odds favour you. 1 oil, ${q.weeks.attack} weeks.`, "ui:attack", null, { a: "attack", r: fight });
    // 3. build where you are weakest
    if (q.build.length && this.res[s][1] - reserve[1] >= 2) {
      const r = this.mostThreatened(s, q.build.map((b) => b.r));
      const near = Math.round(this.threat(r, s)), here = this.units(r, s);
      const site = q.build.find((b) => b.r === r), mat = this.res[s][1];
      const h = Math.max(0, Math.min(site.heavy, Math.floor(mat / 2), site.n)), l = Math.max(0, Math.min(site.light, site.n - h, mat - 2 * h));
      add(`Build in ${nm(r)}`, near > here ? `Your most exposed industry region: about ${near} enemy units within reach and ${here} of yours there. ${q.weeks.build} weeks.`
        : `Spare materials are partly lost at the season's end, and new units there back up your front. ${q.weeks.build} weeks.`, "ui:build", null, { a: "build", r, l, h });
    }
    // 4. the Strategic Reserve, or a card for its resources
    const keep = hand.filter((c) => (c.kind === "bigop" || c.kind === "op") && c.prio >= (R.prep_bot_prio ?? 4));
    if (keep.length && this.reserve[s] === null && q.reserve.includes(keep[0].id)) {
      add(`Put ${keep[0].name} in the Strategic Reserve`, "Played from there in a later season it gets +1 in its first battle. 1 week.", "tipcard:" + keep[0].id, keep[0].id, { a: "reserve", id: keep[0].id });
    } else if (hand.length) {
      const c = minBy(hand, (c) => [this.opValue(s, c), c.prio]);
      const name = c.kind === "region" ? nm(c.name.slice(7)) + " (region card)" : c.name;
      add(`Play ${name} for its resources`, save ? `You are saving for ${save.name} and still need ${short(save)}.`
        : `${c.kind === "region" ? "A region card has no event" : "Its event is the least useful in your hand right now"}. 1 week${q.resources.length && this.buyOffers(s).length ? ", and you may then buy a card" : ""}.`, "tipcard:" + c.id, c.id, { a: "res", id: c.id });
    }
    // 5. a track, with resources to spare
    if (q.invest.length && sum([0, 1, 2].map((i) => Math.max(0, this.res[s][i] - reserve[i]))) >= 4) {
      const want = { wair: 2, atl: 1, eair: 1, ch: 2, mair: 1, bomb: 99, med: 1 };
      const k = sortBy(q.invest, (k) => -(k === "bomb" ? 0.5 : (want[k] ?? 1) - this.track[k] * this.trackDir(s)))[0];
      const NAME = { wair: "Western air", eair: "Eastern air", mair: "Mediterranean air", ch: "Channel naval", atl: "Atlantic naval", bomb: "Bombing", med: "Mediterranean naval" };
      add(`Invest in ${NAME[k]}`, `${k.endsWith("air") ? "Holding an air track gives you an extra die in every battle in that theatre" : "The track where a step helps you most"}. 2 resources, ${q.weeks.invest} weeks.`, "ui:invest", null, { a: "invest", k });
    }
    if (q.scout) add("Scout", `Look at the top 3 cards of your deck and take the best into your hand. ${q.weeks.scout} week.`, "ask:scout", null, { a: "scout" });
    if (!out.length) add("End your season", "There is nothing useful left to do with the weeks and resources you have.", "ask:pass", null, { a: "pass" });
    return out;
  }

  // Scout: look at the top 3 cards of the deck, take one into the hand, the other two go to the bottom.
  humanScout(s) {
    // rules version 8: a side with a fallen pile (the Axis) may take one card from it instead of looking at the deck.
    // Asked first, { kind: "scout", pile: true, options }; null = look at the top of the deck as usual.
    const pile = this.fallen[s].filter((c) => !this.expired(c) && !this.finished(c));
    if (pile.length) {
      const id = this.ask({ kind: "scout", side: s, pile: true, options: pile.map((c) => c.id) });
      if (id !== null && id !== undefined) {
        const c = pile.find((x) => x.id === id);
        if (!c) throw new Error("That choice is not possible: that card is not in the fallen pile");
        removeFirst(this.fallen[s], c); this.hand[s].push(c); this.pileTaken[s]++;
        this.say(`  ${SIDE[s]} scout the market's fallen cards: take ${c.name}`);
        return true;
      }
    }
    if (this.decks[s].length < 3) {
      this.decks[s] = [...this.disc[s], ...this.decks[s]]; this.disc[s] = [];
      this.rng.shuffle(this.decks[s]);
    }
    const deck = this.decks[s];
    const top = deck.slice(-3).filter((c) => c !== FRICTION && !this.expired(c));
    if (!top.length) { this.say(`  ${SIDE[s]} scout: nothing to keep`); return false; }
    this.seen++;                                         // (the top cards are shown: see this.seen)
    const id = this.ask({ kind: "scout", side: s, options: top.map((c) => c.id) });
    const best = top.find((c) => c.id === id) || top[0];
    removeFirst(deck, best); this.hand[s].push(best);
    const rest = deck.length >= 2 ? deck.slice(-2) : [];
    for (const c of rest) removeFirst(deck, c);
    deck.unshift(...rest);
    this.say(`  ${SIDE[s]} scout: keep ${best.name}`);
    return true;
  }

  // minor_strips variant. INFLUENCE: pay (1 cash by default) to move one neutral minor a step towards your side.
  // It stops at Leaning: a minor still only joins through its card or by being invaded. A lean gives nothing by
  // itself; it makes the other side's card for that country cost extra (see effectiveCost).
  // COMPUTER PLAYER: only the Allies have a use for it, because every card that brings a minor in is an Axis card
  // (Romania joins, Hungary joins, and Marita for Bulgaria). The Allies lean the most valuable one still neutral.
  // The Axis just pays the extra, which is cheaper than spending an action to push the country back.
  influence(s) {
    const ms = this.R.minor_strips, price = ms.cost ?? [0, 0, 1];
    const use = ms.allied_use ?? 1;                      // how often the computer Allies use it (1 = whenever they can)
    if (s !== L || use <= 0 || !this.flags.west_war || !this.canPay(s, price)) return false;
    if (use < 1 && this.rng.random() >= use) return false;
    const c = ["Romania", "Hungary", "Bulgaria"].find((k) => !this.flags["joined_" + k] && this.align[k] < 1 && this.reg[COUNTRIES[k][0]].ctrl === N);
    if (!c) return false;
    this.pay(s, price);
    this.shift(c, s, 1, false, "Allied influence");
    return true;
  }

  // Week limits this season: 12, +2 per other major power at war on your side, +1 for the Axis.
  weekLimits() {
    const T = this.R.time_track, [base, per] = T.per_power;
    // axis_week_extra (Adam, 22 Dec 2026): 1 more Axis week a season, to bring the game back level. b4_from = the
    // first season this and the eased Seelöwe and Mercury apply (for games saved before them).
    // axis_week_span [first, last] (optional): the seasons in which the extra week applies (all of them when not given)
    const span = this.R.axis_week_span || [0, 99];
    const extra = this.t >= (this.R.b4_from ?? 0) && this.t >= span[0] && this.t <= span[1] ? this.R.axis_week_extra || 0 : 0;
    return { A: base + per * (this.powers(A) - 1) + (T.axis_bonus || 0) + extra, L: base + per * (this.powers(L) - 1) };
  }

  // One season of action turns on the time track: whoever is furthest behind acts next.
  // The season is run in steps so a screen can show each action:
  //   startSeason(t)  - draws, bombing, forced cards, initiative; sets up the week clocks
  //   stepAction()    - ONE action by whoever is furthest behind; returns "A", "L" or null when both have finished
  //   endSeason()     - cut-off, deliveries, upkeep, US opinion, era scoring; returns the result text if the game is over
  stepAction() {
    const sc = this.season;
    while (!(sc.done.A && sc.done.L) && sc.guard < 120) {
      sc.guard++;
      const live = [A, L].filter((x) => !sc.done[x]);
      const s = minBy(live, (x) => [sc.clock[x], x === sc.first ? 0 : 1]);
      if (sc.clock[s] >= sc.limit[s]) { sc.done[s] = true; continue; }
      this._tc = 1;
      // the computer player, or the human's next choice (see NeedChoice at the top of this file)
      // FOR THE SCREEN ONLY: when game.turnLog is a list, each action is written down (who, which log lines, the
      // map before and after) so the screen can show the opponent's move step by step. Nothing here affects play.
      const tr = this.turnLog && this.log.length >= (this.battleFrom || 0) ? { side: s, from: this.log.length, before: this.snap() } : null;
      // (FOR THE SCREEN ONLY, two-player game: whose action is under way and where in the log it began. If the game stops for a
      // question in the middle of it, these stay set, so the other player's screen knows the action is not finished yet.)
      this.turnOpen = this.log.length; this.turnSide = s;
      if (!this.isH(s)) this.seen++;                 // (the computer acts: see this.seen)
      if (!(this.isH(s) ? this.humanTurn(s) : this.takeTurn(s))) { this.turnOpen = null; sc.done[s] = true; continue; }
      this.turnOpen = null;
      if (tr) { tr.to = this.log.length; tr.weeks = this._tc; tr.after = this.snap(); this.turnLog.push(tr); }
      if (this.isH(s) && this.afterHuman) this.afterHuman(s);   // lets the screen tell the player's own changes from the other side's
      this.turns++;
      sc.clock[s] += this._tc;
      sc.last = { side: s, weeks: this._tc };
      return s;
    }
    return null;
  }

  // ============================================================ season phases
  forcedPhase() {
    const f = this.flags;
    // RULES AS WRITTEN (switch italy_1940; off = the simulator's behaviour): the Forced card "Italy enters the war"
    // comes into play at the fall of France OR in Summer 1940 (t = 4), whichever is first, and must be played by
    // Autumn 1940. seed() does nothing if the card is already waiting or already played. Without the switch the
    // card only comes from the fall of France, so Italy can enter years late or never.
    if (this.R.italy_1940 && this.t === 4) this.seed("Italy enters the war", A, 1);
    if (this.t === 6 && !f.dnach_seeded) { f.dnach_seeded = true; this.forced.push(["Drang nach Osten", A, 6, 12]); }
    if (this.t === 10) this.forced.push(["Total War", A, 10, 15]);
    if (this.R.stand_fast && this.t === 9 && f.ussr_war && !f.sf_seeded) { f.sf_seeded = true; this.forced.push(["Stand fast order", A, 9, 10]); }
    if (this.us >= 10 && !f.us_war && !f.seeded_dow) { f.seeded_dow = true; this.seed("Declaration of war on the US", A, this.t < 15 ? 15 - this.t : 0); }
    for (const fc of [...this.forced]) {
      const [name, s, seeded, dl] = fc;
      if (this.t < seeded) continue;
      let p = this.R.forced_p ?? 0.35; // chance a seeded card is drawn this season
      if (["War in the West", "Drang nach Osten", "Declaration of war on the US"].includes(name) && this.R.backstop_deadline) p = 0; // backstops wait for their deadline
      if (this.t >= dl || this.rng.random() < p) {
        this.forced.splice(this.forced.indexOf(fc), 1); this.usedOnce.add(name);
        this.resolveForced(name, s);
      }
    }
  }

  resolveForced(name) {
    const f = this.flags;
    this.say(`Forced card: ${name}`);
    switch (name) {
      case "War in the West":
        if (!f.west_war) {
          f.west_war = true; this.opinion(-1, "Allies declare war first");
          for (const c of ["Spain", "Sweden", "Turkey"]) this.shift(c, A, 1, false, "Allies declare war first");
          this.say("Britain and France declare war");
        } else this.gain(L, [0, 1, 0]);
        break;
      case "Italy enters the war":
        f.italy_war = true; this.say("Italy enters the war");
        for (const n of ["Italian invasion of Egypt", "Greco-Italian War"]) this.unlock(A, n);
        if (this.R.parallel_war) this.forced.push(["Parallel war", A, this.t, this.t + this.R.parallel_war]);
        if (this.R.marita_italy) this.unlock(A, "Marita");
        break;
      case "Arsenal of Democracy": this.opinion(1, "Arsenal of Democracy"); break;
      case "Chamberlain resigns": f.chamberlain = this.t + 1; break;
      case "Bombs on London": this.unlock(L, "Berlin raid"); break;
      case "Drang nach Osten":
        if (!f.ussr_war) this.ussrEnters("Soviet pre-emptive strike (Allied choice at deadline)");
        else this.gain(A, [1, 0, 0]);
        break;
      case "Total War": f.total_war = true; break;
      case "Parallel war": this.parallelWar(); break;
      case "Declaration of war on the US": this.usEnters("Axis declaration"); break;
      case "Halt order": if (!f.france_fallen) f.halt = this.t; break;
      case "Stand fast order":
        this.addFriction(A, 1);
        if (this.R.stand_fast === 2) for (const [r, d] of Object.entries(this.reg)) if (r.startsWith("E") && d.ctrl === A) d.hold = 1;
        break;
      case "Second front demanded":
        if (!this.westernOp) { this.vp += 1; this.addFriction(L, 1); this.say("No second front yet: Axis +1 VP"); }
        break;
    }
  }

  // Strategic bombing: the Axis discards 1 card per 3 bombing steps (at most 2) at the start of the season.
  bombingPhase() {
    const [div, cap] = this.R.bomb_discard;
    let n = Math.min(cap, Math.floor(Math.max(0, this.track.bomb) / div));
    if (this.flags.dispersed) n = Math.max(0, n - (this.R.dispersed_stack ? Math.min(2, this.flags.dispersed) : 1));
    this.discardWorst(A, n);
    if (this.flags.oilcampaign && this.res.A[0] > 0) this.res.A[0] -= 1;
  }

  // Cut-off regions lose 1 unit; a region holding only enemy units changes hands.
  cutoffPhase() {
    for (const s of [A, L]) {
      const sup = this.suppliedSet(s), o = OTHER[s];
      for (const [r, d] of Object.entries(this.reg)) {
        if (this.units(r, s) > 0 && !sup.has(r) && (d.ctrl === s || this.disputed(r))) {
          this.takeLosses(d.u[s], 1);
          this.say(`  ${SIDE[s]} cut off in ${d.name}: -1 unit`);
        }
      }
      for (const d of Object.values(this.reg)) if (d.ctrl === s && tot(d.u[s]) === 0 && tot(d.u[o]) > 0) d.ctrl = o;
    }
  }

  // Strategic Reserve: keep half of what's unspent (at least 3), plus savings for one big operation.
  carryLimit() {
    const K = this.R.carry ?? 0;
    for (const s of [A, L]) {
      const pool = this.res[s];
      const save = this.R.buildup ? this.bigOpReserve(s) : [0, 0, 0];
      const keep = [0, 1, 2].map((i) => Math.min(save[i], pool[i]));
      const rest = [0, 1, 2].map((i) => pool[i] - keep[i]);
      let k = this.R.carry_half ? Math.max(K, Math.floor(sum(rest) / 2)) : K;
      for (const i of sortBy([0, 1, 2], (i) => -rest[i])) { const x = Math.min(k, rest[i]); keep[i] += x; k -= x; }
      for (let i = 0; i < 3; i++) pool[i] = keep[i];
    }
    if (!this.flags.ussr_war) { // the Soviet pool keeps 3
      const S = this.res.S, keep = [0, 0, 0];
      let k = K;
      for (const i of sortBy([0, 1, 2], (i) => -S[i])) { const x = Math.min(k, S[i]); keep[i] = x; k -= x; }
      this.res.S = keep;
    }
  }

  // A region card follows control of its region: captured = into the captor's discard pile.
  syncRegionCards() {
    for (const [r, c] of Object.entries(this.regionCards)) {
      const ctrl = this.reg[r].ctrl, own = ctrl === A || ctrl === L ? ctrl : null;
      if (c.side === own) continue;
      if (c.side) {
        for (const pile of [this.decks[c.side], this.disc[c.side], this.hand[c.side]]) { const i = pile.indexOf(c); if (i >= 0) pile.splice(i, 1); }
        if (this.reserve[c.side] === c) this.reserve[c.side] = null;
      }
      c.side = own;
      if (own) this.disc[own].push(c);
    }
  }

  // Deliveries for next season (the only resources that don't come from cards).
  incomePhase() {
    const f = this.flags, R = this.R;
    for (const s of [A, L]) {
      const t = [0, 0, 0];
      if (s === A) {
        if (f.pact && !f.ussr_war) t[0] += 1;                      // German-Soviet Pact: oil
        if (f.trade && !f.ussr_war) t[1] += 1;                     // Trade Agreement: materials
        if (f.fourpower > 0 && !f.ussr_war) { t[0] += 1; t[1] += 1; f.fourpower -= 1;
          // fourpower_unit (TEST): "the Allies place +1 Soviet unit each delayed season": 1 light unit in the most threatened Soviet home region
          if (R.fourpower_unit) { const su = Object.keys(this.reg).filter((r) => NATION[r] === "SU" && this.reg[r].ctrl === L && this.room(r, L) > 0), r = su.length ? this.mostThreatened(L, su) : null; if (r) { this.reg[r].u.L[0] += 1; this.printStats.fourpower++; } } }
        if (f.total_war) t[1] += 2;
        if (f.speer) t[1] += 1;
        let cut = R.no_bomb_cut ? 0 : Math.floor(this.track.bomb / 2); // (before v45, bombing also cut Axis deliveries)
        if (f.dispersed) cut = R.dispersed_stack && f.dispersed >= 2 ? 0 : Math.floor(cut / 2);
        t[1] = Math.max(0, t[1] - cut);
        if (f.oilcampaign && !R.oilcampaign_once) t[0] = Math.max(0, t[0] - 1);   // (oilcampaign_once, TEST: only the 1 oil at the start of the season, as printed)
        const si = this.stripIncome(A); t[1] = Math.max(0, t[1] + si[1]);
      } else {
        if (!f.west_war) {                                         // rearmament in each pre-war season
          const rearm = R.rearm || [0, 1, 1];
          t[1] += rearm[1]; t[2] += rearm[2];
          if (R.rearm_unit) this.reg.W2.u.L[0] += R.rearm_unit;
        }
        const si = this.stripIncome(L); t[1] += si[1]; t[2] += si[2];
        if (this.track.atl <= -1 && !R.no_atl_cash) t[2] -= 1;     // U-boat losses (the cash loss is off from v45)
        if (this.track.atl <= -2) t[1] -= 1;
        if (this.us >= 4 && !f.us_war && this.res.L[2] >= 1) { this.res.L[2] -= 1; t[1] += 1; } // Cash and Carry
        const amts = [0, ...(R.ll_amts || [1, 2, 3])];             // Lend-Lease, printed on the US track
        const amt = f.us_war ? amts[3] : this.us >= 12 ? amts[2] : this.us >= 9 ? amts[1] : 0;
        const ll = [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 2, 0], [2, 2, 0]][amt];
        for (let i = 0; i < 3; i++) t[i] += ll[i];
        if (amt && f.ll_card) t[1] += 1;
        if (amt && f.ussr_war && R.ll_mode === "routes") {
          if (this.reg.E7.ctrl === L && this.track.atl > -2) t[1] += 1; // Arctic convoys
          if (f.persian) t[1] += 1;                                     // Persian Corridor
        }
        if (f.us_war) {                                            // US war production card
          const us = R.us_income_stage[String(Math.min(3, Math.max(2, this.era())))];
          for (let i = 0; i < 3; i++) t[i] += us[i];
        }
      }
      for (let i = 0; i < 3; i++) this.res[s][i] = Math.max(0, this.res[s][i] + t[i]);
    }
    if (f.us_war) {                                                // US units arrive in Britain
      let [ul, uh] = R.us_units_stage[String(Math.min(3, Math.max(2, this.era())))];
      const [rl, rh] = this.cubeRoom(L);
      ul = Math.max(0, Math.min(ul, rl)); uh = Math.max(0, Math.min(uh, rh));
      this.reg.W1.u.L[0] += ul; this.reg.W1.u.L[1] += uh;
    }
    if (R.soviet_build) this.sovietBuild();
    if (R.italy_pool) this.italianBuild();
  }

  // Track upkeep: 1 oil for each air or naval track held at level 2+, or it slips 1 step.
  upkeepPhase() {
    for (const tr of ["wair", "eair", "mair", "ch", "med", "atl"]) {
      for (const s of [A, L]) {
        const lvl = this.holds(s, tr, 1) ? Math.abs(this.track[tr]) : 0;
        if (lvl < 2) continue;
        if (this.res[s][0] >= 1) this.res[s][0] -= 1;
        else { this.res[s][0] = 0; this.moveTrack(tr, OTHER[s], 1); }
      }
    }
  }

  // US opinion: +1 every season; milestones; war at 15 or by spring 1943.
  usPhase() {
    if (this.flags.us_war) return;
    this._usPush = 0;
    if (this.track.atl <= -2 && (!this.R.atl_us_yearly || this.t % 4 === 2)) this.opinion(1, "U-boats in the Atlantic");
    const warAt = this.R.us_war_at ?? 12;
    if (this.flags.us_stall !== this.t) this.us = Math.min(warAt, this.us + 1);
    for (const [k, msg] of [[6, "Destroyers for Bases"], [12, "Shoot on sight"]]) {
      if (this.us >= k && !this.usMilestones.has(k)) { this.usMilestones.add(k); this.moveTrack("atl", L, 1); this.say(`US milestone: ${msg}`); }
    }
    if (this.us >= warAt) this.usEnters("opinion track");
    if (this.t >= 15) this.usEnters("backstop spring 1943");
  }

  // Each side retires 3 cards at an era end (never region cards).
  retire() {
    const n = this.R.retire_n || 0;
    if (!n) return;
    for (const s of [A, L]) {
      const pool = sortBy(this.decks[s].filter((c) => c !== FRICTION && c.kind !== "region"), (c) => [c.era >= this.era(), c.prio, value(c)]);
      for (const c of pool.slice(0, n)) { removeFirst(this.decks[s], c); this.removed.push(c); }
    }
  }

  // New-era track drift. Rules v45 switch it off (no_escalation); it is kept for older rule sets.
  escalation() {
    if (this.R.no_escalation) return;
    if (this.track.wair > 0) this.moveTrack("bomb", L, 1);
    this.moveTrack("atl", this.track.atl >= 0 ? L : A, 1);
    this.moveTrack("ww", A, 1);
    this.say("Escalation: bombing/Atlantic move towards their leaders; Wonder Weapons +1");
  }

  // ============================================================ the season in steps
  startSeason(t) {
    const R = this.R;
    this.t = t;
    // initiative_note (rules version 32, Adam 26 Dec 2026): the Axis extra week is "the initiative"; say so when it ends
    if (R.initiative_note && R.axis_week_span && (R.axis_week_extra || 0) > 0 && t === R.axis_week_span[1] + 1)
      this.say("THE TIDE TURNS: the Axis lose the initiative, and have 1 week fewer each season from now on");
    // (rules version 41, secret_choice) a person who plays the Allies chooses their secret objectives after seeing the opening
    // hand and BEFORE laying the Polish card, so the Polish card waits until then (it uses no dice when a person lays it).
    const polishLate = !!(R.secret_choice && this.isH(L));
    if (t === 0 && R.polish_guess && !polishLate) this.layPolishCard();
    if (t === 0 && R.headlines) headlinePhase(this, "1939");          // headlines expansion: the setup headlines
    if (t === 10 || t === 18) {
      this.clearExpired(); this.newEra(); this.retire(); this.escalation();
      if (R.headlines) headlinePhase(this, t === 10 ? "1942" : "1944"); // headlines expansion: the era decks
      newEraObjectives(this);
    }
    if (t === 4 || t === 14 || t === 21) this.clearExpired();
    this.swappedNow = { A: [], L: [] };
    this.swapFinished();
    this.clearReserve();
    this.clearMarkets();
    if (R.market_slide && t > 0 && t !== 10 && t !== 18) for (const s of [A, L]) {            // (market_slide, test) the oldest card falls off the end
      if (this.market[s].length < (R.market_size ?? 5)) continue;
      // end "pile" (Adam, 24 Dec 2026: "could scout action also be about searching through the market discards deck?"): the
      // fallen card lies face up in a pile beside its side's market; a Scout may take one card from that pile instead of
      // looking at the top of the deck (see scout).
      const end = typeof R.market_slide.end === "object" ? R.market_slide.end[s] : R.market_slide.end;
      // need_new (a TEST switch, 24 Dec 2026): a card falls only when a new card is waiting in the supply to take its place
      if (R.market_slide.need_new && !this.eraPool[s].length) continue;
      // end "cycle" (Adam, 24 Dec 2026, by voice: "when it falls off, it goes to the bottom of the deck to go back into the market
      // again"): the fallen card goes under its market's supply and comes round again, so sliding never empties a market.
      // A card whose event is over or whose date has passed does not cycle: it leaves the game.
      const c = this.market[s].shift(), cyc = end === "cycle" && !this.expired(c) && !this.finished(c);
      if (cyc) this.eraPool[s].unshift(c); else (end === "discard" ? this.disc[s] : end === "pile" ? this.fallen[s] : this.removed).push(c);
      this.slid[s]++; this.refillMarket(s);
      this.say(`${c.name} falls off the ${SIDE[s] === "Axis" ? "Axis" : "Allied"} market${cyc ? " (to the bottom of the market's supply)" : end === "pile" ? " (to the fallen pile: a Scout may take it)" : end === "discard" ? " (to the discard pile)" : " and leaves the game"}`);
    }
    if (R.signals) {                                                                 // (signals, test) who leads, and the Atlantic edge
      const v = this.track.sig, s = v > 0 ? L : v < 0 ? A : null;
      if (s) { this.sigStats.led[s]++; if (R.signals.atl && Math.abs(v) >= R.signals.atl && this.track.atl * this.trackDir(s) < 3) { this.moveTrack("atl", s, 1); this.sigStats.atl[s]++; this.say(`Signals: the ${SIDE[s]} read the other side's naval traffic; the Atlantic moves one step their way`); } }
    }
    this.cashedNow = { A: [], L: [] };
    // row_place (a TEST switch, off in the game; Adam, 24 Dec 2026, by voice: "you decide which operations go in that row
    // as a way of freeing them out of your hand ... there's only so many you can place ... a strategic reserve, but one
    // that is open that everyone can see", three slots, perhaps different for the two sides). row_place = { A: n, L: n,
    // keep }: after drawing, each side may move operations from its hand face up into its row, for nothing, while it has
    // fewer than n cards there that it placed itself. They are played from the row like any row card, and a used slot
    // can be filled again next season; the hand is filled up again at once. The cards the rules already put in the row do not count. The computer keeps its
    // best `keep` operations (1 unless said) in hand, for the face-down Reserve, and places the rest, best first.
    // --- draw up to hand size (cards left from last season stay in hand)
    this.capturedNow = { A: null, L: null };
    for (const s of [A, L]) {
      this.actionsCount[s] = {};
      this.draw(s, Math.max(0, this.handSize(s) - this.hand[s].length));
    }
    if (t === 0 && R.secret_choice && this.human) {       // (rules version 41) set-up: the person keeps 3 of their 5 secret objectives
      setupSecretChoice(this);
      if (R.polish_guess && polishLate) this.layPolishCard();
    }
    if (R.row_place) for (const s of [A, L]) {
      if (this.isH(s)) continue;
      const cap = R.row_place[s] || 0; let placed = this.row[s].filter((c) => c._placed).length;
      const ops = sortBy(this.hand[s].filter((c) => c !== FRICTION && ["op", "bigop", "warplan"].includes(c.kind)), (c) => -c.prio);
      for (const c of ops.slice(R.row_place.keep ?? 1)) { if (placed >= cap) break; removeFirst(this.hand[s], c); c._placed = true; this.row[s].push(c); placed++; this.rowPlaced[s]++; this.say(`  ${SIDE[s]} place ${c.name} face up in their operations row`); }
      this.draw(s, Math.max(0, this.handSize(s) - this.hand[s].length));          // the freed places in the hand are filled at once
    }

    // phoney_build (a TEST switch, off in the game; Adam, 24 Dec 2026: "2" = look for a balanced way to hold Fall Gelb
    // back). While the West may not yet be attacked (gelb_from), the Allies use the quiet seasons too: at the start of
    // each season up to that one, n light units arrive in Northern France (the BEF and French mobilisation), if Britain
    // and France are at war, France stands, and there is room.
    if (R.phoney_build && t >= 1 && t <= (R.gelb_from || 0) && this.flags.west_war && !this.flags.france_fallen && this.reg.W2.ctrl === L) {
      const n = Math.min(R.phoney_build, this.room("W2", L), this.cubeRoom(L)[0]);
      if (n > 0) { this.reg.W2.u[L][0] += n; this.say(`  Allies build up in Northern France: +${n} light (the quiet season)`); }
    }
    if (R.bomb_discard) this.bombingPhase();
    this.seasonHooks();
    this.forcedPhase();
    if (t === 0 && R.pact_setup) { // the German-Soviet Pact starts in play
      // no_pact (a TEST switch; Adam, 23 Dec 2026: an alternate version where eastern Poland does not go to the USSR):
      // the Moscow talks collapse, so the pact card leaves the game unplayed. No partition of Poland (Fall Weiss may take
      // both Polish regions), no Soviet oil each season, no Trade Agreement, no Baltic pressure.
      for (const c of [...this.hand.A]) if (c.name === "German-Soviet Pact") {
        removeFirst(this.hand.A, c); this.removed.push(c);
        if (R.no_pact) this.say("The Moscow talks collapse: there is no German-Soviet pact"); else this.playEvent(A, c);
      }
    }
    // --- initiative: higher card value; ties go to the Axis if the stored VP is below 0, else the Allies
    let first = A;
    if (t > 0) {
      const top = (s) => Math.max(0, ...this.hand[s].filter((c) => c !== FRICTION).map(value));
      const va = top(A), vl = top(L);
      first = va > vl ? A : vl > va ? L : this.vp < 0 ? A : L;
    }
    // the week clocks for this season's time track
    this.season = { first, limit: this.weekLimits(), clock: { A: 0, L: 0 }, done: { A: false, L: false }, guard: 0, last: null };
    if (t > 0 && R.season_headline) this.season.first = this.seasonHeadline();          // (test) the season headline decides the initiative
    this.lastFirst = this.season.first;
    this.season.cashed = { ...this.autoWeeks };                                      // weeks already used by cashed region cards
    for (const s of [A, L]) this.season.clock[s] += this.autoWeeks[s];
    this.autoWeeks = { A: 0, L: 0 };
    if (this.marketOn() && R.market_phase.when === "start") this.marketPhase();
    if (this.moveOn() && R.move_phase.when === "start") this.movePhase();
  }

  endSeason() {
    const R = this.R, t = this.t;
    if (R.plant_return) this.plantsHome(); else if (this._plants.length) this._plants = this._plants.filter((p) => p.polish && !p.sprung);
    for (const d of Object.values(this.reg)) { if (["stay", "wait", "once"].includes(this.R.planted) && d.plant && (d.plant === d.ctrl || d.ctrl === N) && d.hold) continue; d.hold = 0; d.plant = null; d.plantNo = 0; d.plantSeen = false; }   // (planted "stay": a face-down card waits for its battle)
    if (this.marketOn() && R.market_phase.when === "end") this.marketPhase();
    if (this.moveOn() && R.move_phase.when === "end") this.movePhase();
    this.cutoffPhase();
    this.carryLimit();
    this.syncRegionCards();
    this.incomePhase();
    this.upkeepPhase();
    this.stripDrift();
    this.usPhase();
    if (t in ERA_END) {
      const e = ERA_END[t], before = this.vp;
      scoreObjectives(this, e);
      this.say(`ERA ${e} SCORING: VP ${before} -> ${this.vp}`);
      if (this.vp >= R.thresholds[String(e)]) return (this.result = `Axis win (VP ${this.vp} at end of Era ${e})`);
      if (R.allied_early != null && e < 3 && this.vp <= -R.allied_early) return (this.result = `Allied win (early, VP ${this.vp} at end of Era ${e})`);
    }
    if (t === 23) return (this.result = this.vp <= (R.allied_win_at ?? 0) ? `Allied win (VP ${this.vp} in spring 1945)` : `Draw (VP ${this.vp} in spring 1945)`);
    return null;
  }

  // ============================================================ the whole game (computer v computer)
  // (for a human's game the screen runs the same loop itself: see NeedChoice at the top of this file)
  run() {
    for (let t = 0; t < 24; t++) {
      this.startSeason(t);
      while (this.stepAction()) { /* keep taking actions until both sides have finished */ }
      const result = this.endSeason();
      if (result) return result;
    }
    return this.result;
  }
}

// The VP marker as the board shows it. The engine's number is 2 higher than the board
// (engine 1 = "Allied 1", the starting space), so the board value is vp - 2.
export function vpBoard(vp) { return vp - 2; }
export function vpLabel(vp) {
  const b = vp - 2;
  return b > 0 ? `Axis +${b}` : b < 0 ? `Allied ${-b}` : "0";
}
