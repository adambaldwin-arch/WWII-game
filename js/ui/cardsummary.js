// CARD SUMMARIES: one short line saying what a card's event does IN THIS GAME.
//
// The printed text on a card (js/data/cards.json) is the board game's wording, and it is long. The engine
// stores each card's effect as data (see the top of js/engine/cards.js), so the short line is built from
// that data. Two things follow: it is short, and it always says what the engine really does, even where
// the engine is simpler than the printed text.
//
// summary(c, R) returns a list of short phrases; the card joins them with " · ".
import { REGIONS } from "../engine/map.js";

const NAME = {};
for (const r of REGIONS) NAME[r.id] = r.name;
// shorter names for long regions, so a list of targets fits on a small card
const SHORT = { "Northern France": "N France", "Southern France (Vichy)": "S France", "Western Germany": "W Germany",
  "Northern Germany": "N Germany", "Southern Germany & Austria": "S Germany", "Northern Italy": "N Italy",
  "Southern Italy": "S Italy", "Denmark & Norway": "Norway", "French North Africa": "French N Africa" };
const short = (id) => SHORT[NAME[id]] || NAME[id] || id;
// A list of regions as words: up to 4 are named, a longer list is a front.
function area(list) {
  const ids = [...new Set(list)];
  if (ids.length <= 4) return ids.map(short).join(", ");                       // "Egypt, Libya"
  return ids.some((id) => id.startsWith("E")) ? "Eastern Front" : ids.slice(0, 3).map(short).join(", ") + "…";
}
const TRACK = { atl: "Atlantic naval", med: "Mediterranean naval", wair: "Western air", eair: "Eastern air", bomb: "Bombing", ww: "Wonder Weapons" };
const signed = (n) => (n > 0 ? "+" + n : "−" + -n);
const resWords = (r, sign) => ["oil", "materials", "cash"].map((k, i) => (r[i] ? `${sign}${r[i]} ${k}` : "")).filter(Boolean).join(", ");

// The effects that have their own code in the engine (special(), js/engine/game.js): what each one does there.
// The same effect happening twice (rules version 32, the doubled Allied support cards).
const TWICE = { unc_surr: "Axis gets 2 Friction", partisans_y: "Axis loses 2 units in Yugoslavia", partisans_e: "Axis loses 1 unit in the occupied East, twice",
  recalled: "Upgrade 2 light to heavy · Remove 2 Friction from your deck for good",
  // (rules version 34, the doubled Allied Era III cards)
  julyplot: "Axis gets 2 Friction", warsaw: "+2 Allied light in Poland if Allied units are next to it", wolfram: "Spain leans Allied +2",
  hu_out: "Hungary loses 2 units if Allied units are next to it" };
