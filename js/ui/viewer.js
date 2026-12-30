// viewer.js — WATCH MODE: the computer plays both sides and you step through the game.
//
// How it fits together (VB terms: this file is the form's code, the engine is a class module):
//   * `g` is one game, made by the rules engine in js/engine/game.js.
//   * press() asks the engine for ONE more step: an action by one side, or the change of season.
//   * render...() functions then redraw the screen from `g`. Nothing on screen is stored anywhere else,
//     so the screen can never disagree with the game.
//   * A game is fully decided by its game number (the "seed"). To go BACK one step the viewer simply
//     replays the game from the start to one step earlier. That takes a few thousandths of a second.

import { Game, FRICTION, vpLabel, NeedChoice, isDefenceCard, isDeceptionCard, projectOf, PROJECT_NAME, POLISH, WAY_IN } from "../engine/game.js";
import { PLAN_WEST, POLISH_SETUP } from "../engine/poland.js";                    // the Polish guessing game (rules version 38)
import { DRAFT_CARDS, DRAFT_UNLOCKS, DRAFT_NAMES } from "../engine/drafts.js";   // draft cards: shown in the card review only
import { DESERT_CARDS, DESERT_UNLOCKS, DESERT_NAMES } from "../engine/desert.js";  // the six desert war cards (rules version 19)
import { objectiveBoard, SECRET_TEXT, secretInfo } from "../engine/objectives.js";
import { A, L, ADJ, DICE, REGIONS, SEAADJ, FRONTAGE, INCOME, HOME, INDUSTRY, NATION, SEASON_NAMES, ERA_OF, ERA_END } from "../engine/map.js";
import { MapView, counter, CUBE, LEAN_TOKEN } from "./mapview.js";
import { summary } from "./cardsummary.js";
import { explain } from "./explain.js";
import { SUCCESSORS, SUCCESSOR_CARDS } from "../engine/successors.js";
import { HEADLINE, DECK_TITLE } from "../engine/headlines.js";
import { TECH, TECH_NEXT, ANSWER_LINKS } from "../engine/techtree.js";
import { opening, dispatch, facts } from "./newsreel.js";
import { HL_NEWS } from "./headlinenews.js";
import { loadCards, cardFace, fitCardText, tokens, stock, CLOCK, design, setLive, photoCredits } from "./cardface.js";
import { openStore, newCode, tidyCode } from "../net/store.js";               // two-player games: the shared record (28 Dec 2026)

// ---------------------------------------------------------------- small helpers
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const SIDE = { A: "Axis", L: "Allies" };
const REGION = Object.fromEntries(REGIONS.map((r) => [r.id, r]));
const KIND = {
  op: "Operation", bigop: "Major operation", warplan: "War plan", prod: "Production", naval: "Naval", air: "Air",
  diplo: "Diplomacy", cmd: "Command", intel: "Intelligence", research: "Research", region: "Region card",
};
const SPEED_MS = [1500, 750, 230];          // auto-play: time between steps
const SAVE_KEY = "wwii-watch-v1";

// Resource pips as printed on the map: O oil, M materials, C cash.
// Oil is drawn as an oil drum with a drop, as on the map.
const BARREL = '<svg viewBox="4 2 32 36" aria-label="oil"><path d="M8 8 V32 A12 4 0 0 0 32 32 V8" fill="#1d1d1d" stroke="#7a847d" stroke-width="2"/>' +
  '<ellipse cx="20" cy="8" rx="12" ry="4" fill="#5a5a5a" stroke="#7a847d" stroke-width="2"/>' +
  '<path d="M20 15 C20 15 14.5 22 14.5 25.5 A5.5 5.5 0 0 0 25.5 25.5 C25.5 22 20 15 20 15 Z" fill="#e8e8e8"/></svg>';
const GIRDER = '<svg viewBox="3 4 34 32" aria-label="materials"><path d="M5 6 H35 V12 H23 V28 H35 V34 H5 V28 H17 V12 H5 Z" fill="#7d8794" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg>';
const pips = (r) => ["O", "M", "C"].map((k, i) => (k === "O" ? `<span class="pip O">${BARREL}</span>` : k === "M" ? `<span class="pip O">${GIRDER}</span>` : `<span class="pip ${k}">${k === "C" ? "$" : k}</span>`).repeat(Math.max(0, r[i]))).join("");

// Log lines carry the engine's VP number, which is 2 higher than the board. Show the board's wording instead.
function pretty(line) {
  return line
    .replace(/^ERA (\d) SCORING: VP (-?\d+) -> (-?\d+)/, (m, e, a, b) => `Era ${e} scoring: VP marker ${vpLabel(+a)} → ${vpLabel(+b)}`)
    .replace(/\((\d+) v (\d+)\)/, "(rolled $1 v $2)")
    // "2L 1H" is the engine's shorthand for units: say it in words
    .replace(/\b(\d+)L (\d+)H\b/, (m, l, h) => [+l ? `${l} light` : "", +h ? `${h} heavy` : ""].filter(Boolean).join(" and ") || "nothing")
    // secret objectives are logged by their short code: show the name printed on the card
    .replace(/^objective: secret (\w+) \((Axis|Allies)/, (m, key, side) => {
      const t = SECRET_TEXT[side === "Axis" ? "A" : "L"][key];
      return t ? `objective: secret, ${t[0]} (${side}` : m;
    });
}
// "[Summer 1939]   Axis build ..." -> { sub: true, text: "Axis build ..." }
function parseLine(raw) {
  const m = /^\[([^\]]*)\] (\s*)(.*)$/.exec(raw);
  if (!m) return { season: "", sub: false, text: raw };
  return { season: m[1], sub: m[2].length > 0, text: pretty(m[3]) };
}
// A little die and "×n": how many dice each side can roll in a region
const dice = (n) => `<span class="dice" title="${n} dice a side"><svg viewBox="0 0 20 20" aria-hidden="true">${CUBE}</svg>×${n}</span>`;
// The two-sided leaning token, as a small picture
const leanToken = (side) => `<svg class="leantok" viewBox="-26 -26 52 52" aria-label="leaning ${side === A ? "Axis" : "Allied"}">${LEAN_TOKEN[side]}</svg>`;
const lineHtml = (x) => `<li class="${x.sub ? "sub" : ""}${/^Era \d scoring/.test(x.text) ? " score" : ""}">${esc(x.text)}</li>`;

// ---------------------------------------------------------------- the state of the screen
const S = { seed: 1939, presses: 0, tab: "action", cardSide: A, speed: 1, sel: null, routes: false, terrain: false, flags: false, units: true, view: "map",
  easy: true,           // Easy mode: a Tip button suggests moves (the computer plays the same either way)
  hl: false,            // the headlines expansion (optional, chosen when a game is started; see js/engine/headlines.js)
  tough: false,         // the computer commits boldly to its attacks (see headlineRules())
  setB: false,          // "rule set B" (every game started from 23 Dec 2026; see headlineRules())
  tt: false,            // the technology tree (every game started from 23 Dec 2026, 06:30; see headlineRules())
  su1: false,           // one more light unit in every region that starts with units (games from 23 Dec 2026, 07:00)
  rv: 0,                // RULES VERSION of this game, for rule changes from 23 Dec 2026 07:20 on (see headlineRules()):
                        //   1 = eastern Poland is occupied by the USSR automatically; headlines come from two decks
  hw: false,            // the Axis extra week ends with 1941 (every game started after 22 Dec 2026 12:40; see headlineRules())
  news: true,           // the newsreel: the opening scene and a dispatch at the start of each season (flavour only)
  hlShown: 0,           // how many headline deals the player has been shown the result of (see hlPending())
  newsT: 0,             // the last season whose dispatch has been shown
  briefEra: 0,          // the last era whose objectives briefing has been shown (0 = none yet)
  newsFacts: null,      // the game as it stood at that dispatch (what the next one is compared with)
  human: null,          // the side a person plays: "A", "L", or null = watch mode (the computer plays both)
  rcFrom: 0,            // the season from which dead Reserve cards are put away (see reserve_clear in start())
  arFrom: 0,            // the season from which region cards are cashed as they are drawn (see auto_region in start())
  b4From: 0,            // the season from which the Axis have 1 more week and Seelöwe and Mercury are eased (with the Channel window)
  b3From: 0,            // the season from which armour quality 2 rerolls a die and the Mediterranean naval track can be invested in
  mvFrom: 0,            // the season from which there is a free move step after the market (move_phase)
  suFrom: 0,            // the season from which a finished card is replaced by its successor card (successors)
  oaFrom: 0,            // the season from which that covers every finished card, not only those that need France (over_all)
  orFrom: 0,            // the season from which an "event over" card leaves the game once played for resources (over_removed)
  mpFrom: 0,            // the season from which there is a market step and cashed region cards use no week (market_phase)
  choices: [] };        // every choice that person has made in this game, in order (this list IS the saved game)
// TWO-PLAYER GAMES (28 Dec 2026). S.two = null for a solo game, or { code, joined } for a game shared with another player:
//   code     the game's code in the shared store        joined   has the other player taken their seat yet?
// In a two-player game S.human is THIS iPad's seat ("A" or "L"); the engine is told that both sides are people.
// S.seenN = how many of the shared list's choices this player has been shown (what came after is played out on reopening).
S.two = null; S.seenN = 0;
let RULES = null;       // the rules settings (js/engine/rules_v45.json)
const S_DEFAULTS = JSON.stringify(S);   // (main screen) the settings as a brand-new page has them, for opening a different game
let g = null;           // the game
let last = null;        // what the latest step did (for the Action tab)
let over = false;       // true once the game has a result
let timer = 0;          // auto-play timer (0 = off)
let flashIds = [];      // regions changed by the latest step

// A tap on the map: while the player is choosing a region, a tap on a marked region chooses it;
// otherwise it opens (or closes) that region's details.
const map = new MapView($("stage"), $("mapSvg"), $("chips"), (id) => { if (id && tapChoice(id)) return; S.sel = S.sel === id ? null : id; renderSheet(); });

// ---------------------------------------------------------------- playing the game forward
// The Axis extra week lasts only until the end of 1941 (Adam, 22 Dec 2026). With the headlines on and the week all game,
// the game leaned to the Axis (Allied 42.1, Axis 46.9 over 4,000 games); ending it with 1941 is level whichever headline
// decks are used: none 45.5 / 43.7, setup 43.9 / 43.3, era decks 45.0 / 43.0, all 44.5 / 44.4. So it is the one rule for
// every game. S.hw is saved with the game: a game saved before this rule has no hw and keeps the week all game.
// TOUGH COMPUTER (Adam, 22 Dec 2026, option 4): the computer sends the force with the best chance and keeps only one
// unit behind where it used to keep a guard (engine: bot_commit "best1"); it used to send too little. Bold play favours
// the Axis, so in a tough game the Axis have no extra week: computer against computer, 4,000 games, Allied 43.3,
// Axis 45.2 (the cautious game is 45.5 / 43.7). Chosen under New game and saved with the game.
//
// RULE SET B (Adam, 23 Dec 2026: "1 yes"). Found by the overnight tests of 22–23 Dec: the old rules were level only while
// both sides attacked timidly; with bold attacks the Axis won 56 to 34. Set B is level either way (4,000 games each:
// bold computers 45.3 / 44.3, cautious 45.1 / 44.1). It is four rules, for every game started from now:
//   paris_two     until France falls, a win against Northern France from outside only breaks in; a second win takes it
//   leave_one     "home": an attack may not empty one of your own home regions (one unit stays behind)
//   weeks         the Axis have 2 extra weeks a season, all game (instead of 1 until the end of 1941)
//   dynamo_react  DUNKIRK: when Northern France falls the Allies may at once play Dynamo, wherever the card lies
// With set B the tough computer sends its best force ("best"); without it, as before ("best1", no Axis extra week).
// A game saved before set B keeps the rules it started with (S.setB is saved with the game).
let baseSecretVp = null;   // (rules version 41) the secret objectives' VP as loaded, so an older saved game gets its own values back
const headlineRules = () => {
  const B = !!S.setB;
  RULES.headlines = !!S.hl;
  RULES.paris_two = B; RULES.leave_one = B ? "home" : null; RULES.dynamo_react = B ? "any" : null;
  RULES.axis_week_span = B ? null : S.hw ? [0, 9] : null;
  RULES.axis_week_extra = B ? 2 : S.tough ? 0 : 1;
  RULES.bot_commit = S.tough ? (B ? "best" : "best1") : null;
  // THE TECHNOLOGY TREE (Adam, 23 Dec 2026: "6 yes, and any other tech trees"). js/engine/techtree.js lists the chains
  // (Panzer III -> Panzer IV -> Panther, Type VIIC -> Type IX -> Type XXI, and so on). A later card whose earlier card
  // has not been played as an event costs 1 more materials. Tested level: 44.6 / 44.7 over 4,000 games. The strict
  // version (the later card cannot be played at all) is also level, but the computer does not plan for it.
  // RULES VERSION 2 (Adam, 23 Dec 2026: "I prefer a strict tech tree, not one with spending more materials to cover a
  // gap"): the later card's event cannot be played until the earlier card has been played as an event. It can still
  // be played for its resources. Games begun under version 1 keep the extra-materials rule they started with.
  RULES.tech_tree = S.tt ? { mode: (S.rv || 0) >= 2 ? "strict" : "cost", chains: TECH } : null;
  // MORE UNITS AT THE START (Adam, 23 Dec 2026: "would more units on both sides add more agency?" ... "1 yes").
  // Every region that starts with units gets one more light unit (neutral garrisons stay as they are). There is more
  // to move, reinforce and hold back, and France falls about when it did (spring 1940 on average, not autumn).
  // 4,000 games: cautious computers 44.5 / 43.3 / 12.2, bold 46.3 / 42.3 / 11.4.
  RULES.start_extra = S.su1 ? { own: 1 } : null;
  // RULES VERSION 3 (Adam, 23 Dec 2026: "1" = make the game follow the card): when Strike West first is played, Fall Gelb
  // leaves the game, as the card has always said (engine: R.sw_removes_gelb). Games begun earlier keep both.
  RULES.sw_removes_gelb = (S.rv || 0) >= 3;
  // (NOT YET ADOPTED: still leans to the Allies in the computer tests) REACTION CARDS. Hold cards (Hold the Line, Polish air defence and
  //    their later cousins), Worek Plan and Blitzkrieg may also be played from the hand at the moment they matter
  //    (engine: R.reactions; question kind "react"). Dynamo already could.
  RULES.reactions = (S.rv || 0) >= 99;
  // RULES VERSION 1 (Adam, 23 Dec 2026: "1 automatic ... 3 yes"):
  //  - EASTERN POLAND: when Fall Weiss is played and the German-Soviet Pact is in force, the USSR occupies eastern Poland
  //    at once (it marched in on 17 September 1939, while Poland was still fighting). Before, the Allies had to play a card.
  //  - HEADLINES FROM TWO DECKS: three Axis-flagged and three Allied-flagged headlines are dealt, each side removes one,
  //    so two and two take effect (before: five at random, and in a quarter of deals all three in effect favoured one
  //    side). With headlines on, the Axis have 1 extra week, not 2: 44.3 / 44.3 / 11.4 over 4,000 games.
  const v = S.rv || 0;
  // RULES VERSION 4 (Adam, 24 Dec 2026: "2 adopt best pairing"): no attack in the West (Fall Gelb, Strike West first)
  // before Winter 1939/40, and the Axis extra weeks also start in Winter 1939/40. Until then the Axis played Fall
  // Weiss and Fall Gelb together in Summer 1939 in 69% of computer games. 22 pairings were tested; this one is level
  // with the bold computer (44.9 / 44.7) and costs the Allies a little against the cautious one (39.0 / 51.0, from
  // 40.0 / 48.5). Games begun earlier keep their rules.
  // RULES VERSION 5 (Adam, 24 Dec 2026: "Decision 1: 1"): UNLOCK = FETCH. A market card at the end of a tech chain
  // (Panzer IV after Panzer III, Type IX after Type VIIC, and so on: all 19 chains of js/engine/techtree.js) is no
  // longer dealt into the market at random. It is fetched into its side's market at the moment the earlier card is
  // played as an event; if its era has not begun it arrives when that era starts. So a card in your market can always
  // be played, and "unlocks" always means a card is fetched. Tested level: cautious 37.3 / 51.5, bold 45.9 / 43.1
  // (before: 39.0 / 51.0 and 44.9 / 44.7). Games begun earlier keep the old way.
  // RULES VERSION 6 (Adam, 24 Dec 2026: "Decision 2: 1"): the twelve ANSWER CARDS are fetched too. Heavy water plant
  // brings Heavy water sabotage into the Allied market, Overlord brings Activation of OB West into the Axis market, and
  // so on (ANSWER_LINKS in techtree.js). Tested level: cautious 37.0 / 52.4, bold 46.4 / 43.1.
  // RULES VERSION 7 (Adam, 24 Dec 2026: "1" = all three rules, balance as today). Three things to do at the start of a season:
  //  - THE CHOSEN OPERATIONS ROW: each side may lay operations from its hand face up in its row, for nothing, while it
  //    has fewer than three there that it placed itself. They are played from the row; the hand is filled up at once.
  //  - THE ALLIED SWAP: once a season, as one of their buys, the Allies may give up a card from the hand (never
  //    Friction), pay the full price, and take the market card straight into the hand.
  //  - THE FREE AXIS CARD: after their buys the Axis may take one market card for nothing, on top of their deck.
  //  Each rule alone moves the balance (the swap about 5.5 points to the Allies, the free card 2 and the row 3.5 to the
  //  Axis); together they cancel: cautious 37.0 / 53.2 and bold 46.7 / 43.6 over 4,000 games (before: 37.0 / 52.4 and
  //  46.4 / 43.1). Games begun earlier keep their rules.
  // RULES VERSION 8 (Adam, 24 Dec 2026: "1" = build it in). THE SLIDING MARKET. A market is a row from its oldest card to its
  // newest and the price follows the place: 2 less, 1 less, the printed price, the printed price, 1 more (never below 1).
  // At the start of each season (not when a new era replaces the market) the oldest card of a full market falls off and a
  // new card comes in at the dear end. An Axis card that falls goes to a face-up pile, and an Axis Scout may take one
  // card from that pile instead of looking at the deck; an Allied card that falls leaves the game. With the pile for both
  // sides the Allies gained about 5 points; this way it is level: cautious 36.7 / 53.7, bold 46.5 / 43.8.
  // RULES VERSION 9 (Adam, 24 Dec 2026: "1 and test"): THE GAME FOLLOWS THE ROMANIAN OIL GRAB'S PRINTED LINE "The USSR is alarmed:
  // Four-Power Pact can no longer be played". When the oil grab is played, the Four-Power Pact leaves the game wherever it lies.
  // Tested: cautious 38.3 / 52.0, bold 48.6 / 41.4 (before: 36.7 / 53.7 and 46.5 / 43.8), so 2 points towards the Allies. The
  // computer plays the oil grab in every game, so against the computer the Four-Power Pact is no longer seen.
  RULES.oilgrab_removes_fpp = v >= 9;
  // RULES VERSION 10 (Adam, 24 Dec 2026: "2 and test"): MERCURY'S HEAVY LOSSES. After Mercury's battle the Axis lose one more unit
  // (from Crete if they hold it with two or more, otherwise from Greece; a region is never emptied). The printed oil penalty on
  // later airborne cards is dropped. No change in balance: 38.4 / 51.8 and 48.9 / 41.2; Mercury is played in about 1 game in 10.
  RULES.mercury_losses = v >= 10;
  // RULES VERSION 11 (Adam, 24 Dec 2026: "Romania option 1"). The computer plays the Romanian oil grab straight after Fall Weiss
  // in every game. Two rules give it a price: (1) if its battle FAILS, Romania will not join the Axis: "Romania joins" can no
  // longer be played; (2) if it succeeds, the Ploesti region card "comes to the Axis damaged", as the card says: it pays 1 oil
  // less (1, not 2) for the rest of the game. Tested: cautious 41.1 / 49.1, bold 48.5 / 41.4 (before: 38.4 / 51.8, 48.9 / 41.2).
  RULES.oilgrab_hostile = v >= 11; RULES.oilgrab_damaged = v >= 11 ? 1 : null;
  // version 12 (Adam, 24 Dec 2026: "Apply Egypt light rolls"): in the battle of "Italian invasion of Egypt" the Axis heavy units roll the light die
  RULES.egypt_light_dice = v >= 12;
  // version 13 (Adam, 24 Dec 2026: "I'll go with your recommendation of both"): when Parallel war forces a card on Italy the first
  // battle must be fought, and Compass is unlocked only if the Egypt battle was fought. Tested: see port-notes.
  RULES.parallel_must_attack = v >= 13; RULES.answer_needs_battle = v >= 13 ? ["Italian invasion of Egypt"] : null;
  // version 14 (Adam, 24 Dec 2026, North Africa "Option 2"): the Afrika Korps is unlocked by the Egypt battle as well as by Compass,
  // and may be played while Libya is lost: its 2 heavy units land there. Tested (4,000): cautious 41.4 / 47.5, bold 50.8 / 39.7.
  RULES.afrika_early = v >= 14; RULES.afrika_land = v >= 14 ? {} : null;
  // version 15 (Adam, card 108 "option 1 and test"): the Winter War as printed: up to 2 battles, the attack at -1 in winter, and
  // Barbarossa +1 more if the Winter War was played. Tested with version 14: cautious 41.6 / 46.7, bold 49.4 / 40.7.
  RULES.winterwar_full = v >= 15;
  // version 16 (Adam, 24 Dec 2026: "Computer style go with your recommendation"): NOT a rule, the computer's own play. "Bold"
  // (keep nothing behind, send the smallest force with the best chance) proved the better style for the Allies and the worse
  // one for the Axis, against either opponent (4,000 games each). So the tough computer now plays bold only as the Allies and
  // cautious as the Axis. Each side at its better style: Allied 43.0 / Axis 47.2: the main balance test from now on.
  RULES.bot_commit_side = v >= 16 && S.tough ? "L" : null;
  // version 17 (Adam, 25 Dec 2026: "apply all recommend 8 printed rules"): eight lines printed on cards that the game had left
  // out. Each was tested alone (no measurable change) and all together: Allied 42.2 / Axis 48.5 on the main test (43.0 / 47.2 before).
  //   Marita: Barbarossa's bonus -1 in the same year.            StuG: the region it lands in defends +1 this season.
  //   Compass: +1 in every battle and 1 extra loss, until the Afrika Korps has come.
  //   Afrika Korps: 1 oil a season while Mediterranean naval is Allied 2+.   Four-Power Pact: 1 Soviet unit each delayed season.
  //   Convoy escorts: removes 1 Friction from the hand.           Balkan crisis: Finland stays out.   Oil campaign: 1 oil, not 2.
  for (const k of ["marita_delay", "fourpower_unit", "stug_defence", "compass_italian", "afrika_upkeep", "convoy_friction", "balkan_no_finland", "oilcampaign_once"]) RULES[k] = v >= 17;
  // version 18 (Adam, 25 Dec 2026, the desert, rule A: "1"): units may move across the Mediterranean unless the enemy holds its
  // naval track at 2 or more (before, a move needed your own side at 1 or more, so the Axis could never ship a unit to Libya).
  RULES.move_sea_open = v >= 18 ? ["med"] : null;
  // version 19 (Adam, 25 Dec 2026: "1" = put the six cards in): THE DESERT WAR CARDS (js/engine/desert.js). Regia Marina and
  // Fliegerkorps X (Axis, Era I market: Mediterranean naval +1), Taranto raid (the Allied answer to Regia Marina), Sonnenblume
  // and Gazala (Axis operations in Libya and Egypt), Operation Crusader (the Allied one). Main test 43.5 / 46.7 (44.8 / 45.1 before).
  // Older games do not have them: a saved game knows its cards by their place in the list, so the list must not change under it.
  RULES.extra_cards = (RULES.extra_cards || []).filter((x) => !DESERT_NAMES.includes(x.name));
  if (v >= 19) RULES.extra_cards.push(...DESERT_CARDS);
  // version 38 (Adam, 26-27 Dec 2026; claude/intelligence-screen-plan.md, step 3): THE POLISH GUESSING GAME. At set-up the Allies
  // lay ONE of three Polish cards face down (Polish air defence = air, the new Plan West = land, Worek Plan = sea); the other two
  // are put aside. When the Axis play Fall Weiss they choose its way in (or first spend an Intelligence action naming Warsaw to
  // see the card). A match: Poland defends at +1 that season and the Axis lose 1 more unit in the first battle.
  RULES.extra_cards = RULES.extra_cards.filter((x) => x.name !== PLAN_WEST.name);
  if (v >= 38) RULES.extra_cards.push(PLAN_WEST);
  RULES.polish_guess = v >= 38 ? true : null;
  // version 27 (Adam, 26 Dec 2026: "1", the never-played cards, card 4): PLOT EXPOSED is an answer card that comes to you.
  // When the Allies play July plot, Plot exposed goes on top of the Axis deck (it used to go into the Axis market, in the
  // last era, where even a person would rarely get to buy it). No balance change: 45.3 / 45.4 against 44.5 / 45.5 over
  // 2,000 games with the Allied computer made to play July plot in 46% of them. See claude/never-played-cards.md.
  // version 28 (Adam, 26 Dec 2026: "1", the never-played cards, card 8): the computer Allies now USE "Bribing Spanish generals".
  // It used to give the card almost no worth and never played it. card_val adds to what the computer thinks a card's event is
  // worth (and to the tips, which use the same sums). Played in about 4 games in 10; no change to the balance
  // (44.5 / 45.5 with and without, 2,000 games). Not a rule: the card itself is unchanged. See claude/never-played-cards.md.
  // version 29 (Adam, 26 Dec 2026: "I'd say 1", the never-played cards, card 10): SEELÖWE stays as a long shot for a person,
  // and the computer Axis stops taking a card it never plays: it takes Seelöwe only when the card's two track conditions
  // are already met (it used to take it in 67% of games and play it in none; now it takes it in 2%). Not a rule.
  RULES.seelowe_smart = v >= 29;
  // version 31 (Adam, 26 Dec 2026: "1", the rarely played cards): the computer Axis now USE three cards it undervalued:
  // Captured French plans, Margarethe / Panzerfaust and Activation of OB West (card_val = worth of the event to the computer,
  // card_prio = how keen it is to buy). Not a rule: the cards are unchanged. Balance over 8,000 games 45.0 / 44.8 (45.9 / 45.0 before).
  // version 32 (Adam, 26 Dec 2026: "1", the rarely played cards): SIX ALLIED ERA II SUPPORT CARDS DO TWICE AS MUCH, and the
  // computer Allies buy them. As printed they were weak buys: made to buy them the Allies lost about 3 points
  // (41.1 / 48.6 against 44.4 / 45.5); doubled, buying them costs nothing (44.3 / 45.6). Mincemeat and Double Cross are
  // left alone for the decoy-marker idea. See claude/rarely-played-cards.md.
  //   Ultra: Atlantic +2.  Hydra: Wonder Weapons 2 back.  Tito's partisans: the Axis lose 2 units in Yugoslavia.
  //   Russian partisans: twice.  Unconditional surrender: 2 Friction cards.  Recalled to active duty: 2 upgrades, 2 Friction removed.
  const twice = (k) => [["special", k], ["special", k]];
  const SUPPORT6 = ["Ultra", "Hydra (Peenemünde)", "Tito's partisans", "Russian partisans", "Unconditional surrender", "Recalled to active duty"];
  // version 34 (Adam, 26 Dec 2026: "1"): SIX ALLIED ERA III MARKET CARDS DO TWICE AS MUCH, and the computer Allies buy and
  // play them. They were weak buys (made to buy the printed cards, the Allies lost about 4 points). Finland surrenders,
  // Turkey declares war and French Resistance are all-or-nothing, so they stay as printed; Fortitude waits for the decoy idea.
  //   Crossbow: Wonder Weapons 2 back.  Transportation Plan: Bombing +2.  July plot: 2 Friction cards.
  //   Warsaw Uprising: +2 units.  Wolfram embargo: Spain 2 steps.  Hungary defects: Hungary loses 2 units.
  // 8,000 computer games, main test: 45.2 / 45.3 / 9.6 (rules version 33: 46.0 / 44.4 / 9.6). See claude/session-26-dec.md.
  const ERA3_SIX = { Crossbow: [["track", "ww", -2]], "Transportation Plan": [["track", "bomb", 2]], "July plot": twice("julyplot"), "Warsaw Uprising": twice("warsaw"),
    "Wolfram embargo": twice("wolfram"), "Hungary defects": twice("hu_out") };
  // version 35 (Adam, 27 Dec 2026: "1"): THREE FIXES FOR THIN AXIS LATE-WAR CARDS.
  //   Underground factories had the same effect as Dispersed production, which must be played before it, so it changed nothing.
  //   Now it STACKS: with both played, bombing makes the Axis discard 2 cards fewer each season (dispersed_stack).
  //   The computer Axis is taught Type XXI, V-1, V-2 and Underground factories (worth +2, keen to buy).
  // 8,000 computer games, main test: 44.9 / 45.7 / 9.5 (rules version 34: 45.2 / 45.3 / 9.6). See claude/session-26-dec.md.
  RULES.dispersed_stack = v >= 35 ? true : null;
  // version 36 (Adam, 27 Dec 2026; the plan is claude/intelligence-screen-plan.md, step 1): FACE-DOWN DEFENCE CARDS AND THE
  // INTELLIGENCE ACTION.
  //   The twelve defence cards (Hold the Line and its kind) are free in resources and take their 1 week. They are laid FACE
  //   DOWN: the enemy sees a card back only (planted "hidden"). A card lasts the season: the first battle against a region it
  //   protects turns it up, and it then works as printed. If nothing turns it up, its owner may take it back into hand at the
  //   season's end, or let it go (plant_return).
  //   Intelligence (intel): discard 1 card, 1 week, once a season (intel_once). Either name one enemy region, and see any
  //   face-down defence card protecting it (intel_regions), or look at the enemy's Strategic Reserve card.
  //   The computer lays a card only where a stronger enemy at war is next door (plant_bot "thrifty"), takes one back only if a
  //   battle is already under way where it protects (plant_keep "fight"), and uses Intelligence when it can spare a poor card
  //   (intel_bot 1).
  const FD = v >= 36;
  RULES.planted = FD ? "hidden" : null; RULES.plant_return = FD ? true : null; RULES.plant_bot = FD ? "thrifty" : null; RULES.plant_keep = FD ? "fight" : null;
  RULES.intel = FD ? true : null; RULES.intel_regions = FD ? true : null; RULES.intel_once = FD ? true : null; RULES.intel_bot = FD ? 1 : null;
  RULES.card_cost = FD ? { "Activation of OB Süd": [0, 0, 0], "Activation of OB West": [0, 0, 0], "Defence in depth": [0, 0, 0], "Fortress order": [0, 0, 0], "Gothic Line": [0, 0, 0] } : null;
  // version 39 (Adam, 27 Dec 2026, step 4 of claude/intelligence-screen-plan.md): THE DECEPTION CARDS. Mincemeat, Double Cross and
  // Fortitude are free, take 1 week and are laid FACE DOWN in the same row as the Allied defence cards (the Axis cannot tell
  // which is which). The card is turned up in the first battle of the Allies' next operation that season: the Axis defence
  // cards and the Atlantic Wall do not count against that operation, its first battle is +1, and an Axis face-down defence
  // card on a region it attacks is turned up and discarded. Unused at the season's end it may be taken back.
  // The computer does not buy these three cards, so the balance is the version 38 one.
  const DC = v >= 39;
  RULES.deception = DC ? "both" : null; RULES.deception_wall = DC ? true : null; RULES.deception_laid = DC ? true : null;
  if (DC) Object.assign(RULES.card_cost, { Mincemeat: [0, 0, 0], "Double Cross": [0, 0, 0], Fortitude: [0, 0, 0] });
  // version 37 (Adam, 27 Dec 2026; claude/intelligence-screen-plan.md, step 2): THE SPY CARDS DO WHAT THEY PRINT, AND SECRET PROJECTS.
  //   Looks: Bombe (2 cards of the Axis hand, or 2 Axis face-down defence cards), Ultra (the Axis hand), B-Dienst (the top 3
  //   Allied cards); what is seen stays listed until the season ends. Reserve looks: Captured French plans, Double Cross, Mechelen.
  //   Venlo incident (venlo): this season and the next an Allied Intelligence action costs 2 cards; this season the Allies
  //   cannot name a region, find a project or turn up face-down cards.
  //   Secret projects (secret_projects): the bomb (each side's) and the Axis rockets. Their cards are played face down and
  //   their tracks are hidden from the enemy until the project is FOUND: by an Intelligence action, or by Alsos / Operation
  //   Most III. Heavy water sabotage, Hydra and Crossbow need the project found; after one of them hits, it goes dark again.
  const SPY_EFF = { Bombe: [["special", "bombe"]], Ultra: [["track", "atl", 2], ["special", "look_hand"]], "B-Dienst": [["track", "atl", 1], ["special", "look_deck"]],
    "Captured French plans": [["special", "blitz"], ["special", "look_res"]], "Double Cross": [["special", "deception"], ["special", "look_res"]],
    "Captured plans (Mechelen incident)": [["special", "mechelen"], ["special", "look_res"]], "Venlo incident": [["special", "venlo"]] };
  const AXIS_LATE = v >= 35 ? ["Type XXI", "V-1", "V-2", "Underground factories"] : [];
  const ERA3_NAMES = [...(v >= 34 ? Object.keys(ERA3_SIX) : []), ...AXIS_LATE];   // (the cards the computer is taught at worth +2, keen to buy)
  RULES.card_eff = v >= 32 ? { Ultra: [["track", "atl", 2]], "Hydra (Peenemünde)": [["track", "ww", -2]], "Tito's partisans": twice("partisans_y"),
    "Russian partisans": twice("partisans_e"), "Unconditional surrender": twice("unc_surr"), "Recalled to active duty": twice("recalled"), ...(v >= 34 ? ERA3_SIX : {}), ...(v >= 37 ? SPY_EFF : {}) } : null;
  RULES.venlo = v >= 37 ? true : null; RULES.secret_projects = v >= 37 ? true : null;
  const AXIS_TAUGHT = { "Captured French plans": 2, "Margarethe / Panzerfaust": 2, "Activation of OB West": 2 };
  RULES.card_prio = v >= 31 ? { "Captured French plans": 4, "Margarethe / Panzerfaust": 4, "Activation of OB West": 4, ...(v >= 32 ? Object.fromEntries(SUPPORT6.map((n) => [n, 4])) : {}), ...Object.fromEntries(ERA3_NAMES.map((n) => [n, 4])) } : null;
  RULES.card_val = v >= 32 ? { "Bribing Spanish generals": 2, "Seelöwe": 20, ...AXIS_TAUGHT, ...Object.fromEntries(SUPPORT6.map((n) => [n, 2])), ...Object.fromEntries(ERA3_NAMES.map((n) => [n, 2])) } : v >= 31 ? { "Bribing Spanish generals": 2, "Seelöwe": 20, ...AXIS_TAUGHT } : v >= 30 ? { "Bribing Spanish generals": 2, "Seelöwe": 20 } : v >= 28 ? { "Bribing Spanish generals": 2 } : null;
  // version 30 (Adam, 26 Dec 2026: "I don't like that there is an objective to take Britain but technically it isn't even
  // feasible" ... "There needs to be a small risk it could happen to punish very bad allied play in neglecting the threat
  // entirely" ... "Let's go for one"). THE INVASION OF BRITAIN IS A SMALL BUT REAL RISK. Four things together:
  //   1. THE CHANNEL PORTS: when France falls, Channel naval moves 2 towards the Axis (ch_france).
  //   2. Seelöwe needs Western air at Axis 1 or more (it was 2). The track starts there, so the Allies must win the air war.
  //   3. The landing is two battles, the first at +1 (seelowe_ops); London is a capital and takes two won battles.
  //   4. Seelöwe lies on the Axis war plan row from the start (card_where, set with Plot exposed below), and the computer
  //      Axis go for it (sealion_bot, and card_val above).
  // London falls in 0.5% of computer games against the normal Allied computer, 1.8% against one that never contests Western
  // air or the Channel, 8.3% against one that also leaves Britain with 2 units (1,000 games each); before, never.
  // See the last section of claude/never-played-cards.md.
  //   5. To keep the game level (the redesign alone left the Axis about 4 ahead: 43.0 / 46.9 over 8,000 games), the redundant
  //      Allied card "Soviet occupation of eastern Poland" is NOT IN THE GAME (drop_cards). The occupation still happens by
  //      itself when Fall Weiss is played. With it dropped: 45.9 / 45.0. Adam, 26 Dec 08:12: "let's keep that Soviet takes
  //      East Poland card in reserve for future balance checks ... We can always add it back in if allies get a bit strong"
  //      (putting it back is worth about 2 points to the Axis).
  // version 36 (Adam, 27 Dec 2026: "1"): the card is BACK IN THE GAME. It was held in reserve as a lever for the Axis ("we can
  // always add it back in if allies get a bit strong"), and step 1 of the Intelligence plan left the Allies 2 points ahead.
  // 8,000 games: 44.9 / 45.6 / 9.6 with it, 46.0 / 44.0 / 10.0 without.
  // version 40 (Adam, 28 Dec 2026: "1"): the card is out again, and this time something clean takes its place. From 36 to 39 it
  // was back as the Axis's balance lever, but it could never be played: it only filled a place in the Allied hand until it was
  // cashed. Now, when the USSR occupies eastern Poland under the pact, the Axis receive SOVIET DELIVERIES once: +1 oil,
  // +1 materials, +1 cash (east_poland_gift). Tests in claude/report-28-dec.md: main game 45.3 / 45.5 / 9.4 over 8,000 games.
  RULES.drop_cards = (v >= 30 && v < 36) || v >= 40 ? ["Soviet occupation of eastern Poland"] : null;
  RULES.east_poland_gift = v >= 40 ? [1, 1, 1] : null;
  // version 41 (Adam, 28 Dec 2026; claude/secret-objectives-screen-plan.md): THE SECRET OBJECTIVES CHOICE SCREEN.
  //   secret_choice    a person chooses their own: 3 of 5 at set-up (after the opening hand is dealt), 1 of 3 at Era II and III.
  //   secret_keep      the computer keeps the objectives that score most in practice (VP x measured scoring rate), not the
  //                    ones with the biggest VP. That alone would move the game 5 points to the Axis, so:
  //   secret_vp        Fortress Europe 4 -> 2 VP and Neutral partners 2 -> 1 VP (45.6 / 44.0 / 10.5 over 8,000 games).
  //   intel_objectives the Intelligence action may show one enemy secret objective (a person only).
  const SO = v >= 41;
  if (!baseSecretVp) baseSecretVp = JSON.stringify(RULES.secret_vp || {});            // the VP values as the rules file has them
  RULES.secret_vp = JSON.parse(baseSecretVp);
  if (SO) { (RULES.secret_vp.A ??= {}).fortress = 2; RULES.secret_vp.A.neutral = 1; }
  RULES.secret_choice = SO ? true : null; RULES.secret_keep = SO ? "worth" : null; RULES.intel_objectives = SO ? true : null;
  RULES.ch_france = v >= 30 ? 2 : null;
  RULES.seelowe_air = v >= 30 ? 1 : 2;
  RULES.seelowe_ops = v >= 30 ? [2, 1] : null;
  RULES.sealion_bot = v >= 30;
  // version 33 (Adam, 26 Dec 2026: "Do we need to make some cards be added to hand they seem to arrive to late to make a
  // difference?" ... "1"): EVERY UNLOCK CARD GOES STRAIGHT INTO THE HAND (it used to go on top of the deck and be drawn next
  // season), and MARKET GARDEN needs Western air at Allied 1 or more (it was 2). Level: 46.0 / 44.4 over 8,000 games
  // (45.5 / 45.0 before). Unlock cards are played more: on average in 55% of games, from 50%. The hand can swell for a
  // season: its biggest in a game is typically 10 cards for the Axis and 9 for the Allies, 14 and 12 at the very most.
  // See claude/session-26-dec.md.
  RULES.unlock_hand = v >= 33 ? true : null;
  RULES.mg_air = v >= 33 ? 1 : null;
  RULES.card_where = v >= 30 ? { "Plot exposed": "unlock", "Seelöwe": "row", ...(v >= 38 ? POLISH_SETUP : {}) } : v >= 27 ? { "Plot exposed": "unlock" } : null;
  RULES.extra_unlocks = v >= 27 ? { ...DESERT_UNLOCKS, "July plot": [["A", "Plot exposed"]] } : v >= 19 ? DESERT_UNLOCKS : null;
  // version 20 (Adam, 25 Dec 2026: "decision 1"): "MOST THREATENED" COUNTS ONLY ENEMIES AT WAR WITH YOU. The region the hold cards
  // protect, and the region new units are placed in, is worked out from enemy armies that could attack it today. Before, Italian
  // units counted against France in 1939 and Soviet units against Germany before Barbarossa. Main test 44.5 / 46.0 (43.5 / 46.7 before).
  RULES.threat_at_war = v >= 20;
  // version 21 (Adam, 25 Dec 2026: "1"): ARMY OF EPIRUS AS PRINTED. Its +1 defence goes to Greece, not to the most threatened
  // Allied region wherever that is. No change to the balance (main test 44.5 / 45.9).
  RULES.epirus_greece = v >= 21;
  // (Adam, 25 Dec 2026: "1") THE BATTLE TIP ADVISES THE LARGER FORCE FOR THE AXIS. Not a rule and not tied to a version: it only
  // changes what the Tip says, so it applies to every game, old or new. Before, the tip advised the smallest force with the best
  // chance, and a player who followed the tips as the Axis walked into the Low Countries with one unit and never took France
  // (Axis won 18% of 120 games; with this, 42%). For the Allies the smaller force stays, as it does better for them.
  RULES.tip_commit = "strong"; RULES.tip_commit_side = "A";
  // (Adam, 25 Dec 2026: "1") THE BATTLE TIP KNOWS ABOUT TWO-STEP CAPITALS, for both sides. London, Moscow, Berlin, and Paris until
  // France falls, cannot be captured from outside in one battle: getting in ("disputed") is the first step. The tip now advises
  // such an attack when it is more likely than not to get in. Before, it said "Stop here" at the gates of Paris, and a player
  // following the tips took France by Summer 1940 in 13% of games (the computer 47%; with this 50%). Tips only.
  RULES.tip_two_step = true;
  // (Adam, 25 Dec 2026: "1") THE BATTLE TIP CHOOSES ITS ATTACK AS THE COMPUTER DOES, for both sides. It picks which battle to
  // fight with the computer's own rule (bestAttack and its "good enough" lines) and advises the computer's force, unless another
  // force has a clearly better chance to capture. A player following the tips then wins about 60% as the Axis and 67% as the
  // Allies (47% and 58% before). Tips only: no rule changes and the computer plays as before.
  RULES.tip_battle = "bot";
  // version 22 (Adam, 25 Dec 2026: "1"): ROMANIA JOINS ONLY ONCE FRANCE HAS FALLEN, AND COSTS MORE. The card stays in the Era I
  // market and may be bought at any time, but its event needs France fallen, and it is charged 1 oil + 2 cash (it was 1 cash;
  // romania_cost is the price BEFORE the standing "1 less" discount, so [2, 0, 2] is charged as 1 oil + 2 cash).
  // Why: waiting for Romania to join beat the Romanian oil grab by 7 points (Axis 53.1 against 45.9); now by about 2 (47.6).
  // The game with the oil grab is unchanged (44.5 / 45.9). See claude/variant-romania-routes.md.
  RULES.romania_after_france = v >= 22;
  RULES.romania_cost = v >= 22 ? [2, 0, 2] : null;
  // version 23 (Adam, 25 Dec 2026: "1"), not a rule but how the COMPUTER plays the Axis: in one game in three it leaves the
  // Romanian oil grab alone and waits for Romania to join, so games against the computer sometimes see Romania as an Axis ally
  // (17% of games) and the Four-Power Pact (9%). Which games is worked out from the game number, with none of the game's dice.
  // A person playing the Axis always keeps the choice. Balance: 44.1 / 46.2 over 8,000 games (44.5 / 45.7 grabbing every game).
  RULES.bot_wait_romania = v >= 23 ? 0.33 : null;
  // version 24 (Adam, 25 Dec 2026: "Option 1"), three things that belong together:
  //   1. THE ALLIED FALLEN PILE: a card that falls off the Allied market lies face up in a pile, and an Allied Scout may take
  //      one card from it instead of looking at the deck. The Axis have had this since version 8; now both sides do.
  //   2. ONE FEWER AXIS WEEK: the Axis have 1 extra week a season from Winter 1939/40, not 2 (14 weeks alone, 16 with Italy).
  //      With the headlines on they keep the 1 extra week they already had (see the end of this function).
  //   3. A STRONGER AXIS COMPUTER (not a rule): when another force has a clearly better chance to capture, the computer Axis
  //      sends it (engine: bot_better_force). The computer Allies already did. It used to send too little.
  // Why: the old balance (44 / 47) rested on that weak Axis computer; with it fixed the game leaned 38 / 52 to the Axis,
  // which is the game two good players get. With 1 and 2 it is level again: 45.8 / 44.0 over 8,000 computer games.
  // See section 10 of claude/offline-tests-25-dec.md.
  RULES.market_slide = v >= 8 ? { prices: [-2, -1, 0, 0, 1], end: { A: "pile", L: v >= 24 ? "pile" : "remove" } } : null;
  RULES.bot_better_force = v >= 24 && S.tough ? "A" : null;
  RULES.hand_buy = v >= 7 ? { only: L } : null;
  RULES.discard_buy = v >= 7 ? { n: 1, free: A, only: A, top: true } : null;
  // version 42 (Adam, 30 Dec 2026: "A"): NO MORE LAYING OPERATIONS. Versions 7 to 41 asked at the start of every season whether to
  // put operations from the hand face up on the table. Adam: "it's just adding additional complexity ... the choice feels empty at
  // start when it's always 1-2 local offensive cards". Operations now stay in the hand until played. War plans, and the operations
  // that open on the table, still lie there. Balance unchanged: 45.5 / 43.8 / 10.8 over 8,000 games (45.6 / 44.0 / 10.5 before).
  RULES.row_place = v >= 7 && v < 42 ? { A: 3, L: 3 } : null;
  RULES.unlock_market = v >= 6 ? { extra: ANSWER_LINKS } : v >= 5 ? {} : null;
  RULES.gelb_from = v >= 4 ? 2 : null;
  // version 25 (Adam, 25 Dec 2026: "1", the never-played cards, card 1): STRIKE WEST FIRST becomes a fair alternative opening.
  //   - it may be played from Autumn 1939 (Fall Gelb still waits for Winter 1939/40), until Spring 1940 as before;
  //   - after it, Fall Weiss may still be played against the Poland that has joined the Allies.
  // Why: as it was, opening in the West cost the Axis about 10 points (it lost Fall Weiss for good and sat idle for two
  // seasons): 54.9 / 34.8 against 44.5 / 45.5 for Poland first. With both changes 45.4 / 44.5 (computer made to open in
  // the West in every game, 2,000 games). The computer itself still opens in Poland. See claude/never-played-cards.md.
  // version 26 (Adam, 26 Dec 2026: "1", the never-played cards, card 2): DANZIG ULTIMATUM takes 1 week (it took a war plan's 3)
  // and no longer gives the Allies 1 materials. As printed, playing it before Fall Weiss cost the Axis 3 to 4 points
  // (48.3 / 42.6 against 44.5 / 45.5); now it is level (44.2 / 45.0), so it is a fair choice for a person: 1 cash and
  // 1 week for the Corridor attack (+1 in Fall Weiss's second battle). See claude/never-played-cards.md.
  RULES.card_weeks = v >= 26 ? { "Danzig ultimatum": 1 } : null;
  RULES.danzig_gift = v >= 26 ? 0 : null;
  RULES.sw_from = v >= 25 ? 1 : null;
  RULES.weiss_after_west = v >= 25;
  if (v >= 4) RULES.axis_week_span = [2, 99];
  // version 37 (Adam, 27 Dec 2026: "1"): THE AXIS LOSE THE INITIATIVE AFTER AUTUMN 1942, and the week that came with it. This was
  // the lever held for the Allies; step 2 of the Intelligence plan (secret projects) had left the Axis 2.4 ahead (44.0 / 46.4).
  // With it: 45.1 / 45.4 / 9.6 over 8,000 games.
  if (v === 37) RULES.axis_week_span = [2, 13];                 // version 37 only. Version 38 (the Polish guessing game helps the Allies) gives the Axis the week all game again: [2, 99]
  // version 32 (Adam, 26 Dec 2026): the Axis extra week has a NAME, "the initiative" ("a reason we could state in the game as to
  // why that week was there"). Words only: the week still lasts all game. (Ending it after Autumn 1942 was tested and is NOT in:
  // with the doubled support cards the game is level without it, 45.5 / 45.0 over 8,000 games, and with it the Allies are about
  // 3 ahead, 46.4 / 43.5. It is a lever worth about 1 to 1.5 points to the Allies if ever needed: axis_week_span [2, 13].)
  RULES.initiative_note = v >= 32;
  RULES.east_poland_auto = v >= 1 ? "weiss" : null;
  RULES.hl_cap = v >= 1 ? 3 : null; RULES.hl_deal = v >= 1 ? 6 : null;
  if (v >= 1 && B && S.hl) RULES.axis_week_extra = 1;
  if (v >= 24 && B && !S.hl) RULES.axis_week_extra = 1;          // version 24: one fewer Axis week (headlines game: see below)
};
// WHY A CARD'S EVENT IS OVER, for the banner on its face. The engine knows most reasons (g.overReason). One more is added
// here for the page only (Adam, 26 Dec 2026, the never-played cards, card 5: "1" = leave it in as a resource-only card and
// say on its face that the occupation has already happened): the USSR occupies eastern Poland by itself the moment Fall
// Weiss is played, so from then on "Soviet occupation of eastern Poland" can only be played for its resources.
const overWhy = (g, c) => g.overReason(c) || (c && c.name === "Soviet occupation of eastern Poland" && g.flags.soviet_E2 ? "the USSR has already occupied eastern Poland" : "");
const RULES_VERSION = 42;
const BUILD = "30 Dec 09:34";          // changed by hand each time the page is updated                                // the version a new game gets
function begin(seed) {
  headlineRules();
  RULES.reserve_clear_from = S.rcFrom; RULES.auto_region_from = S.arFrom; RULES.market_phase_from = S.mpFrom; RULES.over_removed_from = S.orFrom; RULES.over_all_from = S.oaFrom; RULES.successors_from = S.suFrom; RULES.move_phase_from = S.mvFrom; RULES.q2_from = RULES.invest_med_from = S.b3From; RULES.b4_from = RULES.sealion_window_from = S.b4From;
  if (S.human) { S.seed = seed; S.presses = 0; S.choices = []; sinceLen = 0; shownLen = 0; g = null; replay(); return; }
  g = new Game(seed, RULES);
  map.start = Object.fromEntries(Object.entries(g.reg).map(([id, d]) => [id, d.ctrl]));   // who held each region at the start (for control flags)
  S.seed = seed; S.presses = 0; over = false;
  g.startSeason(0);
  last = { kind: "start", lines: g.log.map(parseLine) };
  flashIds = [];
}

