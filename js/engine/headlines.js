// THE HEADLINES EXPANSION (optional; off unless R.headlines is set). Adam, 22 Dec 2026: "an optional headline phase
// at the start of each era, to add some replayability". The design is his, from the design project:
//   - setup headlines (era1-cards.md, decided 12 Nov 2026) at the start of the game,
//   - the 1942 deck at the start of Era 2 and the 1944 deck at the start of Era 3 (scenarios.md section 4).
// Each time: deal 5 cards (era decks: only cards whose condition holds on the map as it is), each side removes 1,
// and the other 3 take effect. Setup: the Axis removes first. Era decks: the side behind on VP removes first
// (the Axis when the marker is on 0). The Python reference is play.py setup_headlines() and eh.py.
//
// For VB programmers: HEADLINES is a table of records; each record carries two little functions,
// ok(g) = "does its condition hold?" and apply(g) = "do its effect". The functions lower down are called from
// game.js at the few places where a headline changes a rule (a battle bonus, a cost, a move).
import { A, L } from "./map.js";

const flag = (k, v) => (g) => { g.flags["hl_" + k] = v === "t" ? g.t : true; };
const res = (s, i, n) => (g) => { g.res[s][i] = Math.max(0, g.res[s][i] + n); };
const both = (...fs) => (g) => fs.forEach((f) => f(g));
const ctrl = (r, s) => (g) => g.reg[r].ctrl === s;
const yes = () => true;
const SOV = ["E13", "E10", "E11", "E9", "E12", "E14"];            // where Second Battle of Kharkov looks, Don–Volga first