const SPECIAL = {
  convoy: "Allies −1 cash if Atlantic is Axis 1+",
  fallweiss: "Britain and France declare war", strikewest: "Britain and France at war · Poland joins the Allies",
  oilgrab: "Britain and France at war", danzig: "Take Danzig without war · Allies +1 materials",
  pact: "+1 oil a season while the USSR is neutral", trade: "+1 materials a season while the USSR is neutral",
  weser: "Sweden leans Axis +1", gelb: "", marita: "Bulgaria joins the Axis",
  barbarossa: "USSR at war · Eastern air to Axis 2 · Allies get 2 Friction",
  anticomintern: "Axis flag on one neutral (an Allied flag comes off first)",
  fourpower: "War with the USSR can wait 2 more seasons · +1 oil, +1 materials for 2 seasons",
  afrika: "Axis attacks in North Africa +1", romania: "Romania joins the Axis", hungary: "Hungary joins the Axis",
  hendaye: "Spain leans Axis +1 (+2 once France has fallen)", blitz: "First battle of an offensive this season +1",
  hold: "Your most threatened region defends +1", holdany: "Your most threatened region defends +1",
  holdpoland: "Poland defends +1", holdgreece: "Greece defends +1", holdeast: "Soviet regions defend +1", holdmed: "Italy and Libya defend +1",
  holdwest: "France, Low Countries and W Germany defend +1", dynamo: "Evacuate up to 3 units to Britain",
  bob: "Western air +2 (+3 with Spitfire)", spitfire: "Battle of Britain: Western air +1 more",
  winterwar: "Attack Finland · Karelia goes to the USSR · 1 Friction", eastpoland: "USSR occupies Eastern Poland",
  baltic: "USSR annexes the Baltic States", genwinter: "Axis attacks in the East −1 more this winter",
  preempt: "USSR at war · Spain, Sweden, Turkey lean Axis +1", balkancrisis: "USSR at war · Turkey leans Axis +1",
  countenance: "Invade Iran · opens the Persian Corridor", bribe: "Spain leans Allied +1",
  lendlease: "US deliveries +1 materials", mechelen: "Fall Gelb loses its first-battle +1",
  elser: "Axis hand −1 next season", tizard: "Nuclear +1 if research has begun",
  bluediv: "Spain leans Axis +1", clodius: "Spain or Turkey leans Axis +1 · +1 materials",
  swe_end: "Sweden leans Allied +1", chrome_stop: "Turkey leans Allied +1", wolfram: "Spain leans Allied +1",
  turkey_war: "Turkey joins the Allies (no units)", q3: "Armour quality 3",
  atlwall: "N France and Low Countries defend +1 for the rest of the game", anton: "Occupy S France without a battle",
  speer: "+1 materials every season, for the rest of the game", reorg: "One more Scout this season", western: "Counts as the second front",
  unc_surr: "Axis gets 1 Friction", julyplot: "Axis gets 1 Friction", fric_axis: "Axis gets 1 Friction",
  tehran: "Overlord costs 1 oil less", deception: "Your next operation: first battle +1",
  partisans_e: "Axis loses 1 unit in the occupied East", partisans_y: "Axis loses 1 unit in Yugoslavia",
  recalled: "Upgrade 1 light to heavy · Remove 1 Friction from your deck for good", jets: "No Allied air die in the West this season",
  dispersed: "Each season, bombing makes the Axis discard 1 card fewer from its hand", holdwestern: "",
  plotexposed: "Remove 1 Friction from your deck for good · Allies discard 1 card", margarethe: "Blocks Romania's coup and Hungary's defection",
  anzio: "Land 1 light + 1 heavy in S Italy", oilcampaign: "Axis −1 oil every season, for the rest of the game",
  coup_ro: "Romania changes sides if Allied units are next to it", fin_out: "Finland leaves the war if Allied units are next to it · Its Axis units are removed and Finland is neutral again",
  hu_out: "Hungary loses 1 unit if Allied units are next to it", resistance: "N France loses its defence bonus this season",
  warsaw: "+1 Allied light in Poland if Allied units are next to it", congo: "Nuclear +1, or +1 materials and +1 cash",
};