const snapshot = () => Object.fromEntries(Object.entries(g.reg).map(([id, d]) => [id, `${d.ctrl}|${d.u.A}|${d.u.L}`]));

// ONE step. Returns false if the game is already over.
function press() {
  if (over) return false;
  const from = g.log.length, before = snapshot();
  g.cardsNow = [];                                     // the engine notes here each card played or bought in this step
  g.battleLog = []; g.battleFrom = 0;                  // ... and each battle fought in it
  const side = g.stepAction();
  if (side) {
    last = { kind: "action", side, weeks: g.season.last.weeks, cards: g.cardsNow };
  } else {
    // both sides have finished: end this season and, unless the game is over, start the next
    const ended = g.t, result = g.endSeason(), mid = g.log.length;
    if (result) { over = true; last = { kind: "over", ended, result }; }
    else { g.startSeason(ended + 1); last = { kind: "season", ended }; }
    last.endLines = g.log.slice(from, mid).map(parseLine);
    last.startLines = g.log.slice(mid).map(parseLine);
  }
  last.lines = g.log.slice(from).map(parseLine);
  const after = snapshot();
  flashIds = Object.keys(after).filter((id) => after[id] !== before[id]);
  S.presses++;
  return true;
}

// Replay the game from its start to step n (used by Back, and when the page is reopened).
function goTo(n) {
  begin(S.seed);
  for (let i = 0; i < n; i++) if (!press()) break;
}

function nextSeason() {
  const changed = new Set();
  while (press()) { flashIds.forEach((id) => changed.add(id)); if (last.kind !== "action") break; }
  flashIds = [...changed];
}

// ---------------------------------------------------------------- drawing: top strip
function renderTop() {
  const era = ERA_OF[g.t];
  const endT = +Object.keys(ERA_END).find((t) => ERA_END[t] === era);
  $("seasonName").textContent = SEASON_NAMES[g.t];
  $("eraLine").textContent = over ? `Game ${S.seed} · finished` : `Era ${era} · scored after ${SEASON_NAMES[endT]} · game ${S.seed}`;

  $("seasonStrip").innerHTML = SEASON_NAMES.map((n, t) =>
    `<li class="${t < g.t ? "past" : t === g.t ? "now" : ""}${t in ERA_END ? " score" : ""}" title="${esc(n)}"></li>`).join("");

  // VP track, Allies on the left. Engine numbers -8 (board Allied 10) up to 7 (board Axis +5).
  const R = RULES, axisAt = R.thresholds[String(era)];
  const alliedAt = era < 3 ? (R.allied_early != null ? -R.allied_early : -99) : (R.allied_win_at ?? 0);
  const here = Math.max(-8, Math.min(7, g.vp));

  // How tense is it? Nearly all VP arrives in one jump when an era is scored, so the marker itself hardly moves
  // between scorings. What changes action by action is who holds the objectives. So the screen works out where the
  // marker WOULD land if the era were scored right now (fixed and public objectives only: secret ones stay secret)
  // and shows that two ways:
  //   * a faint second marker on the track at that landing spot,
  //   * the colour of the real marker: green = landing well clear of both winning zones, yellow = landing close
  //     to one (within 4 steps in Eras 1-2, within 2 in Era 3), red = landing inside a winning zone.
  // It flashes only in the season that will be scored, while a side would win. The caption says WHICH side.
  let landing = g.vp;
  if (!over) for (const r of objectiveBoard(g).rows) if (r.scorer) landing += r.scorer === A ? r.vp : -r.vp;
  const toAxis = axisAt - landing, toAllies = landing - alliedAt, near = Math.min(toAxis, toAllies);
  const winner = toAxis <= 0 ? "Axis" : toAllies <= 0 ? "Allied" : null;
  const closeAt = era < 3 ? 4 : 2;
  const heat = winner ? "crit" : near <= closeAt ? "tense" : "calm";
  const flash = winner && !over && g.t in ERA_END ? " flash" : "";
  let status = landing !== g.vp ? `Scored now: ${vpLabel(landing)}` : "VP marker";
  if (over) status = "Final position";
  else if (winner) status = `${winner} win if ${era === 3 ? "the game ended" : "scored"} now`;
  else if (near <= closeAt) status = toAxis === toAllies ? `${near} short of a win either way` : `${near} short of an ${toAxis < toAllies ? "Axis" : "Allied"} win`;

  const ghost = Math.max(-8, Math.min(7, landing));
  let cells = "";
  for (let v = -8; v <= 7; v++) {
    const zone = v >= axisAt ? "axis-wins" : v <= alliedAt ? "allies-win" : "";
    cells += `<li class="${v === here ? `here ${heat}${flash}` : zone + (v === ghost ? ` ghost ${heat}` : "")}${v === 2 ? " zero" : ""}"></li>`;
  }
  $("vpTrack").innerHTML = cells;
  $("vpText").textContent = vpLabel(g.vp);
  $("vpStatus").textContent = status;
  $("vpStatus").className = heat;
}

// ---------------------------------------------------------------- drawing: Action tab
function timeTrackHtml() {
  const sc = seasonNow();
  if (!sc) return "";                                   // (no clocks yet: a headline is being removed)
  const row = (s) => {
    const used = sc.clock[s], lim = sc.limit[s], fresh = last.kind === "action" && last.side === s ? last.weeks : 0;
    let slots = "";
    for (let i = 0; i < Math.max(lim, used); i++) slots += `<i class="${i >= used ? "" : i >= used - fresh ? "new" : "used"}"></i>`;
    return `<div class="tt-row"><span><span class="lamp ${s}"></span>${SIDE[s]}</span><div class="tt-slots">${slots}</div><span class="tt-num">${used}/${lim}${sc.done[s] ? " ✓" : ""}</span></div>`;
  };
  return `<section class="slat"><p class="h"><span>Time track</span><em>weeks used this season</em></p>${row(A)}${row(L)}
    <p class="tt-first">${SIDE[sc.first]} had the initiative. Whoever has used fewer weeks acts next.</p></section>`;
}

function renderAction() {
  if (S.human) return renderPlay();
  let card;
  const list = (lines) => (lines.length ? `<ol class="lines">${lines.map(lineHtml).join("")}</ol>` : "");
  if (last.kind === "action") {
    // the cards played or bought in this step, drawn as cards (tap one to enlarge it)
    const cards = (last.cards || []).map(([what, s, c]) =>
      `<figure><figcaption>${what}</figcaption>${showCard(s, c, `${what === "played" ? "Played" : "Bought"} by the ${SIDE[s]} in this step`, false)}</figure>`).join("");
    card = `<section class="slat"><p class="now-head"><span class="lamp ${last.side}"></span>${SIDE[last.side]}<small>${last.weeks} week${last.weeks === 1 ? "" : "s"}</small></p>${cards ? `<div class="played">${cards}</div>` : ""}${list(last.lines)}</section>`;
  } else if (last.kind === "start") {
    card = `<section class="slat"><p class="now-head">${esc(SEASON_NAMES[g.t])} begins</p>${list(last.lines)}
      <p class="note" style="margin-top:8px">Both sides draw their hands. Press Next action to watch the first move.</p></section>`;
  } else {
    const endCard = `<section class="slat"><p class="now-head">End of ${esc(SEASON_NAMES[last.ended])}</p>${list(last.endLines) || '<p class="note" style="margin-top:6px">Supply, deliveries and upkeep: nothing to report.</p>'}</section>`;
    if (last.kind === "over") {
      const who = last.result.startsWith("Axis") ? "Axis win" : last.result.startsWith("Allied") ? "Allied win" : "Draw";
      card = `<section class="slat over"><p class="now-head">${who}</p>
        <p style="margin-top:6px">The VP marker finished on <b>${vpLabel(g.vp)}</b> after ${esc(SEASON_NAMES[last.ended])}.</p></section>${endCard}`;
    } else {
      card = `${endCard}<section class="slat"><p class="now-head">${esc(SEASON_NAMES[g.t])} begins</p>${list(last.startLines)}</section>`;
    }
  }
  if (S.view === "map") return card;                   // the rail: just the latest step
  return (over ? "" : timeTrackHtml()) + card +
    `<p class="note">Watch mode: the computer plays both sides, and both hands are shown. Tap a region on the map for its details, or a card to see it full size.</p>`;
}

// What the slim rail beside the map shows. Play mode: the tips (if asked for) and the question with its buttons.
// Watch mode: the latest step.
function railHtml() {
  if (!S.human) return renderAction();
  if (over) return renderPlay();
  return codeHtml() + tipsHtml() + promptHtml();
}

// ---------------------------------------------------------------- drawing: Tracks tab
// A two-way track: -3 (Axis 3) on the left ... +3 (Allied 3) on the right.
// key (optional): the track's name for explain.js; a row with one can be tapped for "what is this, and so what?".
const helpQ = (key, label) => `<span class="helpq" data-x="${key}" role="button" tabindex="0" aria-label="${label}">?</span>`;
const tapKey = (key) => (key ? ` data-x="${key}" role="button" tabindex="0"` : "");
function twoWay(name, v, key = "", max = 3) {
  let cells = "";
  // (class "at" = the box the marker stands on: it gets a white dot, so the position can be read at a glance)
  for (let i = max; i >= -max; i--) cells += `<i class="${i === 0 ? "mid" : ""} ${v < 0 && i < 0 && i >= v ? "A" : v > 0 && i > 0 && i <= v ? "L" : ""}${i === v ? " at" : ""}"></i>`;
  const val = v < 0 ? `Axis ${-v}` : v > 0 ? `Allied ${v}` : "even";
  return `<div class="trk"${tapKey(key)}><span>${name}<span class="val">${val}</span></span><span class="cells">${cells}</span></div>`;
}
// A one-way track from 0 to max.
// SECRET PROJECTS (rules version 37): is this project's track hidden from the person playing? (owner = whose project it is)
const secretTrack = (proj, owner) => !!(RULES.secret_projects && S.human && owner !== S.human && !g.found[S.human][proj]);
const hiddenTrack = (name, what) => `<div class="trk" data-x="projects" role="button" tabindex="0"><span>${name}<span class="val">? · secret</span></span><span class="cells prog secret">Not found. An Intelligence action can find the enemy's ${what}.</span></div>`;
function oneWay(name, v, max, cls, small = false, note = "", key = "") {
  let cells = v === 0 ? `<i class="zero at"></i>` : `<i class="zero"></i>`;       // a slim "nought" box, so that 0 has a place for the dot too
  for (let i = 1; i <= max; i++) cells += `<i class="${i <= v ? cls : ""}${i === v ? " at" : ""}"></i>`;
  // class "prog": a PROGRESS track (Adam, 23 Dec 2026): every one-way track is the same length whatever its number of
  // steps, and is drawn as one bar filling from the left, unlike the two-way tug-of-war tracks.
  return `<div class="trk"${tapKey(key)}><span>${name}<span class="val">${v}/${max}${note}</span></span><span class="cells prog${small ? " small" : ""}">${cells}</span></div>`;
}