// deck, name, side it leans to, stars, date, condition (words), effect (words), ok, apply
const H = (deck, name, side, stars, date, cond, effect, ok, apply) => ({ deck, name, side, stars, date, cond, effect, ok, apply });
export const HEADLINES = [
  // ------------------------------------------------------------------ setup (1939)
  H("1939", "Czech arsenal seized", A, 2, "15 Mar 1939", "", "Upgrade 2 Axis light units to heavy.", yes, (g) => g.upgrade(A, 2, 0)),
  H("1939", "Polish mobilisation delayed", A, 3, "29–31 Aug 1939", "", "Fall Weiss: its first battle +1.", yes, flag("polish")),
  H("1939", "Westwall", A, 1, "1936–39", "", "Until France falls: Allied attacks into Western Germany −1.", yes, flag("westwall")),
  H("1939", "Four-Year Plan stockpiles", A, 1, "1936–39", "", "Axis +1 oil.", yes, res(A, 0, 1)),
  H("1939", "Legion Condor veterans", A, 1, "May 1939", "", "Fall Gelb: its first battle +1.", yes, flag("condor")),
  H("1939", "German–Soviet credit agreement", A, 2, "19 Aug 1939", "", "Axis +1 materials. German-Soviet Trade Agreement costs nothing.", yes, both(res(A, 1, 1), flag("credit"))),
  H("1939", "Appeasement lingers", A, 1, "1939", "", "Allies −2 materials.", yes, res(L, 1, -2)),
  H("1939", "Military Training Act", L, 2, "26 May 1939", "", "Allies +2 materials.", yes, res(L, 1, 2)),
  H("1939", "Anglo-Polish alliance", L, 3, "25 Aug 1939", "", "Fall Weiss: its first battle −1.", yes, flag("anglopolish")),
  H("1939", "Roosevelt's appeal", L, 2, "14 Apr 1939", "", "Allies +1 materials and +1 cash.", yes, both(res(L, 1, 1), res(L, 2, 1))),
  H("1939", "Gleiwitz incident", L, 1, "31 Aug 1939", "", "When Fall Weiss is played: Allies +2 materials.", yes, flag("gleiwitz")),
  H("1939", "Einstein–Szilárd letter", L, 1, "2 Aug 1939", "", "Uranium Committee costs 1 less.", yes, flag("einstein")),
  H("1939", "Khalkhin Gol", L, 1, "Aug 1939", "", "USSR +1 materials. Siberian reserves costs 1 less.", yes, both(res("S", 1, 1), flag("khalkhin"))),
  H("1939", "Polish Enigma handover", L, 1, "26 Jul 1939", "", "Bombe costs 1 less.", yes, flag("enigma")),
  // ------------------------------------------------------------------ 1942 (start of Era 2)
  H("1942", "Operation Drumbeat", A, 2, "Jan–Jun 1942", "US at war", "Atlantic naval 1 step towards the Axis.", (g) => g.flags.us_war, (g) => g.moveTrack("atl", A, 1)),
  H("1942", "Second Battle of Kharkov", A, 1, "May 1942", "An Allied heavy unit in a Soviet region", "Remove 1 Allied heavy unit from Don–Volga (or the nearest Soviet region that has one).",
    (g) => g.flags.ussr_war && SOV.some((r) => g.reg[r].ctrl === L && g.reg[r].u.L[1] > 0),
    (g) => { const r = SOV.find((x) => g.reg[x].ctrl === L && g.reg[x].u.L[1] > 0); if (r) g.reg[r].u.L[1] -= 1; }),
  H("1942", "Fall of Tobruk", A, 3, "21 Jun 1942", "Axis units in Libya; Egypt Allied", "This season, Axis attacks into Egypt +1.",
    (g) => g.reg.M10.ctrl === A && g.reg.M11.ctrl === L && g.units("M10", A) > 0, flag("tobruk", "t")),
  H("1942", "Sevastopol falls", A, 2, "Jul 1942", "Black Sea disputed", "Remove the Allied units from the Black Sea; it becomes Axis.",
    (g) => g.disputed("E12") && g.units("E12", A) > 0, (g) => { g.reg.E12.u.L = [0, 0]; g.reg.E12.ctrl = A; }),
  H("1942", "Malta under siege", A, 1, "Spring 1942", "Malta Allied; Italy at war", "Allies −1 oil.", (g) => g.reg.M4.ctrl === L && g.flags.italy_war, res(L, 0, -1)),
  H("1942", "Channel Dash", A, 2, "Feb 1942", "", "Channel naval 1 step towards the Axis.", yes, (g) => g.moveTrack("ch", A, 1)),
  H("1942", "Leuna synthetic fuel", A, 1, "1942", "", "Axis +1 oil.", yes, res(A, 0, 1)),
  H("1942", "Soviet factories relocated", L, 3, "1941–42", "USSR at war", "Allies +3 materials.", (g) => g.flags.ussr_war, (g) => g.gain(L, [0, 3, 0])),
  H("1942", "Malta holds", L, 2, "1942", "Malta Allied", "This year, Herkules costs 1 more and Malta defends +1.", ctrl("M4", L), flag("malta", "t")),
  H("1942", "Ultra in the desert", L, 2, "1942", "Egypt Allied; Axis units in Libya or Egypt", "This season, Axis attacks in North Africa −1.",
    (g) => g.reg.M11.ctrl === L && (g.units("M10", A) > 0 || g.units("M11", A) > 0), flag("ultra", "t")),
  H("1942", "Arcadia Conference", L, 2, "Dec 1941 – Jan 1942", "US at war", "Allies +1 materials and +1 cash.", (g) => g.flags.us_war, (g) => g.gain(L, [0, 1, 1])),
  H("1942", "Thousand-bomber raid", L, 1, "30 May 1942", "", "Bombing track +1.", yes, (g) => g.moveTrack("bomb", L, 1)),
  H("1942", "Arctic convoys get through", L, 1, "May 1942", "Arctic Allied; USSR at war", "Allies +1 oil.", (g) => g.reg.E7.ctrl === L && g.flags.ussr_war, (g) => g.gain(L, [1, 0, 0])),
  H("1942", "St Nazaire raid", L, 1, "28 Mar 1942", "", "Atlantic naval 1 step towards the Allies.", yes, (g) => g.moveTrack("atl", L, 1)),
  // ------------------------------------------------------------------ 1944 (start of Era 3)
  H("1944", "Rommel's Atlantic Wall", A, 3, "Spring 1944", "Northern France Axis", "Overlord's first battle −1.", ctrl("W2", A), flag("awall")),
  H("1944", "Panzer reserve in the West", A, 2, "Spring 1944", "An Axis light unit in Northern France", "Upgrade 1 Axis light unit in Northern France to heavy.",
    (g) => g.reg.W2.ctrl === A && g.reg.W2.u.A[0] > 0, (g) => { g.reg.W2.u.A[0] -= 1; g.reg.W2.u.A[1] += 1; }),
  H("1944", "V-1 sites ready", A, 1, "June 1944", "Northern France or the Low Countries Axis", "Allies −1 materials.", (g) => g.reg.W2.ctrl === A || g.reg.W3.ctrl === A, res(L, 1, -1)),
  H("1944", "Fighter Programme", A, 2, "1944", "Bombing track above 0", "Bombing track −1.", (g) => g.track.bomb > 0, (g) => g.moveTrack("bomb", A, -1)),
  H("1944", "Margarethe", A, 1, "Mar 1944", "Hungary Axis", "This year, Hungary defects costs 1 more.", ctrl("E15", A), flag("marg", "t")),
  H("1944", "Fuel stockpile", A, 2, "Spring 1944", "", "Axis +1 oil.", yes, (g) => g.gain(A, [1, 0, 0])),
  H("1944", "Gothic Line", A, 1, "1944", "Northern Italy Axis", "This season, Northern Italy defends +1.", ctrl("M1", A), flag("gothic", "t")),
  H("1944", "Fortitude", L, 3, "1944", "Northern France Axis", "Overlord's first battle +1.", ctrl("W2", A), flag("fort")),
  H("1944", "Maskirovka", L, 2, "June 1944", "USSR at war", "Bagration's first battle +1.", (g) => g.flags.ussr_war, flag("mask")),
  H("1944", "French Resistance", L, 2, "June 1944", "Northern France Axis", "This season, Axis units can't move into Northern France.", ctrl("W2", A), flag("resist", "t")),
  H("1944", "Mulberry harbours", L, 2, "June 1944", "Northern France Axis", "Allies +1 materials and +1 oil.", ctrl("W2", A), (g) => g.gain(L, [1, 1, 0])),
  H("1944", "Big Week", L, 1, "Feb 1944", "US at war", "Western air 1 step towards the Allies.", (g) => g.flags.us_war, (g) => g.moveTrack("wair", L, 1)),
  H("1944", "Transportation Plan", L, 1, "Spring 1944", "Northern France Axis", "This season, Axis Move actions into France cost 1 more oil.", ctrl("W2", A), flag("transp", "t")),
  H("1944", "Oil campaign begins", L, 1, "May 1944", "", "Axis −1 oil.", yes, res(A, 0, -1)),
];
export const HEADLINE = Object.fromEntries(HEADLINES.map((h) => [h.name, h]));
export const DECK_TITLE = { 1939: "Setup headlines, 1939", 1942: "1942 headlines", 1944: "1944 headlines" };