export function summary(c, R = {}) {
  const out = [];
  const saidTwice = new Set();
  for (const e of c.eff) {
    const k = e[0];
    if (k === "ops") {
      const each = c.name === "Barbarossa" && R.barb_each;               // rules v45: +1 in every Barbarossa battle
      let s = `${e[1]} battle${e[1] === 1 ? "" : "s"}` + (e[2] ? (each ? `, each +${e[2]}` : e[1] === 1 ? ` +${e[2]}` : `, first +${e[2]}`) : "");
      const x = e[5] || {};
      if (x.air || x.jump) s += x.sea ? " by air and sea" : " by air"; else if (x.sea) s += " by sea";
      out.push(s + ": " + (e[3] ? area(e[3]) : "any front"));
    } else if (k === "place") {
      const u = [e[1] ? `${e[1]} light` : "", e[2] ? `${e[2]} heavy` : ""].filter(Boolean).join(" + ");
      out.push(`Place ${u}: ${e[3] === "industry" ? "an industry region" : e[3] === "front" ? "the front line" : area(e[3]).replace(/, ([^,]*)$/, " or $1")}`);
    } else if (k === "upg") out.push(`Upgrade ${e[1]} light to heavy` + (e[2] && e[2] > 1 ? ` · armour quality ${e[2]}` : ""));
    else if (k === "track") out.push(`${TRACK[e[1]] || e[1]} ${signed(e[2])}`);
    else if (k === "op") out.push(`US opinion ${signed(e[1])}`);
    else if (k === "res") out.push(resWords(e[1], "+"));
    else if (k === "enemy_res") out.push("Enemy " + resWords(e[1], "−"));
    else if (k === "vp") out.push(`${signed(e[1])} VP`);
    else if (k === "nuc") out.push(`Nuclear ${signed(e[1])}`);
    else if (k === "nuc_enemy") out.push(`Enemy nuclear ${signed(e[1])}`);
    else if (k === "special") {
      let s = SPECIAL[e[1]];
      if (e[1] === "danzig" && R.danzig_gift === 0) s = "Take Danzig without war";   // rules version 26: the Allies gain nothing
      // rules version 32: a support card whose effect happens twice (the same special listed twice in its effect list) says so once
      const twice = c.eff.filter((x) => x[0] === "special" && x[1] === e[1]).length === 2;
      if (twice) { if (saidTwice.has(e[1])) s = ""; else { saidTwice.add(e[1]); s = TWICE[e[1]] || s; } }
      if (e[1] === "transit") s = "Sweden leans Axis +1" + (R.transit_m ? " · +1 materials" : "");
      // (rules version 36: a one-region defence card is laid face down on a region its owner chooses)
      if ((e[1] === "hold" || e[1] === "holdany") && R.planted && R.plant_return && c.eff.length === 1) s = "One region you choose defends +1";
      // (rules version 35: Underground factories stacks on Dispersed production, which is played before it: 2 fewer in all)
      if (e[1] === "dispersed" && R.dispersed_stack && c.name === "Underground factories") s = "Each season, bombing makes the Axis discard 2 cards fewer from its hand";
      // (rules version 39: a deception card is laid face down and fools the Axis in the Allies' next operation that season)
      // (rules version 40: Soviet deliveries when the USSR takes eastern Poland under the pact)
      if (e[1] === "pact" && R.east_poland_gift) { const gf = R.east_poland_gift, parts = ["oil", "materials", "cash"].map((n, i) => (gf[i] ? `+${gf[i]} ${n}` : "")).filter(Boolean);
        if (s) out.push(s); s = `When the USSR occupies eastern Poland: ${parts.join(", ")}`; }
      if (e[1] === "deception" && R.deception_laid) s = "Your next operation this season: Axis defence cards and the **Atlantic Wall** don't count · First battle +1";
      if (e[1] === "look_res" && R.deception_laid && c.name === "Double Cross") s = "When it is turned up: look at the Axis Reserve card";
      if (s === undefined) s = "";
      if (s) out.push(s);
    }
  }
  // (rules version 38) the Polish guessing game
  if (R.polish_guess && POLISH_WAY[c.name]) return [`If Fall Weiss comes ${POLISH_WAY[c.name]}: Poland defends +1 and the Axis loses 1 more unit`];
  // (the face asks for the text of one effect at a time, so the line is tied to one effect to appear once)
  if (R.polish_guess && c.name === "Fall Weiss" && c.eff.some((e) => e[1] === "fallweiss")) out.push("Choose its way in: air, land or sea");
  // (rules version 37) the two intelligence missions also find the secret project they hit
  if (R.secret_projects && c.name === "Alsos" && c.eff.some((e) => e[0] === "nuc_enemy")) out.push("Finds the Axis bomb project");
  if (R.secret_projects && c.name === "Operation Most III") out.push("Finds the Axis rocket project");
  if (!c.eff.length) out.push("No effect in this version yet");
  // battles first, "counts as the second front" last: the order a player wants to read them in
  const rank = (s) => (/battle/.test(s) ? 0 : /second front/.test(s) ? 2 : 1);
  return out.map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
}

// (rules version 37) the spy cards' second halves
Object.assign(SPECIAL, { look_hand: "Look at the Axis hand", look_deck: "Look at the top 3 Allied cards", look_res: "Look at the enemy Reserve card",
  bombe: "Look at 2 cards of the Axis hand, or turn up 2 Axis face-down defence cards", venlo: "Allied Intelligence costs 2 cards this season and next · This season the Allies cannot look at Axis regions or projects" });
// (rules version 38) the three Polish cards and the way in each is ready for
const POLISH_WAY = { "Polish air defence": "by air", "Plan West": "overland", "Worek Plan": "from the sea" };