// headlines expansion: what was dealt, what each side removed, and what is in effect
function headlinesHtml() {
  const briefBtn = S.human ? `<button type="button" class="btn opt" data-brief="1">Your objectives</button>` : "";
  const news = S.news || briefBtn ? `<section class="slat"><p class="h"><span>${S.news ? "Newsreel and briefing" : "Briefing"}</span></p><div class="opts">${S.news ? `<button type="button" class="btn opt" data-news="1">${g.t === 0 ? "Read the opening again" : "How the war stands"}</button>` : ""}${briefBtn}</div></section>` : "";
  if (!g.headlineLog || !g.headlineLog.length) return news;
  const deal = (d) => `<p class="hl-deck">${DECK_TITLE[d.deck]}</p>` + d.live.map((n) => { const h = HEADLINE[n];
    return `<div class="paper still"><span class="np-date">${esc(h.date)} · <span class="lamp ${h.side}"></span>good news for the ${SIDE[h.side]}</span><span class="np-head">${esc(HL_NEWS[n].head)}</span><span class="np-name">${esc(n)}</span><span class="np-line"><b>Rule</b> ${esc(h.effect)}</span><span class="np-line"><b>So what</b> ${esc(HL_NEWS[n].why)}</span></div>`; }).join("")
    + `<p class="hl-out">Removed: ${d.removed.map(([s, n]) => `${esc(n)} (by the ${SIDE[s]})`).join(", ") || "none"}</p>`;
  return `${news}<section class="slat"><p class="h"><span>Headlines in effect</span><em>expansion</em></p>${[...g.headlineLog].reverse().map(deal).join("")}</section>`;
}

function renderBoard() {
  const f = g.flags, t = g.track;
  const power = (on, lamp, name) => `<span class="${on ? "" : "off"}"><span class="lamp ${on ? lamp : "off"}"></span>${name}</span>`;
  const warAt = RULES.us_war_at ?? 12;
  const resRow = (lamp, name, r) => `<tr><td><span class="lamp ${lamp}"></span>${name}</td><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`;
  const alignWord = (v) => (v <= -2 ? "Axis ally" : v < 0 ? "leaning Axis" : v >= 2 ? "Allied ally" : v > 0 ? "leaning Allied" : "neutral");
  return `
  <section class="slat"><p class="h"><span>Powers at war</span></p><div class="powers">
    ${power(true, "A", "Germany")}${power(f.italy_war, "A", "Italy")}
    ${power(f.west_war, "L", f.france_fallen ? "Britain (France has fallen)" : "Britain and France")}
    ${power(f.ussr_war, "S", "USSR")}${power(f.us_war, "L", "USA")}</div></section>

  ${headlinesHtml()}
  <p class="tapnote">Tap any track for what it does, and what it means right now.</p>
  <section class="slat" data-x="res" role="button" tabindex="0"><p class="h"><span>Resources</span><em>in hand now</em></p>
    <table class="res"><thead><tr><th></th><th>Oil</th><th>Mat.</th><th>Cash</th></tr></thead><tbody>
    ${resRow("A", "Axis", g.res.A)}${resRow("L", "Allies", g.res.L)}${f.ussr_war ? "" : resRow("S", "USSR, at peace", g.res.S)}
    </tbody></table></section>

  <section class="slat"><p class="h"><span>Air tracks</span><em>Allies ◂ ▸ Axis</em></p>
    ${twoWay("West", t.wair, "wair")}${twoWay("East", t.eair, "eair")}${twoWay("Mediterranean", t.mair, "mair")}</section>

  <section class="slat"><p class="h"><span>Naval tracks</span><em>Allies ◂ ▸ Axis</em></p>
    ${twoWay("Channel", t.ch, "ch")}${twoWay("Mediterranean", t.med, "med")}${twoWay("Atlantic", t.atl, "atl")}</section>

  <section class="slat"><p class="h"><span>Strategic tracks</span></p>
    ${oneWay("Bombing of Germany", t.bomb, 6, "L", false, "", "bomb")}
    ${secretTrack("ww", A) ? hiddenTrack("Wonder weapons", "rocket project") : oneWay("Wonder weapons", t.ww, 6, "A", false, "", "ww")}
    ${secretTrack("nuc", A) ? hiddenTrack("Nuclear research: Axis", "bomb project") : oneWay("Nuclear research: Axis", g.nuc.A, 5, "A", false, "", "nucA")}
    ${secretTrack("nuc", L) ? hiddenTrack("Nuclear research: Allies", "bomb project") : oneWay("Nuclear research: Allies", g.nuc.L, 5, "L", false, "", "nucL")}
    ${f.us_war ? `<div class="trk"${tapKey("us")}><span>US opinion<span class="val">at war</span></span></div>` : oneWay("US opinion", g.us, warAt, "B", true, ", war at " + warAt, "us")}
    <div class="trk"${tapKey("quality")}><span>Armour quality<span class="val">Axis ${g.quality.A} · Allies ${g.quality.L}</span></span></div></section>

  <section class="slat"><p class="h"><span>Neutrals</span><em>the flag shows who they lean to</em></p>
    ${["Spain", "Sweden", "Turkey"].map((c) => {
      const joined = f["joined_" + c], side = joined || (g.align[c] < 0 ? A : g.align[c] > 0 ? L : null);
      const word = joined ? `joined the ${SIDE[joined]}` : side ? `leaning ${side === A ? "Axis" : "Allied"}` : "neutral";
      return `<div class="trk"${tapKey(c)}><span>${c}<span class="val">${word}</span></span><span>${side && !joined ? leanToken(side) : ""}</span></div>`;
    }).join("")}</section>`;
}

// ---------------------------------------------------------------- drawing: Cards tab
// Every card is drawn as a card (js/ui/cardface.js). shown[] remembers which cards are on the screen right now,
// so that a tap on one can find it again: the card's box carries its place in the list (data-face="3").
let shown = [];
function showCard(s, c, where, withCost = true, price = 0) {
  shown.push({ s, c, where, withCost, price });
  return cardFace(c, `data-face="${shown.length - 1}"`, false, withCost ? eventState(s, c) : { over: overWhy(g, c) });
}
// Can side s play card c as an event right now? { needs: its condition is not met, cost: can't pay for it }.
// Only for cards a side holds (hand, Reserve, table row); region and Friction cards have no event.
// Purchases this season: one for each of a side's powers at war, and never more than 2 (the engine's rule).
function buysLeft(s) {
  const cap = RULES.buy_cap || 2, limit = RULES.buy_per_side ? cap : Math.min(cap, g.powers(s)), used = (g.actionsCount[s] || {})._buys || 0;
  return { used, limit, left: Math.max(0, limit - used) };
}
function eventState(s, c) {
  if (!c || c === FRICTION || c.kind === "region") return {};
  return { needs: !g.cardOk(s, c), cost: !g.canPay(s, g.effectiveCost(s, c)), over: overWhy(g, c) };
}
// Fit the cards to the room there is: as many across as fit (at least 2), all the same size.
// In the panel beside the map that is two; with "Cards" chosen and the panel covering the map, five or more.
function sizeCards() {
  const body = document.querySelector("#tabbody .table-body");
  if (body && body.clientWidth) {
    const W = body.clientWidth, gap = 8, n = Math.max(2, Math.floor((W + gap) / (140 + gap)));
    body.style.setProperty("--k", ((W - (n - 1) * gap) / n / 252 - 0.001).toFixed(4));
  }
  // The market's cards (the Table view): ONE row across the whole width, whatever their number (Adam, 22 Dec 2026).
  // --k is the size of a card (1 = 252 px wide); it is also kept small enough for the row to fit the height.
  const row = document.querySelector("#tabbody .slat.prompt .played");
  if (row) {
    const n = row.querySelectorAll(":scope > .buy").length, one = n > 0 && S.view === "cards" && row.clientWidth > 0;
    row.classList.toggle("one-row", one);
    if (one) {
      const gap = n > 6 ? 6 : 10, kW = (row.clientWidth - (n - 1) * gap) / n / 252;
      const kH = (window.innerHeight - row.getBoundingClientRect().top - 200) / 352;   // room below for Buy, Buy nothing and the bar
      const k = Math.max(0.24, Math.min(kW, Math.max(kH, 0.45), 1.15));
      row.style.setProperty("--k", (k - 0.001).toFixed(4)); row.style.gap = gap + "px";
    } else { row.style.removeProperty("--k"); row.style.removeProperty("gap"); }
  }
  fitCardText($("tabbody"));
}

// MAP / CARDS: with "cards" the panel covers the map (css: .app.big), so the cards get the whole screen.
// A phone held upright (the same test as css/phone.css).
const isPhone = () => window.matchMedia("(max-width: 520px) and (orientation: portrait)").matches;
function applyView() {
  $("app").classList.toggle("big", S.view === "cards");
  $("app").classList.toggle("rail", S.view === "map");               // the slim rail beside the map
  for (const b of $("viewSeg").children) b.classList.toggle("on", b.dataset.view === S.view);
  if (S.view === "cards" && S.sel) { S.sel = null; renderSheet(); }   // the region sheet belongs to the map
  sizeCards();                                                        // the room for cards has changed
  if (g) renderControls();                                            // My move belongs to the Table view only
}