// Which decks does this game use?  R.headlines: true = all three; "setup" = only the setup deck; "era" = only 1942 and 1944.
export const headlinesOn = (g, deck) => { const h = g.R.headlines; return !!h && (h === true || (h === "setup") === (deck === "1939")); };

// The headline phase for one deck: deal, each side removes one, the rest take effect.
// A person chooses what to remove (question kind "headline"); the computer removes the other side's strongest card.
export function headlinePhase(g, deck) {
  if (!headlinesOn(g, deck)) return;
  const pool = g.rng.shuffle(HEADLINES.filter((h) => h.deck === deck).map((h) => h.name));
  const dealt = [];
  // R.hl_cap (Adam, 23 Dec 2026: "the headlines can be a bit swingy, either all good for Allies or all good for Axis...
  // the backs could carry an Axis or Allied flag, and you draw a max of 3 for any one side"): no more than hl_cap of the
  // five may lean to the same side. With 3, a deal is always 3 and 2, so after the two removals it is always 2 and 1.
  // R.hl_deal (default 5): how many are dealt. 6 with a cap of 3 = "separate decks": 3 Axis-flagged and 3 Allied-flagged
  // cards, each side removes one, so 2 and 2 take effect.
  const cap = g.R.hl_cap || 5, lean = { A: 0, L: 0 }, deal = g.R.hl_deal || 5;
  for (const n of pool) {
    if (dealt.length === deal) break;
    const h = HEADLINE[n];
    if (h.ok(g) && lean[h.side] < cap) { dealt.push(n); lean[h.side]++; }
  }
  // who removes first: setup = the Axis; an era deck = the side behind on VP (the board's value; on 0 the Axis)
  // (R.hl_first: a test switch. "L" = the Allies remove first from the setup deck; "L_all" = from every deck.)
  const hf = g.R.hl_first;
  const behind = hf === "L_all" || (hf === "L" && deck === "1939") ? L : deck === "1939" ? A : g.vp - 2 > 0 ? L : A, order = [behind, behind === A ? L : A];
  const live = [...dealt], removed = [];
  for (const s of order) {
    if (live.length <= 1) break;
    let pick;
    if (g.isH(s)) {
      pick = g.ask({ kind: "headline", side: s, deck, dealt: [...dealt], options: [...live], removed: removed.map((x) => [...x]) });
      if (!live.includes(pick)) throw new Error("That choice is not possible: that headline is not on the table");
    } else {
      g.seen = (g.seen || 0) + 1;                        // (the computer acts: for the screen's Undo button, see game.js)
      const theirs = live.filter((n) => HEADLINE[n].side !== s);
      // the other side's strongest card; if every card left is its own, its own weakest
      pick = theirs.length ? theirs.reduce((a, b) => (HEADLINE[b].stars > HEADLINE[a].stars ? b : a)) : live.reduce((a, b) => (HEADLINE[b].stars < HEADLINE[a].stars ? b : a));
    }
    live.splice(live.indexOf(pick), 1); removed.push([s, pick]);
  }
  for (const n of live) HEADLINE[n].apply(g);
  g.headlinesLive.push(...live);
  g.headlineLog.push({ deck, t: g.t, dealt, removed, live, at: g.log.length });
  g.say(`${DECK_TITLE[deck]}: ${dealt.join(", ")}`);
  for (const [s, n] of removed) g.say(`  ${s === A ? "Axis" : "Allies"} remove ${n}`);
  g.say(`  In effect: ${live.join("; ") || "none"}`);
}