// CARD REVIEW (Adam, 23 Dec 2026: "shall we go through every card one at a time and I'll make comments"). Every card
// of the game in a fixed order (Axis by era, Allies by era, then the region cards), numbered so that a comment can
// say "card 37". The big face (what you get by tapping a card) and the small face (as it lies in a hand) side by
// side. The place is remembered on this iPad. Tracks on the cards show the current game's positions.
let reviewAt = 0, reviewList = null;
function openReview(n) {
  if (!g) return;
  if (!reviewList) {
    const seen = new Set(), order = (c) => (c.kind === "region" ? 9 : c.side === A ? 0 : 3) + (c.kind === "region" ? 0 : (c.era || 1) - 1);
    reviewList = g.allCards.filter((c) => c && c !== FRICTION && c.where !== "dropped" && design(c) && !seen.has(c.name + "|" + c.side) && seen.add(c.name + "|" + c.side))
      .map((c, i) => [order(c), i, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    reviewList.push(FRICTION);        // the Friction card comes last (Adam, 24 Dec 2026: "What do friction cards look like")
    // DRAFT CARDS come after it: written for review, not in the game (js/engine/drafts.js). They are built by a throwaway game
    // that has them, so that the faces are drawn from real card objects; the game being played never sees them.
    if (DRAFT_CARDS.length) try { const dg = new Game(1, { ...RULES, extra_cards: [...(RULES.extra_cards || []), ...DRAFT_CARDS], extra_unlocks: { ...(RULES.extra_unlocks || {}), ...DRAFT_UNLOCKS } });
      for (const nm of DRAFT_NAMES) { const dc = dg.allCards.find((x) => x && x.name === nm); if (dc) { dc.draft = true; reviewList.push(dc); } } } catch (e) { console.error(e); }
  }
  const N = reviewList.length;
  if (n === undefined) { try { n = +localStorage.getItem("wwii-review-at") || 0; } catch (e) { n = 0; } }
  reviewAt = Math.max(0, Math.min(N - 1, n));
  try { localStorage.setItem("wwii-review-at", String(reviewAt)); } catch (e) { /* private mode: the place is just not kept */ }
  const c = reviewList[reviewAt], dlg = $("dlgReview"), wide = window.innerWidth > window.innerHeight;
  // as big as fits: both faces side by side when the screen is wide, the big one above the small one when upright
  const k = wide ? Math.min((window.innerHeight - 150) / 352, (window.innerWidth - 60) / (252 * 1.75), 2.2) : Math.min((window.innerHeight - 170) / (352 * 1.62), (window.innerWidth - 32) / 252, 2.2);
  $("rvBig").style.setProperty("--k", k.toFixed(3)); $("rvSmall").style.setProperty("--k", (k * (wide ? 0.72 : 0.6)).toFixed(3));
  $("rvBig").innerHTML = cardFace(c, "", true); $("rvSmall").innerHTML = cardFace(c, "", false);
  const where = c.draft ? `DRAFT, not in the game · ${c.side === A ? "Axis" : "Allies"} · Era ${c.era || 1}` : c === FRICTION ? "Both sides" : c.kind === "region" ? "Region card" : `${c.side === A ? "Axis" : "Allies"} · Era ${c.era || 1}`;
  $("rvHead").innerHTML = `<b>Card ${reviewAt + 1}</b> of ${N} · ${esc(where)} · ${esc(c === FRICTION ? "Friction" : c.kind === "region" ? g.reg[c.name.slice(7)].name : c.name)}`;
  if (!dlg.open) dlg.showModal();
  fitCardText(dlg);
}

// The big card: opens over the screen when a card is tapped, closes on the next tap.
function openCard(i) {
  const x = shown[i];
  if (!x) return;
  const dlg = $("dlgCard");
  // as big as fits: the card is 252 x 352 at k = 1
  const acts = cardActions(x), nActs = (acts.match(/data-do=/g) || []).length;   // play mode: the buttons under the card need room
  const k = Math.min((window.innerHeight - 130 - nActs * 66) / 352, (window.innerWidth - 32) / 252, 2.2);
  $("cardBig").style.setProperty("--k", k.toFixed(3));
  $("cardBig").innerHTML = cardFace(x.c, "", true, x.withCost ? eventState(x.s, x.c) : { over: overWhy(g, x.c) });    // true = the big card, with its whole printed text
  let info = esc(x.where);
  if (x.withCost && x.c !== FRICTION && x.c.kind !== "region") {
    // what the event costs this side right now (discounts and surcharges included), which can differ from the printed cost
    const cost = g.effectiveCost(x.s, x.c), free = cost[0] + cost[1] + cost[2] === 0;
    info += ` · event costs now: ${free ? "<b>free</b>" : tokens(cost)}`;
  }
  if (x.price) info += ` · <b>buy for ${x.price}</b>, in any mix of resources (the corner shows what its event costs once it is yours)`;
  $("cardInfo").innerHTML = info;
  $("cardActs").innerHTML = acts;                      // play mode: what the player can do with this card now
  if (!dlg.open) dlg.showModal();
  fitCardText(dlg);
}

function renderCards() {
  const s = S.cardSide, ob = objectiveBoard(g);
  const holderWord = (r) => (r.holder === "D" ? "disputed" : r.holder === A ? "Axis hold it" : r.holder === L ? "Allies hold it" : "neutral");
  const histWord = (h) => (h === A ? "Axis" : "Allies");
  const trackWord = (v) => (v < 0 ? `Axis ${-v}` : v > 0 ? `Allied ${v}` : "even");
  const objRow = (r) => {
    let who;
    if (r.race) who = r.done ? "Already scored" : "First side to finish its nuclear research";
    else if (r.track) who = `Now ${trackWord(r.value)} · history ${trackWord(r.history)}`;
    else who = `${REGION[r.region].name}: ${holderWord(r)} · history ${histWord(r.history)}`;
    const pts = r.scorer ? `<span class="pts ${r.scorer}">${SIDE[r.scorer]} +${r.vp}</span>` : `<span class="pts none">${r.vp} VP</span>`;
    return `<li><span>${esc(r.label)}</span><span class="who">${esc(who)}</span>${pts}</li>`;
  };
  const secretRow = (x) => `<li class="${x.done ? "done" : ""}"><span>${esc(x.name)}</span><span class="who">${esc(x.condition)} · ${esc(x.when.toLowerCase())}</span><span class="pts ${s}">${x.vp} VP</span></li>`;
  const tally = { A: 0, L: 0 };
  for (const r of ob.rows) if (r.scorer) tally[r.scorer] += r.vp;

  // A MARKET card's price is its value: the total of its resource symbols (the "or play for" row), paid in
  // any mix of resources. That is not the cost in the card's corner, which is what its event costs to play
  // once the card is yours. So each market card carries a "Buy for" label underneath.
  // Rules version 8 (the sliding market): the price follows the card's place in the row, oldest first (g.marketPrice).
  const price = (c) => (g.market[s].includes(c) ? g.marketPrice(s, c) : c.sym[0] + c.sym[1] + c.sym[2]);
  const slideOn = !!RULES.market_slide, endOf = slideOn ? (typeof RULES.market_slide.end === "object" ? RULES.market_slide.end[s] : RULES.market_slide.end) : "";
  const pileCards = slideOn ? g.fallen[s].filter((c) => !g.expired(c) && !g.finished(c)) : [];
  const sec = (title, note, cards, where, wide, market) => `<div class="tsec${wide ? " wide" : ""}"><h3>${title}${note ? `<em>${note}</em>` : ""}</h3>` +
    (cards.length ? `<div class="row">${cards.map((c) => (market
      ? `<div class="buy">${showCard(s, c, where, false, price(c))}<p>Buy for <b>${price(c)}</b></p></div>`
      : showCard(s, c, where))).join("")}</div>` : '<p class="empty">None</p>') + `</div>`;
  // War plans that can never be played again are put away (Adam, 21 Dec): they cannot be used for resources
  // either, so they would only clutter the row. Each of these conditions is one-way: it never becomes untrue.
  const f = g.flags, held = (r) => g.reg[r].ctrl === A || g.reg[r].ctrl === L;
  const OVER = {
    // Poland is no longer neutral (rules version 25: unless Strike West first brought Poland in and Fall Weiss can still follow)
    "Fall Weiss": held("E1") && !(RULES.weiss_after_west && g.stats.played["Strike West first"] && !g.stats.played["Fall Weiss"] && g.reg.E1.ctrl === L),
    "Strike West first": f.west_war,                    // "pre-war" has passed
    "Danzig ultimatum": f.west_war || held("G6"),
    "Romanian oil grab": held("E16"),                   // Romania has joined a side
    "Fall Gelb": f.france_fallen,
    "Barbarossa": f.ussr_war,
  };
  const row = g.row[s].filter((c) => !OVER[c.name]), away = g.row[s].length - row.length;
  // PLAY MODE: the other side's hand, Reserve and secret objectives are hidden; its table row and market are face up.
  const hidden = S.human && s !== S.human;
  const hand = hidden ? `<div class="tsec wide"><h3>Hand<em>${g.hand[s].length} cards, hidden</em></h3></div>
      <div class="tsec"><h3>Strategic Reserve<em>${g.reserve[s] ? "1 card, hidden" : "empty"}</em></h3></div>`
    : sec("Hand", `${g.hand[s].length} cards`, g.hand[s], `In the ${SIDE[s]} hand`, true) +
      sec("Strategic Reserve", "", g.reserve[s] ? [g.reserve[s]] : [], `In the ${SIDE[s]} Strategic Reserve`, false);
  // FACE-DOWN DEFENCE CARDS (rules version 36). Your own are shown with what they protect; the other side's are card backs,
  // except those a battle has turned up or your Intelligence has seen.
  const fd = RULES.planted && RULES.plant_return ? g.faceDown(s) : [];
  const fdWhere = (x) => (x.regions.length > 3 ? `${x.regions.length} regions` : x.regions.length ? x.regions.map((r) => esc(g.reg[r].name)).join(", ") : "no region");
  // (rules version 39) a deception card lies in the same row: it protects no region and waits for the Allies' next operation
  const fdFace = (x, state) => `<div class="buy">${showCard(s, x.card, `${SIDE[s]} face-down card`, false)}<p>${x.fooled ? "Fooled · discarded with no effect" : x.decep ? (x.sprung ? "Turned up · the Axis were fooled" : `${state} · fools the Axis in your next operation this season`) : x.polish && !x.sprung ? `${state} · waits for Fall Weiss` : `${state} · ${fdWhere(x)}`}</p></div>`;
  const fdBack = `<div class="buy"><div class="gcbox cardback" aria-label="a face-down card"><div class="gc ${s === A ? "Axis" : "Allies"} back"><b>Face down</b><span>${RULES.deception_laid && s === L ? "defence or deception" : "defence card"}</span></div></div><p>Not seen</p></div>`;
  const myLooks = S.human ? g.intelLog.filter((x) => x.t === g.t && x.s === S.human && x.r !== "RES" && x.r !== "OBJ" && x.r[0] !== "P") : [];   // (region looks only; a secret objective seen is listed with the objectives)
  const looks = hidden && myLooks.length ? `<p class="note">Your Intelligence this season: ${myLooks.map((x) => `${esc(g.reg[x.r].name)}: ${x.found === null ? "no face-down card" : esc(g.allCards[x.found].name)}`).join(" · ")}</p>` : "";
  // (rules version 37) what a spy card showed of THIS side's hand or deck this season: for the looker's eyes only
  const seenNow = g.looks.filter((x) => x.t === g.t && x.s !== s && (!S.human || x.s === S.human));
  const seenCards = seenNow.map((x) => sec(`Seen by ${x.s === A ? "Axis" : "Allied"} spies: ${esc(x.by)}`,
    `${x.kind === "deck" ? `the top ${x.cards.length} cards of the deck, the next to be drawn first` : x.kind === "hand2" ? `${x.cards.length} cards of the hand, picked blind` : "the whole hand"} · out of date when the season ends`,
    x.cards.map((id) => (id === "F" ? FRICTION : g.allCards[id])), `Seen in the ${SIDE[s]} ${x.kind === "deck" ? "deck" : "hand"}`, true)).join("");
  // (rules version 37) SECRET PROJECTS: the cards played so far for the bomb and the rockets. The other side's are card backs until found.
  const pj = RULES.secret_projects ? g.projCards[s] : [];
  const pjFound = (x) => !hidden || g.found[S.human][x.proj];
  const projects = !pj.length ? "" : `<div class="tsec wide"><h3>Secret projects${helpQ("projects", "How secret projects work")}<em>${hidden ? ["nuc", "ww"].filter((k) => pj.some((x) => x.proj === k)).map((k) => `${PROJECT_NAME[k]}: ${g.found[S.human][k] ? "found" : "not found"}`).join(" · ") : "the enemy sees card backs until it finds the project"}</em></h3>
    <div class="row">${pj.map((x) => (pjFound(x) ? `<div class="buy">${showCard(s, x.card, `${SIDE[s]} ${PROJECT_NAME[x.proj]}`, false)}<p>${PROJECT_NAME[x.proj]}</p></div>` : `<div class="buy">${cardBackHtml(s, "Secret", "project card")}<p>Not found</p></div>`)).join("")}</div></div>`;
  const faceDown = !RULES.planted || !RULES.plant_return ? "" : `<div class="tsec wide"><h3>${RULES.deception_laid ? "Face-down cards" : "Face-down defence cards"}${helpQ("facedown", "How face-down cards work")}<em>${fd.length ? `${fd.length} laid this season` : "none laid this season"}${hidden ? "" : " · the enemy sees card backs only"}</em></h3>` +
    (fd.length ? `<div class="row">${fd.map((x) => (x.sprung ? fdFace(x, "Turned up") : hidden ? (x.seen ? fdFace(x, "Seen by your Intelligence") : fdBack) : fdFace(x, x.seen ? "Seen by the enemy" : "Face down"))).join("")}</div>` : "") + looks + `</div>`;
  const head = `
  <div class="table-head"><div class="seg" id="sideSeg"><button type="button" data-side="A" class="${s === A ? "on" : ""}">${S.human === A ? "Your cards" : S.human ? "Axis table" : "Axis"}</button><button type="button" data-side="L" class="${s === L ? "on" : ""}">${S.human === L ? "Your cards" : S.human ? "Allied table" : "Allies"}</button></div>
    <em>deck ${g.decks[s].length} · discards ${g.disc[s].length}</em></div>
  <div class="table-body">
    ${hand}
    ${faceDown}
    ${projects}
    ${seenCards}
    ${sec("War plans and major operations", "playable from the table" + (away ? ` · ${away} that can no longer be played ${away === 1 ? "is" : "are"} put away` : ""), row, `On the table: ${SIDE[s]} war plans and major operations`, false)}
    ${sec("Market", `${g.marketOn() ? "bought at the start of each season, for a card's value in any resources" : "pay a card's value in any resources, after playing a card for its resources"} · one purchase a season for each power at war (2 at most) · bought ${buysLeft(s).used} of ${buysLeft(s).limit} this season${slideOn ? ` · oldest on the left and cheapest; each season the oldest card of a full market falls off${endOf === "pile" ? " into the fallen pile" : " and leaves the game"}` : ""}`, g.market[s], `In the ${SIDE[s]} market`, true, true)}
    ${endOf === "pile" && pileCards.length ? sec("Fallen from the market", "face up · a Scout may take one of these instead of looking at the deck", pileCards, `Fallen from the ${SIDE[s]} market`, true) : ""}
  </div>
`;
  if (hidden) {                                       // (rules version 41) the enemy's secret objectives that your Intelligence has seen stay listed
    const seen = ((g.secSeen || {})[S.human] || []).map((k) => secretInfo(g, s, k));
    return head + (seen.length ? `<h3 style="margin-top:10px">Secret objectives seen by your Intelligence</h3><ul class="obj">${seen.map(secretRow).join("")}</ul>` : "")
      + `<p class="note">The ${SIDE[s]} hand and ${seen.length ? "their other" : ""} secret objectives are hidden from you.</p>`;
  }
  return head + `
  <section class="slat"><p class="h"><span>${SIDE[s]} secret objectives</span></p><ul class="obj">${ob.secret[s].map(secretRow).join("")}</ul></section>
  <section class="slat"><p class="h"><span>Objectives if Era ${ob.era} ended now</span><em>Axis +${tally.A} · Allies +${tally.L}</em></p>
    <ul class="obj">${ob.rows.map(objRow).join("")}</ul>
    <p class="note" style="margin-top:6px">An objective scores only for a side that holds it against history.</p></section>`;
}

// ---------------------------------------------------------------- drawing: Log tab
function renderLog() {
  const groups = [];                                   // [season name, lines] in order
  for (const raw of g.log) {
    const x = hideSecrets(parseLine(raw));
    if (!groups.length || groups[groups.length - 1][0] !== x.season) groups.push([x.season, []]);
    groups[groups.length - 1][1].push(x);
  }
  if (!groups.length) return `<p class="note">Nothing has happened yet.</p>`;
  return `<div class="copyrow"><button type="button" class="btn quiet" id="btnCopyLog">Copy log</button><span id="copyMsg" class="note" aria-live="polite"></span></div>
  <textarea id="copyBox" class="copybox" readonly hidden></textarea><div class="log">${groups.reverse().map(([season, lines]) => `<h3>${esc(season)}</h3><ol>${lines.map(lineHtml).join("")}</ol>`).join("")}</div>`;
}

// FOR TESTING: the whole log as text, oldest first, to paste into the chat. It starts with the game number and,
// in play mode, the list of the player's choices, so the exact game can be replayed and looked into.
function logText() {
  const head = [`Game ${S.seed}` + (S.human ? ` · playing as ${SIDE[S.human]}` + (S.two ? " against another player" : "") : " · watch mode") + ` · ${SEASON_NAMES[g.t]}` + (over ? " · finished" : "")];
  if (S.human && !S.two) head.push("Choices: " + JSON.stringify(S.choices));   // (not in a two-player game: the list holds the other player's choices too)
  if (S.two) head.push(`Two-player game ${S.two.code} · ${S.choices.length} choices so far`);
  let season = "";
  const lines = [];
  for (const raw of g.log) {
    const x = hideSecrets(parseLine(raw));
    if (x.season !== season) { season = x.season; lines.push("", "== " + season); }
    lines.push((x.sub ? "  " : "") + x.text);
  }
  return head.join("\n") + "\n" + lines.join("\n");
}
async function copyLog() {
  const text = logText(), msg = $("copyMsg"), box = $("copyBox");
  try { await navigator.clipboard.writeText(text); msg.textContent = "Copied. Paste it into the chat."; box.hidden = true; return; }
  catch (e) { /* the clipboard may be blocked here: show the text to copy by hand */ }
  box.value = text; box.hidden = false; box.focus(); box.select();
  msg.textContent = "Select all the text below and copy it.";
}

// ---------------------------------------------------------------- drawing: the card for a tapped region, and the key
function renderSheet() {
  const sh = $("sheet");
  map.select(S.sel && S.sel !== "key" ? S.sel : null);
  if (!S.sel) { sh.hidden = true; return; }
  const close = `<button class="x" type="button" id="sheetClose" aria-label="Close">×</button>`;
  if (S.sel === "key") {
    const sw = (c, text) => `<p class="keyrow"><span class="swatch" style="background:${c}"></span>${text}</p>`;
    sh.innerHTML = `${close}<h2>Key</h2>
      ${sw("#cdd0d4", "Axis control")}${sw("#c7d6b6", "Italy before it enters the war: no attacks in or out")}${sw("#bcd2ee", "Allied control")}${sw("#efc6bf", "Soviet: a home region, or one the USSR has occupied")}${sw("#f6f1e2", "Neutral")}
      ${sw("repeating-linear-gradient(45deg,#8f9296 0 5px,#cdd0d4 5px 11px)", "Striped: both sides have units there")}
      <p class="keyrow"><span style="--chip:13px">${counter("ax", [3, 1])}</span>Axis: 3 light (infantry), 1 heavy (armour)</p>
      <p class="keyrow"><span style="--chip:13px">${counter("al", [2, 3])}</span>Allies: 2 light, 3 heavy</p>
      <p class="keyrow"><span style="--chip:13px">${counter("su", [1, 0])}</span>Soviet: 1 light</p>
      <p class="keyrow"><span style="--chip:13px">${counter("ne", [2, 0])}</span>Neutral garrison: defends with 2 light if invaded</p>
      <p class="keyrow"><span style="--chip:13px">${counter("vi", [1, 0])}</span>Vichy garrison (after France falls)</p>
      <p class="keyrow">${leanToken(A)}${leanToken(L)}Spain, Sweden, Turkey: the flag shows which side the country leans to. No flag: neutral. It only joins a side through a card or by being invaded.</p>
      <p class="keyrow"><span class="swatch" style="background:none;border:3px solid #e0aa2a"></span>Changed in the latest step</p>
      <p class="sub" style="margin-top:12px">Terrain (the Terrain button shows it on the map). The number is how many dice each side can roll in a battle there; extra units are reserves.</p>
      <div class="tkey">${Object.entries(FRONTAGE).map(([t, n]) => `<svg width="44" height="24" viewBox="0 0 176 96" aria-hidden="true"><rect width="176" height="96" fill="#f6f1e2"/><rect width="176" height="96" fill="url(#t-${t})"/></svg><span>${t}</span><span>${dice(n)}</span>`).join("")}</div>
      <p class="sub" style="margin-top:10px">VP track: the solid marker is the score. The outlined one shows where it would land if the era were scored now. Green: no one close to winning. Yellow: a side is close. Red: a side would win.</p>
      <p class="sub" style="margin-top:10px">Drag to move the map, pinch or double-tap to zoom. The Sea button shows or hides the sea routes and off-map boxes; tapping a region always lists its sea links. The Flags button swaps region names for 1939 flags (a region that is only part of a country keeps its name in small type); tap any region for its name. The Units button hides or shows all the unit counters; tapping a region still lists its units.</p>`;
  } else {
    const r = REGION[S.sel], d = g.reg[S.sel], inc = INCOME[S.sel];
    const both = g.disputed(S.sel);
    const italyWaiting = d.ctrl === A && NATION[S.sel] === "IT" && !g.flags.italy_war;
    // a region the USSR holds while it is still at peace: say so, and what that means (engine: atWar())
    const sovietHeld = d.ctrl === L && (NATION[S.sel] === "SU" || !!g.flags["soviet_" + S.sel]);
    const sovietNote = sovietHeld && !g.flags.ussr_war ? ` <span class="sub">· ${g.flags["soviet_" + S.sel] ? "occupied by the USSR under the pact" : "Soviet home region"}: the USSR is not at war, so Germany cannot attack here and nothing attacks from here</span>` : "";
    const ctrl = (d.ctrl === A ? "Axis" : d.ctrl === L ? (sovietHeld ? "USSR" + (g.flags.ussr_war ? " (Allies)" : "") : "Allies") : "Neutral") + (both ? " (disputed)" : "") + sovietNote +
      (italyWaiting ? ' <span class="sub">· Italy is not yet at war: no attacks in or out</span>' : "");
    const units = (s) => {
      const u = d.u[s];
      if (u[0] + u[1] === 0) return "none";
      const supplied = g.suppliedSet(s).has(S.sel);
      return `${u[0]} light, ${u[1]} heavy${supplied ? "" : " · <b>cut off</b>"}`;
    };
    const tags = [];
    if (HOME.A.includes(S.sel)) tags.push("Axis home region");
    if (HOME.L.includes(S.sel)) tags.push("Allied home region");
    if (INDUSTRY.includes(S.sel)) tags.push("industry (units can be built here)");
    // sea links are listed here too, so nothing is lost when the routes are hidden on the map
    const SEA = { ch: "Channel", atl: "Atlantic", med: "Mediterranean", baltic: "Baltic", black: "Black Sea" };
    const sea = (SEAADJ[S.sel] || []).map(([to, tr]) => `${esc(REGION[to].name)} <span class="sub">(${SEA[tr] || tr})</span>`);
    sh.innerHTML = `${close}<h2>${esc(r.name)}</h2>
      <p class="sub">${esc(r.terrain)} ${dice(FRONTAGE[r.terrain])} a side · ${esc(r.cities)}</p>
      <dl><dt>Control</dt><dd>${ctrl}</dd>
      <dt>Axis units</dt><dd>${units(A)}</dd>
      <dt>Allied units</dt><dd>${units(L)}</dd>
      ${d.ctrl !== A && d.ctrl !== L && d.gar ? `<dt>Garrison</dt><dd>${d.gar}</dd>` : ""}
      ${inc ? `<dt>Region card</dt><dd>${pips(inc)}</dd>` : ""}
      ${sea.length ? `<dt>Sea links</dt><dd>${sea.join(", ")}</dd>` : ""}
      ${tags.length ? `<dt>Also</dt><dd>${tags.join(", ")}</dd>` : ""}</dl>`;
  }
  sh.hidden = false;
  $("sheetClose").onclick = () => { S.sel = null; renderSheet(); };
}

// ---------------------------------------------------------------- drawing: everything
function renderTab() {
  const body = $("tabbody");
  const keep = body.scrollTop, sameTab = body.dataset.tab === S.tab;
  shown = [];                                          // the cards on screen are about to be redrawn
  // MAP VIEW: the panel is a slim rail with only what is needed while looking at the map (Adam, 21 Dec): the
  // question and the action buttons (watch mode: the latest step). The tabs belong to the Table view.
  const rail = S.view === "map";
  body.innerHTML = rail ? railHtml() : S.tab === "action" ? renderAction() : S.tab === "board" ? renderBoard() : S.tab === "cards" ? renderCards() : renderLog();
  body.dataset.tab = S.tab;
  sizeCards();
  body.scrollTop = !rail && sameTab && S.tab !== "action" && S.tab !== "log" ? keep : 0;
  // (on a phone held upright the tabs are always on show and "Map" is one of them: see css/phone.css)
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.tab === "map" ? S.view === "map" : b.dataset.tab === S.tab && !(isPhone() && S.view === "map"));
}

// THE RESOURCE BAR: the oil, materials and cash of ONE side, "my side", with its time track in short: a clock
// and "3/13" = weeks used out of the weeks that side has this season (a tick once it has finished its season).
// It sits under the tabs and is always showing, so a card's cost can be judged without the Tracks tab.
// My side is the side whose cards are being shown (S.cardSide); in watch mode, tapping the bar swaps sides.
// For the Allies, the USSR's resources are a separate pool until it is at war, so they are shown beside.
function renderRes() {
  const s = S.human || S.cardSide, sc = seasonNow();
  const time = sc && !over ? `<span class="rb-t" aria-label="weeks used this season">${CLOCK}<b>${sc.clock[s]}/${sc.limit[s]}</b>${sc.done[s] ? " ✓" : ""}</span>` : "";
  const one = (cls, name, r, t) => `<span class="rb"><span class="lamp ${cls}"></span><span class="rb-n">${name}</span>${stock(r)}${t}</span>`;
  // play mode: the other side's weeks too (not its resources), because whoever has used fewer weeks acts next
  const o = s === A ? L : A;
  const their = S.human && sc && !over ? `<span class="rb rb-o"><span class="lamp ${o}"></span><span class="rb-n">${SIDE[o]}</span><span class="rb-t">${CLOCK}<b>${sc.clock[o]}/${sc.limit[o]}</b>${sc.done[o] ? " ✓" : ""}</span></span>` : "";
  $("resBar").innerHTML = one(s, SIDE[s], g.res[s], time) + (s === L && !g.flags.ussr_war ? one("S", "USSR", g.res.S, "") : "") + their;
  $("resBar").setAttribute("aria-label", S.human ? `${SIDE[s]} resources and weeks. Tap for what they mean.` : `${SIDE[s]} resources. Tap to see the other side's; tap the clock for the weeks.`);
}

function renderControls() {
  $("playBar").hidden = !S.human; $("watchBar").hidden = !!S.human;
  if (S.human) {
    $("playMsg").textContent = over ? "The game is over." : `You are the ${SIDE[S.human]}. ${hlPending() && !(need && need.kind === "headline") ? "These headlines are now in effect." : need ? (need.kind === "buy" && need.bonus ? "You may take a card for free." : QUESTION[need.kind]) : S.two ? (S.two.joined ? `Waiting for the ${SIDE[S.human === A ? L : A]}.` : `Waiting for the other player to join: code ${S.two.code}.`) : ""}${S.two && net.busy ? " Sending…" : ""}${S.two && net.err && need ? " " + net.err : ""}`;
    $("btnMyMove").hidden = over || S.view === "map";      // on the map the question is always in the rail
    $("btnTip").hidden = over || !S.easy || !need;
    $("btnUndo").hidden = over || !need || !canUndo();
    $("btnTip").setAttribute("aria-pressed", tipOpen ? "true" : "false");
    return;
  }
  $("btnBack").disabled = S.presses === 0;
  $("btnNext").disabled = over; $("btnSeason").disabled = over; $("btnAuto").disabled = over;
  $("btnNext").textContent = over ? "Game over" : "Next action";
  $("btnAuto").setAttribute("aria-pressed", timer ? "true" : "false");
  $("btnAuto").textContent = timer ? "Pause" : "Auto-play";
  for (const b of $("speed").children) b.classList.toggle("on", +b.dataset.speed === S.speed);
}

// The headlines are chosen on the Table (the full width of the screen: the rail beside the map is too narrow for five
// newspaper cuttings). When a headline question comes up the Table opens by itself, once for each question; the Map
// button still shows the map (the rail then has a button back). After the choice, the map returns.
// After the last removal the result stays up until Continue is tapped: what each side removed and the three
// headlines now in effect (Adam, 22 Dec 2026: "show what the opponent removed and which take effect before the
// first round"). hlPending() = there is a deal whose result the player has not yet been shown.
let secKey = "", secBack = false;                          // (rules version 41: the secret objectives choice, shown on the Table)
let hlKey = "", hlBack = false, mktBack = false;         // (mktBack: the market was opened across the screen from the map)
const hlPending = () => !!(S.human && g && !over && g.headlineLog.length > 0 && g.headlineLog.length > S.hlShown);
function headlineView() {
  if (show || !S.human) return;
  const key = need && need.kind === "headline" && !over ? `${S.seed}:${need.deck}:${need.removed.length}` : hlPending() ? `${S.seed}:${g.headlineLog.length}:result` : "";
  if (key) {
    if (key !== hlKey) { hlKey = key; S.tab = "action"; if (S.view === "map") { hlBack = true; S.view = "cards"; applyView(); } }
  } else if (hlBack) { hlBack = false; if (S.view === "cards") { S.view = "map"; applyView(); } }
  if (mktBack && !(need && need.kind === "buy")) { mktBack = false; if (S.view === "cards") { S.view = "map"; applyView(); } }   // the market is done: back to the map
  // (rules version 41) the secret objectives choice is shown across the whole screen (the Table), five side by side, and the
  // map comes back when it is made. secKey stops it switching again if the player goes back to the map to look.
  const sk = need && need.kind === "secretpick" && !over ? `${S.seed}:${g.t}` : "";
  if (sk) { if (sk !== secKey) { secKey = sk; S.tab = "action"; if (S.view === "map") { secBack = true; S.view = "cards"; applyView(); } } }
  else { secKey = ""; if (secBack) { secBack = false; if (S.view === "cards") { S.view = "map"; applyView(); } } }
}
// the result of a deal: the three in effect first, then the two removed
function headlineResultHtml(head) {
  const d = g.headlineLog[g.headlineLog.length - 1], me = S.human, who = (s) => (s === me ? "you" : "the " + SIDE[s]);
  const told = d.removed.map(([s, n]) => `${s === me ? "You" : "The " + SIDE[s]} removed <b>${esc(n)}</b>.`).join(" ");
  if (S.view === "map") {
    const line = (n, out) => `<li class="${out ? "gone" : ""}"><span class="lamp ${HEADLINE[n].side}"></span>${esc(n)}${out ? ` (removed by ${who(out[0])})` : ""}</li>`;
    return `<section class="slat prompt">${head(DECK_TITLE[d.deck], "in effect")}<p class="note">${told}</p>
      <div class="opts">${opt("Continue", "hlok", "primary")}${opt("Read them on the Table", "go:action", "quiet")}</div>
      <ul class="hl-names">${d.live.map((n) => line(n, null)).join("")}${d.removed.map((x) => line(x[1], x)).join("")}</ul></section>`;
  }
  const paper = (n, out) => { const h = HEADLINE[n], x = HL_NEWS[n];
    return `<div class="paper ${out ? "gone" : "live"}"><span class="np-stamp ${out ? "" : "on"}">${out ? "Removed by " + who(out[0]) : "In effect"}</span>
      <span class="np-date">${esc(h.date)} · <span class="lamp ${h.side}"></span>${h.side === me ? "good news for you" : "good news for the " + SIDE[h.side]} · ${"★".repeat(h.stars)}</span>
      <span class="np-head">${esc(x.head)}</span><span class="np-name">${esc(n)}</span>
      <span class="np-line"><b>Rule</b> ${esc(h.effect)}</span>${out ? "" : `<span class="np-line"><b>So what</b> ${esc(x.why)}</span>`}</div>`; };
  return `<section class="slat prompt hlprompt">${head(DECK_TITLE[d.deck], "in effect")}
    <p class="note">${told} The other ${d.live.length === 4 ? "four" : "three"} are now in effect${d.deck === "1939" ? " for this game" : ""}. They stay listed on the Tracks tab.</p>
    <div class="confirm">${opt("Continue", "hlok", "primary")}</div>
    <div class="papers" style="--n:${d.dealt.length}">${d.live.map((n) => paper(n, null)).join("")}${d.removed.map((x) => paper(x[1], x)).join("")}</div></section>`;
}
function render() {
  setLive(g);                                          // the cards draw their track effects on the tracks as they stand now
  headlineView();
  renderTop(); renderRes(); renderTab(); renderControls();
  if (!show) paintMap();                               // while battles are being shown, the display paints the map
  if (S.sel) renderSheet();
  maybeNews(); maybeBrief();
  save();
}

// ================================================================ THE NEWSREEL (js/ui/newsreel.js; flavour only)
// A new game opens with the scene in August 1939. In a game you play, each new season opens with a short dispatch
// chosen from what has happened in YOUR game, and a line on what really happened then. It waits until the display
// of the other side's moves has finished. It can be read again from the Board tab.
function showNews(x) {
  const real = x.real ? `<p class="news-real"><b>In the real war, ${esc(x.realWhen)}:</b> ${esc(x.real)}</p>` : "";
  $("newsBody").innerHTML = `<p class="news-k">${esc(x.kicker)}</p><h2>${esc(x.title)}</h2>${x.paras.map((s) => `<p class="tw">${esc(s)}</p>`).join("")}${real}`;
  if (!$("dlgNews").open) $("dlgNews").showModal();
  typeOut();
}
// The typewriter: the paragraphs appear a letter at a time, in quick succession. A tap while it is typing shows
// the rest at once; a tap after that closes the newsreel. (Each paragraph keeps its full height from the start,
// with the letters not yet typed invisible, so nothing jumps about while it types.)
let typing = 0;
function typeDone() {
  clearInterval(typing); typing = 0;
  for (const p of $("newsBody").querySelectorAll(".tw")) if (p.dataset.full !== undefined) { p.textContent = p.dataset.full; delete p.dataset.full; }
  $("dlgNews").classList.remove("typing");
  $("newsHint").textContent = "Tap anywhere to continue";
}
function typeOut() {
  clearInterval(typing); typing = 0;
  const ps = [...$("newsBody").querySelectorAll(".tw")];
  if (calm() || !ps.length) { $("newsHint").textContent = "Tap anywhere to continue"; return; }
  for (const p of ps) { p.dataset.full = p.textContent; p.innerHTML = `<span></span><span class="tw-rest">${esc(p.dataset.full)}</span>`; }
  $("dlgNews").classList.add("typing"); $("newsHint").textContent = "Tap to show it all";
  let i = 0, n = 0;
  typing = setInterval(() => {
    const p = ps[i];
    if (!p) { typeDone(); return; }
    const full = p.dataset.full; n = Math.min(full.length, n + 2);                 // two letters a tick: about 120 a second
    p.firstChild.textContent = full.slice(0, n); p.lastChild.textContent = full.slice(n);
    if (n >= full.length) { p.textContent = full; delete p.dataset.full; i++; n = 0; }
  }, 16);
}
function maybeNews() {
  if (atHome || !S.news || !S.human || !g || show || over || g.t === S.newsT || $("dlgNews").open) return;
  let x = null;
  try { x = dispatch(g, S.newsFacts); } catch (e) { x = null; }
  S.newsT = g.t; S.newsFacts = facts(g);
  if (x && g.t > 0) showNews(x);
}
function newsAgain() { try { showNews(g.t === 0 ? opening(S.human) : dispatch(g, null)); } catch (e) { /* no newsreel */ } }

// ================================================================ THE OBJECTIVES BRIEFING ("what am I playing for?")
// (Adam, 24 Dec 2026: "it wasn't obvious to me what the objectives were ... near the start there should be something that
// comes up and shows you what your objectives might be. And potentially a tip for the easy game".)
// A briefing opens after the opening newsreel, and again when Era II and Era III begin (new secret objective, new dates).
// It can be read again from the Board tab. It only LOOKS at the game (objectiveBoard): nothing here changes play.
// Like a VB form that is filled from the game's data each time it is shown.
const BRIEF_SECRET_AT = {      // where a secret objective is fought for: regions and tracks (used only to name helpful cards)
  A: { med: ["M11", "M4"], oil: ["E14", "M14", "M15"], atl: ["atl"], wonder: ["ww"], lebens: ["E11", "E8"], lenin: ["E6"], knock: ["M11", "W8"], air: ["wair"], balkans: ["M8", "M7", "E16"] },
  L: { periph: ["M2"], balkan: ["M7", "M8"], deep: ["G1", "G2", "G3", "G4", "G5"], bomber: ["bomb"], paris: ["W2"], atlwin: ["atl"], second: ["W2", "W4", "M1", "M2"] },
};
function briefHtml() {
  const me = S.human, o = me === A ? L : A, ob = objectiveBoard(g), era = ob.era, ROM = ["", "I", "II", "III"];
  const endT = +Object.keys(ERA_END).find((t) => ERA_END[t] === era), endName = SEASON_NAMES[endT];
  const trackWord = (v) => (v < 0 ? `Axis ${-v}` : v > 0 ? `Allied ${v}` : "even");
  // cards of mine that fight for a place (an operation aimed at the region) or move a track
  const cardsFor = (keys) => { const out = [];
    for (const c of g.allCards) { if (!c || c.side !== me || !Array.isArray(c.eff) || out.includes(c.name)) continue;
      if (c.eff.some((e) => (e[0] === "ops" && (e[3] || []).some((r) => keys.includes(r))) || (e[0] === "track" && keys.includes(e[1])))) out.push(c.name); }
    return out.slice(0, 3); };
  const how = (keys) => { const n = cardsFor(keys); return n.length ? `Cards that help: ${n.map((x) => `<b>${esc(x)}</b>`).join(", ")}` : ""; };
  const items = [];     // every objective as one line for MY side: { head, sub, pts, cls, worth (for the tip), keys }
  for (const r of ob.rows) {
    const tag = r.group === "fixed" ? "every game" : "this game";
    if (r.race) { items.push({ group: r.group, head: "Race for the bomb", sub: r.done ? "already scored" : "be the first to finish your nuclear research", pts: `+${r.vp}`, cls: r.done ? "none" : me, worth: r.done ? 0 : r.vp - 0.6, keys: [], tag }); continue; }
    if (r.track) {
      const need = r.history + (me === A ? -1 : 1), can = Math.abs(need) <= 3, got = r.scorer === me, lost = r.scorer === o;
      items.push({ group: r.group, head: `${esc(r.label)}: ${TRACK_NAME[r.track]} track at ${can ? trackWord(need) + " or better" : "beyond its last step (out of reach this era)"}`,
        sub: `now ${trackWord(r.value)}${got ? " · you would score" : lost ? ` · the ${SIDE[o]} would score` : ""}`, pts: can ? `+${r.vp}` : "–", cls: can ? me : "none", worth: can ? r.vp : 0, keys: [r.track], tag });
      continue;
    }
    const nm = REGION[r.region].name, hold = r.holder === me ? "you hold it" : r.holder === o ? `the ${SIDE[o]} hold it` : r.holder === "D" ? "disputed" : "neutral";
    if (r.history === o) items.push({ group: r.group, head: `${r.holder === me ? "Keep" : "Take"} ${esc(r.label)}${r.label === nm ? "" : ` (${esc(nm)})`}`, sub: hold, pts: `+${r.vp}`, cls: me, worth: r.vp + (r.holder === me ? 0.3 : 0), keys: [r.region], tag });
    else items.push({ group: r.group, head: `${r.holder === o ? "Take" : r.holder === me ? "Hold" : "Watch"} ${esc(r.label)}${r.label === nm ? "" : ` (${esc(nm)})`}`,
      sub: `${hold} · the ${SIDE[o]} score ${r.vp} if they hold it when the era ends`, pts: "deny", cls: r.holder === o ? o : "none", worth: 0, danger: r.holder === o ? r.vp : 0, keys: [r.region], tag });
  }
  const secrets = ob.secret[me].map((x, i) => {
    const m = /Era (\d)/.exec(x.when), due = m ? +m[1] : 0, late = due && due < era && !x.done, isNew = era > 1 && i === era + 1;
    return { head: esc(x.name) + (isNew ? ' <b class="brief-new">new</b>' : ""), sub: `${esc(x.condition)} · ${x.done ? "scored" : late ? "too late now" : due === era ? `by ${endName}` : esc(x.when.toLowerCase())}`,
      pts: `+${x.vp}`, cls: x.done || late ? "none" : me, worth: x.done || late ? 0 : x.vp + (due === era ? 0.5 : 0), later: due > era, keys: (BRIEF_SECRET_AT[me] || {})[x.key] || [], secret: true, cond: x.condition };
  });
  const li = (x) => `<li><span>${x.head}</span><span class="who">${x.sub}</span><span class="pts ${x.cls}">${x.pts}</span></li>`;
  const sec = (title, note, list) => (list.length ? `<p class="info-h">${title}${note ? ` <em>${note}</em>` : ""}</p><ul class="obj">${list.map(li).join("")}</ul>` : "");
  const mine = (grp) => sortedBy(items.filter((x) => x.group === grp), (x) => -(x.worth || 0));
  // WHERE TO START (the easy game only): the three objectives worth most to me this era, each with the cards that lead there
  let tip = "";
  if (S.easy) {
    const plain = (x) => x.head.replace(/ <b class="brief-new">new<\/b>/, ""), cards = (x) => (!/^(Keep|Hold) /.test(x.head) && how(x.keys) ? " " + how(x.keys) + "." : "");   // (attack cards are no help for a place already held)
    const open = [...secrets, ...items].filter((x) => x.worth > 0);
    // A rule of thumb for what is within reach (not the computer's judgement): a place next to one of my own regions, or
    // one I already hold, counts for more; the other side's home capital (London, Moscow, Berlin) counts for less.
    const near = (x) => x.keys.some((r) => g.reg[r] && (g.reg[r].ctrl === me || (ADJ[r] || []).some((n) => g.reg[n].ctrl === me)));
    const reach = (x) => x.worth + (near(x) ? 0.8 : 0) - (!x.secret && x.keys.some((r) => ["W1", "E9", "G1"].includes(r)) && !near(x) ? 1.2 : 0);
    const picks = sortedBy(open.filter((x) => !x.later), (x) => -reach(x)).slice(0, 3);           // what can be scored THIS era
    const long = sortedBy(open.filter((x) => x.later), (x) => -x.worth)[0];                        // the biggest prize of a later era
    const danger = items.filter((x) => x.danger).sort((a, b) => b.danger - a.danger)[0];           // what the other side would score right now
    const rows = danger ? [`<li><b>First:</b> ${plain(danger)}, or the ${SIDE[o]} score ${danger.danger}.${cards(danger)}</li>`] : [];
    picks.forEach((x, i) => rows.push(`<li><b>${i === 0 ? "To score this era" : i === 1 ? "Then" : "And"}:</b> ${plain(x)} (${x.pts})${x.secret ? `. ${esc(x.cond)}` : ""}.${cards(x)}</li>`));
    if (long) rows.push(`<li><b>For later:</b> ${plain(long)} (${long.pts}). ${esc(long.cond)}.${cards(long)}</li>`);
    if (rows.length) tip = `<p class="info-h">Where to start <em>easy game</em></p><ul class="brief-tip">${rows.join("")}</ul>`;
  }
  const th = g.R.thresholds[String(era)];
  const win = `Points are scored when the era ends (${endName}), and only for holding something that history gave to the other side. ` +
    `The Axis win if the score stands at ${vpLabel(th)} or more then. ` +
    (era === 3 ? `The Allies win if it stands at ${vpLabel(g.R.allied_win_at ?? 0) === "0" ? "0" : vpLabel(g.R.allied_win_at ?? 0)} or on their side of it; anything between is a draw.` : `Now it is ${vpLabel(g.vp)}.`);
  return `<p class="news-k">Briefing · Era ${ROM[era]} · ${SIDE[me]}</p><h2>What you are playing for</h2><p class="brief-how">${win}</p>${tip}
    ${sec("Your secret objectives", `the ${SIDE[o]} cannot see these`, secrets)}${sec("Public objectives", "dealt for this game: both sides play for them", mine("public"))}${sec("Fixed objectives", "the same every game", mine("fixed"))}
    <p class="brief-how">"Deny" means there is nothing for you to gain there, but the other side scores if it holds the place.</p>`;
}
function sortedBy(list, key) { return [...list].sort((a, b) => key(a) - key(b)); }
function showBrief() {
  if (!g || !S.human) return;
  try { $("infoBody").innerHTML = briefHtml(); } catch (e) { console.error(e); return; }
  $("dlgInfo").classList.add("brief");
  if (!$("dlgInfo").open) $("dlgInfo").showModal();
}
// PHOTO CREDITS (Adam, 28 Dec 2026: "Some photos just need acknowledgements"): every photograph on show, who to credit, its
// licence and its own page (Wikimedia Commons, or a museum's record), from js/data/credits.json. Reached from the main screen.
function showCredits() {
  // (two picture files with the same card name and the same credit, e.g. the two halves of one photograph, are listed once)
  const list = [...new Map(photoCredits().map((c) => [c.card + "|" + c.line, c])).values()].sort((x, y) => x.card.localeCompare(y.card));
  const other = list.filter((c) => !String(c.page).includes("commons.wikimedia.org")).length;      // (pictures whose page is somewhere else, e.g. a museum's record)
  const item = (c) => `<li><a href="${esc(c.page)}" target="_blank" rel="noopener">${esc(c.card)}</a><span class="who">${esc(c.line)}` +
    (c.licence_url ? ` · <a href="${esc(c.licence_url)}" target="_blank" rel="noopener">${esc(c.licence)}</a>` : c.licence && !c.line.toLowerCase().includes(c.licence.toLowerCase()) ? ` · ${esc(c.licence)}` : "") + `</span></li>`;
  $("infoBody").innerHTML = `<p class="news-k">Acknowledgements</p><h2>Photo credits</h2>
    <p class="brief-how">Photographs on ${list.length} cards so far, ${other ? `all but ${other} from Wikimedia Commons` : "all from Wikimedia Commons"}. Each has been cropped and resized for its card, and some are shown in black and white.
    Where a picture is under a Creative Commons licence, the version on the card is offered under the same licence. Tap a card's name for the picture's own page.</p>
    <ul class="obj credits">${list.map(item).join("")}</ul>`;
  $("dlgInfo").classList.add("brief");
  if (!$("dlgInfo").open) $("dlgInfo").showModal();
}
// shown by itself once an era: after the newsreel has been read (or at once when the newsreel is off)
let openingPending = false;      // a new game's opening newsreel has not been put up yet: the briefing waits for it
function maybeBrief() {
  if (atHome || openingPending || !S.human || !g || show || over || $("dlgNews").open || $("dlgInfo").open) return;
  if (need && need.kind === "secretpick") return;        // (rules version 41) choose your secret objectives first: the briefing lists them
  if (theirs && theirs.kind === "secretpick" && S.human === L) return;   // (two players) the Axis choose first, then the Allies: the Allied briefing waits for both
  if (S.two && RULES.secret_choice && g.t === 0 && !(g.secChosen && g.secChosen[S.human])) return;   // (two players) not before this player's own opening choice
  const era = g.era();
  if ((S.briefEra | 0) >= era) return;
  S.briefEra = era; showBrief(); save();
}

// ================================================================ THE MOVE DISPLAY (battles and the opponent's actions)
// After the player's choice, what happened is shown on the map as a run of SCENES, one after another:
//   a "turn" scene   one action by the computer (or the player's own card, if it changed the map): the card
//                    played, what it did, and the map changing from before to after with +/- labels
//   a "battle" scene the two forces, the dice rolling, the result, and the losses floating up from the region
// The engine writes each action and battle down in full (game.turnLog and game.battleLog, see stepAction() and
// battle() in js/engine/game.js); this code only replays what it wrote.
let show = null;        // the display in progress: { list, i, t: timers, spin, view, held, backTo }
const calm = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const RESULT = { captured: "captured", disputed: "Both sides hold on: the region is disputed", held: "The attackers are destroyed", repulsed: "The attack is repulsed" };
const differs = (x, y) => Object.keys(y).filter((id) => JSON.stringify(y[id]) !== JSON.stringify(x[id]));

// The scenes since the player's last choice, in the order they happened.
function buildScenes() {
  const turns = g.turnLog || [], battles = [...(g.battleLog || [])], out = [];
  const battle = (b) => out.push({ kind: "battle", b });
  for (const t of turns) {
    while (battles.length && battles[0].at < t.from) battle(battles.shift());       // battles before this action
    const fights = [];
    while (battles.length && battles[0].at < t.to) fights.push(battles.shift());     // battles inside it
    const cards = (g.cardsNow || []).filter((x) => x[3] > t.from && x[3] <= t.to);
    const changed = differs(t.before, t.after);
    // the player's own action is only shown when it changed the map without a battle (battles are shown anyway)
    if (t.side !== S.human || (changed.length && !fights.length)) out.push({ kind: "turn", t, cards, changed, fights: fights.length });
    fights.forEach(battle);
  }
  battles.forEach(battle);
  return out;
}
const battleScenes = (list) => (list || []).map((b) => ({ kind: "battle", b }));

function startShow(scenes) {
  stopShow(false);
  if (!scenes || !scenes.length || !map.ready) return false;
  const backTo = S.view;
  if (S.view === "cards") { S.view = "map"; applyView(); }          // it is watched on the map
  if (S.sel) { S.sel = null; renderSheet(); }
  show = { list: scenes, i: 0, t: [], spin: 0, view: { ...map.view }, held: false, backTo };
  showScene();
  return true;
}
function clearShowTimers() { for (const t of show.t) clearTimeout(t); clearInterval(show.spin); show.t = []; show.spin = 0; }
const later = (ms, fn) => show.t.push(setTimeout(fn, ms));
// the map as a record has it (who is at war and the leaning tokens are taken from the game as it is now)
const asMap = (snap) => ({ reg: snap, flags: g.flags, align: g.align });

function showScene() {
  clearShowTimers(); show.held = false;
  const sc = show.list[show.i];
  if (sc.kind === "battle") showBattle(sc.b); else showTurn(sc);
}

// ---- a "turn" scene: one action, with its card and its effect on the map
function showTurn(sc) {
  const t = sc.t, still = calm();
  map.paint(asMap(t.before)); map.flash([]); map.mark([]);
  if (sc.changed.length && !sc.fights) map.focus(sc.changed);
  drawTurn(sc);
  if (sc.fights) return;                                // its battles follow as their own scenes, after a tap on Next
  later(still ? 80 : 800, () => {
    map.paint(asMap(t.after)); map.flash(sc.changed);
    for (const id of sc.changed) {                                    // units arriving or leaving: "+2" in green, "−1" in red
      const was = t.before[id], now = t.after[id];
      let shift = 0;
      for (const s of [A, L]) {
        const d = now.u[s][0] + now.u[s][1] - was.u[s][0] - was.u[s][1];
        if (d) { map.burst(id, `${SIDE[s]} ${d > 0 ? "+" : "−"}${Math.abs(d)}`, d > 0 ? "plus" : "", shift); shift += 60; }
      }
    }
  });
  // (Adam, 21 Dec: nothing moves on by itself. Each scene waits for a tap on Next or Done.)
}
function drawTurn(sc) {
  const el = $("battle"), t = sc.t, n = show.list.length, lastOne = show.i === n - 1, mine = t.side === S.human;
  let lines = g.log.slice(t.from, t.to).map((raw) => hideSecrets(parseLine(raw)));
  if (sc.fights) lines = lines.filter((x) => !/\(rolled \d+ v \d+\)/.test(x.text));                 // the battles come next
  lines = lines.filter((x) => !sc.cards.some(([what, s, c]) => what === "played" && x.text === `${SIDE[s]} play ${c.name}`));
  // (rules version 36) a card laid face down: the other side's is a card back
  const cards = sc.cards.map(([what, s, c]) => (what === "laid" && S.human && s !== S.human ? `<figure><figcaption>laid face down</figcaption>${cardBackHtml(s)}</figure>`
    : what === "secret" && S.human && s !== S.human && !g.found[S.human][projectOf(c, s)] ? `<figure><figcaption>a secret project</figcaption>${cardBackHtml(s, "Secret", "project card")}</figure>`
    : `<figure><figcaption>${what === "laid" ? "laid face down" : what === "secret" ? "a secret project" : what}</figcaption>${cardFace(c)}</figure>`)).join("");
  const text = lines.length ? `<ol class="lines">${lines.slice(0, 6).map(lineHtml).join("")}</ol>`
    : sc.cards.length ? "" : `<p class="note">Played a card for its resources.</p>`;
  el.innerHTML = `
    <p class="bt-head"><b><span class="lamp ${t.side}"></span>${mine ? "Your move" : SIDE[t.side] + " move"}</b><span>${t.weeks} week${t.weeks === 1 ? "" : "s"}</span>${n > 1 ? `<em>${show.i + 1} of ${n}</em>` : ""}</p>
    <div class="sc-body">${cards ? `<div class="sc-cards">${cards}</div>` : ""}<div class="sc-text">${text}${sc.fights ? `<p class="note">${sc.fights} battle${sc.fights === 1 ? "" : "s"} follow${sc.fights === 1 ? "s" : ""}.</p>` : ""}</div></div>
    <div class="bt-foot"><small></small>
      ${lastOne ? "" : `<button type="button" class="btn" data-show="skip">Skip all</button>`}<button type="button" class="btn primary" data-show="next">${lastOne ? "Done" : "Next"}</button></div>`;
  el.hidden = false;
  fitCardText(el);
}

// ---- a "battle" scene
function showBattle(b) {
  const still = calm();
  map.paint(asMap(b.before)); map.flash([]); map.mark([...new Set([b.src, b.tgt])]); map.focus([b.src, b.tgt]);
  drawBattle(b, "roll");
  if (!still) show.spin = setInterval(() => {                       // the dice tumble: each shows a random face of its own kind
    for (const d of $("battle").querySelectorAll(".die.spin")) { const f = d.dataset.k === "air" ? RULES.air_die : DICE[d.dataset.k]; d.textContent = f[Math.floor(Math.random() * f.length)]; }
  }, 90);
  later(still ? 60 : 1100, () => { clearInterval(show.spin); show.spin = 0; drawBattle(b, "rolled"); });
  later(still ? 500 : 2000, () => {
    drawBattle(b, "result");
    map.paint(asMap(b.after));
    map.flash(differs(b.before, b.after));
    // the losses float up from the map: the defender's from the target, the attacker's from where its units now are
    const dfd = b.att === A ? L : A, aAt = b.res === "repulsed" && b.src !== b.tgt ? b.src : b.tgt;
    if (b.dLoss + (b.wiped || 0)) map.burst(b.tgt, `${SIDE[dfd]} −${b.dLoss + (b.wiped || 0)}`, dfd, aAt === b.tgt && b.aLoss ? 46 : 0);
    if (b.aLoss) map.burst(aAt, `${SIDE[b.att]} −${b.aLoss}`, b.att, aAt === b.tgt && b.dLoss ? -46 : 0);
  });
}
function nextScene() {
  if (!show) return;
  if (show.i + 1 < show.list.length) { show.i++; showScene(); } else stopShow(true, true);
}
// End the display. repaint = put the map back to the game as it now stands. finished = it ran to its end (or was
// skipped), so the player goes back to the Cards view if that is where they were, unless the next question is
// one that is answered on the map.
function stopShow(repaint, finished = false) {
  if (!show) return;
  clearShowTimers();
  const { view, backTo } = show;
  show = null; $("battle").hidden = true;
  Object.assign(map.view, view); map.apply();          // back to the player's own zoom
  if (repaint) paintMap();
  const onMap = need && (need.kind === "battle" || need.kind === "breakthrough" || need.kind === "redeploy");
  if (finished && backTo === "cards" && S.human && !onMap) { S.view = "cards"; applyView(); renderTab(); save(); }
  if (finished) { headlineView(); renderTab(); maybeNews(); maybeBrief(); save(); }   // the headlines and the season's dispatch wait for the moves to be shown
  if (finished && net.pending) setTimeout(() => { if (!show && net.pending) netApply(); }, 0);   // (two players) the other player moved meanwhile
}
function paintMap() { map.paint(g); map.flash(flashIds); map.mark(regionChoices().map((x) => x.id)); }

function drawBattle(b, phase) {
  const el = $("battle"), att = b.att, dfd = att === A ? L : A, n = show.list.length, lastOne = show.i === n - 1;
  const soviet = (id) => NATION[id] === "SU" || !!g.flags["soviet_" + id] || (g.flags.ussr_war && id.startsWith("E"));
  const cls = (s, id) => (s === A ? "ax" : soviet(id) ? "su" : "al");
  const rolling = phase === "roll";
  // re = this die first showed a 1 and was rolled again (armour quality 2)
  const die = (k, v, re) => `<i class="die ${k}${rolling ? " spin" : ""}${re && !rolling ? " re" : ""}" data-k="${k}">${rolling ? "·" : v}</i>`;
  const anyRe = [...b.aDice, ...b.dDice].some((d) => d[2]);
  const row = (s, what, id, units, dice, mod, air, total) => {
    const spare = units[0] + units[1] - dice.length;
    return `<div class="bt-row"><span class="bt-who"><span class="lamp ${s}"></span>${SIDE[s]}<small>${what}</small></span>
      <span class="bt-units" style="--chip:14px">${counter(cls(s, id), units) || "<em>no units</em>"}</span>
      <span class="bt-dice">${dice.map(([k, v, re]) => die(k, v, re)).join("")}${air != null ? die("air", air) : ""}${mod ? `<b class="bt-mod">${mod > 0 ? "+" : "−"}${Math.abs(mod)}</b>` : ""}${spare > 0 && dice.length ? `<small>${spare} in reserve</small>` : ""}</span>
      <b class="bt-total">${rolling ? "?" : total}</b></div>`;
  };
  let result = "";
  if (phase === "result") {
    const parts = [b.res === "captured" ? `${SIDE[att]} capture ${rname(b.tgt)}` : RESULT[b.res]];
    if (b.aLoss) parts.push(`${SIDE[att]} lose ${b.aLoss}`);
    if (b.dLoss) parts.push(`${SIDE[dfd]} lose ${b.dLoss}`);
    if (b.retreat) parts.push(`the rest retreat to ${rname(b.retreat)}`);
    if (b.wiped) parts.push(`${b.wiped} more with nowhere to retreat are destroyed`);
    result = `<p class="bt-result ${b.res}">${parts.join(" · ")}</p>`;
  }
  el.innerHTML = `
    <p class="bt-head"><b>${esc(b.label || "Attack")}</b><span>${b.src === b.tgt ? "fight in " + rname(b.tgt) : rname(b.src) + " → " + rname(b.tgt)}</span>${n > 1 ? `<em>${show.i + 1} of ${n}</em>` : ""}</p>
    ${row(att, "attack", b.src, b.commit, b.aDice, b.mod, b.aAir, b.aRoll)}
    ${row(dfd, "defend", b.tgt, b.def, b.dDice, 0, b.dAir, b.dRoll)}
    ${result || `<p class="bt-result wait">${rolling ? "Rolling…" : `${b.aRoll} against ${b.dRoll}`}</p>`}
    <div class="bt-foot"><small>Win by 2 to capture · round die = air support${anyRe ? " · ringed die = a 1 rolled again (armour quality 2)" : ""}</small>
      ${lastOne ? "" : `<button type="button" class="btn" data-show="skip">Skip all</button>`}<button type="button" class="btn primary" data-show="next">${lastOne ? "Done" : "Next"}</button></div>`;
  el.hidden = false;
}

// ================================================================ PLAYING A SIDE YOURSELF
// In play mode a person plays one side (S.human) and the computer the other. The engine cannot wait for a
// tap, so the game is run from its start every time, with the list of choices made so far (S.choices). It
// stops where the list runs out and says what it needs to know: that question is `need`. The answer is
// added to the list and the game is run again. (See NeedChoice at the top of js/engine/game.js.)
// A whole game takes a few thousandths of a second, so this is instant, and the saved game is just the game
// number and the list of choices.
let need = null;        // the question the game is waiting on (null when the game is over, or in watch mode)
let ui = null;          // a choice being put together on screen, before it is confirmed
let sinceLen = 0;       // how long the log was when the player last chose: what follows is "since your last move"
// ---- two-player games only (see S.two)
let theirs = null;      // the question the game is waiting on when it is for the OTHER player (need is then null)
let shownLen = 0;       // how much of the log this player has been shown as moves on the map
let store = null;       // the shared-game store (js/net/store.js), or null where this copy of the page has none
let net = { stop: null, busy: false, err: "", rec: null, pending: false };   // the line to the shared game that is open
let resultText = "";    // how the game ended
let tipOpen = false;    // Easy mode: are the tips for the present question showing?
// the season's clocks; none while a headline is being removed (that happens before the season's clocks are set up)
const seasonNow = () => (need && need.kind === "headline" ? null : g.season);
const QUESTION = { react: "Play a card in reaction?", headline: "Headlines: remove one of the five.", action: "Choose your next action.", buy: "You may buy a card.", place: "Operations: keep in hand, or put face up?", scout: "Choose a card to keep.", battle: "Choose your attack.", breakthrough: "Breakthrough: one more attack?", redeploy: "Free move: up to 3 units to the next region.",
  secretpick: "Choose your secret objectives.", polishcard: "Lay one Polish card face down.", wayin: "Choose how Fall Weiss goes in.", bombe: "Choose what Bombe looks at.", holdspot: "Choose the region your card protects.", plantkeep: "Take your unused card back, or let it go." };   // (rules version 36)
const TRACK_NAME = { wair: "Western air", eair: "Eastern air", mair: "Mediterranean air", ch: "Channel naval", atl: "Atlantic naval", bomb: "Bombing", med: "Mediterranean naval" };

// ================================================================ UNDO (Adam, 22 Dec 2026)
// "Can you undo a planned attack... if no hidden information has been revealed." The game is rebuilt from the list of
// choices, so taking one back is just dropping the last choice and rebuilding. It is allowed only when nothing new
// was shown between the question before and this one: no dice, no card drawn or dealt, no move by the computer
// (the engine counts these in game.seen). So: a card you have just played can be taken back while you are still
// choosing its first battle; once dice have been rolled, or the computer has moved, it cannot.
let undoKey = "", undoOk = false;
function canUndo() {
  if (!S.human || !g || over || !need || !S.choices.length) return false;
  if (S.two) return false;                              // a choice sent to the other player cannot be taken back
  const key = `${S.seed}:${S.choices.length}:${JSON.stringify(S.choices[S.choices.length - 1])}`;
  if (key === undoKey) return undoOk;
  undoKey = key; undoOk = false;
  try {
    headlineRules();
    const t = new Game(S.seed, RULES);                  // the game as it stood one choice ago
    t.human = S.human; t.choices = S.choices.slice(0, -1); t.ci = 0;
    try { for (let s = 0; s < 24; s++) { t.startSeason(s); while (t.stepAction()) { /* replay */ } if (t.endSeason()) break; } }
    catch (e) { if (!(e instanceof NeedChoice)) throw e; undoOk = t.seen === g.seen; }
  } catch (e) { undoOk = false; }
  return undoOk;
}
function undo() {
  if (!canUndo()) return;
  stopShow(true); tipOpen = false;
  S.choices.pop(); sinceLen = Infinity;                 // (no battle display: nothing new happens)
  try { replay(); } catch (e) { /* cannot happen: this list of choices was played before */ }
  sinceLen = g.log.length; ui = null; flashIds = [];
  S.hlShown = Math.min(S.hlShown, g.headlineLog.length);
  render();
}

function replay() {
  const before = g ? snapshot() : null;
  headlineRules();
  RULES.reserve_clear_from = S.rcFrom; RULES.auto_region_from = S.arFrom; RULES.market_phase_from = S.mpFrom; RULES.over_removed_from = S.orFrom; RULES.over_all_from = S.oaFrom; RULES.successors_from = S.suFrom; RULES.move_phase_from = S.mvFrom; RULES.q2_from = RULES.invest_med_from = S.b3From; RULES.b4_from = RULES.sealion_window_from = S.b4From;
  g = new Game(S.seed, RULES);
  g.human = S.two ? "B" : S.human; g.choices = S.choices; g.ci = 0; g.cardsNow = [];   // ("B": both sides are people)
  g.battleLog = []; g.turnLog = []; g.battleFrom = S.two ? shownLen : sinceLen;   // write down the battles and actions since the player's last choice
  let mine = null;                                      // the map when the player's own action had just finished
  g.afterHuman = (s) => { if ((!S.two || s === S.human) && g.log.length >= sinceLen) mine = snapshot(); };
  map.start = Object.fromEntries(Object.entries(g.reg).map(([id, d]) => [id, d.ctrl]));
  need = null; theirs = null; ui = null; over = false; resultText = "";
  try {
    let result = null;
    for (let t = 0; t < 24 && !result; t++) {
      g.startSeason(t);
      while (g.stepAction()) { /* the computer's actions, and the player's recorded ones */ }
      result = g.endSeason();
    }
    over = true; resultText = result || g.result || "";
  } catch (e) {
    if (!(e instanceof NeedChoice)) throw e;          // a real error, not a question
    need = e.ask;
    if (S.two && need.side !== S.human) { theirs = need; need = null; }   // two players: a question for the other seat is not ours to answer
  }
  last = { kind: "play" };
  const after = snapshot();
  flashIds = before ? Object.keys(after).filter((id) => after[id] !== before[id]) : [];
  // did the player's OWN action change the map? (if the game stopped inside it, everything since is the player's)
  const own = mine || after;
  myChange = !!before && Object.keys(own).some((id) => own[id] !== before[id]);
}
let myChange = false;

// The player has decided: remember the answer and run the game on to the next question.
// In a two-player game the answer is first sent to the shared record (commitShared); only when that has taken it is
// it played here. So both iPads always hold the same list, and no dice are seen for a choice that was never sent.
function commit(p) {
  if (S.two) { commitShared(p); return; }
  commitLocal(p);
}
async function commitShared(p) {
  if (net.busy || !need) return;
  if ($("dlgCard").open) $("dlgCard").close();
  if (!store) { net.err = "This copy of the page cannot reach shared games."; render(); return; }
  const code = S.two.code, index = S.choices.length, here = () => !atHome && S.two && S.two.code === code;
  net.busy = true; net.err = ""; renderControls();
  try {
    const rec = await store.append(code, index, JSON.stringify(p ?? null));
    net.busy = false;
    if (!here()) return;                                // the player left the game meanwhile: the record has the choice
    net.rec = rec;
    commitLocal(p);
  } catch (e) {
    net.busy = false;
    if (!here()) return;
    if (e && e.code === "stale") {                      // the list has grown since: this tap is dropped and the list is fetched
      net.err = "The game had moved on, so that tap was not used.";
      try { netRecord(await store.get(code)); } catch (err) { /* the line will bring it */ }
    } else net.err = "That could not be sent. Check the internet connection, then tap again.";
    render();
  }
}
function commitLocal(p) {
  if ($("dlgCard").open) $("dlgCard").close();
  tipOpen = false;
  if (!(need && need.kind === "headline")) S.hlShown = g.headlineLog.length;   // playing on (from the Cards tab, say) also puts the headlines result away
  S.choices.push(p);
  sinceLen = g.log.length; shownLen = sinceLen;
  try { replay(); S.seenN = S.choices.length; }
  catch (e) {                                           // should never happen: take the choice back and say so
    S.choices.pop(); replay();
    ui = { mode: "error", text: String(e.message || e) };
  }
  S.tab = need && need.kind === "action" && S.view === "cards" && S.tab === "cards" ? "cards" : "action";
  // Battles (the player's and the computer's) are shown on the map one by one. With no battle, a card that
  // changed the map still brings the map back into view, so the change is seen.
  // The map also comes back when the next question is answered on it (choosing a battle's target).
  const onMap = need && (need.kind === "battle" || need.kind === "breakthrough" || need.kind === "redeploy");
  if (!startShow(S.two ? newScenes() : buildScenes()) && (myChange || onMap) && S.view === "cards") { S.view = "map"; applyView(); }
  render();
}

// ---------------------------------------------------------------- TWO PLAYERS: the line to the shared game
// The moves to show after the game has been rebuilt, in a two-player game. While the OTHER player is in the middle of an
// action (they have played a card and are still choosing its battles), nothing of that action is shown yet: it is shown
// whole when it is finished, as the computer's moves are. shownLen marks how far the showing has got.
function newScenes() {
  let scenes = buildScenes();
  if (theirs && g.turnOpen !== null && g.turnOpen !== undefined && g.turnSide !== S.human) {
    const cut = g.turnOpen;
    scenes = scenes.filter((sc) => (sc.kind === "battle" ? sc.b.at < cut : sc.t.to <= cut));
    shownLen = cut;
  } else shownLen = g.log.length;
  return scenes;
}
// The shared list has grown (the other player has chosen): play the game on to there and show what happened.
function advance(all) {
  const was = S.choices;
  S.choices = all;
  try { replay(); }
  catch (e) {
    S.choices = was; try { replay(); } catch (err) { /* it was played before */ }
    console.warn("The other player's move could not be played here:", e && e.message);
    net.err = "The other player's move could not be played on this iPad. Reload the page on both iPads so that they run the same version.";
    render(); return false;
  }
  S.seenN = S.choices.length; tipOpen = false;
  const onMap = need && (need.kind === "battle" || need.kind === "breakthrough" || need.kind === "redeploy");
  if (!startShow(newScenes()) && onMap && S.view === "cards") { S.view = "map"; applyView(); }
  render();
  return true;
}
// A fresh copy of the shared record has arrived.
function netRecord(rec) {
  if (!rec || atHome || !S.two || rec.code !== S.two.code) return;
  net.rec = rec;
  if (show) { net.pending = true; return; }            // moves are being shown: take it in when they are done (see stopShow)
  netApply();
}
function netApply() {
  net.pending = false;
  const rec = net.rec;
  if (!rec || atHome || !S.two || rec.code !== S.two.code || net.busy) return;
  const joined = !!(rec.seats && rec.seats.A && rec.seats.L), newly = joined !== !!S.two.joined;
  S.two.joined = joined;
  if (rec.choices.length > S.choices.length) advance(rec.choices.map((x) => JSON.parse(x)));
  else if (newly) render();
}
function netStart() {
  netStop();
  if (!S.two || !store || atHome) return;
  net.stop = store.watch(S.two.code, netRecord);
}
function netStop() { if (net.stop) net.stop(); net = { stop: null, busy: false, err: "", rec: null, pending: false }; }
// Until the other player has joined, the game's code stays in view above the player's own question.
function codeHtml() {
  if (!S.two || S.two.joined || !need || over) return "";
  return `<section class="slat codebar"><p class="h"><span>Two-player game</span><em>the other player has not joined yet</em></p>
    <p class="note">Give them this code. On their iPad they tap <b>Join a game</b> on the main screen and type it in. You can make your first choices meanwhile.</p><p class="gcode" aria-label="Game code">${esc(S.two.code)}</p></section>`;
}
// What the prompt says while the other player is to move.
function waitHtml() {
  const o = S.human === A ? L : A, joined = S.two && S.two.joined;
  const err = net.err ? `<p class="note warn">${esc(net.err)}</p>` : "";
  if (!joined) return `<section class="slat prompt wait"><p class="now-head"><span class="lamp ${o}"></span>Waiting for the other player to join</p>
    <p class="note">Give them this code. On their iPad they tap <b>Join a game</b> on the main screen and type it in.</p><p class="gcode" aria-label="Game code">${esc(S.two.code)}</p>${err}</section>`;
  return `<section class="slat prompt wait"><p class="now-head"><span class="lamp ${o}"></span>Waiting for the ${SIDE[o]}</p>
    <p class="note">The ${SIDE[o]} are to play. This screen moves on by itself when they have. You can leave the game and come back: it is kept.</p>${err}</section>`;
}

// The log names the card the computer kept when it scouted. That is its secret: hide the name.
function hideSecrets(x) {
  if (!S.human) return x;
  const other = SIDE[S.human === A ? L : A];
  if (x.text.startsWith(other + " scout: keep")) return { ...x, text: other + " scout: kept a card" };
  return x;
}

// A card back (rules version 36: the other side's face-down defence card)
const cardBackHtml = (s, top = "Face down", sub = "defence card") => `<div class="gcbox cardback" aria-label="a face-down card"><div class="gc ${s === A ? "Axis" : "Allies"} back"><b>${top}</b><span>${sub}</span></div></div>`;

// ---- small pieces of the prompts
const rname = (id) => esc(g.reg[id].name);
const force = (u) => `${u[0]} light, ${u[1]} heavy`;
const weeksTxt = (n) => `${n} week${n === 1 ? "" : "s"}`;
const opt = (label, act, cls = "", off = false) => `<button type="button" class="btn opt ${cls}" data-do="${act}"${off ? " disabled" : ""}>${label}</button>`;
const stepper = (key, label, val, min, max) => `<div class="stepper"><span>${label}</span>
  <button type="button" class="btn" data-do="step:${key}:-1"${val <= min ? " disabled" : ""} aria-label="fewer">−</button><b>${val}</b>
  <button type="button" class="btn" data-do="step:${key}:1"${val >= max ? " disabled" : ""} aria-label="more">+</button></div>`;
const backRow = (okLabel, okAct, okOff = false) => `<div class="confirm">${opt(okLabel, okAct, "primary", okOff)}${opt("Back", "ui:")}</div>`;
// who defends a region against side s: its garrison if neutral, else the other side's units
function defenders(t, s) {
  const d = g.reg[t];
  return d.ctrl !== A && d.ctrl !== L ? `neutral garrison ${d.gar}` : force(d.u[s === A ? L : A]);
}

// The regions that can be tapped on the map for the choice on screen: [{ id, act }].
function regionChoices() {
  if (!S.human || !need || over) return [];
  const me = S.human;
  if (need.kind === "action" && ui) {
    if (ui.mode === "attack") return need.attack.map((r) => ({ id: r, act: "set:r:" + r }));
    if (ui.mode === "build" && !ui.r) return need.build.map((x) => ({ id: x.r, act: "set:r:" + x.r }));
    if (ui.mode === "upgrade" && !ui.r) return need.upgrade.map((x) => ({ id: x.r, act: "set:r:" + x.r }));
    if (ui.mode === "move" && !ui.from) return need.move.map((r) => ({ id: r, act: "set:from:" + r }));
    if (ui.mode === "move" && !ui.to) return g.moveTargets(me, ui.from).map((x) => ({ id: x.r, act: "set:to:" + x.r }));
    if (ui.mode === "intel" && !ui.r) return (need.intelRegions || []).map((r) => ({ id: r, act: "set:r:" + r }));   // Intelligence: name an enemy region
  }
  if (need.kind === "holdspot") return need.options.map((r) => ({ id: r, act: "spot:" + r }));          // where a face-down defence card goes
  if (need.kind === "redeploy") {                       // the free move: first where from, then where to
    if (!ui || !ui.from) return need.options.map((x) => ({ id: x.from, act: "rd:from:" + x.from }));
    if (!ui.to) return need.options.find((x) => x.from === ui.from).to.map((x) => ({ id: x.r, act: "rd:to:" + x.r }));
    return [];
  }
  if (need.kind === "battle" && !ui) {
    const targets = [...new Set(need.options.map((x) => x.t))];
    return targets.map((t) => ({ id: t, act: "target:" + t }));
  }
  if (need.kind === "breakthrough" && !ui) return need.options.map((x) => ({ id: x.t, act: "bt:" + x.t }));
  return [];
}
function tapChoice(id) {
  const c = regionChoices().find((x) => x.id === id);
  if (!c) return false;
  playClick(c.act);
  return true;
}

// ---- the prompt: what the player is being asked, drawn in the Action tab
// Region cards cashed at this season's draw (shown until the player's first action of the season).
function cashedNote(short) {
  const me = S.human, sc = g.season, list = (g.cashedNow || {})[me] || [];
  if (!list.length || !sc || sc.clock[me] !== (sc.cashed || {})[me]) return "";
  const got = [0, 0, 0]; for (const c of list) g.regionPay(me, c).forEach((v, i) => { got[i] += v; });   // (regionPay: a damaged Ploesti pays less)
  const names = list.map((c) => g.reg[c.name.slice(7)].name).join(", "), wk = sc.cashed[me];
  return `<p class="note cashed">${short ? "Cashed" : "Region cards cashed at the draw"}: ${esc(names)} ${tokens(got)}${wk ? ` · ${wk} ${short ? "wk" : wk === 1 ? "week" : "weeks"} used` : ""}</p>`;
}
// Successor cards that arrived at this season's start (shown with the cashed note, until the first action).
function swappedNote() {
  const me = S.human, sc = g.season, list = (g.swappedNow || {})[me] || [];
  if (!list.length || !sc || sc.clock[me] !== (sc.cashed || {})[me]) return "";
  const place = { market: "in your market", hand: "in your hand", drawn: "in your hand", reserve: "in your discard pile", played: "in your discard pile" };
  return list.map(([old, nx, where]) => `<p class="note cashed">New card ${place[where] || ""}: <b>${esc(nx.name)}</b> replaces ${esc(old.name)}.</p>`).join("");
}
function promptHtml() {
  const me = S.human, sc = g.season, q = need;
  const head = (title, sub = "") => `<p class="now-head"><span class="lamp ${me}"></span>${title}${sub ? `<small>${sub}</small>` : ""}</p>`;
  // the Market's heading is a button: on the map it opens the market across the whole screen, there it sends it back
  const mhead = (title, sub = "") => `<p class="now-head tap" role="button" data-do="mkt"><span class="lamp ${me}"></span>${title}<b class="mkt-x" aria-hidden="true">${S.view === "map" ? "⤢" : "⤡"}</b>${sub ? `<small>${sub}</small>` : ""}</p>`;
  if (ui && ui.mode === "error") return `<section class="slat prompt">${head("That did not work")}<p class="note">${esc(ui.text)}</p><div class="confirm">${opt("Back", "ui:")}</div></section>`;
  if (hlPending() && !(q && q.kind === "headline")) return headlineResultHtml(head);   // the result of the headline deal, until Continue
  if (!q) return waitHtml();                             // (two players) the other player is to move

  if (q.kind === "action") {
    const w = q.weeks, left = sc.limit[me] - sc.clock[me];
    if (!ui && S.view === "map") {                       // the rail: short buttons, each with what it costs
      const ready = q.events.filter((e) => e.ok).length, wk = (n) => `${n} wk`;
      return `<section class="slat prompt">${head("Your turn", `${left} wk left`)}${cashedNote(true)}${swappedNote()}
        <div class="opts">
          ${opt(`Play a card<small>${ready} event${ready === 1 ? "" : "s"} ready</small>`, "go:cards", "primary", !q.events.length && !q.resources.length)}
          ${q.friction ? opt(`Clear Friction<small>${wk(w.friction)}</small>`, "ask:friction", "primary") : ""}
          ${opt(`Attack<small>1 oil · ${wk(w.attack)}</small>`, "ui:attack", "primary", !q.attack.length)}
          ${opt(`Build<small>materials · ${wk(w.build)}</small>`, "ui:build", "primary", !q.build.length)}
          ${opt(`Move<small>1 oil · ${wk(w.move)}</small>`, "ui:move", "primary", !q.move.length)}
          ${opt(`Upgrade<small>1 materials each · ${wk(w.upgrade)}</small>`, "ui:upgrade", "primary", !q.upgrade.length)}
          ${opt(`Invest<small>2 of any · ${wk(w.invest)}</small>`, "ui:invest", "primary", !q.invest.length)}
          ${opt(`Scout<small>${wk(w.scout)}</small>`, "ask:scout", "primary", !q.scout)}
          ${RULES.intel ? opt(`Intelligence<small>1 card · ${wk(g.tcost("intel"))}</small>`, "ui:intel", "primary", !(q.intel && q.intel.length)) : ""}
          ${opt(`End my season`, "ask:pass", "quiet")}
        </div></section>`;
    }
    if (!ui) {
      const ready = q.events.filter((e) => e.ok).length;
      return `<section class="slat prompt">${head("Your turn", `${left} of ${sc.limit[me]} weeks left`)}${cashedNote(false)}${swappedNote()}
        <div class="opts">
          ${opt(`Play a card<small>${ready} event${ready === 1 ? "" : "s"} you can play · ${q.resources.length} cards in hand</small>`, "go:cards", "primary", !q.events.length && !q.resources.length)}
          ${q.friction ? opt(`Clear a Friction card<small>${weeksTxt(w.friction)}</small>`, "ask:friction") : ""}
          ${opt(`Attack<small>fight where both sides stand · 1 oil · ${weeksTxt(w.attack)}</small>`, "ui:attack", "primary", !q.attack.length)}
          ${opt(`Build<small>light 1 materials, heavy 2 · ${weeksTxt(w.build)}</small>`, "ui:build", "primary", !q.build.length)}
          ${opt(`Move<small>1 oil · ${weeksTxt(w.move)}</small>`, "ui:move", "primary", !q.move.length)}
          ${opt(`Upgrade<small>light to heavy, 1 materials each · ${weeksTxt(w.upgrade)}</small>`, "ui:upgrade", "primary", !q.upgrade.length)}
          ${opt(`Invest<small>one track step for 2 of any resources · ${weeksTxt(w.invest)}</small>`, "ui:invest", "primary", !q.invest.length)}
          ${opt(`Scout<small>${RULES.market_slide && g.fallen[me].some((c) => !g.expired(c) && !g.finished(c)) ? "take a card from your fallen pile, or " : ""}look at your top 3 cards and keep 1 · ${weeksTxt(w.scout)}</small>`, "ask:scout", "primary", !q.scout)}
          ${RULES.intel ? opt(`Intelligence<small>discard a card to look at an enemy region's face-down defence, or at the enemy's Reserve card · ${weeksTxt(g.tcost("intel"))} · once a season</small>`, "ui:intel", "primary", !(q.intel && q.intel.length)) : ""}
          ${opt(`End my season<small>the weeks left are not carried over</small>`, "ask:pass", "quiet")}
        </div>
        <p class="note">Greyed-out actions can't be done now: used already this season, nothing to do them with, or not enough resources.</p></section>`;
    }
    if (ui.mode === "confirm") {
      const text = { pass: `End your season with ${left} week${left === 1 ? "" : "s"} unused?`, scout: "Scout: look at the top 3 cards of your deck and keep one.", friction: "Clear one Friction card from your hand." }[ui.what];
      const yes = { pass: "End my season", scout: "Scout", friction: "Clear it" }[ui.what];
      return `<section class="slat prompt">${head(yes)}<p>${text}</p>${backRow(yes, "do:" + ui.what)}</section>`;
    }
    if (ui.mode === "attack") {
      const rows = q.attack.map((r) => opt(`${rname(r)}<small>you ${force(g.reg[r].u[me])} · enemy ${force(g.reg[r].u[me === A ? L : A])}</small>`, "set:r:" + r, ui.r === r ? "picked" : "")).join("");
      return `<section class="slat prompt">${head("Attack", `1 oil · ${weeksTxt(w.attack)}`)}<p class="note">Choose a region where both sides have units. All your units there fight.</p>
        <div class="opts">${rows}</div>${backRow("Attack", "do:attack", !ui.r)}</section>`;
    }
    if (ui.mode === "build") {
      if (!ui.r) return `<section class="slat prompt">${head("Build", weeksTxt(w.build))}<p class="note">Choose where (marked on the map).</p>
        <div class="opts">${q.build.map((x) => opt(`${rname(x.r)}<small>up to ${x.n} unit${x.n === 1 ? "" : "s"}</small>`, "set:r:" + x.r)).join("")}</div><div class="confirm">${opt("Back", "ui:")}</div></section>`;
      const site = q.build.find((x) => x.r === ui.r), mat = g.res[me][1], cost = ui.l + 2 * ui.h;
      return `<section class="slat prompt">${head("Build in " + rname(ui.r), weeksTxt(w.build))}
        ${stepper("l", "Light (1 materials)", ui.l, 0, Math.min(site.light, site.n - ui.h, mat - 2 * ui.h))}
        ${stepper("h", "Heavy (2 materials)", ui.h, 0, Math.min(site.heavy, site.n - ui.l, Math.floor((mat - ui.l) / 2)))}
        <p class="note">Costs ${cost} of your ${mat} materials. Up to ${site.n} units here this action.</p>${backRow("Build", "do:build", ui.l + ui.h < 1)}</section>`;
    }
    if (ui.mode === "upgrade") {
      if (!ui.r) return `<section class="slat prompt">${head("Upgrade", weeksTxt(w.upgrade))}<p class="note">Choose where. A light unit becomes heavy for 1 materials.</p>
        <div class="opts">${q.upgrade.map((x) => opt(`${rname(x.r)}<small>${force(g.reg[x.r].u[me])} · up to ${x.n}</small>`, "set:r:" + x.r)).join("")}</div><div class="confirm">${opt("Back", "ui:")}</div></section>`;
      const site = q.upgrade.find((x) => x.r === ui.r);
      return `<section class="slat prompt">${head("Upgrade in " + rname(ui.r), weeksTxt(w.upgrade))}${stepper("n", "Light units to upgrade", ui.n, 1, site.n)}
        <p class="note">Costs ${ui.n} materials.</p>${backRow("Upgrade", "do:upgrade")}</section>`;
    }
    if (ui.mode === "move") {
      if (!ui.from) return `<section class="slat prompt">${head("Move", `1 oil · ${weeksTxt(w.move)}`)}<p class="note">Choose where to move from (marked on the map).</p>
        <div class="opts">${q.move.map((r) => opt(`${rname(r)}<small>${force(g.reg[r].u[me])}</small>`, "set:from:" + r)).join("")}</div><div class="confirm">${opt("Back", "ui:")}</div></section>`;
      const tos = g.moveTargets(me, ui.from);
      if (!ui.to) return `<section class="slat prompt">${head("Move from " + rname(ui.from))}<p class="note">Choose where to. Units move through regions you control.</p>
        <div class="opts">${tos.length ? tos.map((x) => opt(`${rname(x.r)}<small>room for ${x.room}</small>`, "set:to:" + x.r)).join("") : '<p class="empty">Nowhere to move to from here.</p>'}</div><div class="confirm">${opt("Back", "ui:move")}</div></section>`;
      const u = g.reg[ui.from].u[me], room = tos.find((x) => x.r === ui.to).room;
      return `<section class="slat prompt">${head(`${rname(ui.from)} to ${rname(ui.to)}`, `1 oil · ${weeksTxt(w.move)}`)}
        ${stepper("l", "Light units", ui.l, 0, Math.min(u[0], room - ui.h))}${stepper("h", "Heavy units", ui.h, 0, Math.min(u[1], room - ui.l))}
        <p class="note">There is room for ${room} more there.</p>${backRow("Move", "do:move", ui.l + ui.h < 1)}</section>`;
    }
    if (ui.mode === "intel") {                            // rules version 36: what to look at, then which card to give up for it
      const foe = me === A ? L : A, wkI = weeksTxt(g.tcost("intel")), backs = g.enemyFaceDown(me).length;
      if (!ui.r) {
        const near = (q.intelRegions || []).filter((r) => ADJ[r].some((n) => g.reg[n].ctrl === me) || (SEAADJ[r] || []).some(([n]) => g.reg[n].ctrl === me));
        return `<section class="slat prompt">${head("Intelligence", `1 card · ${wkI}`)}
          <p class="note">${helpQ("intel", "How Intelligence works")} ${q.intelCost === 2 ? "The Venlo incident: Intelligence costs you 2 cards for now. " : ""}${backs ? `The ${SIDE[foe]} have ${backs} face-down ${RULES.deception_laid && foe === L ? "" : "defence "}card${backs === 1 ? "" : "s"} you have not seen. Name one of their regions: they must show you any face-down card that protects it, or say there is none.${RULES.deception_laid && foe === L ? " A deception card protects no region, so it cannot be found this way." : ""} Tap the region on the map, or choose here.` : q.intelObjectives || (q.intelProjects || []).length ? "Choose what to look at." : `Look at the ${SIDE[foe]} Strategic Reserve card.`}</p>
          <div class="opts">${q.intelRes ? opt(`The ${SIDE[foe]} Reserve card<small>a card played from the Reserve in a later season gets +1 in its first battle, unless you have seen it</small>`, "set:r:RES") : ""}
            ${(q.intelProjects || []).map((pj) => opt(`The ${SIDE[foe]} ${PROJECT_NAME[pj]}<small>see its track and its cards${me === L ? `; ${pj === "nuc" ? "Heavy water sabotage needs" : "Hydra and Crossbow need"} it found` : ""}</small>`, "set:r:P" + pj)).join("")}
            ${q.intelObjectives ? opt(`One of their secret objectives<small>one you have not seen, picked at random; it stays listed on their table</small>`, "set:r:OBJ") : ""}
            ${near.map((r) => opt(`${rname(r)}<small>${defenders(r, me)}</small>`, "set:r:" + r)).join("")}</div><div class="confirm">${opt("Back", "ui:")}</div></section>`;
      }
      const what = ui.r === "RES" ? `the ${SIDE[foe]} Reserve card` : ui.r === "OBJ" ? `one ${SIDE[foe]} secret objective` : ui.r === "Pnuc" || ui.r === "Pww" ? `the ${SIDE[foe]} ${PROJECT_NAME[ui.r.slice(1)]}` : rname(ui.r);
      const cardBtn = (id, act) => opt(`${esc(g.allCards[id].kind === "region" ? g.reg[g.allCards[id].name.slice(7)].name + " (region card)" : g.allCards[id].name)}<small>worth ${tokens(g.allCards[id].sym)} if played for resources</small>`, act);
      if (ui.id && q.intelCost === 2 && !ui.id2) return `<section class="slat prompt">${head("Intelligence: " + what, "the second card to give up")}<p class="note">The Venlo incident: Intelligence costs you 2 cards for now.</p>
        <div class="opts">${q.intel.filter((id) => id !== +ui.id).map((id) => cardBtn(id, "set:id2:" + id)).join("")}</div><div class="confirm">${opt("Back", "ui:intel")}</div></section>`;
      if (!ui.id) return `<section class="slat prompt">${head("Intelligence: " + what, "which card do you give up?")}<p class="note">The card goes to your discard pile.</p>
        <div class="opts">${q.intel.map((id) => opt(`${esc(g.allCards[id].kind === "region" ? g.reg[g.allCards[id].name.slice(7)].name + " (region card)" : g.allCards[id].name)}<small>worth ${tokens(g.allCards[id].sym)} if played for resources</small>`, "set:id:" + id)).join("")}</div><div class="confirm">${opt("Back", "ui:intel")}</div></section>`;
      return `<section class="slat prompt">${head("Intelligence", `${q.intelCost === 2 ? "2 cards" : "1 card"} · ${wkI}`)}<p>Look at <b>${what}</b>, giving up <b>${esc(g.allCards[+ui.id].name)}</b>${ui.id2 ? ` and <b>${esc(g.allCards[+ui.id2].name)}</b>` : ""}.</p>${backRow("Use Intelligence", "do:intel")}</section>`;
    }
    if (ui.mode === "invest") {
      const val = (k) => { const v = g.track[k]; return k === "bomb" ? `level ${v}` : v < 0 ? `Axis ${-v}` : v > 0 ? `Allied ${v}` : "even"; };
      return `<section class="slat prompt">${head("Invest", `2 of any resources · ${weeksTxt(w.invest)}`)}<p class="note">Push one track a step your way.</p>
        <div class="opts">${q.invest.map((k) => opt(`${TRACK_NAME[k] || k}<small>now ${val(k)}</small>`, "set:k:" + k, ui.k === k ? "picked" : "")).join("")}</div>${backRow("Invest", "do:invest", !ui.k)}</section>`;
    }
  }

  if (q.kind === "secretpick") {                        // rules version 41: the secret objectives choice screen
    // ui.keys = the objectives ticked so far. Each row is one big button; tapping it ticks or unticks it (with 1 to keep,
    // a tap simply moves the tick). Confirm is greyed out until exactly q.n are ticked. Like a VB CheckedListBox with a limit.
    const keys = ui && ui.mode === "secret" ? ui.keys : [], n = q.n, left = n - keys.length;
    const info = q.options.map((k) => secretInfo(g, me, k)).sort((x, y) => y.vp - x.vp || x.name.localeCompare(y.name));   // by VP, then name: the order gives no advice
    const when = (w) => (w === "When completed" ? "Scored when completed" : "Checked at " + (w === "Any era end" ? "any era end" : "the e" + w.slice(1)));
    const tile = (x) => { const on = keys.includes(x.key);
      return `<button type="button" class="btn opt sectile ${on ? "picked" : ""}" data-do="sec:${x.key}"><span class="vp">${x.vp} VP</span><b>${esc(x.name)}</b><small>${esc(x.condition)}</small><small>${when(x.when)}</small><small class="${x.now ? "yes" : ""}">${x.now ? "True on the map now" : "Not true on the map now"}</small><span class="tick">${on ? "✓ Kept" : "Tap to keep"}</span></button>`; };
    return `<section class="slat prompt">${head("Secret objectives", q.era === 1 ? `keep ${n} of ${q.options.length}` : `Era ${q.era}: keep ${n} of ${q.options.length}`)}
      <p class="note">${q.era === 1 ? "Your opening hand is on the Cards tab and the public objectives are on the Tracks tab. " : ""}Only you see these. Each scores its VP if what it says is true when it is checked. The ${q.options.length - n === 1 ? "one" : ["", "", "two", "three"][q.options.length - n] || "ones"} you do not keep leave${q.options.length - n === 1 ? "s" : ""} the game.</p>
      <div class="secgrid">${info.map(tile).join("")}</div>${q.era === 1 && RULES.pact_setup && !RULES.no_pact ? '<p class="note" style="margin-top:12px"><b>Already in force: the German-Soviet Pact</b>, signed in August 1939. Nobody has to play it. The Axis gain 1 oil each season until the USSR is at war, and when Poland is invaded the USSR occupies eastern Poland.</p>' : ""}
      <div class="confirm">${opt(left > 0 ? `Choose ${left} more` : n === 1 ? "Keep this one" : `Keep these ${n}`, "secok", "primary", left !== 0)}</div></section>`;
  }
  if (q.kind === "polishcard") {                        // rules version 38: set-up: one Polish card face down
    return `<section class="slat prompt">${head("Poland prepares", "lay one card face down")}
      <p class="note">Each card makes Poland ready for one way in. When the Axis play <b>Fall Weiss</b> they choose its way in without seeing your card (unless they spend an Intelligence action to look). If they choose the way you prepared for, Poland defends at +1 that season and the Axis lose 1 more unit in the first battle. The other two cards are put aside.</p>
      <div class="played">${q.options.map((id) => `<div class="buy">${showCard(me, g.allCards[id], "A Polish defence card", false)}${opt(`Lay this one<small>ready for an attack ${WAY_IN[POLISH[g.allCards[id].name]]}</small>`, "pcard:" + id, "primary")}</div>`).join("")}</div></section>`;
  }
  if (q.kind === "wayin") {                             // rules version 38: Fall Weiss: its way in
    const seen = q.seen !== null && q.seen !== undefined ? g.allCards[q.seen] : null;
    return `<section class="slat prompt">${head("Fall Weiss", "which way in?")}
      <p class="note">${seen ? `Your Intelligence saw the Polish card: <b>${esc(seen.name)}</b>, ready for an attack ${WAY_IN[POLISH[seen.name]]}.` : "The Poles have one card face down, ready for one of these three. If you choose that one, Poland defends at +1 this season and you lose 1 more unit in the first battle."}</p>
      <div class="opts">${q.options.map((w) => opt(`${w === "air" ? "By air" : w === "land" ? "Overland" : "From the sea"}<small>${w === "air" ? "the Luftwaffe strikes first (Wasserkante)" : w === "land" ? "the army's thrusts across the border" : "the attack on Westerplatte and the coast"}${seen && POLISH[seen.name] === w ? " · the Poles are ready for this" : ""}</small>`, "pick:" + w, seen && POLISH[seen.name] === w ? "" : "primary")).join("")}</div></section>`;
  }
  if (q.kind === "bombe") {                             // rules version 37: Bombe looks at the hand or turns up face-down cards
    return `<section class="slat prompt">${head("Bombe", "what do you look at?")}
      <div class="opts">${q.options.includes("hand") ? opt(`2 cards of the Axis hand<small>picked blind; you see them until the season ends</small>`, "pick:hand", "primary") : ""}
        ${q.options.includes("facedown") ? opt(`2 Axis face-down defence cards<small>they are turned so that you can see them, and where they are</small>`, "pick:facedown", "primary") : ""}</div></section>`;
  }
  if (q.kind === "holdspot") {                          // rules version 36: which region a one-region defence card protects
    const c = g.allCards[q.card], danger = q.options.filter((r) => g.holdNeed(me, r)).sort((x, y) => (g.warThreat(y, me) - g.units(y, me)) - (g.warThreat(x, me) - g.units(x, me)));
    const list = [...new Set([q.suggest, ...danger].filter(Boolean))].slice(0, 8);
    return `<section class="slat prompt">${head(`Lay ${esc(c.name)} face down`, "which region does it protect?")}
      <p class="note">The enemy sees a card back only. If that region is attacked this season the card is turned up and gives +1 defence there. Tap any of your regions on the map, or choose one of the most exposed here.</p>
      <div class="opts">${list.map((r) => opt(`${rname(r)}<small>you ${force(g.reg[r].u[me])}${g.holdNeed(me, r) ? " · a stronger enemy at war is next door" : ""}</small>`, "spot:" + r, r === q.suggest ? "primary" : "")).join("")}</div></section>`;
  }
  if (q.kind === "plantkeep") {                         // rules version 36: an unused face-down card at the season's end
    const c = g.allCards[q.card], where = q.regions.length > 3 ? `${q.regions.length} regions` : q.regions.map(rname).join(", ");
    return `<section class="slat prompt">${head("The season ends", q.decep ? "your deception card was not used" : "your face-down card was not attacked")}
      <div class="played"><div class="buy">${showCard(me, c, "Your face-down card", false)}</div></div>
      <p class="note">${q.decep ? "You played no operation for it to fool. " : where ? `Nobody attacked ${where}. ` : ""}Take <b>${esc(c.name)}</b> back into your hand (it fills a place, so you draw one new card fewer), or let it go to your discard pile.</p>
      <div class="confirm">${opt("Take it back", "react:1", "primary")}${opt("Let it go", "react:0")}</div></section>`;
  }
  if (q.kind === "place") {                             // rules version 7: operations from the hand into the open row
    // Reworded 29 Dec 2026 (Adam: "it also doesn't say what lay means so is confusing"; and with one card the choice looked
    // forced, because the way out was under the cards, off the bottom of a laptop screen): it now comes ABOVE the cards.
    const one = q.options.length === 1, foe = SIDE[me === A ? L : A];
    const cards = q.options.map((id) => `<div class="buy">${showCard(me, g.allCards[id], "In your hand", false)}${opt("Put face up", "place:" + id)}</div>`).join("");
    return `<section class="slat prompt">${head("Operations: hand or table?", "optional · free")}<p class="note">You may put ${one ? "this operation" : "any of these operations"} <b>face up on the table</b> now, instead of keeping ${one ? "it" : "them"} in your hand. This does not play the card: you still choose when to play it.</p>
      <p class="note"><b>For:</b> you draw a new card to replace it.<br><b>Against:</b> the ${foe} can see it, and it can no longer be played for resources or hidden in your Reserve.</p>
      <div class="played">${cards}</div><p class="note">Room for ${q.left} more this way.</p>
      <div class="confirm donebar">${opt(`Done<small>keep ${one ? "this card" : "the rest"} in my hand</small>`, "place:none", "primary")}</div></section>`;   // pinned to the foot of the panel (cards.css), always in sight: Adam, 29 Dec 2026, "there's no done button, do I have to lay both?"
  }
  if (q.kind === "buy" && ui && ui.mode === "swap") {   // rules version 7, the swap: which card from the hand is given up
    const o = q.options.find((x) => x.id === ui.id), cards = (q.give || []).map((id) => `<div class="buy">${showCard(me, g.allCards[id], "In your hand", false)}${opt("Give up", "give:" + id, "primary")}</div>`).join("");
    return `<section class="slat prompt">${head("Swap", "which card do you give up?")}<p class="note"><b>${esc(g.allCards[ui.id].name)}</b> comes straight into your hand for ${o ? o.full ?? o.price : 0}. The card you give up goes to your discard pile.</p>
      <div class="played">${cards}</div><div class="confirm">${opt("Back", "ui:", "quiet")}</div></section>`;
  }
  if (q.kind === "buy") {
    const bonus = !!q.bonus, canSwap = !!(q.give && q.give.length), take = (x) => (bonus ? (x.price ? `Take for ${x.price}` : "Take for free") : `Buy for ${x.price}`);
    const where = q.top === false ? "to your discard pile" : "on top of your deck";
    const cards = q.options.map((x) => `<div class="buy">${showCard(me, g.allCards[x.id], `In your market`, false, x.price)}${opt(take(x), "buy:" + x.id, "primary")}${canSwap && x.swap !== false ? opt(x.full !== undefined && x.full !== x.price ? `Swap into hand for ${x.full}` : "Swap into hand", "swapbuy:" + x.id) : ""}</div>`).join("");
    const left = q.left || 1, howMany = left === 1 ? "one card" : `up to ${left} cards`;
    const stop = bonus ? "Take none" : !q.phase ? "Don't buy" : buysLeft(me).used ? "Done buying" : "Buy nothing";
    const slideNote = RULES.market_slide && q.phase ? `<p class="note">Oldest card first: it costs 2 less, the next 1 less, the newest 1 more. Next season the oldest falls off${(typeof RULES.market_slide.end === "object" ? RULES.market_slide.end[me] : RULES.market_slide.end) === "pile" ? " into your fallen pile" : " and leaves the game"}.</p>` : "";
    const swapNote = canSwap ? `<p class="note">Once a season one buy may be a <b>swap</b>: give up a card from your hand and the card you buy comes straight into your hand.</p>` : "";
    if (bonus) {                                          // rules version 7: the card the Axis take for nothing, after their buys
      const rows = q.options.map((x) => opt(`${esc(g.allCards[x.id].name)}<small>${g.eventOver(g.allCards[x.id]) ? "event over · " : ""}${x.price ? "for " + x.price : "free"} · tap to see it</small>`, "mcard:" + x.id, "primary")).join("");
      const note = `<p class="note">After your buys you may take ${howMany} from your market ${q.options.some((x) => x.price) ? "at the price shown" : "for nothing"}. It goes ${where}.</p>`;
      return S.view === "map"
        ? `<section class="slat prompt">${mhead("Free card", "tap to open across the screen")}${note}<div class="opts">${rows}${opt(stop, "buy:none", "quiet")}</div></section>`
        : `<section class="slat prompt">${mhead("Free card", "no weeks · tap to send back to the side")}${note}<div class="played">${cards}</div><div class="confirm">${opt(stop, "buy:none")}</div></section>`;
    }
    if (S.view === "map") {                                // the rail: one row a card; a tap shows the card, with its Buy button
      const rows = q.options.map((x) => opt(`${esc(g.allCards[x.id].name)}<small>${g.eventOver(g.allCards[x.id]) ? "event over · " : ""}buy for ${x.price} · tap to see it</small>`, "mcard:" + x.id, "primary")).join("");
      return `<section class="slat prompt">${mhead(q.phase ? "Market" : "Buy a card?", "tap to open across the screen")}${q.phase ? cashedNote(true) + swappedNote() : ""}
        <p class="note">${q.phase ? `Start of the season: you may buy ${howMany}.` : "You may buy one card."} It goes on top of your deck.</p>${canSwap ? '<p class="note">Or <b>swap</b> once a season: tap a card to see how.</p>' : ""}
        <div class="opts">${rows}${opt(stop, "buy:none", "quiet")}</div></section>`;
    }
    return q.phase
      ? `<section class="slat prompt">${mhead("Market", "start of the season · tap to send back to the side")}${cashedNote(false)}${swappedNote()}<p class="note">You may buy ${howMany} before the season's actions. No weeks. A card bought goes on top of your deck.</p>${slideNote}${swapNote}
      <div class="played">${cards}</div><div class="confirm">${opt(stop, "buy:none")}</div></section>`
      : `<section class="slat prompt">${mhead("Buy a card?", "no extra weeks · tap to send back to the side")}<p class="note">You may buy one of these with what you now hold. It goes on top of your deck.</p>
      <div class="played">${cards}</div><div class="confirm">${opt("Don't buy", "buy:none")}</div></section>`;
  }
  if (q.kind === "redeploy") {
    const sub = "no weeks · no oil", none = `<div class="confirm">${opt("No move", "stop", "quiet")}</div>`;
    if (!ui || !ui.from) {
      const list = q.options.map((x) => opt(`${rname(x.from)}<small>${force(g.reg[x.from].u[me])}</small>`, "rd:from:" + x.from)).join("");
      // on the map the rail is narrow: "No move" comes first, and the regions can be tapped on the map itself
      return S.view === "map"
        ? `<section class="slat prompt">${head("Free move", sub)}${swappedNote()}
        <p class="note">Move up to ${q.max} units to the next region. Tap one of your marked regions, or:</p>
        <div class="opts">${opt("No move", "stop", "primary")}${list}</div></section>`
        : `<section class="slat prompt">${head("Free move", sub)}${cashedNote(true)}${swappedNote()}
        <p class="note">You may move up to ${q.max} units from one of your regions to the next one. Choose where from (marked on the map).</p>
        <div class="opts">${list}</div>${none}</section>`;
    }
    const tos = q.options.find((x) => x.from === ui.from).to;
    if (!ui.to) return `<section class="slat prompt">${head("Move from " + rname(ui.from), sub)}<p class="note">Choose where to: a region of yours next to it.</p>
      <div class="opts">${tos.map((x) => opt(`${rname(x.r)}<small>room for ${x.room}</small>`, "rd:to:" + x.r)).join("")}</div><div class="confirm">${opt("Back", "rd:back")}</div></section>`;
    const u = g.reg[ui.from].u[me], cap = Math.min(q.max, tos.find((x) => x.r === ui.to).room);
    return `<section class="slat prompt">${head(`${rname(ui.from)} to ${rname(ui.to)}`, sub)}
      ${stepper("l", "Light units", ui.l, 0, Math.min(u[0], cap - ui.h))}${stepper("h", "Heavy units", ui.h, 0, Math.min(u[1], cap - ui.l))}
      <p class="note">Up to ${cap} unit${cap === 1 ? "" : "s"} may go.</p><div class="confirm">${opt("Move", "do:redeploy", "primary", ui.l + ui.h < 1)}${opt("Back", "rd:back")}</div></section>`;
  }
  if (q.kind === "react") {                             // a REACTION card: play it now, from your hand, or keep it
    const c = g.allCards[q.card], cost = g.effectiveCost(me, c), pay = cost[0] + cost[1] + cost[2] ? ` (pay ${tokens(cost)})` : " (free)";
    const W = {
      dunkirk: ["Dunkirk", "Northern France has fallen", `You may play <b>Dynamo</b> at once${pay}: up to 3 of your beaten units escape to Britain as light units. Otherwise they retreat by land, or are lost.`, "Play Dynamo: evacuate"],
      defend: [`${rname(q.t)} is attacked`, q.cap != null ? `${Math.round(100 * q.cap)}% to be captured` : "", `The ${SIDE[me === A ? L : A]} attack ${rname(q.t)}${q.commit ? " with " + force(q.commit) : ""}. You may play <b>${esc(c.name)}</b> now${pay}: this battle is 1 harder for them. No weeks.`, `Play ${esc(c.name)}`],
      worek: [`${rname(q.t)} is falling`, "your last Polish region", `You may play <b>${esc(c.name)}</b> now${pay}: ${rname(q.t)} holds out. It is disputed instead of captured.`, `Play ${esc(c.name)}`],
      blitz: [`${rname(q.t)} is yours`, "exploit the breakthrough?", `You may play <b>${esc(c.name)}</b> now${pay}: one free attack from ${rname(q.t)} into a region next to it. No weeks.`, `Play ${esc(c.name)}`],
    }[q.when || "dunkirk"];
    return `<section class="slat prompt">${head(W[0], W[1])}<p class="note">${W[2]}</p>
      <div class="confirm">${opt(W[3], "react:1", "primary")}${opt("Keep the card", "react:0", "quiet")}</div></section>`;
  }
  if (q.kind === "headline") {                          // headlines expansion: five are dealt, each side removes one
    const first = !q.removed.length, picked = ui && ui.mode === "hl" ? ui.pick : null, them = SIDE[me === A ? L : A];
    const paper = (n) => {                               // one headline as a newspaper cutting
      const h = HEADLINE[n], x = HL_NEWS[n], gone = q.removed.find((y) => y[1] === n);
      let nowTxt = ""; try { nowTxt = x.now(g); } catch (e) { nowTxt = ""; }
      const body = `<span class="np-date">${esc(h.date)} · <span class="lamp ${h.side}"></span>${h.side === me ? "good news for you" : "good news for the " + SIDE[h.side]} · ${"★".repeat(h.stars)}</span>
        <span class="np-head">${esc(x.head)}</span><span class="np-name">${esc(n)}</span>
        <span class="np-line"><b>Rule</b> ${esc(h.effect)}</span>
        <span class="np-line"><b>So what</b> ${esc(x.why)}${nowTxt ? " <i>" + esc(nowTxt) + "</i>" : ""}</span>`;
      return gone ? `<div class="paper gone">${body}<span class="np-stamp">Removed by the ${SIDE[gone[0]]}</span></div>`
        : `<button type="button" class="paper${picked === n ? " picked" : ""}" data-do="hl:${q.dealt.indexOf(n)}">${body}</button>`;
    };
    if (S.view === "map") {                             // the rail is too narrow for the cuttings: names only, and the way back
      const line = (n) => { const h = HEADLINE[n], gone = q.removed.find((y) => y[1] === n);
        return `<li class="${gone ? "gone" : ""}"><span class="lamp ${h.side}"></span>${esc(n)}${gone ? " (removed)" : ""}</li>`; };
      return `<section class="slat prompt">${head(DECK_TITLE[q.deck], "remove one")}
        <p class="note">${q.dealt.length === 6 ? "Six" : "Five"} headlines are dealt; you remove one. They are laid out on the Table.</p>
        <div class="opts">${opt("Choose a headline", "go:action", "primary")}</div><ul class="hl-names">${q.dealt.map(line).join("")}</ul></section>`;
    }
    return `<section class="slat prompt hlprompt">${head(DECK_TITLE[q.deck], "remove one")}
      <p class="note">${q.dealt.length === 6 ? "Six headlines are dealt: three good for the Axis and three good for the Allies." : "Five headlines are dealt."} ${first ? `You remove one first, then the ${them} remove one.` : `The ${them} have removed one; now you remove one.`} The ${q.dealt.length === 6 ? "four" : "three"} left take effect${q.deck === "1939" ? " for this game" : ""}.</p>
      <div class="confirm">${opt(picked ? "Remove “" + esc(picked) + "”" : "Tap the one to remove", "do:hl", "primary", !picked)}</div>
      <div class="papers" style="--n:${q.dealt.length}">${q.dealt.map(paper).join("")}</div></section>`;
  }
  if (q.kind === "scout" && q.pile) {                   // rules version 8: take a card from the fallen pile, or look at the deck
    const cards = q.options.map((id) => `<div class="buy">${showCard(me, g.allCards[id], "Fallen from your market", false)}${opt("Take", "keep:" + id, "primary")}</div>`).join("");
    return `<section class="slat prompt">${head("Scout", "the fallen pile, or your deck")}<p class="note">You may take one card that fell off your market straight into your hand. Or look at the top three cards of your deck as usual.</p><div class="played">${cards}</div><div class="confirm">${opt("Look at my deck instead", "keep:none")}</div></section>`;
  }
  if (q.kind === "scout") {
    const cards = q.options.map((id) => `<div class="buy">${showCard(me, g.allCards[id], "On top of your deck", false)}${opt("Keep", "keep:" + id, "primary")}</div>`).join("");
    return `<section class="slat prompt">${head("Scout", "keep one")}<p class="note">The card you keep goes into your hand. The others go to the bottom of your deck.</p><div class="played">${cards}</div></section>`;
  }
  if (q.kind === "battle" || q.kind === "breakthrough") {
    const bt = q.kind === "breakthrough";
    const title = bt ? `Breakthrough from ${rname(q.src)}` : `${esc(q.label)}: battle ${q.i} of ${q.n}`;
    const sub = bt ? "one free attack" : q.bonus ? `this battle ${q.bonus > 0 ? "+" : ""}${q.bonus}` : "";
    // THE ODDS (Adam, 22 Dec 2026): the exact chances for the force chosen, from the engine's battleOdds().
    const bonus = bt ? 0 : q.bonus, pc = (v) => Math.round(100 * v) + "%";
    const oddsOf = (x, commit) => { try { return g.battleOdds(me, bt ? q.src : x.src, x.t, commit, bonus, !!x.act); } catch (e) { return null; } };
    const bestOf = (x) => { try { return x.act ? oddsOf(x, x.max) : g.bestCommit(me, bt ? q.src : x.src, x.t, bonus, bt ? q.max : x.max).o; } catch (e) { return null; } };
    const upTo = (x) => { const o = bestOf(x); return o ? ` · <b class="odds-up">${x.act ? "" : "up to "}${pc(o.cap)} to capture</b>` : ""; };
    if (!ui) {
      const rows = bt
        ? q.options.map((x) => opt(`${rname(x.t)}<small>defended by ${defenders(x.t, me)} · ${dice(FRONTAGE[g.reg[x.t].terr] ?? 3)}${upTo(x)}</small>`, "bt:" + x.t)).join("")
        : q.options.map((x, i) => opt(`${rname(x.t)}<small>${x.act ? "your units already there" : "from " + rname(x.src)} (${force(x.max)}) · defended by ${defenders(x.t, me)} · ${dice(FRONTAGE[g.reg[x.t].terr] ?? 3)}${upTo(x)}</small>`, "opt:" + i)).join("");
      return `<section class="slat prompt">${head(title, sub)}<p class="note">${bt ? "Your capture broke through. You may attack once more from there, or stop." : q.must ? "<b>Parallel war: Italy must attack.</b> Choose a target (marked on the map)." : "Choose a target (marked on the map), or stop the operation here."}${g._decPlant ? ` <b>${esc(g._decPlant.card.name)}</b> ${g._decPlant.sprung ? "has fooled the Axis" : "will be turned up in your first battle"}: ${g._decPlant.sprung ? "their" : "Axis"} defence cards and the Atlantic Wall do not count against this operation${g._decPlant.sprung ? "" : ", and this battle is +1"}.` : ""}</p>
        <div class="opts">${rows}</div><div class="confirm">${q.must ? "" : opt(bt ? "No breakthrough" : q.i === 1 ? "Don't attack" : "Stop the operation", "stop", "quiet")}${canUndo() ? opt("Cancel: take this back", "undo", "quiet") : ""}</div></section>`;
    }
    const x = ui.o, max = bt ? q.max : x.max, fr = FRONTAGE[g.reg[x.t].terr] ?? 3;
    const cap = (bt ? q.cap : x.cap) ?? Infinity, from = bt ? q.src : x.src;      // home garrison: the most that may be sent
    const paris = g.R.paris_two && x.t === "W2" && !x.act && !g.flags.france_fallen;
    const rulesNote = (Number.isFinite(cap) ? `<p class="note">One unit must stay behind in ${rname(from)} (a home region).</p>` : "")
      + (paris ? `<p class="note">Paris is taken in two steps: a win from outside only breaks in. A second win, from inside, takes it.</p>` : "");
    const steps = x.act ? `<p>All your units in ${rname(x.t)} fight: ${force(max)}.</p>`
      : stepper("l", "Light units", ui.l, 0, Math.min(max[0], cap - ui.h)) + stepper("h", "Heavy units", ui.h, 0, Math.min(max[1], cap - ui.l)) + rulesNote;
    const od = x.act ? oddsOf(x, max) : ui.l + ui.h >= 1 ? oddsOf(x, [ui.l, ui.h]) : null, back = od ? od.rep + od.held : 0;
    const seg = (cls, v) => (v > 0.004 ? `<i class="${cls}" style="flex:${Math.max(v, 0.03)}"></i>` : "");
    const oddsRow = od ? `<div class="odds" aria-label="The chances of this attack">
        <div class="odds-bar">${seg("cap", od.cap)}${seg("dis", od.dis)}${seg("rep", back)}</div>
        <p><b class="cap">${pc(od.cap)}</b> capture · <b class="dis">${pc(od.dis)}</b> disputed · <b class="rep">${pc(back)}</b> thrown back</p>
        <small>About ${od.ea.toFixed(1)} against ${od.ed.toFixed(1)}${od.mod ? ` (with your ${od.mod > 0 ? "+" : ""}${od.mod})` : ""}. Win by 2 to capture.</small></div>` : "";
    return `<section class="slat prompt">${head(`Attack ${rname(x.t)}`, sub)}
      <p class="note">${x.act ? "" : `From ${rname(bt ? q.src : x.src)} (${force(max)} there). `}Defended by ${defenders(x.t, me)}. Up to ${fr} units a side roll dice here; any more are reserves.</p>
      ${steps}${oddsRow}${backRow("Attack", "do:battle", !x.act && ui.l + ui.h < 1)}</section>`;
  }
  return "";
}

// ---- EASY MODE: the tips for the question on screen. They are the engine's (hints() in js/engine/game.js):
// what the computer player would do in your place, with a short reason. A tip with a button leads to the
// place where that move is made; it never makes the move for you.
function tipsHtml() {
  if (!tipOpen || !S.easy || !need || over) return "";
  let tips = [];
  try { tips = g.hints(S.human, need); } catch (e) { tips = []; }
  if (!tips.length) return "";
  const one = (t) => {
    // for a card's event, say first what the event does (the card's own short line)
    const does = t.pick && t.pick.a === "event" ? summary(g.allCards[t.card], RULES).join(" · ") : "";
    const body = `${esc(t.text)}<small>${does ? esc(does) + ". " : ""}${esc(t.why)}</small>`;
    return t.act && t.act !== "stop" ? `<button type="button" class="btn opt tip" data-do="${t.act}">${body}</button>` : `<div class="btn opt tip plain">${body}</div>`;
  };
  return `<section class="slat tips"><p class="h"><span>Tip${tips.length === 1 ? "" : "s"}</span><em>what the computer would do in your place</em></p><div class="opts">${tips.map(one).join("")}</div></section>`;
}

// ---- the Action tab in play mode: what has happened since your last move, then the question
function renderPlay() {
  const me = S.human;
  if (over) {
    const who = resultText.startsWith("Axis") ? "Axis win" : resultText.startsWith("Allied") ? "Allied win" : "Draw";
    const mine = (who === "Axis win" && me === A) || (who === "Allied win" && me === L);
    return `<section class="slat over"><p class="now-head">${who}</p><p style="margin-top:6px">${who === "Draw" ? "Nobody won." : mine ? "You won." : S.two ? "The other player won." : "The computer won."}
      The VP marker finished on <b>${vpLabel(g.vp)}</b> after ${esc(SEASON_NAMES[g.t])}.</p>
      <p class="note" style="margin-top:8px">Game ${S.seed}. Tap Games (top right) for your other games, or to start a new one.</p></section>`;
  }
  // In order: the latest few lines (so a battle's result or the computer's move is read first), the question,
  // then the cards played since the last move and the time track.
  const lines = g.log.slice(sinceLen).map((raw) => hideSecrets(parseLine(raw)));
  const cards = (g.cardsNow || []).filter((x) => x[3] > sinceLen).map(([what, s, c]) => (what === "laid"
    ? `<figure><figcaption>${SIDE[s]} laid face down</figcaption>${s !== me ? cardBackHtml(s) : showCard(s, c, `Laid face down by the ${SIDE[s]}`, false)}</figure>`
    : what === "secret" ? `<figure><figcaption>${SIDE[s]} secret project</figcaption>${s !== me && !g.found[me][projectOf(c, s)] ? cardBackHtml(s, "Secret", "project card") : showCard(s, c, `A secret project card of the ${SIDE[s]}`, false)}</figure>`
    : `<figure><figcaption>${SIDE[s]} ${what}</figcaption>${showCard(s, c, `${what === "played" ? "Played" : "Bought"} by the ${SIDE[s]}`, false)}</figure>`)).join("");
  const SHOW = 6, more = Math.max(0, lines.length - SHOW);
  const news = lines.length
    ? `<section class="slat news"><p class="h"><span>${sinceLen ? "Since your last move" : "The game begins"}</span>${more ? `<em>${more} earlier in the Log</em>` : ""}</p>
        <ol class="lines">${lines.slice(-SHOW).map(lineHtml).join("")}</ol></section>` : "";
  const played = cards ? `<section class="slat"><p class="h"><span>Cards since your last move</span></p><div class="played">${cards}</div></section>` : "";
  // (while the headlines or the market's cards are on the table, they come first: the recent events go below them)
  const hlUp = hlPending() || (need && (need.kind === "headline" || need.kind === "buy"));
  return codeHtml() + (hlUp ? "" : news) + tipsHtml() + promptHtml() + (hlUp ? news : "") + played + timeTrackHtml() +
    (S.two ? `<p class="note">Two-player game <b>${esc(S.two.code)}</b>. You play the ${SIDE[me]}; the other player plays the ${SIDE[me === A ? L : A]}${S.two.joined ? "" : " (not joined yet)"}. A choice cannot be taken back once it is made.</p>`
      : `<p class="note">You play the ${SIDE[me]}; the computer plays the ${SIDE[me === A ? L : A]}. Card placements and a few card choices are still made for you.</p>`);
}

// ---- taps on the prompt (every button carries data-do="...")
function playClick(act) {
  if (net.busy) return;                                 // (two players) a choice is on its way: wait for it
  stopShow(true);
  const me = S.human, [verb, a, b] = act.split(":");
  const q = need;
  if (verb === "undo") { undo(); return; }
  if (verb === "react") return commit(a === "1");
  if (verb === "spot" || verb === "pick") return commit(a);
  if (verb === "sec") {                                 // rules version 41: tick or untick a secret objective
    const keys = ui && ui.mode === "secret" ? [...ui.keys] : [], i = keys.indexOf(a);
    if (i >= 0) keys.splice(i, 1); else if (q.n === 1) keys.splice(0, keys.length, a); else if (keys.length < q.n) keys.push(a);
    ui = { mode: "secret", keys }; renderTab(); return;
  }
  if (verb === "secok") { const keys = ui && ui.mode === "secret" ? ui.keys : []; if (keys.length !== q.n) return; ui = null; return commit(keys); }
  if (verb === "pcard") return commit(+a);              // rules version 38: the Polish card laid at set-up                // rules version 36: the region a face-down defence card protects
  if (verb === "mkt") {                                 // the Market heading: across the whole screen (the Table), and back to the rail
    if (S.view === "map") { mktBack = true; S.view = "cards"; S.tab = "action"; } else { mktBack = false; S.view = "map"; }
    applyView(); render(); return;
  }
  if (verb === "hlok") { S.hlShown = g.headlineLog.length; ui = null; render(); return; }   // Continue after the headlines result
  if (verb === "mcard") {                               // a market card on offer: show it big, with its Buy button
    const o = (need.options || []).find((x) => x.id === +a);
    shown.push({ s: me, c: g.allCards[+a], where: "In your market", withCost: false, price: o ? o.price : 0 });
    openCard(shown.length - 1);
    return;
  }
  if (verb === "go") {                                  // "Play a card": the Table view, on its Cards tab ("go:action": its Action tab)
    S.tab = a === "action" ? "action" : "cards";
    if (S.view === "map") { S.view = "cards"; applyView(); }
    renderTab(); save(); return;
  }
  if (verb === "tipcard") {                             // a tip about a card: show that card, with its buttons
    shown.push({ s: me, c: g.allCards[+a], where: "Suggested by the tip", withCost: true, price: 0 });
    openCard(shown.length - 1);
    return;
  }
  if (verb === "rd") {                                  // the free move: rd:from:<region>, rd:to:<region>, rd:back
    if (a === "from") ui = { mode: "redeploy", from: b, l: 0, h: 0 };
    else if (a === "back") ui = ui && ui.to ? { mode: "redeploy", from: ui.from, l: 0, h: 0 } : null;
    else if (a === "to") {
      const u = g.reg[ui.from].u[me], cap = Math.min(q.max, q.options.find((x) => x.from === ui.from).to.find((x) => x.r === b).room);
      ui.to = b; ui.h = Math.min(u[1], cap); ui.l = Math.min(u[0], cap - ui.h);
    }
  }
  else if (verb === "ui") { ui = a ? { mode: a, l: 0, h: 0, n: 1 } : null; }
  else if (verb === "ask") ui = { mode: "confirm", what: a };
  else if (verb === "set") {
    ui[a] = b;
    if (ui.mode === "move" && a === "to") { const u = g.reg[ui.from].u[me], room = g.moveTargets(me, ui.from).find((x) => x.r === b).room; ui.h = Math.min(u[1], room); ui.l = Math.min(u[0], room - ui.h); }
    if (ui.mode === "build" && a === "r") { ui.l = 0; ui.h = 0; }
  }
  else if (verb === "step") ui[a] = Math.max(0, (ui[a] || 0) + (+b));
  else if (verb === "opt" || verb === "target" || verb === "bt") {
    // an attack: take the option (for a tap on the map, the first way of attacking that target), start from the suggested force
    const x = verb === "opt" ? q.options[+a] : q.options.find((y) => y.t === a);
    const max = q.kind === "breakthrough" ? q.max : x.max;
    let [l, h] = x.suggest; if (l + h < 1) [l, h] = max;
    // start from the force with the best chance (the engine's bestCommit), not the computer's smaller suggestion
    if (!x.act) { try { [l, h] = g.bestCommit(me, q.kind === "breakthrough" ? q.src : x.src, x.t, q.kind === "breakthrough" ? 0 : q.bonus, max).commit; } catch (e) { /* keep the suggestion */ } }
    ui = { mode: "commit", o: x, l: Math.min(l, max[0]), h: Math.min(h, max[1]) };
  }
  else if (verb === "hl") { ui = { mode: "hl", pick: q.dealt[+a] }; }
  else if (verb === "stop") return commit(null);
  else if (verb === "buy") return commit(a === "none" ? null : +a);
  else if (verb === "place") return commit(a === "none" ? null : +a);                 // rules version 7: an operation into the row
  else if (verb === "swapbuy") { if ($("dlgCard").open) $("dlgCard").close(); ui = { mode: "swap", id: +a }; }   // the swap: next, which card to give up
  else if (verb === "give") return commit({ swap: ui.id, give: +a });
  else if (verb === "keep") return commit(a === "none" ? null : +a);
  else if (verb === "do") {
    if (a === "hl") return commit(ui.pick);
    if (a === "pass" || a === "scout" || a === "friction") return commit({ a });
    if (a === "attack") return commit({ a, r: ui.r });
    if (a === "build") return commit({ a, r: ui.r, l: ui.l, h: ui.h });
    if (a === "upgrade") return commit({ a, r: ui.r, n: ui.n });
    if (a === "move") return commit({ a, from: ui.from, to: ui.to, l: ui.l, h: ui.h });
    if (a === "redeploy") return commit({ from: ui.from, to: ui.to, l: ui.l, h: ui.h });
    if (a === "invest") return commit({ a, k: ui.k });
    if (a === "intel") return commit({ a, id: +ui.id, ...(ui.id2 ? { id2: +ui.id2 } : {}), ...(ui.r === "RES" ? {} : { r: ui.r }) });
    if (a === "battle") return commit({ src: ui.o.src, t: ui.o.t, l: ui.l, h: ui.h });
  }
  renderTab(); map.mark(regionChoices().map((x) => x.id));
  const p = document.querySelector("#tabbody .prompt"); if (p && S.tab === "action") p.scrollIntoView({ block: "nearest" });
}

// ---- playing a card: the buttons under the big card
function cardActions(x) {
  if (S.human && !over && need && need.kind === "buy" && x.s === S.human && x.c !== FRICTION) {   // a card on offer: its Buy button
    const o = need.options.find((y) => y.id === x.c.id);
    if (!o || !g.market[S.human].includes(x.c)) return "";
    if (need.bonus) return opt(`${o.price ? "Take for " + o.price : "Take for free"}<small>no weeks · goes ${need.top === false ? "to your discard pile" : "on top of your deck"}</small>`, "buy:" + o.id, "primary");
    return opt(`Buy for ${o.price}<small>any mix of resources · no weeks · goes on top of your deck</small>`, "buy:" + o.id, "primary") +
      (need.give && need.give.length && o.swap !== false ? opt(`Swap into your hand for ${o.full ?? o.price}<small>give up a card from your hand · once a season</small>`, "swapbuy:" + o.id) : "");
  }
  if (S.human && !over && need && need.kind === "place" && x.s === S.human && need.options.includes(x.c.id) && g.hand[S.human].includes(x.c))
    return opt(`Put face up on the table<small>free · you draw a new card · the enemy sees it · no longer usable for resources or the Reserve</small>`, "place:" + x.c.id, "primary");
  if (!S.human || over || !need || need.kind !== "action" || x.s !== S.human) return "";
  const c = x.c, q = need, w = q.weeks;
  if (c === FRICTION) return q.friction ? opt(`Clear this Friction card<small>${weeksTxt(w.friction)}</small>`, "card:friction", "primary") : "";
  const out = [], e = q.events.find((y) => y.id === c.id), d = design(c);
  if (e) {
    const free = e.cost[0] + e.cost[1] + e.cost[2] === 0;
    const why = overWhy(g, c) ? `Its event is over: ${overWhy(g, c)}` : e.why === "needs" ? `Not yet. Needs: ${esc((d && d.prerequisite && d.prerequisite !== "—" ? d.prerequisite : "its conditions").replace(/\*/g, ""))}` : e.why === "cost" ? "You can't pay for it now" : "";
    // the technology tree: what this card still waits for, and what it leads to
    const waits = g.R.tech_tree ? g.techNeeds(c) : null, leads = g.R.tech_tree && TECH_NEXT[c.name] ? TECH_NEXT[c.name].filter((n) => !g.stats.played[n]) : [];
    const strict = g.R.tech_tree && g.R.tech_tree.mode === "strict";
    const tech = (waits && !strict ? ` · 1 materials of that because ${esc(waits)} has not been played` : "") + (leads.length && !g.stats.played[c.name] ? ` · opens ${esc(leads.join(", "))}` : "");
    const whyT = waits && strict && !g.eventOver(c) ? `Not yet. Needs ${esc(waits)} played as an event first` : why;
    const layIt = !!(RULES.planted && RULES.plant_return && (isDefenceCard(c) || (RULES.deception_laid && isDeceptionCard(c))));   // rules version 36: a defence card is laid face down (39: a deception card too)
    const secretIt = !!(RULES.secret_projects && projectOf(c, S.human));              // rules version 37: a secret project card
    out.push(opt(`${layIt ? "Lay it face down" : secretIt ? "Play it as a secret project" : "Play the event"}<small>${whyT || `${free ? "free" : "pay " + tokens(e.cost)} · ${weeksTxt(e.weeks)}`}${why ? "" : layIt || secretIt ? " · the enemy sees a card back only" : tech}</small>`, "card:event:" + c.id, "primary", !e.ok));
  }
  if (q.resources.includes(c.id)) out.push(opt(`Play for its resources<small>gain ${tokens(c.sym)} · ${weeksTxt(w.resources)}${g.marketOn() ? "" : buysLeft(S.human).left ? " · then you may buy a card" : " · no purchase left this season"}${!g.leavesGame(c) ? "" : g.successorOf(c) ? ` · then ${esc(g.successorOf(c).name)} replaces it` : " · then it leaves the game"}</small>`, "card:res:" + c.id));
  if (q.reserve.includes(c.id)) out.push(opt(`Put in the Strategic Reserve<small>${weeksTxt(w.reserve)} · play it in a later season for +1 in its first battle</small>`, "card:reserve:" + c.id));
  return out.join("");
}

// ---------------------------------------------------------------- remembering where you were
// Kept in this browser only, so reopening the page carries on from the same step.
const saved = () => ({ briefEra: S.briefEra, tough: S.tough, setB: S.setB, tt: S.tt, su1: S.su1, rv: S.rv, hl: S.hl, hw: S.hw, hlShown: S.hlShown, news: S.news, newsT: S.newsT, newsFacts: S.newsFacts, rcFrom: S.rcFrom, arFrom: S.arFrom, mpFrom: S.mpFrom, orFrom: S.orFrom, oaFrom: S.oaFrom, suFrom: S.suFrom, mvFrom: S.mvFrom, b3From: S.b3From, b4From: S.b4From, easy: S.easy, human: S.human, two: S.two, seenN: S.seenN, choices: S.choices, seed: S.seed, presses: S.presses, tab: S.tab, cardSide: S.cardSide, speed: S.speed, routes: S.routes, terrain: S.terrain, flags: S.flags, units: S.units, view: S.view });
// ---------------------------------------------------------------- THE SAVED GAMES AND THE MAIN SCREEN (28 Dec 2026)
// Adam, 28 Dec 2026 (claude/main-screen-plan.md): the page always opens on a main screen with the list of games; several games
// are kept on this iPad, each carried on separately; finished games stay, with who won, until deleted.
//
// How it is kept (browser storage, this iPad only). Think of a filing cabinet:
//   GAMES_KEY       the index card: a list of the games, each with its number, the drawer it is kept in, when it was last
//                   played, and a few facts for the list (side, season, score, finished or not) so the list can be drawn
//                   WITHOUT opening every game.
//   one drawer each a game's own saved state, exactly as one game was always saved (the game number and the list of choices).
// The game that was on this iPad before the main screen existed stays in its old drawer (SAVE_KEY) and becomes game 1.
// Like VB:  Dim Games As New List(Of GameEntry)  with each entry's Key naming a separate settings entry.
const GAMES_KEY = "wwii-games-v1";
let games = { next: 1, list: [] };      // list: [{ id, key, created, updated, meta }]
let curId = null;                       // the id of the game that is open (null while the main screen is up)
let atHome = true;                      // the main screen is showing
let mapReady = false;                   // the map picture has been loaded
let delAsk = null;                      // the id of the game whose Delete was tapped (it then asks "Delete this game?")
const gameEntry = (id) => games.list.find((x) => x.id === id) || null;
function readGames() { try { const x = JSON.parse(localStorage.getItem(GAMES_KEY)); return x && Array.isArray(x.list) ? x : { next: 1, list: [] }; } catch (e) { return { next: 1, list: [] }; } }
function writeGames() { try { localStorage.setItem(GAMES_KEY, JSON.stringify(games)); } catch (e) { /* storage unavailable: carry on without it */ } }
// The few facts the list shows for the game that is open now.
function metaNow() {
  const res = over ? String(resultText || (last && last.result) || g.result || "") : "";
  return { seed: S.seed, human: S.human || null, easy: !!S.easy, hl: !!S.hl, rv: S.rv | 0, t: g.t, era: g.era(), vp: g.vp, over: !!over,
    two: S.two ? S.two.code : null, joined: !!(S.two && S.two.joined), turn: over || !S.two ? null : need ? "me" : "them",
    win: !over ? null : /^Axis win/.test(res) ? A : /^Allied win/.test(res) ? L : "D" };
}
function newGameEntry(key) { const e = { id: games.next++, key: key || null, created: Date.now(), updated: Date.now(), meta: null }; if (!e.key) e.key = "wwii-game-" + e.id; games.list.push(e); writeGames(); return e; }
function save() {
  const e = gameEntry(curId);
  if (!e || !g || atHome) return;                       // nothing is open: nothing to save
  try { localStorage.setItem(e.key, JSON.stringify(saved())); e.updated = Date.now(); e.meta = metaNow(); writeGames(); } catch (err) { /* storage unavailable: carry on without it */ }
}
function load() { const e = gameEntry(curId); try { return (e && JSON.parse(localStorage.getItem(e.key))) || {}; } catch (err) { return {}; } }
// At start-up: read the index, and file the game from before the main screen (if there is one and it is not yet in the list).
function initGames() {
  games = readGames();
  let old = null; try { old = localStorage.getItem(SAVE_KEY); } catch (e) { /* no storage */ }
  if (old && !games.list.some((x) => x.key === SAVE_KEY)) newGameEntry(SAVE_KEY);
}

// ---- the main screen
const whenTxt = (ms) => { const d = new Date(ms), n = new Date(), same = d.toDateString() === n.toDateString();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return same ? `today ${hm}` : `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]}${d.getFullYear() === n.getFullYear() ? "" : " " + d.getFullYear()}, ${hm}`; };
function homeRow(e) {
  const m = e.meta || {}, me = m.human, side = (x) => (x === A ? "the Axis" : "the Allies");
  const who = m.two ? `Two players: you play ${side(me)}` : me ? `You play ${side(me)}` : "Watching: the computer plays both sides";
  // a two-player game says whose move it is (as far as this iPad last heard)
  const turn = !m.two || m.over ? "" : m.turn === "me" ? `<em class="hturn me">Your move</em>` : `<em class="hturn">${m.joined ? `Waiting for ${side(me === A ? L : A)}` : "Waiting for the other player to join"}</em>`;
  // a finished game says who won, or that it was a draw (Adam, 28 Dec 2026)
  const end = !m.over ? "" : m.win === "D" ? (me ? `Draw (you played ${side(me)})` : "Draw")
    : me ? (m.win === me ? `You won as ${side(me)}` : `You lost as ${side(me)}: ${m.win === A ? "the Axis" : "the Allies"} won`) : `${m.win === A ? "Axis" : "Allies"} won`;
  const facts = e.meta ? [m.over ? `Final score: ${vpLabel(m.vp)}` : `${SEASON_NAMES[m.t]} · Era ${m.era}`, m.over ? "" : `Score: ${vpLabel(m.vp)}`, me ? (m.easy ? "Easy, with tips" : "Standard") : "", m.hl ? "Headlines" : "", m.two ? `Code ${m.two}` : `Game ${m.seed}`, `${m.over ? "Finished" : "Last played"} ${whenTxt(e.updated)}`].filter(Boolean).join(" · ") : "Not opened yet on this version";
  const asking = delAsk === e.id;
  return `<li class="hgame ${m.over ? "done" : ""} ${m.win === "D" ? "draw" : m.over && me && m.win === me ? "won" : ""}">
    <div class="hwho"><b>${esc(m.over ? end : who)}${turn}</b><span>${esc(facts)}</span></div>
    <div class="hbtns">${asking ? `<span class="hask">Delete this game?</span><button type="button" class="btn danger" data-home="delyes:${e.id}">Delete</button><button type="button" class="btn" data-home="delno">Keep</button>`
      : `<button type="button" class="btn primary" data-home="open:${e.id}">${m.over ? "Open" : "Continue"}</button><button type="button" class="btn quiet" data-home="del:${e.id}">Delete</button>`}</div></li>`;
}
function renderHome() {
  const byNew = [...games.list].sort((x, y) => y.updated - x.updated), going = byNew.filter((e) => !(e.meta && e.meta.over)), done = byNew.filter((e) => e.meta && e.meta.over);
  $("home").innerHTML = `<div class="hwrap">
    <h1>WWII Europe: 1939-1945</h1>
    <p class="hsub">A card-driven game of the war in Europe for two sides. Games are kept on this iPad.</p>
    <div class="hstart"><button type="button" class="btn primary hnew" data-home="new">New game</button>${store ? `<button type="button" class="btn hnew" data-home="join">Join a game</button>` : ""}</div>
    <h2>Games in progress${going.length ? `<em>${going.length}</em>` : ""}</h2>
    ${going.length ? `<ul class="hlist">${going.map(homeRow).join("")}</ul>` : `<p class="hnone">No game in progress. Tap New game to start one.</p>`}
    ${done.length ? `<h2>Finished<em>${done.length}</em></h2><ul class="hlist">${done.map(homeRow).join("")}</ul>` : ""}
    ${photoCredits().length ? `<p class="hfoot"><button type="button" class="btn quiet" data-home="credits">Photo credits</button></p>` : ""}
  </div>`;
}
// Back to the main screen: the open game is saved first and stays exactly where it was.
function goHome() {
  if (!atHome) save();
  netStop();
  atHome = true; curId = null; delAsk = null;
  setAuto(false); if (show) stopShow(false);
  for (const d of ["dlgNews", "dlgInfo", "dlgCard", "dlgReview", "dlgNew", "dlgJoin"]) if ($(d) && $(d).open) $(d).close();
  $("app").classList.add("off"); $("home").hidden = false; renderHome(); $("home").scrollTop = 0;
  homeRefresh();
}
// (two players) On the main screen, ask the shared store about each two-player game in progress, so that the list can say
// "Your move". A game that has moved on is rebuilt unseen, exactly as a game is when it is opened, to learn whose move it is;
// what the player has SEEN (S.seenN) is left alone, so the moves are still shown when the game is opened.
let refreshing = false;
async function homeRefresh() {
  if (!store || !atHome || refreshing) return;
  refreshing = true;
  let changed = false;
  try {
    for (const e of [...games.list]) {
      const m = e.meta;
      if (!m || !m.two || m.over) continue;
      let rec = null, st = null;
      try { rec = await store.get(m.two); } catch (err) { continue; }
      if (!rec || !atHome) continue;
      try { st = JSON.parse(localStorage.getItem(e.key)); } catch (err) { continue; }
      if (!st || !st.two) continue;
      const joined = !!(rec.seats && rec.seats.A && rec.seats.L);
      if (rec.choices.length <= (st.choices || []).length && joined === !!m.joined) continue;
      if (rec.choices.length > (st.choices || []).length) st.choices = rec.choices.map((x) => JSON.parse(x));
      st.two.joined = joined;
      const keep = e.updated;
      try { curId = e.id; atHome = false; Object.assign(S, JSON.parse(S_DEFAULTS)); resume(st); save(); changed = true; }
      catch (err) { /* it stays as it was */ }
      curId = null; atHome = true; e.updated = Math.max(keep, rec.updated || 0); writeGames();
    }
  } finally { refreshing = false; }
  if (changed && atHome) renderHome();
}
function showApp() { atHome = false; $("home").hidden = true; $("app").classList.remove("off"); }
// Open a game from the list and carry on from where it was left.
function openGame(id, state) {
  const e = gameEntry(id);
  if (!e) return;
  curId = id; delAsk = null;
  if (show) stopShow(false);
  setAuto(false); need = null; ui = null; tipOpen = false; last = null; over = false; resultText = ""; shown.length = 0;
  Object.assign(S, JSON.parse(S_DEFAULTS));             // every game starts from the same blank settings, then takes its own
  netStop();
  resume(state && state.seed != null ? state : load());
  // (two players) the list may hold choices this player has not been shown yet (the other player moved while the game
  // was closed): go back to where they last looked, then play on from there so that those moves are shown.
  const unseen = S.two && S.seenN < S.choices.length ? S.choices : null;
  if (unseen) {
    S.choices = unseen.slice(0, S.seenN); shownLen = Infinity;
    try { replay(); sinceLen = g.log.length; newScenes(); } catch (e) { S.seenN = unseen.length; S.choices = unseen; shownLen = Infinity; replay(); sinceLen = g.log.length; newScenes(); }
  }
  showApp(); applyView(); render();
  if (mapReady) { map.paint(g); map.flash(flashIds); }
  if (unseen && S.seenN < unseen.length) advance(unseen);
  save();
  netStart();
}
function deleteGame(id) {
  const e = gameEntry(id);
  if (!e) return;
  try { localStorage.removeItem(e.key); } catch (err) { /* no storage */ }
  games.list = games.list.filter((x) => x.id !== id); writeGames(); delAsk = null; renderHome();
}

// ---------------------------------------------------------------- buttons
function setAuto(on) {
  stopShow(false);                                     // any battle display ends when the game is stepped
  clearInterval(timer); timer = 0;
  if (on && !over) {
    timer = setInterval(() => { if (!press() || over) { clearInterval(timer); timer = 0; } render(); }, SPEED_MS[S.speed]);
  }
  renderControls();
}

function wire() {
  $("btnNext").onclick = () => { setAuto(false); if (press()) { S.tab = "action"; startShow(battleScenes(g.battleLog)); render(); } };
  // the move display: Next / Done or Skip all (each scene waits for the tap)
  $("battle").onclick = (e) => {
    if (!show) return;
    const b = e.target.closest("[data-show]");
    if (!b) return;
    if (b.dataset.show === "skip") stopShow(true, true); else nextScene();
  };
  $("btnSeason").onclick = () => { setAuto(false); nextSeason(); S.tab = "action"; render(); };
  $("btnBack").onclick = () => { setAuto(false); if (S.presses > 0) { goTo(S.presses - 1); render(); } };
  $("btnAuto").onclick = () => setAuto(!timer);
  $("speed").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.speed = +b.dataset.speed; if (timer) setAuto(true); renderControls(); save(); };
  $("tabs").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tab === "map") { S.view = "map"; applyView(); renderTab(); renderControls(); save(); return; }   // (phone) the Map tab
    S.tab = b.dataset.tab;
    if (isPhone() && S.view !== "cards") { S.view = "cards"; stopShow(true); applyView(); renderControls(); }       // (phone) any other tab puts the map away
    renderTab(); save();
  };
  // (phone) the map's buttons are folded behind one button
  $("btnTools").onclick = () => { const open = $("mapTools").classList.toggle("open"); $("btnTools").setAttribute("aria-expanded", open ? "true" : "false"); $("btnTools").textContent = open ? "Close" : "Map tools"; };
  // "What is this, and so what?": anything carrying data-x (a track, the score, the season, the resources) opens
  // the explanation written by explain.js from the rules and the game as it stands.
  const openInfo = (key) => {
    let x = null;
    if ((key === "ww" && secretTrack("ww", A)) || (key === "nucA" && secretTrack("nuc", A)) || (key === "nucL" && secretTrack("nuc", L))) key = "projects";   // a secret
    try { x = explain(key, g, S.human, RULES); } catch (e) { x = null; }
    if (!x) return;
    const list = (items) => `<ul>${items.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`;
    $("infoBody").innerHTML = `<h2>${esc(x.title)}</h2><p class="info-now">${esc(x.now)}</p>
      <p class="info-h">So what, right now</p>${list(x.sowhat)}<p class="info-h">The rules</p>${list(x.rules)}`;
    if (!$("dlgInfo").open) $("dlgInfo").showModal();
  };
  $("dlgInfo").onclick = () => $("dlgInfo").close();
  $("dlgNews").onclick = () => { if (typing) typeDone(); else $("dlgNews").close(); };
  $("dlgNews").addEventListener("close", () => { clearInterval(typing); typing = 0; maybeBrief(); });   // the briefing follows the newsreel
  $("dlgInfo").addEventListener("close", () => $("dlgInfo").classList.remove("brief"));
  document.querySelector("header.top").onclick = (e) => { const x = e.target.closest("[data-x]"); if (x) openInfo(x.dataset.x); };
  $("tabbody").onclick = (e) => {
    if (e.target.closest("#btnCopyLog")) { copyLog(); return; }
    if (e.target.closest("[data-news]")) { newsAgain(); return; }
    if (e.target.closest("[data-brief]")) { showBrief(); return; }  // Board tab: the objectives briefing again    // Board tab: the newsreel again
    const info = e.target.closest("[data-x]");                       // a track row: explain it
    if (info && !e.target.closest("[data-do]")) { openInfo(info.dataset.x); return; }      // Log tab: copy the log (for testing)
    const act = e.target.closest("[data-do]");                       // play mode: a button of the prompt
    if (act) { if (!act.disabled) playClick(act.dataset.do); return; }
    const face = e.target.closest("[data-face]");                    // a card was tapped: show it big
    if (face) { openCard(+face.dataset.face); return; }
    const b = e.target.closest("#sideSeg button"); if (!b) return; S.cardSide = b.dataset.side; renderRes(); renderTab(); save();
  };
  // watch mode has no "my side", so a tap on the resource bar swaps the side it (and the Cards tab) shows
  $("resBar").onclick = (e) => {
    if (e.target.closest(".rb-t")) { openInfo("weeks"); return; }    // the clock: the weeks explained
    if (S.human) { openInfo("res"); return; }                        // play mode: the resources explained
    S.cardSide = S.cardSide === A ? L : A; renderRes(); renderTab(); save();
  };
  // Map / Cards switch: "Cards" also turns to the Cards tab, since that is what the room is for
  $("viewSeg").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    S.view = b.dataset.view;
    if (S.view === "cards") { S.tab = "cards"; stopShow(true); }
    applyView(); renderTab(); renderControls(); save();
  };
  // the big card: a tap on one of its action buttons plays the card; a tap anywhere else closes it
  $("dlgCard").onclick = (e) => {
    const act = e.target.closest("[data-do]");
    if (!act) { $("dlgCard").close(); return; }
    if (act.disabled || net.busy) return;
    const [verb, what, id] = act.dataset.do.split(":");
    if (verb === "buy" || verb === "place") { commit(+what); return; }   // a market card on offer: buy it; an operation: lay it in the row
    if (verb === "swapbuy") { playClick(act.dataset.do); return; }      // the swap: on to choosing the card to give up
    commit(what === "friction" ? { a: "friction" } : { a: what, id: +id });
  };
  // Easy mode: show or hide the tips for the question on screen
  $("btnUndo").onclick = undo;
  $("btnTip").onclick = () => {
    tipOpen = !tipOpen; S.tab = "action"; stopShow(true);
    renderTab(); renderControls();
    const t = document.querySelector("#tabbody .tips"); if (t) t.scrollIntoView({ block: "nearest" });
  };
  $("btnMyMove").onclick = () => { S.tab = "action"; renderTab(); save(); const p = document.querySelector("#tabbody .prompt"); if (p) p.scrollIntoView({ block: "nearest" }); };
  window.addEventListener("resize", sizeCards);
  $("zoomIn").onclick = () => map.zoomAt(1.6);
  $("zoomOut").onclick = () => map.zoomAt(1 / 1.6);
  $("zoomFit").onclick = () => map.fit();
  $("btnKey").onclick = () => { S.sel = S.sel === "key" ? null : "key"; renderSheet(); };
  $("btnReview").onclick = () => openReview();
  // RELOAD (Adam, 23 Dec 2026: "how to reload, as still not showing new symbol"): fetches the page again, so the newest
  // version of the game is used. The saved game is kept (it lives in this iPad's storage and is replayed on loading).
  // The button shows BUILD, the day and time this version was made, so one can tell whether the page is the newest.
  $("btnReload").innerHTML = `Reload<small>version ${BUILD}</small>`;
  $("btnReload").onclick = () => location.reload();
  $("dlgReview").onclick = (e) => {
    const b = e.target.closest("[data-rv]"); if (!b) return;
    if (b.dataset.rv === "close") { $("dlgReview").close(); return; }
    openReview(reviewAt + +b.dataset.rv);
  };
  // Sea routes and the off-map info boxes: hidden by default, one tap to show (remembered on this iPad)
  const setRoutes = (on) => { S.routes = on; map.showRoutes(on); $("btnRoutes").setAttribute("aria-pressed", on ? "true" : "false"); };
  setRoutes(S.routes);
  $("btnRoutes").onclick = () => { setRoutes(!S.routes); save(); };
  // Terrain textures and dice: hidden by default, one tap to show
  const setTerrain = (on) => { S.terrain = on; map.showTerrain(on); $("btnTerrain").setAttribute("aria-pressed", on ? "true" : "false"); };
  setTerrain(S.terrain);
  $("btnTerrain").onclick = () => { setTerrain(!S.terrain); save(); };
  // Flags in place of region names
  const setFlags = (on) => { S.flags = on; map.showFlags(on); $("btnFlags").setAttribute("aria-pressed", on ? "true" : "false"); };
  setFlags(S.flags);
  $("btnFlags").onclick = () => { setFlags(!S.flags); save(); };
  // Unit counters: on by default; switch off to see the bare map
  const setUnits = (on) => { S.units = on; map.showUnits(on); $("btnUnits").setAttribute("aria-pressed", on ? "true" : "false"); };
  setUnits(S.units);
  $("btnUnits").onclick = () => { setUnits(!S.units); save(); };

  const dlg = $("dlgNew");
  // who plays: "A" or "L" = you play that side against the computer, "" = watch the computer play both
  let mode = S.human || "";
  const NOTE = { A: "You play Germany and Italy. The computer plays the Allies.", L: "You play Britain, France, the USSR and the US. The computer plays the Axis.", "": "The computer plays both sides and you step through the game." };
  let easy = S.easy, hl = !!S.hl, news = S.news, tough = true;
  let opp = false;       // (two players) false = against the computer, true = against another player on their own iPad
  const NOTE2 = { A: "You play Germany and Italy. Another player plays the Allies on their own iPad. You get a code to give them.", L: "You play Britain, France, the USSR and the US. Another player plays the Axis on their own iPad. You get a code to give them." };
  const showMode = () => {
    if (!store || !mode) opp = false;
    $("oppSeg").hidden = !store || !mode;                                       // offered only where shared games can be reached
    for (const b of $("oppSeg").children) b.classList.toggle("on", (b.dataset.opp === "1") === opp);
    $("dlgNewMsg").textContent = "";
    for (const b of $("toughSeg").children) b.classList.toggle("on", (b.dataset.tough === "1") === tough);
    $("toughNote").textContent = tough ? "The computer attacks with the strongest force it can send." : "The computer keeps a large guard at home and attacks with less.";
    for (const b of $("hlSeg").children) b.classList.toggle("on", (b.dataset.hl === "1") === hl);
    $("hlNote").textContent = hl ? "At the start of the game and of 1942 and 1944, six headlines are dealt: three good for each side. Each side removes one; the other four change the rules a little." : "No headlines: the game as tested.";
    for (const b of $("newsSeg").children) b.classList.toggle("on", (b.dataset.news === "1") === news);
    for (const b of $("modeSeg").children) b.classList.toggle("on", b.dataset.mode === mode);
    $("modeNote").textContent = opp ? NOTE2[mode] : NOTE[mode];
    $("easySeg").hidden = $("easyNote").hidden = !mode;                          // tips are for a game you play
    for (const b of $("easySeg").children) b.classList.toggle("on", (b.dataset.easy === "1") === easy);
    $("easyNote").textContent = easy ? "A Tip button suggests up to three moves, with reasons. The computer plays just as well either way." : "No tips.";
  };
  $("easySeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; easy = b.dataset.easy === "1"; showMode(); };
  $("modeSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; mode = b.dataset.mode; showMode(); };
  $("oppSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; opp = b.dataset.opp === "1"; showMode(); };
  $("toughSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; tough = b.dataset.tough === "1"; showMode(); };
  $("hlSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; hl = b.dataset.hl === "1"; showMode(); };
  $("newsSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; news = b.dataset.news === "1"; showMode(); };
  let starting = false;
  const startNew = async (seed) => {
    // (two players) the shared record is made first: if that fails, no game is started
    let two = null;
    if (opp && mode && store) {
      if (starting) return;
      starting = true; $("dlgNewMsg").textContent = "Starting the shared game…";
      try {
        const code = newCode(), me = await store.uid();
        await store.create({ code, seed, rv: RULES_VERSION, hl: !!hl, build: BUILD, seats: { A: mode === A ? me : null, L: mode === L ? me : null }, choices: [], created: Date.now(), updated: Date.now() });
        two = { code, joined: false };
      } catch (e) { starting = false; $("dlgNewMsg").textContent = "The shared game could not be started. Check the internet connection and try again."; return; }
      starting = false;
    }
    // (main screen) a new game gets its own place in the list: it no longer replaces the game that was open
    if (!atHome) save();
    netStop();
    curId = newGameEntry().id; need = null; ui = null; last = null; over = false; resultText = ""; shown.length = 0; if (show) stopShow(false);
    showApp();
    dlg.close(); setAuto(false); S.sel = null; renderSheet();
    S.human = mode || null; if (S.human) S.cardSide = S.human;
    S.two = two; S.seenN = 0;
    S.easy = easy; tipOpen = false;
    S.tough = tough; S.setB = true; S.tt = true; S.su1 = true; S.rv = RULES_VERSION; S.hl = hl; S.hw = true; S.hlShown = 0; S.news = news; S.newsT = 0; S.newsFacts = null; S.briefEra = 0;
    S.rcFrom = 0; S.arFrom = 0; S.mpFrom = 0; S.orFrom = 0; S.oaFrom = 0; S.suFrom = 0; S.mvFrom = 0; S.b3From = 0; S.b4From = 0;   // a new game has the newer rules from the start
    openingPending = !!S.news;
    begin(seed); S.tab = "action";
    if (S.human) startShow(S.two ? newScenes() : buildScenes());
    render();
    openingPending = false;
    if (S.news) { S.newsFacts = facts(g); showNews(opening(S.human)); save(); }
    else maybeBrief();                    // no newsreel: the briefing opens the game
    applyView(); if (mapReady) { map.paint(g); map.flash(flashIds); }
    save();
    netStart();
  };

  // ---- (two players) Join a game: type the code the other player was given
  const jdlg = $("dlgJoin");
  let jEasy = true, jNews = true, joining = false;
  const jShow = () => {
    for (const b of $("joinEasySeg").children) b.classList.toggle("on", (b.dataset.easy === "1") === jEasy);
    for (const b of $("joinNewsSeg").children) b.classList.toggle("on", (b.dataset.news === "1") === jNews);
  };
  const jMsg = (text) => { $("joinMsg").textContent = text; };
  $("joinEasySeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; jEasy = b.dataset.easy === "1"; jShow(); };
  $("joinNewsSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; jNews = b.dataset.news === "1"; jShow(); };
  const joinGo = async (takeSide) => {
    if (joining || !store) return;
    const code = tidyCode($("joinCode").value);
    $("joinSides").hidden = true;
    if (code.length !== 6) { jMsg("A game code has six letters and numbers."); return; }
    const have = games.list.find((e) => e.meta && e.meta.two === code);       // already on this iPad: just open it
    if (have) { jdlg.close(); openGame(have.id); return; }
    joining = true; jMsg("Looking for the game…");
    try {
      let rec = await store.get(code);
      if (!rec) { jMsg("No game has that code. Check it with the other player."); return; }
      if ((rec.rv | 0) > RULES_VERSION) { jMsg("That game was started on a newer version of this page. Reload this page, then join again."); return; }
      const me = await store.uid();
      // my seat: the one I already hold, else the free one
      const side = takeSide || (rec.seats.A === me ? A : rec.seats.L === me ? L : !rec.seats.A ? A : !rec.seats.L ? L : null);
      if (!side) {                                       // both seats are held by other devices: a player on a new iPad may take theirs back
        jMsg("That game already has two players. If you are one of them, on a different iPad or after clearing this one, choose your side to carry on here.");
        $("joinSides").innerHTML = `<button type="button" class="btn" data-take="A">I play the Axis</button><button type="button" class="btn" data-take="L">I play the Allies</button>`;
        $("joinSides").hidden = false; return;
      }
      rec = await store.seat(code, side, !!takeSide);
      const st = { seed: rec.seed, human: side, two: { code, joined: !!(rec.seats.A && rec.seats.L) }, choices: rec.choices.map((x) => JSON.parse(x)), seenN: 0,
        easy: jEasy, news: jNews, tough: true, setB: true, tt: true, su1: true, rv: rec.rv | 0, hl: !!rec.hl, hw: true, hlShown: 0, newsT: 0, newsFacts: null, briefEra: 0,
        rcFrom: 0, arFrom: 0, mpFrom: 0, orFrom: 0, oaFrom: 0, suFrom: 0, mvFrom: 0, b3From: 0, b4From: 0, tab: "action", cardSide: side, view: "map" };
      const en = newGameEntry();
      try { localStorage.setItem(en.key, JSON.stringify(st)); } catch (e) { /* no storage: the game still opens */ }
      jdlg.close();
      openingPending = !!jNews;
      openGame(en.id, st);
      openingPending = false;
      if (S.news && g.t === 0) { S.newsFacts = facts(g); showNews(opening(S.human)); save(); } else maybeBrief();
    } catch (e) {
      jMsg(e && e.code === "taken" ? "That seat has just been taken by someone else." : e && e.code === "none" ? "No game has that code. Check it with the other player." : "The game could not be reached. Check the internet connection and try again.");
    } finally { joining = false; }
  };
  $("joinGo").onclick = () => joinGo(null);
  $("joinSides").onclick = (e) => { const b = e.target.closest("[data-take]"); if (b) joinGo(b.dataset.take); };
  $("joinCancel").onclick = () => jdlg.close();
  // (main screen) inside a game the corner button is "Games": back to the list. New game is on the main screen.
  $("btnNew").textContent = "Games";
  $("btnNew").onclick = () => goHome();
  $("home").onclick = (e) => {
    const b = e.target.closest("[data-home]");
    if (!b) { if (delAsk !== null) { delAsk = null; renderHome(); } return; }
    const [verb, id] = b.dataset.home.split(":");
    if (verb === "new") { $("seedInput").value = ""; mode = S.human || ""; easy = S.easy; hl = !!S.hl; news = S.news; tough = true; opp = false; showMode(); dlg.showModal(); }
    else if (verb === "credits") showCredits();
    else if (verb === "join") { $("joinCode").value = ""; jMsg(""); $("joinSides").hidden = true; jShow(); jdlg.showModal(); }
    else if (verb === "open") openGame(+id);
    else if (verb === "del") { delAsk = +id; renderHome(); }
    else if (verb === "delyes") deleteGame(+id);
    else if (verb === "delno") { delAsk = null; renderHome(); }
  };
  $("dlgRandom").onclick = () => startNew(1 + Math.floor(Math.random() * 99999));
  $("dlgSeed").onclick = () => { const n = parseInt($("seedInput").value, 10); if (n >= 0 && n <= 999999) startNew(n); else $("seedInput").focus(); };
  $("dlgCancel").onclick = () => dlg.close();

  document.addEventListener("keydown", (e) => {          // for a keyboard: → next, ← back, space auto-play
    if (atHome || S.human || dlg.open || e.target.tagName === "INPUT") return;
    if (e.key === "ArrowRight") $("btnNext").click();
    else if (e.key === "ArrowLeft") $("btnBack").click();
    else if (e.key === " ") { e.preventDefault(); $("btnAuto").click(); }
  });
}

// Carry on a saved game: `was` is its saved state (the game number, the side played, the list of choices, the settings).
// With no saved state it begins a brand-new random game to watch, as the page always did on its very first visit.
function resume(was) {
  if (was.seed != null) {
    Object.assign(S, { seed: was.seed, tab: was.tab || "action", cardSide: was.cardSide || A, speed: was.speed ?? 1, routes: !!was.routes, terrain: !!was.terrain, flags: !!was.flags, units: was.units !== false, view: was.view === "cards" ? "cards" : "map" });
    S.easy = was.easy !== false;
    // A game saved before a newer rule existed is replayed without it (99 = never), so that it comes back
    // exactly as it was left; the rule then starts with that game's next season.
    S.tough = was.tough === true; S.setB = was.setB === true; S.tt = was.tt === true; S.su1 = was.su1 === true; S.rv = was.rv | 0; S.hl = was.hl === true; S.hw = was.hw === true; S.hlShown = typeof was.hlShown === "number" ? was.hlShown : -1; S.news = was.news !== false; S.newsT = typeof was.newsT === "number" ? was.newsT : -1; S.newsFacts = was.newsFacts || null; S.briefEra = typeof was.briefEra === "number" ? was.briefEra : -1;
    const olderR = typeof was.rcFrom !== "number", olderA = typeof was.arFrom !== "number", olderM = typeof was.mpFrom !== "number", olderO = typeof was.orFrom !== "number", olderW = typeof was.oaFrom !== "number", olderS = typeof was.suFrom !== "number", olderV = typeof was.mvFrom !== "number", olderB = typeof was.b3From !== "number", olderC = typeof was.b4From !== "number";
    S.rcFrom = olderR ? 99 : was.rcFrom; S.arFrom = olderA ? 99 : was.arFrom; S.mpFrom = olderM ? 99 : was.mpFrom; S.orFrom = olderO ? 99 : was.orFrom; S.oaFrom = olderW ? 99 : was.oaFrom; S.suFrom = olderS ? 99 : was.suFrom; S.mvFrom = olderV ? 99 : was.mvFrom; S.b3From = olderB ? 99 : was.b3From; S.b4From = olderC ? 99 : was.b4From;
    if (was.human === A || was.human === L) {           // a game being played: run it again from its list of choices
      S.human = was.human; S.cardSide = was.human; S.choices = Array.isArray(was.choices) ? was.choices : [];
      S.two = was.two && was.two.code ? { code: String(was.two.code), joined: !!was.two.joined } : null;   // (a two-player game)
      S.seenN = S.two ? Math.min(typeof was.seenN === "number" ? was.seenN : S.choices.length, S.choices.length) : 0;
      sinceLen = Infinity; shownLen = Infinity;          // (no battle display for a game being reopened)
      try {
        replay(); sinceLen = g.log.length; if (S.two) newScenes();
        if (olderR) S.rcFrom = g.t + 1;
        if (olderA) S.arFrom = g.t + 1;
        if (olderM) S.mpFrom = g.t + 1;
        if (olderO) S.orFrom = g.t + 1;
        if (olderW) S.oaFrom = g.t + 1;
        if (olderS) S.suFrom = g.t + 1;
        if (olderV) S.mvFrom = g.t + 1;
        if (olderB) S.b3From = g.t + 1;
        if (olderC) S.b4From = g.t + 1;
        if (olderR || olderA || olderM || olderO || olderW || olderS || olderV || olderB || olderC) save();
        if (S.hlShown < 0) S.hlShown = g.headlineLog.length;             // a game saved before the headlines result screen: nothing to show
        if (S.newsT < 0) { S.newsT = g.t; S.newsFacts = facts(g); }
        if (S.briefEra < 0) S.briefEra = g.era();                         // a game saved before the briefing: it starts with the next era      // a game saved before the newsreel: no dispatch until its next season
      } catch (e) {
        // (28 Dec 2026) the game could not be replayed, so it starts again from its first move, as it always did. So that
        // nothing is lost without trace, the state that failed is kept beside it (key + "-kept") before it is overwritten.
        try { const en = gameEntry(curId); if (en) localStorage.setItem(en.key + "-kept", JSON.stringify(was)); } catch (err) { /* no storage */ }
        console.warn("A saved game could not be replayed and starts again:", e && e.message, e && e.stack ? String(e.stack).split("\n").slice(0, 4).join(" | ") : ""); S.choices = []; sinceLen = 0; S.hw = true; S.setB = true; S.tt = true; S.su1 = true; S.rv = RULES_VERSION; S.hlShown = 0; S.rcFrom = 0; S.arFrom = 0; S.mpFrom = 0; S.orFrom = 0; S.oaFrom = 0; S.suFrom = 0; S.mvFrom = 0; S.b3From = 0; S.b4From = 0; replay(); }   // a saved game this version cannot read: start it afresh
    } else goTo(was.presses || 0);
  } else { S.hw = true; S.tough = true; S.setB = true; S.tt = true; S.su1 = true; S.rv = RULES_VERSION; begin(1 + Math.floor(Math.random() * 99999)); }   // the very first game: the rules as they are now
}

// ---------------------------------------------------------------- start-up
async function start(carried) {
  try {
    RULES = await (await fetch("js/engine/rules_v45.json")).json();
    // BROWSER RULINGS: places where the browser game follows the written rules and not the simulator.
    // Each is a switch, so taking one out here gives back exactly the games the simulator plays.
    //   italy_1940: Italy enters the war at the fall of France or in Summer 1940, by Autumn 1940 at the latest.
    //   copies + extra_cards (Adam, 21 Dec): the Axis starting deck holds ONE Panzer III and ONE Type VIIC U-boat;
    //     the second copies are replaced by Bf 109E and Magnetic mines (same size: worth 1 oil + 1 materials,
    //     event costs 1 materials). Tested in test/replacements.mjs.
    //   auto_region (Adam, 21 Dec): a region card can only be played for its resources, so it is cashed in the
    //     moment it is drawn: its resources arrive and another card is drawn in its place. Tested in test/auto-region.mjs.
    //   market_phase (Adam, 21 Dec): buying has its own step at the start of each season, after the draw: one
    //     purchase for each power at war (2 at most), no weeks. It no longer follows a card played for resources,
    //     and a cashed region card uses no week (free_regions). Tested in test/market-phase.mjs.
    //   axis_week_extra (Adam, 22 Dec): the Axis have 1 more week a season. Today's other changes had left the Allies
    //     about 6 points ahead; this brings it level. Tested in test/axis-fix.mjs.
    //   seelowe_air, mercury_air, sealion_window (Adam, 22 Dec): Seelöwe needs Western air at Axis 2 (was 3) and
    //     Mercury Mediterranean air at Axis 1 (was 2); while France has fallen and the US is neutral both sides may
    //     invest in the Channel. Before this neither card could ever be played. Tested in test/axis-fix.mjs.
    //   q2 (Adam, 22 Dec): at armour quality 2, one heavy die that shows a 1 is rolled again in each battle
    //     (quality 2 used to change nothing). Tested in test/quality2.mjs.
    //   invest_med (Adam, 22 Dec): both sides may invest in the Mediterranean naval track once Italy is at war
    //     (only one card could move it before). The computer Axis do so only to get supply back to Africa.
    //     Tested in test/naval-invest.mjs.
    //   move_phase (Adam, 22 Dec): after the market step each side may move up to 3 units from one of its regions
    //     to an adjacent one, free (no weeks, no oil). The Move action is unchanged. Tested in test/move-variants.mjs.
    //   successors (Adam, 22 Dec): a finished card is replaced by a named new card worth the same resources
    //     (js/engine/successors.js). Tested in test/successors.mjs.
    //   over_removed (Adam, 21 Dec): a card whose event is over (it needs France standing, and France has fallen)
    //     pays its resources one last time and then leaves the game. Tested in test/over-removed.mjs.
    //   over_all: the same for every card whose event can never happen again (Romania joins once Romania is no
    //     longer neutral, and so on: OVER_IF in game.js). Tested in test/over-all.mjs.
    //   reserve_clear (Adam, 21 Dec): a card in the Strategic Reserve whose event can never be played again
    //     (Fall Rot once France has fallen) is put away, so it no longer blocks the Reserve for the rest of the
    //     game. Tested in test/reserve-clear.mjs.
    Object.assign(RULES, {
      italy_1940: true,
      reserve_clear: "france",
      over_removed: true, over_all: true,
      auto_region: { replace: true, weeks: true },
      market_phase: { when: "start", n: "power", free_regions: true },
      copies: { "Panzer III": 1, "Type VIIC U-boat": 1 },
      extra_cards: [
        { name: "Bf 109E", side: "A", era: 1, sym: [1, 1, 0], cost: [0, 1, 0], kind: "air", eff: [["track", "wair", 1]], pre: null },
        { name: "Magnetic mines", side: "A", era: 1, sym: [1, 1, 0], cost: [0, 1, 0], kind: "naval", eff: [["track", "atl", 1]], pre: "west" },
        ...SUCCESSOR_CARDS,
      ],
      successors: SUCCESSORS,
      move_phase: { when: "start", n: 1, range: 1, max: 3 },
      q2: "reroll",
      invest_med: true, invest_med_bot: "supply",
      axis_week_extra: 1,
      seelowe_air: 2, mercury_air: 1, sealion_window: true,
    });
    await loadCards(RULES);                            // the card designs (js/data/cards.json)
  } catch (e) {
    $("mapMsg").textContent = "The rules or card files could not be loaded, so the game cannot start. Reload the page to try again.";
    return;
  }
  // ---- (two players) the shared-game store, where this copy of the page has one
  try { store = await openStore(); } catch (e) { store = null; }
  // ---- which game, or the main screen? (28 Dec 2026)
  initGames();
  const straightIn = new URLSearchParams(location.search).has("continue");   // "?continue" opens the latest game at once (used by the page tests)
  let openNow = null, openState = null;
  if (carried && carried.seed != null) {               // the page was updated while a game was open: stay in that game
    const e = gameEntry(carried.gid) || games.list.find((x) => x.key === SAVE_KEY) || newGameEntry();
    openNow = e.id; openState = carried;
  }
  // a game filed from before the main screen has no facts for the list yet: open it once, unseen, to write them down
  for (const e of games.list) if (!e.meta && e.id !== openNow) { try { curId = e.id; atHome = false; Object.assign(S, JSON.parse(S_DEFAULTS)); resume(load()); save(); } catch (err) { /* it stays "not opened yet" */ } curId = null; atHome = true; }
  if (openNow === null && straightIn) openNow = games.list.length ? [...games.list].sort((x, y) => y.updated - x.updated)[0].id : newGameEntry().id;
  wire();
  if (openNow !== null) openGame(openNow, openState); else goHome();
  try {
    await map.load("assets/map.svg");
    $("mapMsg").hidden = true; mapReady = true;
    if (g && !atHome) { map.paint(g); map.flash(flashIds); }
  } catch (e) {
    $("mapMsg").textContent = "The map could not be loaded. The game still runs in the side panel; reload the page to try the map again.";
  }
}

// (two players) while the main screen is up, look every 20 seconds for the other player's moves; also when the page comes back into view
setInterval(() => { if (atHome && store && !document.hidden) homeRefresh(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && atHome && store) homeRefresh(); });

// When this page is republished while someone has it open, carry their place across.
const hot = window.claude && window.claude.hot;
if (hot && hot.snapshot) hot.snapshot(() => (atHome || curId === null ? {} : { ...saved(), gid: curId }));   // (on the main screen there is nothing to carry)
if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});

// FOR THE PAGE TESTS ONLY (when the address ends ?test): a small window onto the game, so a test can compare two screens.
if (new URLSearchParams(location.search).has("test")) window.WWII_TEST = () => ({
  over, need: need ? need.kind : null, theirs: theirs ? theirs.kind : null, n: S.choices.length, seenN: S.seenN, t: g ? g.t : null, vp: g ? g.vp : null,
  two: S.two, human: S.human, busy: net.busy, err: net.err, show: !!show, atHome, log: g ? g.log.length : 0, result: resultText,
  hands: g ? { A: g.hand.A.map((c) => (c === FRICTION ? "Friction" : c.name)), L: g.hand.L.map((c) => (c === FRICTION ? "Friction" : c.name)) } : null,
  seen: g && g.secSeen ? { A: (g.secSeen.A || []).map((k) => SECRET_TEXT.L[k][0]), L: (g.secSeen.L || []).map((k) => SECRET_TEXT.A[k][0]) } : { A: [], L: [] },
  secret: g && g.secHand ? { A: (g.secHand.A || []).map((k) => SECRET_TEXT.A[k][0]), L: (g.secHand.L || []).map((k) => SECRET_TEXT.L[k][0]) } : null,
});
// (tests only) answer the present question with the first Tip, through the page's own commit path
if (new URLSearchParams(location.search).has("test")) window.WWII_TIP = () => { if (!need || net.busy) return false; const t = g.hints(S.human, need); if (!t.length || t[0].pick === undefined) return false; commit(t[0].pick); return true; };