// ---- the places where a headline changes a rule (each is called from game.js; all return "no change" when unused)
const F = (g, k) => g.flags["hl_" + k];
const thisSeason = (g, k) => F(g, k) === g.t;
const thisYear = (g, k) => F(g, k) !== undefined && g.t - F(g, k) < 4;
// added to the first battle of a named operation
export function hlOpFirst(g, s, label) {
  let b = 0;
  if (label === "Fall Weiss") b += (F(g, "polish") ? 1 : 0) - (F(g, "anglopolish") ? 1 : 0);
  if (label === "Fall Gelb" && F(g, "condor")) b += 1;
  if (label === "Overlord") { if (F(g, "fort")) { b += 1; g.flags.hl_fort = false; } if (F(g, "awall")) { b -= 1; g.flags.hl_awall = false; } }
  if (label === "Bagration" && F(g, "mask")) { b += 1; g.flags.hl_mask = false; }
  return b;
}
// added to every attack on a region (the attacker's modifier)
export function hlBattle(g, att, tgt) {
  let b = 0;
  if (att === A && tgt === "M11" && thisSeason(g, "tobruk")) b += 1;
  if (att === A && ["M10", "M11", "M12"].includes(tgt) && thisSeason(g, "ultra")) b -= 1;
  if (att === A && tgt === "M4" && thisYear(g, "malta")) b -= 1;
  if (att === L && tgt === "M1" && thisSeason(g, "gothic")) b -= 1;
  if (att === L && tgt === "G2" && F(g, "westwall") && g.reg.G2.ctrl === A && !g.flags.france_fallen) b -= 1;
  return b;
}
// changes to what a card's event costs ([oil, materials, cash], changed in place)
export function hlCost(g, c, cost) {
  if (c.name === "Herkules" && thisYear(g, "malta")) cost[2] += 1;
  if (c.name === "Hungary defects" && thisYear(g, "marg")) cost[2] += 1;
  if (c.name === "German-Soviet Trade Agreement" && F(g, "credit")) cost.fill(0);
  if (c.name === "Uranium Committee" && F(g, "einstein")) cost[2] = Math.max(0, cost[2] - 1);
  if (c.name === "Siberian reserves" && F(g, "khalkhin")) cost[1] = Math.max(0, cost[1] - 1);
  if (c.name === "Bombe" && F(g, "enigma")) cost[2] = Math.max(0, cost[2] - 1);
}
export const hlMoveBlocked = (g, s, to) => s === A && to === "W2" && thisSeason(g, "resist");                       // French Resistance
export const hlMoveOil = (g, s, to) => (s === A && (to === "W2" || to === "W4") && thisSeason(g, "transp") ? 1 : 0);  // Transportation Plan
export function hlFallWeiss(g) { if (F(g, "gleiwitz")) g.gain(L, [0, 2, 0]); }                                       // Gleiwitz incident
