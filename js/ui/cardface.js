// CARD FACES: draws a game card as a card, following the design project's card design pack (20 Dec 2026).
//
//   js/data/cards.json   the pack's data, one entry per card: name, side, era, power, type, symbols, cost, weeks,
//                        prerequisite, effect, lifespan, unlocks, photo (copied from the pack unchanged)
//   assets/cards/        the pack's photos, made smaller for the iPad
//
// The engine has its own card objects (name, side, era, symbols, cost ...). design(c) finds the pack's entry
// for an engine card, and cardFace(c) returns the HTML that draws it. A card is always drawn at 252 x 352
// (63 x 88 mm) and then scaled by the CSS variable --k, so a small card in the hand and the big card you get
// by tapping it are the same drawing. (VB: think of one picture box, shown at two zoom levels.)
import { A, COUNTRIES, SEASON_NAMES, REGIONS, NATION } from "../engine/map.js";
import { FRICTION, isDefenceCard, isDeceptionCard, projectOf, POLISH, WAY_IN } from "../engine/game.js";
import { FLAGS, REGION_FLAGS } from "./flags.js";
import { summary } from "./cardsummary.js";
import { PHOTOS } from "../site.js";   // (the public site shows no photographs until their licences are checked)

const DESIGN = new Map();      // "name|side|era" -> the pack's entry
const DESIGN_EXTRA = [];       // designs for cards not in the pack, added to DESIGN when the pack is loaded
const REGION_CARD = new Map(); // region id -> the pack's entry

// "Ploiești" and "Ploiesti" must match: drop the accents and the capitals before comparing names
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const SIDE_CODE = { Axis: "A", Allies: "L" };

// Read the pack's data once, when the page starts.
let RULES = {};               // the rules settings in force (the short effect line depends on a few of them)
// REGION CARDS SHOW THE MAP (Adam, 23 Dec 2026: "could the image on regional cards be an image of the country on the
// map outline and city marked?"). The picture on a region card is cut from the game's own map (assets/map.svg): the
// region in gold, its neighbours pale, the sea blue, and a red dot for the place the card is about.
//   MAPART = region id -> { d: its outline as drawn on the map, box: [left, top, right, bottom] }
//   CITY   = region id -> [name, across, down]: where the dot goes, as a share of the region's box (0 = left / top).
//            The map has no cities on it, so these were placed BY EYE from ordinary geography (London in the south-east
//            of Britain, Baku on the Caspian side of the Caucasus ...) and then nudged to sit inside the region's
//            outline. They are indications on a stylised map, not surveyed positions.
let MAPART = null;
const CITY = { W1: ["London", 0.76, 0.89], W2: ["Paris", 0.55, 0.45], W3: ["Rotterdam", 0.4, 0.4], W5: ["Narvik", 0.74, 0.06], W6: ["Kiruna", 0.55, 0.15], W7: ["Madrid", 0.5, 0.5],
  G1: ["Berlin", 0.72, 0.55], G2: ["Ruhr", 0.35, 0.35], G3: ["Munich", 0.4, 0.5], G5: ["Pilsen", 0.18, 0.4], E1: ["Warsaw", 0.6, 0.45], E6: ["Leningrad", 0.109, 0.547],
  E9: ["Moscow", 0.319, 0.576], E11: ["Donbas", 0.8, 0.5], E14: ["Baku", 0.8, 0.6], E16: ["Ploesti", 0.55, 0.7], M1: ["Milan", 0.3, 0.3], M9: ["Ankara", 0.4, 0.45],
  M11: ["Suez", 0.62, 0.14], M14: ["Kirkuk", 0.5, 0.28], M15: ["Abadan", 0.3, 0.72] };
// ZOOM = region id -> [centre across, centre down, width] in the map's own units: a closer view for the regions that are
// long bands on the board (Adam, 23 Dec 2026: "too long and weird ... I wish the images were more zoomed in so you
// couldn't see the really long region and border map cut off"). Leningrad and Moscow show only the western end of
// their band, where the city is: Leningrad at the head of the Gulf of Finland, Moscow east of Belarus.
const ZOOM = { E6: [3540, 690, 900], E9: [3900, 1060, 900] };
// (The Leningrad and Moscow dots above are shares of the regions' boxes as redrawn on 23 Dec 2026, tools/russia_shapes.py: they mark map
// points 3440,690 and 3880,1040. If those two shapes change again, work the shares out again.)
async function loadMapArt(url = "assets/map.svg") {
  try {
    const svg = await (await fetch(url)).text(), art = {};
    for (const m of svg.matchAll(/<path id="([WEGM]\d+)"[^>]*? d="([^"]+)"/g)) {
      const pts = [...m[2].matchAll(/(-?\d+\.?\d*),(-?\d+\.?\d*)/g)].map((p) => [Math.min(5440, Math.max(0, +p[1])), Math.min(3700, Math.max(0, +p[2]))]);
      if (pts.length) art[m[1]] = { d: m[2], box: [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))] };
    }
    MAPART = Object.keys(art).length ? art : null;
  } catch (e) { MAPART = null; }                          // no map to hand (a test without one): region cards keep their plain panel
}
// The picture for one region card: the view is the region with a margin, shaped like the photo panel.
function regionArt(id) {
  const r = MAPART && MAPART[id]; if (!r) return "";
  const [x0, y0, x1, y1] = r.box, w = x1 - x0, h = y1 - y0, asp = 1.9;
  let vw = w * 1.44, vh = h * 1.44; if (vw / vh < asp) vw = vh * asp; else vh = vw / asp;
  const z = ZOOM[id]; if (z) { vw = z[2]; vh = vw / asp; }
  const vx = (z ? z[0] : (x0 + x1) / 2) - vw / 2, vy = (z ? z[1] : (y0 + y1) / 2) - vh / 2, k = vw / 252;       // k = map units to one card pixel
  const near = Object.entries(MAPART).filter(([, q]) => !(q.box[2] < vx || q.box[0] > vx + vw || q.box[3] < vy || q.box[1] > vy + vh));
  const land = near.map(([i, q]) => `<path d="${q.d}" fill="${i === id ? "#e0a53a" : "#e9e2d0"}" stroke="#6b6558" stroke-width="${(1.2 * k).toFixed(1)}" stroke-linejoin="round"/>`).join("");
  const c = CITY[id]; let dot = "";
  if (c) { const px = x0 + c[1] * w, py = y0 + c[2] * h, left = (px - vx) / vw > 0.62;    // near the right edge the name goes to the left of the dot
    dot = `<circle cx="${px.toFixed(0)}" cy="${py.toFixed(0)}" r="${(4.2 * k).toFixed(1)}" fill="#c1121f" stroke="#fff" stroke-width="${(1.6 * k).toFixed(1)}"/>` +
      `<text x="${(px + (left ? -7 : 7) * k).toFixed(0)}" y="${(py + 4 * k).toFixed(0)}" text-anchor="${left ? "end" : "start"}" font-size="${(11 * k).toFixed(1)}" font-weight="800" fill="#1d1b16" stroke="#fff" stroke-width="${(2.6 * k).toFixed(1)}" paint-order="stroke" font-family="Helvetica, Arial, sans-serif">${esc(c[0])}</text>`; }
  return `<svg viewBox="${vx.toFixed(0)} ${vy.toFixed(0)} ${vw.toFixed(0)} ${vh.toFixed(0)}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="map: ${esc(c ? c[0] : id)}">${land}${dot}</svg>`;
}
export async function loadCards(rules, url = "js/data/cards.json") {
  RULES = rules || {};
  await loadMapArt();
  // the longer history notes behind the "i" button (js/data/history.json: card name -> a paragraph); none if the file is missing
  try { const h = await (await fetch("js/data/history.json")).json(); for (const [k, v] of Object.entries(h)) if (k[0] !== "_") HIST.set(k, typeof v === "string" ? { real: v } : v); } catch (e) { /* no notes */ }
  // PHOTO CREDITS (js/data/credits.json: picture file -> who to credit, the licence and its Wikimedia Commons page), 28 Dec 2026.
  // On the public site only pictures that have an entry here are shown (js/site.js: PHOTOS = "credited").
  try { const c = await (await fetch("js/data/credits.json")).json(); for (const [k, v] of Object.entries(c)) if (k[0] !== "_") CREDITS.set(k, v); } catch (e) { /* no credits file: no credits */ }
  const pack = await (await fetch(url)).json();
  pack.cards.push(...DESIGN_EXTRA);
  for (const d of pack.cards) {
    if (d.side === "Region") { REGION_CARD.set(d.region_id, d); continue; }
    const s = SIDE_CODE[d.side], n = plain(d.name);
    ALLN.add(n); if (!CARDNAMES.includes(d.name)) CARDNAMES.push(d.name);
    if (!DESIGN.has(`${n}|${s}|${d.era}`)) DESIGN.set(`${n}|${s}|${d.era}`, d);
    if (!DESIGN.has(`${n}|${s}`)) DESIGN.set(`${n}|${s}`, d);          // fallback: same name and side, any era
  }
}

// Cards the browser game added that are not in the design pack yet (Adam, 21 Dec 2026). No photos yet.
for (const d of [
  { name: "Bf 109E", side: "Axis", era: 1, power: "Germany", type: "Air", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 0, materials: 1, cash: 0 }, weeks: 1, lifespan: "lasting", prerequisite: "—", image: "images/card-bf-109e-axis.jpg",
    effect: "**Western air +1.** *The Messerschmitt Bf 109E, the Luftwaffe's front-line fighter of 1939–40.*" },
  { name: "Magnetic mines", side: "Axis", era: 1, power: "Germany", type: "Naval", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 0, materials: 1, cash: 0 }, weeks: 1, lifespan: "lasting", prerequisite: "At war with Britain and France", image: "images/card-magnetic-mines-axis.jpg",
    effect: "**Atlantic naval +1.** *Magnetic mines sown in British coastal waters, autumn 1939.*" },
  // Successor cards (Adam, 22 Dec 2026): each replaces a card whose event can no longer happen. First drafts, no photos yet.
  { name: "Anti-Comintern Pact renewed", side: "Axis", era: 1, power: "Germany", type: "Diplomacy", value: 3, symbols: { oil: 1, materials: 0, cash: 2 },
    cost: { oil: 0, materials: 0, cash: 1 }, weeks: 1, lifespan: "one-shot", prerequisite: "USSR at war; Spain, Sweden or Turkey not joined", image: "images/card-anti-comintern-pact-renewed-axis.jpg",
    effect: "**Put an Axis flag on one neutral** (an Allied flag comes off first). *Replaces Four-Power Pact. The pact was renewed in Berlin in November 1941.*" },
  { name: "Second Happy Time", side: "Axis", era: 1, power: "Germany", type: "Naval", value: 1, symbols: { oil: 0, materials: 0, cash: 1 },
    cost: { oil: 1, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "US at war", image: "images/card-second-happy-time-axis.jpg",
    effect: "**Atlantic naval +1. Allies lose 1 cash.** *Replaces America First. U-boats off the American coast, early 1942.*" },
  { name: "Exploiting the East", side: "Axis", era: 1, power: "Germany", type: "Production", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 0, materials: 0, cash: 1 }, weeks: 1, lifespan: "lasting", prerequisite: "Axis holds a Soviet region", image: "images/card-exploiting-the-east-axis.jpg",
    effect: "**Gain 2 materials.** *Replaces German-Soviet Trade Agreement: what trade once supplied is now taken.*" },
  { name: "Ploesti under occupation", side: "Axis", era: 1, power: "Germany", type: "Production", value: 2, symbols: { oil: 1, materials: 0, cash: 1 },
    cost: { oil: 0, materials: 0, cash: 1 }, weeks: 1, lifespan: "lasting", prerequisite: "Axis holds Romania", image: "images/card-ploesti-under-occupation-axis.jpg",
    effect: "**Gain 2 oil.** *Replaces Romania joins: Romania's oilfields taken by force.*" },
  { name: "Free French", side: "Allies", era: 1, power: "France", type: "Production", value: 3, symbols: { oil: 2, materials: 0, cash: 1 },
    cost: { oil: 0, materials: 1, cash: 0 }, weeks: 1, lifespan: "lasting", prerequisite: "At war with Germany", image: "images/card-free-french-allies.jpg",
    effect: "**Place 2 light units** in Egypt, the Middle East, French North Africa or Iraq (Allied-held). *Replaces Dynamo. France has fallen; some fight on.*" },
  { name: "Stavka reserve", side: "Allies", era: 1, power: "USSR", type: "Production", value: 4, symbols: { oil: 2, materials: 2, cash: 0 },
    cost: { oil: 0, materials: 1, cash: 0 }, weeks: 1, lifespan: "lasting", prerequisite: "USSR at war", image: "images/card-stavka-reserve-allies.jpg",
    effect: "**Place 1 light and 1 heavy unit** in Moscow or the regions behind it. *Replaces Soviet pre-emptive strike.*" },
  { name: "Anglo-Soviet Agreement", side: "Allies", era: 1, power: "UK", type: "Diplomacy", value: 3, symbols: { oil: 1, materials: 0, cash: 2 },
    cost: { oil: 0, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "USSR at war", image: "images/card-anglo-soviet-agreement-allies.jpg",
    effect: "**Gain 1 cash. US opinion +1.** *Replaces Balkan crisis. Signed in Moscow, July 1941.*" },
  { name: "Battle of the Beams", side: "Allies", era: 1, power: "UK", type: "Intelligence", value: 1, symbols: { oil: 0, materials: 0, cash: 1 },
    cost: { oil: 0, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "At war with Germany", image: "images/card-battle-of-the-beams-allies.jpg",
    effect: "**Western air +1.** *Replaces Captured plans. British scientists jam the Luftwaffe's navigation beams, 1940–41.*" },
  { name: "Home Guard", side: "Allies", era: 1, power: "UK", type: "Production", value: 3, symbols: { oil: 1, materials: 1, cash: 1 },
    cost: { oil: 0, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "At war with Germany", image: "images/card-home-guard-allies.jpg",
    effect: "**Place 2 light units in Britain.** *Replaces BEF arrives in France. Raised in May 1940.*" },
  // PLAN WEST (27 Dec 2026; js/engine/poland.js; in the game from rules version 38): the land card of the Polish guessing game.
  { name: "Plan West", side: "Allies", era: 1, power: "UK", type: "Command", value: 1, symbols: { oil: 0, materials: 1, cash: 0 },
    cost: { oil: 0, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: null, image: "images/card-plan-west-allies.jpg", entry: "Set-up (Polish defence)",
    effect: "**Laid face down at set-up**: one of three Polish cards, the other two are put aside." },
  // THE SIX DESERT WAR CARDS (25 Dec 2026; js/engine/desert.js; in the game from rules version 19). Numbers 112, 136, 217 and
  // 218 are the next free ones in the pack's own blocks (Axis Era 1, Axis Era 2, Allied Era 1).
  { name: "Taranto raid", side: "Allies", era: 1, power: "UK", type: "Naval", value: 2, symbols: { oil: 1, materials: 0, cash: 1 },
    cost: { oil: 1, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "Italy at war", image: "images/card-taranto-raid-allies.jpg", entry: "Unlock (Regia Marina)", unlock_number: 218,
    effect: "**Mediterranean naval +1.** *Swordfish torpedo bombers attack the Italian battle fleet in harbour.*" },
  { name: "Regia Marina", side: "Axis", era: 1, power: "Italy", type: "Naval", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 0, materials: 1, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "Italy at war", image: "images/card-regia-marina-axis.jpg", entry: "Market", unlocks_opponent: "Taranto raid",
    effect: "**Mediterranean naval +1.** *The Italian battle fleet puts to sea.*" },
  { name: "Fliegerkorps X", side: "Axis", era: 1, power: "Germany", type: "Air", value: 2, symbols: { oil: 1, materials: 0, cash: 1 },
    cost: { oil: 1, materials: 0, cash: 0 }, weeks: 1, lifespan: "one-shot", prerequisite: "Italy at war", image: "images/card-fliegerkorps-x-axis.jpg", entry: "Market",
    effect: "**Mediterranean naval +1.** *German dive-bombers in Sicily close the narrows to British convoys.*" },
  { name: "Sonnenblume", side: "Axis", era: 1, power: "Germany", type: "Operation", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 2, materials: 0, cash: 0 }, weeks: 2, lifespan: "one-shot", prerequisite: "Italy at war; Afrika Korps played", image: "images/card-sonnenblume-axis.jpg", entry: "Unlock (Afrika Korps)", unlock_number: 112, unlocks_own: "Gazala (Era 2)",
    effect: "**Up to 2 battles in Libya or Egypt.** *Rommel attacks at once, against orders.*" },
  { name: "Operation Crusader", side: "Allies", era: 1, power: "UK", type: "Operation", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 2, materials: 1, cash: 0 }, weeks: 2, lifespan: "one-shot", prerequisite: "Italy at war", image: "images/card-operation-crusader-allies.jpg", entry: "Unlock (Afrika Korps)", unlock_number: 217,
    effect: "**Up to 2 battles in Libya or Egypt.** *The Eighth Army fights its way through to Tobruk.*" },
  { name: "Gazala", side: "Axis", era: 2, power: "Germany", type: "Operation", value: 2, symbols: { oil: 1, materials: 1, cash: 0 },
    cost: { oil: 2, materials: 1, cash: 0 }, weeks: 2, lifespan: "one-shot", prerequisite: "Italy at war; Afrika Korps played; Axis units in Libya or Egypt", image: "images/card-gazala-axis.jpg", entry: "Unlock (Sonnenblume)", unlock_number: 136,
    effect: "**Up to 2 battles in Libya or Egypt, the first at +1.** *Round the desert flank, and Tobruk falls.*" },
]) DESIGN_EXTRA.push(d);

// WHERE AN UNLOCKED CARD GOES, as a small picture (Adam, 23 Dec 2026: "how, iconography wise, are we going to
// distinguish ones like Shingle so it doesn't go there"). From the game's rules, not the printed words:
//   deck   = on top of your draw deck (the usual case: engine unlock(), R.unlock_top)
//   row    = face up into your operations row (R.row_unlocks: Shingle (Anzio), Buffalo / Diadem; the Manhattan Project)
//   market = not an unlock card at all: a market card that this card makes playable
// rules version 33: unlock cards go straight into the hand, so their little symbol is a hand of cards, not the deck
const unlockDest = () => (RULES.unlock_hand ? DEST.hand : DEST.deck);
const DEST = {
  hand: '<svg class="gd" viewBox="0 0 16 16" role="img" aria-label="goes straight into your hand"><rect x="2.200" y="5.600" width="5.600" height="8.400" rx="1" transform="rotate(-14 5 9.800)" fill="none" stroke="currentColor" stroke-width="1.400"/><rect x="8.200" y="5.600" width="5.600" height="8.400" rx="1" transform="rotate(14 11 9.800)" fill="none" stroke="currentColor" stroke-width="1.400"/><path d="M8 .900v3.800M6.200 3 8 4.800 9.800 3" fill="none" stroke="currentColor" stroke-width="1.300" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  deck: '<svg class="gd" viewBox="0 0 16 16" role="img" aria-label="goes on top of your deck"><rect x="2.5" y="8.400" width="11" height="6" rx="1.200" fill="none" stroke="currentColor" stroke-width="1.500"/><path d="M4.300 8.400V7h7.400v1.400" fill="none" stroke="currentColor" stroke-width="1.300"/><path d="M8 5.500V.900M5.900 2.900L8 .800l2.100 2.100" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // the war plan row: a map with an attack arrow (Adam, 24 Dec 2026: "I like symbol 2")
  row: '<svg class="gd" viewBox="0 0 24 24" role="img" aria-label="a war plan row card: it lies face up in the war plan row"><path d="M2.500 6l6-2.200 7 2.200 6-2.200v14.400l-6 2.200-7-2.200-6 2.200z" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linejoin="round"/><path d="M6.500 15.500c2.500-5 6-6.300 9.500-5.300" fill="none" stroke="currentColor" stroke-width="2.300" stroke-linecap="round"/><path d="M13.700 7.300l3.600 3.100-4.400 1.800" fill="none" stroke="currentColor" stroke-width="2.300" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // a price tag (Adam, 24 Dec 2026: the market stall read as a house)
  market: '<svg class="gd" viewBox="0 0 16 16" role="img" aria-label="a market card: buy it in the market"><path d="M1.700 1.700h6.100l6.700 6.700-5.900 5.900L1.700 7.600z" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linejoin="round"/><circle cx="5" cy="5" r="1.200" fill="currentColor"/></svg>',
};
const rowUnlock = (name) => { const n = plain(name.replace(/\s*\(.*\)\s*$/, "")); return (RULES.row_unlocks || []).some((x) => plain(x.replace(/\s*\(.*\)\s*$/, "")) === n) || (!!RULES.manh_row && n === "manhattan project"); };
// The pack's number of an unlock card, by its name (0 if it has none). MARKET_CARD = the names of the market cards.
let UNLOCK_NO = null; const MARKET_CARD = new Set();
// SHORT TITLES (Adam, 24 Dec 2026, cards 131 to 201: "the title is too long, could we safely lose the and xxx text?",
// "make 136 mountain resistance and fit on 1 line"). Only what the card FACE shows changes: the game, the log and the
// card pack keep the full name, so nothing in play depends on it. Any other title too long for one line is set a
// little smaller by fitCardText. The design project is the master copy of the names: tell it if these should stick.
const TITLE = { "Escort carriers & Hedgehog": "Escort carriers", "Centimetric radar & Huff-Duff": "Centimetric radar", "French Resistance & Jedburghs": "French Resistance",
  "Resistance in the mountains": "Mountain resistance", "Greek fleet to Alexandria": "Greek fleet escapes", "Belgian Congo uranium": "Congo uranium", "Norwegian merchant fleet": "Norwegian shipping",
  "Greek counter-offensive": "Greek counter-attack", "Soviet counter-offensive": "Soviet counter-attack",
  // these six would only fit one line at 70% size, so they are shortened too (Claude's wording, for Adam to approve)
  "German-Soviet Trade Agreement": "German-Soviet trade", "Speer: self-responsibility of industry": "Speer reforms", "Soviet occupation of eastern Poland": "Soviets enter Poland",
  "Captured plans (Mechelen incident)": "Mechelen incident", "Reorganisation of High Command": "New High Command", "Unrestricted submarine warfare": "Unrestricted U-boat war" };
const title = (n) => TITLE[n] || n;
const titles = (t) => Object.keys(TITLE).reduce((x, k) => x.split(k).join(TITLE[k]), t);        // the same, inside a longer text (an unlocks list)
// THE WAR PLAN ROW IN WORDS (Adam, 24 Dec 2026, card 195: "I don't think we need to say allied operations row now we
// have the symbol in the top left. Could you fix this and other cards like that"). The type line loses "operations
// row", and a printed sentence or clause about the row is dropped ("Waits face up in the operations row until it can
// be played; savings allowed." keeps "Savings allowed."). The row holds 15 cards in all: six Axis cards from the
// start (c.where "row"), six big operations that come into it when their era starts (RULES.allied_row: Fall Blau I,
// Zitadelle, Wacht am Rhein, Husky, Overlord, Bagration) and three Allied cards unlocked into it (rowUnlock).
const noRowType = (t) => String(t).replace(/[;,]?\s*(?:Allied |Axis )?operations row/i, "").replace(/\(\s*[;,]?\s*\)/, "").replace(/\(\s*[;,]\s*/, "(").trim();
const noRowText = (t) => String(t || "").split(/(?<=[.!?])\s+/).map((sen) => {
  if (!/operations row/i.test(sen)) return sen;
  const keep = sen.replace(/[.!?]$/, "").split(/\s*;\s*/).filter((cl) => !/operations row/i.test(cl)).join("; ");
  return keep ? keep[0].toUpperCase() + keep.slice(1) + "." : ""; }).filter(Boolean).join(" ");
// REWORD[name] = [[the pack's words, the words shown]]: a printed point said more exactly (Adam, 24 Dec 2026, card 6: "state if
// German soviet Pact in play (bold that card name), USSR occupies eastern Poland (and state with what soviet units and where
// from"). What the game does: Eastern Poland becomes Soviet and 1 new light unit arrives there; units already there stay; nothing
// happens if Axis units are in it.
// (24 Dec, cards 9 and 10: "the first italicised line duplicates the first summary line" = that sentence is taken out.)
const REWORD = {
  "Danzig ultimatum": [["Danzig passes to the Axis without war; the guarantee is not triggered. ", ""], ["Danzig and Westerplatte", "**Danzig and Westerplatte**"]],
  // Card 11 (Adam, 24 Dec, for the third time): "contested or better doesn't mean anything to the player as the tracks don't state
  // that". The clause is on no other card, no track uses the word, and the game does not apply it: it is left off the face.
  "Weserübung": [["; landing in Norway allowed with Channel/North Sea naval at Contested or better", ""]],
  "German-Soviet Pact": [["While the pact holds, the Axis gains +1 oil each season (Soviet deliveries). ", ""],
    ["When Poland is invaded, the USSR occupies eastern Poland", "When Poland is invaded, the USSR occupies eastern Poland: add {u:S}1 to that region (unless Axis units are already present)"]],
  // 24 Dec 2026, cards 15 to 25. Taken out: a printed sentence that repeats a top line (cards 15, 17, 19, 23, 24, 25); terrain facts
  // that belong to the map, not the card ("mountains, frontage 2", card 15); and the standard rule that a country's garrison
  // becomes the units of the side it joins (Adam, card 21: "do we need to keep stating ... if that is the rule rather than an
  // exception"), on cards 6, 21, 24, 25. Card 20's dice rule is a rule, not a note: bold and upright. Card 19's Soviet unit is shown
  // as a LIGHT unit: the pack does not say which, and the game does not apply that clause yet.
  // card 16 (Adam, 24 Dec: "2" = only the extra unit lost): the oil penalty on later airborne cards is not a rule any more
  "Mercury": [["Heavy losses: the Axis loses 1 extra unit, and all later Axis airborne cards cost +1 oil", "Heavy losses: the Axis loses 1 extra unit (from Crete, or from Greece)"]],
  "Marita": [["Invade Yugoslavia and/or Greece: up to 2 battles (mountains, frontage 2). ", ""]],
  "Barbarossa": [["Up to 4 battles across the three Eastern tracks, each +1 (surprise). ", ""], ["2 Unprepared Friction into the Allied deck. ", ""]],
  "Four-Power Pact": [["Drang nach Osten deadline moves back up to 2 seasons. ", ""], ["Axis +1 oil and +1 materials each delayed season; the Allies place +1 Soviet unit each delayed season", "The Allies add {u:S}1 at the start of each of the next 2 seasons (while the USSR is neutral)"]],   // card 19 (Adam, 24 Dec: "clarify when extra unit is added")
  "Italian invasion of Egypt": [["Italian heavy units roll Light dice", "**Italian heavy units roll Light dice**"]],
  "Greco-Italian War": [[" (garrison placed as Allied cubes)", ""]],
  "Romania joins": [["Romania joins the Axis: place Romania's garrison as Axis cubes; ", ""], ["Ploesti region card", "**Ploesti region** card"]],
  "Hungary joins": [["Hungary joins the Axis: place Hungary's garrison as Axis cubes; ", ""]],
  "German-Soviet Trade Agreement": [["While the USSR is not at war: Axis +1 materials each season (in addition to the Pact's oil).", ""]],
  "Fall Weiss": [["Poland's printed garrison is placed as Allied cubes. ", ""], ["If the German-Soviet Pact was played, the USSR occupies eastern Poland", "If **German-Soviet Pact** is in play, the USSR occupies eastern Poland: add {u:S}1 to that region (unless Axis units are already present)"]],
  // card 8 (Adam, 24 Dec: "bold Ploesti region as name of a card")
  // rules version 11: what "damaged" means, and what a failed attack costs
  "Romanian oil grab": [["Ploesti region card comes to the Axis damaged", "**Ploesti region** card comes to the Axis damaged: it pays 1 oil less. If the battle fails, Romania will not join the Axis: **Romania joins** can no longer be played"]] };
// {u:S} in a reworded line = the light unit's symbol in that side's colour (S Soviet, A Axis, L Allied; {u:Sh} = heavy):
// Adam, 24 Dec 2026: "add 1 soviet light unit (use symbol not text)".
const unitTokens = (h) => h.replace(/\{u:([ALS])(h?)\}(\d+)?/g, (m, sd, hv, n) => many(UNIT(sd, !!hv), +n || 1));   // "{u:S}1" = the symbol with its number
// A CARD NAMED IN ANOTHER CARD'S TEXT IS BOLD (Adam, 24 Dec 2026, cards 6 and 9: "bold that card name", "bold card name ... Fall
// Weiss"). Whole names only, as printed, longest first; never the card's own name; never a name already in bold.
let NAMES_RE = null;
const boldNames = (t, own) => {
  if (!NAMES_RE && CARDNAMES.length) NAMES_RE = new RegExp(`(?<![\\w*])(${[...new Set([...CARDNAMES, ...CARDNAMES.map((n) => n.replace(/\s*\(.*\)\s*$/, "")).filter((n) => /\s/.test(n))])].filter((n) => n.length >= 3)   /* also a name without its bracket, if two words or more: "Captured plans" */.sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w*])`, "g");
  if (!NAMES_RE) return t;
  const keep = []; t = t.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, (m, a, b) => { keep.push(b); return `${a}\u0001${keep.length - 1}\u0001`; });   // a *flavour* run is left alone
  return t.replace(NAMES_RE, (m) => (m === own ? m : `**${m}**`)).replace(/\u0001(\d+)\u0001/g, (m, i) => `*${keep[+i]}*`);
};
// "(no Build action needed)" is left off everywhere (Adam, 24 Dec, card 2: "we don't state that elsewhere").
const reword = (d) => boldNames((REWORD[d.name] || []).reduce((t, [from, to]) => t.replace(from, to), d.effect || "").replace(/\s*\(no Build action needed\)/gi, "")
  // "cubes" are the board game's wooden pieces; on screen they are units (Adam, 24 Dec, card 6: "What cubes?"), and "printed" is dropped
  .replace(/\bcubes\b/g, "units").replace(/\bprinted garrison\b/g, "garrison")
  .replace(/^Armour quality 1\.\s*/, ""), d.name);   // both sides start at armour quality 1: the sentence says nothing (card 3)
const JOIN = { "StuG assault guns": { add: "with +1 defence this season", drop: "^Place 1 heavy unit\\b|\\bdefends \\+1 this season" },
 };
// THE DUPLICATION REVIEW OF ALL CARDS (Adam, 24 Dec 2026: "review all cards and look for duplication rather than helpful
// elaborating comments. Look at changes I keep making and use that as a guide across all the cards"). The rules he has applied
// card by card, now applied to every card's italic points:
//   - a point that says again what a top line says is taken out; if it also adds something, only the addition is kept;
//   - a standard rule is not restated (a garrison becomes the units of the side its country joins; a lean stops at Leaning
//     unless the card says otherwise; an upgrade needs supply; a placed unit goes where the top line says);
//   - what does NOT happen is not stated; a flavour heading with nothing after it goes.
// PT_ALL applies to every card, PT_CARD to the card named. Each entry: [the start of the point, what to show instead]; "" = take
// the point out. The test ignores bold marks and the final full stop.
const PT_ALL = [
  [/^Place \d+ .*\bunits?\b/i, ""], [/^Upgrade \d (Soviet )?light units? to heavy in one supplied region$/i, "Both in one supplied region"],
  [/^Upgrade \d (Soviet )?light units? to heavy\b/i, ""], [/\(stops at Leaning\)$/i, ""], [/^(Axis|Allied) nuclear track \+1\b(?!.*\bif\b)/i, ""], [/^Unlocks /i, ""], [/^Axis \+\d.*\bthis season\b/i, ""],
];
const PT_CARD = {
  // (Adam, 25 Dec 2026: "hold the line option 2") the game picks the region, so the printed "Choose a region you control" goes
  "Hold the Line": [[/^Choose a region you control/i, ""]],
  // (rules version 21) the top line already says "Greece defends +1"
  "Army of Epirus": [[/^Greece defends \+1/i, ""]],
  "Local Offensive": [[/^One attack from a region you control/i, ""]],
  "Afrika Korps": [[/^Stays face up/i, ""]],     // the ongoing tab says it (24 Dec 2026)
  "America First": [[/^US opinion 1 step away from war/i, "Never past the start"]],
  "Blitzkrieg": [[/^This season: the first offensive/i, "After a win by 2+ you may move in & attack once more (exploitation)"]],
  "The Blitz": [[/^Bomb London/i, ""]],
  "Ploiesti oil": [[/^Axis \+/i, ""]], "Hungarian bauxite": [[/^Axis \+/i, ""]], "Black Sea ports": [[/^Axis \+/i, ""]],
  "Exploiting the East": [[/^Gain /i, "Replaces German-Soviet Trade Agreement: what trade once supplied is now taken"]],
  // card 99 (Adam, 24 Dec 2026: "what is a convoy losses friction, is that a special card?"): the printed game has named Friction
  // cards (Convoy Losses is one); this game has one plain kind, so the sentence does nothing here and is left off the face.
  "Convoy escorts": [[/\s*Remove 1 Convoy Losses Friction from your hand from the game\.?/i, "Remove 1 Friction from your hand for good"]],     // applied from rules version 17 (this game has one kind of Friction)
  // card 104 (Adam: "what does seeds and forced mean here?"): said in plain words, as the game does it (seed("Bombs on London", A, 2)).
  "Battle of Britain": [[/Seeds Bombs on London \(Forced\) into the Axis deck/i, "**Bombs on London** follows by itself within 2 seasons"]],
  "Ploesti under occupation": [[/^Gain /i, "Replaces Romania joins: Romania's oilfields taken by force"]],
  "Herkules": [[/^Invade Malta/i, "Launched from Sicily or Southern Italy (up to 2 sea links away)"], [/^Capturing Malta moves Mediterranean naval/i, "Capturing Malta: Mediterranean naval +1"]],
  "Achse": [[/^Italy's armistice/i, "Rome stays under Axis control"]],
  "Atlantic Wall": [[/^Northern France & the Low Countries defend/i, "Against landings"]],
  "Kammhuber Line": [[/^Bombing track 1 step back/i, ""]],
  "Captured French plans": [[/^Captured staff papers/i, "Look at the Allied Strategic Reserve card"]],
  "Case Anton": [[/^The Axis occupies Southern France/i, "The Vichy garrison is disbanded"], [/^no neutrality violation/i, ""], [/^The French fleet scuttles/i, ""]],
  "Anti-communist volunteers": [[/^Place 2/i, ""]],
  "Speer: self-responsibility of industry": [[/^Armaments ministry/i, ""]],     // "for the rest of the game" is what the ongoing tab means
  "Reorganisation of High Command": [[/^Staff planning/i, ""], [/^you may use a 2nd/i, ""]],   // (Adam, 25 Dec 2026: "1") the game gives no 2nd Reserve slot, so the line is off the card
  "Activation of OB Süd": [[/^Kesselring/i, ""]], "Activation of OB West": [[/^Rundstedt/i, ""]],
  "B-Dienst": [[/^Codebreaking/i, "Look at the top 3 Allied cards"]],
  "Type XXI": [[/^Elektroboot/i, ""]], "Me 262": [[/^Jets/i, ""]],
  "Underground factories": [[/^Dispersed armaments/i, ""]], "Dispersed production": [[/^Answer to bombing/i, ""]],
  "Fortress order": [[/^'Fester Platz'/i, "It can't be captured by a single battle this season"]],
  "Gothic Line": [[/^Axis regions in Italy defend/i, ""]],
  "Plot exposed": [[/^Gestapo crackdown/i, ""]],
  "Margarethe / Panzerfaust": [[/^Keep Hungary in the war/i, ""]],
  "Hedgehog defence": [[/^The most threatened Axis region/i, ""]],
  "Peking Plan": [[/^Polish destroyers/i, ""]],
  "Dynamo": [[/^Evacuate up to 3 Allied units/i, "From Northern France or the Low Countries; ignores the naval track"]],
  "Berlin raid": [[/^Strategic bombing damage/i, ""]],
  "Greek counter-offensive": [[/^Greek units attack into Albania/i, ""]],
  // card 108 (Adam, 24 Dec 2026: "do we need to add to card what unit goes to Karelia"): the attackers hold it if they win; if
  // the attack fails Karelia is ceded anyway and 1 Soviet light unit is placed there (engine: special "winterwar").
  "Winter War": [[/^Afterwards \(Treaty of Moscow\)/i, "If the attack fails, Karelia is ceded anyway: add {u:S}1 there"], [/^1 Purge Aftermath Friction/i, ""]],
  // card 109 (Adam, 24 Dec 2026: "is this an invasion ... or conversion of polish units or just adding ussr units, if so how many
  // and what types?"): no battle and no conversion: the region becomes Soviet and 1 light unit is added; said as on card 6.
  // card 110 (Adam: "is it the garrison value goes from neutral to ussr?"): yes in effect: the Baltic garrison of 1 is replaced by 1 Soviet light unit
  "Baltic pressure": [[/^The USSR annexes the Baltic states region/i, "Its garrison becomes Soviet: {u:S}1"]],
  "Soviet occupation of eastern Poland": [[/^The USSR takes the eastern Poland region[^.;]*/i, "Add {u:S}1 to that region (unless Axis units are already present)"]],
  "General Winter": [[/^This winter: Axis attacks/i, "Each Axis battle there adds 1 Friction card to the Axis deck"]],
  "Soviet pre-emptive strike": [[/^USSR at war & takes the initiative/i, "No Friction cards for the Allies (unlike Barbarossa)"]],
  "Balkan crisis": [[/^USSR at war, starting in the south/i, "The southern Eastern track opens first"]],
  "Operation Countenance": [[/^Anglo-Soviet invasion of Iran/i, ""], [/^Neutrality violation \(no effect/i, ""]],
  "BEF arrives in France": [[/^Place 2 British/i, ""]],
  "Bribing Spanish generals": [[/^Spain moves 1/i, ""]],
  "Lend-Lease": [[/^\/ season the US sends/i, "Each season the US sends tokens to the Allied mat according to the opinion track"]],
  "Spitfire": [[/^While Spitfire is in your deck/i, ""]],
  "Belgian Congo uranium": [[/^Allied nuclear track \+1 if the chain/i, ""], [/^otherwise Allies/i, ""]],
  "Resistance in the mountains": [[/^Add 1 Friction card/i, ""]],
  "Anglo-Soviet Agreement": [[/^US opinion \+1/i, ""]], "Battle of the Beams": [[/^Western air \+1/i, ""]], "Second Happy Time": [[/^Allies −/i, ""]],
  "Defence in depth": [[/^Kursk salient/i, ""]],
  "Torch": [[/^Landings in Vichy French North Africa/i, "Needs naval level 1+"]], "Husky": [[/^Invade Sicily/i, "Needs naval level 1+"]],
  "Liberty ships": [[/^Atlantic naval 1/i, ""]], "8th US Air Force": [[/^Western air 1 step/i, ""]], "Pointblank": [[/^Combined bomber offensive/i, ""]],
  "Hydra (Peenemünde)": [[/^Raid on Peenemünde/i, ""]],
  "Unconditional surrender": [[/^Casablanca/i, ""], [/^The Axis adds 1 Friction/i, ""]],
  "Tehran Conference": [[/^Second front agreed/i, ""], [/^you may use a 2nd/i, ""]],   // (Adam, 25 Dec 2026: "1") the game gives no 2nd Reserve slot, so the line is off the card
  "Ultra": [[/^Atlantic naval 1/i, "Look at the Axis hand"]],
  "Heavy water sabotage": [[/^Gunnerside/i, ""]],
  "No Step Back": [[/^Order 227/i, ""]], "Recalled to active duty": [[/^Veteran commanders/i, ""]],
  "Shingle (Anzio)": [[/^Landing behind the Gustav Line/i, ""], [/^the region becomes disputed/i, "The region becomes disputed (the beachhead)"]],
  "Overlord": [[/^D-Day/i, ""]],
  "Dragoon": [[/^Landings in Southern France/i, "Vichy garrison as for Torch"]],
  "Market Garden": [[/^Airborne drop on the Rhine bridges/i, ""]],
  "A-34 Comet": [[/^Place 1 heavy/i, ""]],
  "P-51 Mustang": [[/^Long-range escorts/i, ""]], "Transportation Plan": [[/^Railways bombed/i, ""]], "Oil campaign": [[/^Synthetic fuel plants bombed/i, ""]],
  "Crossbow": [[/^V-weapon sites bombed/i, ""]], "Operation Most III": [[/^V-2 parts captured/i, ""]],
  "Alsos": [[/^Axis nuclear track 1 step back/i, ""]],
  "Royal coup in Romania": [[/^If Allied units are next to Romania/i, "Not while Margarethe / Panzerfaust is in effect"]],
  "Hungary defects": [[/^If Allied units are next to Hungary/i, "Not while Margarethe / Panzerfaust is in effect"]],
  "July plot": [[/^The bomb plot/i, ""]],
  "Venlo incident": [[/^For 2 seasons/i, ""]],
  // (rules version 39: the top line now says what a deception card does)
  "Mincemeat": [[/^Deception: the Axis can't use/i, ""]], "Fortitude": [[/^Deception: the Axis can't use/i, ""]], "Double Cross": [[/^Turned agents/i, ""]],                         // (rules version 37: the top line now says it all)
  "Warsaw Uprising": [[/^If Allied units are next to Poland/i, ""]],   // (it only repeated the top line, and its "1" is wrong once the card is doubled)
  "French Resistance & Jedburghs": [[/^Northern France gets no defensive bonus/i, ""]],
};
const fixPoint = (s, name) => { const t = s.replace(/\*/g, "").replace(/[.;]\s*$/, "").trim(); for (const [re, to] of [...(PT_CARD[name] || []), ...PT_ALL]) if (re.test(t)) return to; return s; };
// AFTER A COLON (Adam, 24 Dec 2026: "don't split an instruction on a card between lines, if there is room on the line below move
// text after a colon down to next line rather than having an instruction and a half on one line"): what follows the first
// ": " of a line is one block. If it does not fit beside the words before the colon it goes down to the next line whole,
// and only wraps there if it is longer than a line. (Not done when the colon sits inside bold or coloured words.)
const afterColon = (h) => {
  let depth = 0;
  for (let i = 0; i < h.length - 1; i++) {
    const ch = h[i];
    if (ch === "<") depth++; else if (ch === ">") depth--;
    else if (depth === 0 && ch === ":" && h[i + 1] === " ") {
      const a = h.slice(0, i + 1), b = h.slice(i + 2);
      const open = (a.match(/<[a-z]/gi) || []).length - (a.match(/<[a-z][^>]*\/>/gi) || []).length, close = (a.match(/<\//g) || []).length;
      if (open !== close || !b.trim()) return h;
      // a short lead-in ("2 battles, first +1:") is itself kept on one line; a long one may wrap
      const lead = a.replace(/<[^>]*>/g, "").length <= 26 ? `<span class="gc-lead">${a}</span>` : a;
      return `${lead} <span class="gc-after">${b}</span>`;
    }
  }
  return h;
};
const CARDNAMES = [];            // every card's name as printed, for boldNames()
const ALLN = new Set();          // every card name in the pack (plain letters), to tell a card from a name that is none
// A NUMBER ON EVERY CARD (Adam chose the plan on 23 Dec 2026, "by pile"; 24 Dec: "is it worth adding card numbers to the rest of
// cards now ... and updating card unlocks with that number"). The 60 unlock cards keep the pack's numbers (101 to 320). The rest
// are numbered here, in the order the game holds them:
//   001-049 Axis set-up cards (starting deck, row, hand)   051-099 Allied set-up cards
//   401-449 Axis Era I market    451-499 Allied Era I market       501-549 / 551-599 Era II       601-649 / 651-699 Era III
//   701-799 region cards         801-849 Axis successor cards     851-899 Allied successor cards
// (For VB programmers: a Dictionary filled once from the game's own list of cards, key = name and side.)
let PILE_NO = null;
function pileNumbers() {
  const all = LIVE && LIVE.allCards;
  if (!all) return null;
  if (PILE_NO && PILE_NO.src === all) return PILE_NO;
  const map = new Map(), n = {}, next = (k) => (n[k] = (n[k] || 0) + 1);
  // LETTERS IN FRONT (Adam, 25 Dec 2026: "1", and "different letters for market cards vs ones that go straight on top of your
  // deck, and ones that go straight to the operations / war row"). The design project keeps the plain numbers: 101 to 320 are its
  // unlock cards, and it reserves 401 up for forced cards, Leaders and expansions. So every number the BROWSER game invents now
  // starts with a letter that says where the card begins the game, and can never clash with a design number:
  //   D  your starting Deck (and the one card that starts in hand)      D01...  Allies D51...
  //   W  the War plan row at set-up                                    W01...  Allies W51...
  //   M  the Market, then the era: M1, M2, M3                          M101... Allies M151...; M201...; M301...
  //   R  Region cards                                                  R01...
  //   S  Successor cards (they replace another card)                   S01...  Allies S51...
  // Unlock cards keep the pack's own number, followed by the little deck or row symbol that says where they go.
  const two = (x) => String(x).padStart(2, "0");
  for (const c of all) {
    if (!c || !c.name || map.has(c.name + "|" + c.side)) continue;
    let no = ""; const al = c.side === "A" ? 0 : 50;
    if (c.kind === "region") no = "R" + two(next("r"));
    else if (c.where === "dropped") continue;                                  // not in this game (RULES.drop_cards)
    else if (c.where === "unlock") no = "";                                    // the pack's own number
    else if (c.where === "market") no = "M" + (c.era || 1) + two(al + next("m" + c.era + c.side));
    else if (c.where === "successor") no = "S" + two(al + next("s" + c.side));
    else if (c.where === "row") no = "W" + two(al + next("w" + c.side));
    else no = "D" + two(al + next("d" + c.side));                              // deck and hand: the set-up cards
    if (no) map.set(c.name + "|" + c.side, no);
  }
  return (PILE_NO = { src: all, map });
}
const pileNo = (c) => { const t = c && c !== FRICTION ? pileNumbers() : null; return (t && t.map.get(c.name + "|" + c.side)) || ""; };
// by name, for the unlock strip: the card's own side first (two sides can each have a card of one name)
function pileNoByName(name, side) {
  const t = pileNumbers(); if (!t) return "";
  const want = plain(name), other = side === "A" ? "L" : "A";
  for (const sd of [side, other]) for (const [k, v] of t.map) { const [nm, s2] = k.split("|"); if (s2 === sd && plain(nm) === want) return v; }
  return "";
}
function unlockNo(name) {
  if (!UNLOCK_NO) { UNLOCK_NO = new Map(); for (const d of DESIGN.values()) { if (d && d.unlock_number) { UNLOCK_NO.set(plain(d.name), d.unlock_number); UNLOCK_NO.set(plain(d.name.replace(/\s*\(.*\)\s*$/, "")), d.unlock_number); } if (d && /^Market/i.test(d.entry || "")) MARKET_CARD.add(plain(d.name)); } }
  if (plain(name) === "plot exposed") return RULES.card_where && RULES.card_where["Plot exposed"] === "unlock" ? 153 : 0;   // rules version 27
  return UNLOCK_NO.get(plain(name)) || 0;
}
// CARD NUMBERS BESIDE CARD NAMES IN "NEEDS" LINES AND "REPLACES" NOTES (Adam, 25 Dec 2026: "1"), as the unlock strip already does.
// refNo: the number of the card called this, or of the card whose name begins with it ("A-13" is the A-13 Cruiser tank).
function refNo(name, side) {
  const nm = name.replace(/\s*\(.*\)\s*$/, "").trim(), want = plain(nm) + " ";
  let n = unlockNo(nm) || pileNoByName(nm, side);
  const t = n ? null : pileNumbers();
  if (t) for (const sd of [side, side === "A" ? "L" : "A"]) { for (const [k, v] of t.map) { const [x, s2] = k.split("|"); if (s2 === sd && plain(x).startsWith(want)) { n = v; break; } } if (n) break; }
  if (!n) for (const d of DESIGN.values()) if (d && d.unlock_number && plain(d.name).startsWith(want)) { n = d.unlock_number; break; }
  return n || "";
}
const withNo = (name, side) => { const n = refNo(name.replace(/<[^>]+>/g, ""), side); return n ? `<span class="gc-un"><b>#${n}</b> ${name}</span>` : name; };
const needNo = (html, side) => html.replace(/^(.+?)( (?:not yet )?played(?: first)?)$/, (m, a, b) => withNo(a, side) + b);     // "Afrika Korps played"
const replNo = (html, side) => html.replace(/Replaces (<b>)?([^<.:]+?)(<\/b>)?(?= in your deck|[<.:]|$)/g, (m, o, a, e) => "Replaces " + withNo((o || "") + a.trim() + (e || ""), side));
// The pack's entry for an engine card (null if the pack has none).
// The browser game has eased two cards' conditions (Adam, 22 Dec 2026): the printed "Needs" line follows the rules in force.
const NEEDS = {
  // rules version 37: the three strikes need their secret project found
  "Heavy water sabotage": (R) => (R.secret_projects ? "Axis nuclear track 1+, and the Axis bomb project found" : null),
  "Hydra (Peenemünde)": (R) => (R.secret_projects ? "The Axis rocket project found" : null),
  Crossbow: (R) => (R.secret_projects ? "The Axis rocket project found" : null),
  "Market Garden": (R) => (R.mg_air ? `Allies hold Northern France; Western air Allied ${R.mg_air}+; not winter` : null),   // rules version 33
  "Seelöwe": (R) => (R.seelowe_air ? `France fallen; Western air Axis ${R.seelowe_air}+; Channel naval Axis 2+` : null),
  Mercury: (R) => (R.mercury_air ? `Greece Axis; Mediterranean air Axis ${R.mercury_air}+; not winter` : null) };
export function design(c) {
  let d = design0(c); const fix = d && c !== FRICTION && NEEDS[c.name] ? NEEDS[c.name](RULES) : null;
  // RULES VERSION 14 (Adam, 24 Dec 2026, North Africa "Option 2"): the Afrika Korps is unlocked by the Egypt battle as well as by
  // Compass, and it may land even when Libya has been lost. The two faces say so only in games that have those rules.
  if (d && c !== FRICTION && c.name === "Afrika Korps" && RULES.afrika_land) d = { ...d, prerequisite: "Italy at war", effect: d.effect.replace("Place 2 heavy units in Libya.", "Place 2 heavy units in Libya. If the Allies hold Libya, the units land there all the same.") };
  // RULES VERSION 22: Romania joins needs France fallen and is charged 1 oil + 2 cash
  // card_cost (rules version 36: the five priced defence cards are free): the corner shows the price in force
  if (d && c !== FRICTION && RULES.card_cost && RULES.card_cost[c.name]) { const v = RULES.card_cost[c.name]; d = { ...d, cost: { oil: v[0], materials: v[1], cash: v[2] } }; }
  if (d && c !== FRICTION && c.name === "Romania joins" && RULES.romania_after_france) d = { ...d, prerequisite: "France fallen", cost: RULES.romania_cost ? { oil: 1, materials: 0, cash: 2 } : d.cost };
  // RULES VERSION 25 (Adam, 25 Dec 2026, the never-played cards, card 1): after Strike West first, Fall Weiss may still be played
  // (Adam, 26 Dec 2026, the never-played cards, card 5: "1") the occupation happens by itself when Fall Weiss is played, so the face says so
  if (d && c !== FRICTION && c.name === "Soviet occupation of eastern Poland" && RULES.east_poland_auto === "weiss") d = { ...d, effect: d.effect + " Already done if **Fall Weiss** was played." };
  // RULES VERSION 32: the doubled Allied support cards; only Russian partisans has a printed line to change
  if (d && c !== FRICTION && c.name === "Russian partisans" && RULES.card_eff && RULES.card_eff["Russian partisans"])
    d = { ...d, effect: "Each time: an Axis-held region in Belarus, Ukraine or Poland with 2+ units." };
  // RULES VERSION 38: the Polish guessing game. The two Polish cards of the pack are laid at set-up now, not unlocked.
  if (d && c !== FRICTION && RULES.polish_guess && POLISH[c.name] && c.name !== "Plan West")
    d = { ...d, entry: "Set-up (Polish defence)", prerequisite: null, lifespan: "one-shot", play_by: null, lifespan_text: null,
      effect: "**Laid face down at set-up**: one of three Polish cards, the other two are put aside." };
  // RULES VERSION 30: a card that is not in the game (RULES.drop_cards) is not named on the cards that used to bring it in
  // (RULES VERSION 38: nor a card that is laid at set-up and no longer unlocked)
  const notUnlocked = [...(RULES.drop_cards || []), ...Object.keys(RULES.card_where || {}).filter((n) => RULES.card_where[n] === "setup")];
  if (d && c !== FRICTION && notUnlocked.length) {
    const keep = (txt) => (txt && txt !== "—" ? txt.split(/,\s*/).filter((n) => !notUnlocked.includes(n.replace(/\s*\(.*\)\s*$/, "").trim())).join(", ") || "—" : txt);
    if (keep(d.unlocks_own) !== d.unlocks_own || keep(d.unlocks_opponent) !== d.unlocks_opponent) d = { ...d, unlocks_own: keep(d.unlocks_own), unlocks_opponent: keep(d.unlocks_opponent) };
  }
  // RULES VERSION 30 (Adam, 26 Dec 2026): Seelöwe lies on the Axis war plan row and lands with two battles, the first at +1
  if (d && c !== FRICTION && c.name === "Seelöwe" && RULES.seelowe_ops) d = { ...d, entry: "War plan row",
    effect: "Holding London scores as an objective (no sudden death)." };   // the battles line above it comes from the engine: "2 battles, first +1 by sea"
  // RULES VERSION 27 (Adam, 26 Dec 2026, the never-played cards, card 4): Plot exposed is an unlock card, brought by July plot.
  // 153 is the next free number in the pack's Axis Era 3 unlock block (151 and 152 are used).
  if (d && c !== FRICTION && c.name === "Plot exposed" && RULES.card_where && RULES.card_where["Plot exposed"] === "unlock") d = { ...d, entry: "Unlock (July plot)", unlock_number: 153 };
  // RULES VERSION 26 (Adam, 26 Dec 2026, the never-played cards, card 2): Danzig ultimatum takes 1 week and the Allies gain nothing
  if (d && c !== FRICTION && c.name === "Danzig ultimatum" && RULES.danzig_gift === 0) d = { ...d, weeks: 1, effect: d.effect.replace("The Allies gain +1 materials (time to rearm). ", "") };
  if (d && c !== FRICTION && c.name === "Fall Weiss" && RULES.weiss_after_west) d = { ...d, prerequisite: "Poland neutral, or Strike West first played" };
  if (d && c !== FRICTION && c.name === "Italian invasion of Egypt" && RULES.afrika_early) d = { ...d, unlocks_own: "Afrika Korps" };
  // RULES VERSION 19: the Afrika Korps brings Sonnenblume for the Axis and Operation Crusader for the Allies
  if (d && c !== FRICTION && c.name === "Afrika Korps" && RULES.extra_unlocks && RULES.extra_unlocks["Afrika Korps"]) d = { ...d, unlocks_own: "Sonnenblume", unlocks_opponent: [d.unlocks_opponent && d.unlocks_opponent !== "—" ? d.unlocks_opponent : "", "Operation Crusader"].filter(Boolean).join("; ") };
  return fix ? { ...d, prerequisite: fix } : d;
}
function design0(c) {
  if (c === FRICTION) return FRICTION_DESIGN;
  if (c.kind === "region") return REGION_CARD.get(c.name.slice(7)) || null;    // engine name is "Region:M15"
  const n = plain(c.name);
  return DESIGN.get(`${n}|${c.side}|${c.era}`) || DESIGN.get(`${n}|${c.side}`) || null;
}

// Friction is not in the pack (it has no cost; its photo was added on 29 Dec 2026). Text from the rules, section 13.
const FRICTION_DESIGN = {
  name: "Friction", side: "Friction", era: null, power: "!", type: "Burden · fog of war", copies: 1, value: 0,
  symbols: { oil: 0, materials: 0, cash: 0 }, cost: null, weeks: 1, lifespan: "burden",
  prerequisite: null, image: "images/card-friction.jpg",
  effect: "Sits in your hand doing nothing. Spend an action (1 week) to clear it to your discard pile. Some cards, or 2 materials, remove it for good.",
};

// ---------------------------------------------------------------- the drawing
// The roundel shows the card's power as its 1939 flag (the same flags as the map's Flags switch; Germany is
// the black cross). [flag code, which part of the 60 x 40 flag fills the round window]
const POWER_FLAG = { Germany: ["DE"], Italy: ["IT"], UK: ["UK"], France: ["FR"], USSR: ["SU", "0 0 40 40"], US: ["US", "0 0 40 40"],
  Romania: ["RO"], Hungary: ["HU"], Bulgaria: ["BG"], Finland: ["FI"], Poland: ["PL"], Norway: ["NO"], "Low Countries": ["NL"],
  Greece: ["GR"], Yugoslavia: ["YU"] };
function roundel(power) {
  if (power === "!") return '<span class="gc-roundel" style="background:#3a1a10">!</span>';       // Friction
  const f = POWER_FLAG[power];
  if (!f || !FLAGS[f[0]]) return "";
  return `<span class="gc-roundel" aria-label="${esc(power)}"><svg viewBox="${f[1] || "10 0 40 40"}" preserveAspectRatio="xMidYMid slice">${FLAGS[f[0]]}</svg></span>`;
}
// A REGION CARD'S FLAG in the title strip (Adam, 23 Dec 2026: "or country flag in title strip?"): the flag(s) the map's
// Flags button shows for that region (flags.js REGION_FLAGS), each as a round badge like a power's. A region shared by
// two countries (Low Countries, Denmark & Norway, Spain & Portugal) shows both.
function regionRoundels(id) {
  const fl = ((REGION_FLAGS[id] || [[]])[0] || []).filter((f) => FLAGS[f]);
  const view = (f) => (f === "SU" || f === "US" ? "0 0 40 40" : "10 0 40 40");
  return fl.map((f) => `<span class="gc-roundel" aria-label="${esc(FLAG_COUNTRY[f] || f)}"><svg viewBox="${view(f)}" preserveAspectRatio="xMidYMid slice">${FLAGS[f]}</svg></span>`).join("");
}
const BOLT = '<svg viewBox="0 0 24 24"><path d="M14 1 4 14h6l-2 9 12-14h-7z" fill="#ffd21f" stroke="#3a2a00" stroke-width="1.4" stroke-linejoin="round"/></svg>';
export const CLOCK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="3"/><path d="M12 6v6l4 3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
// Resource tokens: exactly the symbols printed on the map, in place of the pack's lettered discs O, M, C:
// oil a drum with a drop, materials a steel girder, cash a gold disc with a $.
const TOKEN = {
  // oil: the same drum as on the map (black drum, grey lid, pale drop), drawn straight on the card with no disc behind it
  oil: '<span class="gc-tok o" aria-label="oil"><svg viewBox="6 2 28 36"><path d="M8 8 V32 A12 4 0 0 0 32 32 V8" fill="#1d1d1d" stroke="#111" stroke-width="2"/>' +
    '<ellipse cx="20" cy="8" rx="12" ry="4" fill="#5a5a5a" stroke="#111" stroke-width="2"/>' +
    '<path d="M20 15 C20 15 14.5 22 14.5 25.5 A5.5 5.5 0 0 0 25.5 25.5 C25.5 22 20 15 20 15 Z" fill="#e8e8e8"/></svg></span>',
  // materials: the map's steel girder, no disc
  materials: '<span class="gc-tok m" aria-label="materials"><svg viewBox="3 4 34 32"><path d="M5 6 H35 V12 H23 V28 H35 V34 H5 V28 H17 V12 H5 Z" fill="#5d6672" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg></span>',
  cash: '<span class="gc-tok c" aria-label="cash">$</span>',
};
// tokens for {oil, materials, cash} (the pack's form) or [oil, materials, cash] (the engine's form)
export function tokens(r) {
  const n = Array.isArray(r) ? r : [r.oil, r.materials, r.cash];
  // ONE symbol for each kind of resource, with its number beside it (the number is shown even when it is 1,
  // like the unit counters). Three oil is a drum and "3", not three drums.
  const one = (icon, k) => (k > 0 ? `<span class="gc-res">${icon}<b>${k}</b></span>` : "");
  return one(TOKEN.oil, n[0]) + one(TOKEN.materials, n[1]) + one(TOKEN.cash, n[2]);
}
// The same three symbols with a number each, zeros included: for showing a whole stock of resources.
export const stock = (r) => [TOKEN.oil, TOKEN.materials, TOKEN.cash].map((icon, i) => `<span class="gc-res${r[i] ? "" : " nil"}">${icon}<b>${r[i]}</b></span>`).join("");
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
// The card texts mark **key words** and *historical notes* with asterisks: show them as bold and italic.
const marked = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>");

// A SMALL PICTURE IN FRONT OF EACH POINT (Adam, 23 Dec 2026: "more icons on cards text, so battles being the crossed
// swords symbol"). ico(text) looks at the words of a point and returns the picture that fits, or a plain dot.
// The pictures are drawn here (16 x 16, in the colour of the text) so they look the same on every device.
const SVG = (body) => `<svg class="gi" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
const S2 = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
const ICON = {
  swords: SVG(`<path ${S2} d="M2.5 2.5l9 9M13.5 2.5l-9 9M9.5 13.5l4-4M2.5 9.5l4 4"/>`),
  shield: SVG(`<path fill="currentColor" d="M8 1.3l5.6 2v4.3c0 3.4-2.4 5.8-5.6 7.1-3.2-1.3-5.6-3.7-5.6-7.1V3.3z"/>`),
  // a declaration of war under the Guarantee: a shield with a mark (Adam, 24 Dec 2026: "the guarantee cards like Britain
  // and France declare war should have a different symbol to battles" ... "5 for symbol")
  declare: SVG(`<path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M8 1.5l5.400 2v4.100c0 3.300-2.300 5.600-5.400 6.900-3.100-1.300-5.400-3.600-5.400-6.900V3.500z"/><path d="M8 4.800v4" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" fill="none"/><circle cx="8" cy="11.200" r="1" fill="currentColor"/>`),
  plane: SVG(`<path fill="currentColor" d="M8 1l1.5 5.3 5.5 2.6v1.5L9.5 9l-.5 3.5 2 1.4V15L8 14.2 5 15v-1.1l2-1.4L6.5 9 1 10.4V8.9l5.5-2.6z"/>`),
  anchor: SVG(`<circle ${S2} cx="8" cy="3.2" r="1.6"/><path ${S2} d="M8 4.8v9.4M5 7.6h6M2.6 9.8c.5 2.6 2.6 4.4 5.4 4.4s4.9-1.8 5.4-4.4"/>`),
  unit: SVG(`<rect ${S2} x="1.8" y="3.6" width="12.4" height="8.8" rx="1"/><path fill="none" stroke="currentColor" stroke-width="1.2" d="M1.8 3.6l12.4 8.8M14.2 3.6L1.8 12.4"/>`),
  armour: SVG(`<rect ${S2} x="1.8" y="3.6" width="12.4" height="8.8" rx="1"/><ellipse fill="none" stroke="currentColor" stroke-width="1.4" cx="8" cy="8" rx="3.6" ry="2.1"/>`),
  atom: SVG(`<circle fill="currentColor" cx="8" cy="8" r="1.5"/><ellipse fill="none" stroke="currentColor" stroke-width="1.2" cx="8" cy="8" rx="6.5" ry="2.6"/><ellipse fill="none" stroke="currentColor" stroke-width="1.2" cx="8" cy="8" rx="6.5" ry="2.6" transform="rotate(60 8 8)"/><ellipse fill="none" stroke="currentColor" stroke-width="1.2" cx="8" cy="8" rx="6.5" ry="2.6" transform="rotate(120 8 8)"/>`),
  flag: SVG(`<path ${S2} d="M3.5 1.8v12.6"/><path fill="currentColor" d="M4.4 2.6h8.8l-2.3 2.8 2.3 2.8H4.4z"/>`),
  star: SVG(`<path fill="currentColor" d="M8 1.2l2 4.4 4.8.5-3.6 3.2 1 4.7L8 11.6 3.8 14l1-4.7L1.2 6.1 6 5.6z"/>`),
  eye: SVG(`<path ${S2} d="M1.4 8S4 3.6 8 3.6 14.6 8 14.6 8 12 12.4 8 12.4 1.4 8 1.4 8z"/><circle fill="currentColor" cx="8" cy="8" r="2"/>`),
  crate: SVG(`<rect ${S2} x="2.2" y="4" width="11.6" height="9" rx="1"/><path ${S2} d="M2.2 7.2h11.6M8 4v9"/>`),
  rocket: SVG(`<path fill="currentColor" d="M8 1c2 1.6 3 4 3 6.5V11l2 2.2V15l-3.2-1.6H6.2L3 15v-1.8L5 11V7.500C5 5 6 2.6 8 1z"/>`),
  dot: SVG(`<circle fill="currentColor" cx="8" cy="8" r="2.4"/>`),
  force: SVG(`<rect ${S2} x="1.8" y="3.6" width="12.4" height="8.8" rx="1"/>`),        // a unit of either kind: the plain box
  capital: SVG(`<circle ${S2} cx="8" cy="8" r="6.300"/><path fill="currentColor" d="M8 3.500l1.350 2.950 3.200.350-2.400 2.150.700 3.150L8 10.500l-2.850 1.600.700-3.150-2.400-2.150 3.200-.350z"/>`),
  // two playing cards, one behind the other: a card arrives, leaves or is swapped
  cards: SVG(`<rect ${S2} x="2.3" y="3.6" width="7.4" height="10" rx="1.2" transform="rotate(-13 6 8.6)"/><rect x="6.3" y="2.4" width="7.4" height="10" rx="1.2" fill="var(--paper, #f6f1e4)" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" d="M8.300 5.300h3.400M8.300 7.400h3.400"/>`),
  nocard: SVG(`<rect ${S2} x="2.3" y="3.6" width="7.4" height="10" rx="1.2" transform="rotate(-13 6 8.6)"/><rect x="6.3" y="2.4" width="7.4" height="10" rx="1.2" fill="var(--paper, #f6f1e4)" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path fill="none" stroke="#d21f1f" stroke-width="2.200" stroke-linecap="round" d="M1.800 13.800L14.200 2.200"/>`),
  // paratroopers and marines at line size: the unit box with a parachute, or an anchor, inside
  para: SVG(`<rect ${S2} x="1.8" y="3.6" width="12.4" height="8.8" rx="1"/><path fill="currentColor" d="M4.7 7.800C4.700 6 6.100 4.900 8 4.900s3.300 1.100 3.300 2.900z"/><path fill="none" stroke="currentColor" stroke-width=".8" d="M4.900 7.800L7.600 10.700M11.100 7.800L8.400 10.700"/><rect fill="currentColor" x="7.200" y="10.200" width="1.600" height="1.500" rx=".3"/>`),
  marine: SVG(`<rect ${S2} x="1.8" y="3.6" width="12.4" height="8.8" rx="1"/><circle fill="none" stroke="currentColor" stroke-width=".9" cx="8" cy="5.700" r=".75"/><path fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" d="M8 6.500v4.500M6.700 7.600h2.600M5.500 9.100c.3 1.300 1.200 2 2.500 2s2.200-.7 2.500-2"/>`),
  // a parachute: the canopy, its lines, and the load under it
  chute: SVG(`<path fill="currentColor" d="M1.6 7.2C1.6 3.9 4.4 1.4 8 1.4s6.400 2.500 6.400 5.800c-1-.9-2.200-.9-3.200 0-1-.9-2.200-.9-3.200 0-1-.9-2.200-.9-3.200 0-1-.9-2.200-.9-3.200 0z"/><path fill="none" stroke="currentColor" stroke-width="1" d="M1.800 7.300L7.300 12M14.200 7.300L8.700 12M4.900 7.300L7.700 12M11.100 7.300L8.300 12"/><rect fill="currentColor" x="6.600" y="11.800" width="2.800" height="3" rx=".6"/>`),
};
const ICO_RULES = [
  [/[Nn]uclear|[Uu]ranium|heavy water/, "atom"], [/V-1|V-2|[Ww]onder|rocket/, "rocket"],
  // a rule about a CAPITAL (Adam, 23 Dec 2026: "the capital star could be used"): Paris falling, London or Moscow
  // not falling to a single battle. A star in a ring.
  [/\bcapitals?\b|can't fall to a single|If (?:Paris|London|Moscow|Berlin|Rome) is captured/, "capital"],
  // a line about an airborne drop gets the paratrooper box, one about a landing from the sea the marine box
  // (Adam, 23 Dec 2026, card 16: "still shows infantry symbol incorrectly for airborne drop")
  [/[Aa]irborne|[Pp]aratroop|[Pp]arachut|[Aa]ir ?drop/, "para"], [/[Aa]mphibious|[Ll]andings?\b|[Mm]arines?\b|[Bb]eachhead/, "marine"],
  [/declares? war|Guarantee|France at war/, "declare"], [/battle|attack|at war|[Ii]nvade|offensive/, "swords"], [/defend|defence|garrison/, "shield"],
  // a line about CARDS changing hands (Adam, 23 Dec 2026, card 24: "a cards symbol next to [lines] that state to take a
  // new card"): a region card or a pack arriving, Friction added or removed, a discard, a card seeded into a deck.
  // Looking at cards stays the eye; a line that is mainly an upgrade stays the armour symbol.
  // a card LEAVING: discarded, removed from a row, a deck or the game (Adam, card 7: "card icon with red line through
  // it to symbolise discard card"). The cards symbol with a red stroke through it.
  [/^(?!.*(?:[Ll]ook at|[Rr]eveal|[Uu]pgrade)).*(?:[Dd]iscards?\b(?! pile)|\bis removed from\b|[Rr]emove \d[^.;]*(?:Friction|cards?)\b|leaves? the game|hand size −)/, "nocard"],
  [/^(?!.*(?:[Ll]ook at|[Rr]eveal|[Uu]pgrade)).*(?:[Rr]egion cards?\b|\bpack\b|[Dd]iscards?\b|Friction\b|\bcards? (?:to|into|from|back)\b|(?:into|from|to) (?:the |your |its |their )?(?:Axis |Allied )?(?:hand|deck|discard pile)|hand size|[Ss]huffle|\b[Dd]raws?\b|^Replaces\b)/, "cards"],
  [/\bair\b|[Bb]omb/, "plane"], [/naval|\bsea\b|Atlantic|Channel|convoy|fleet|U-boat/, "anchor"],
  // THE RIGHT UNIT SYMBOL (Adam, 23 Dec 2026, card 22: "some cards talk about heavy units but have the light infantry
  // symbol"): a line about heavy units gets the heavy symbol (the oval), a line about light units the infantry cross,
  // and a line about units in general, or about both kinds, a plain unit box with neither mark.
  [/[Aa]rmour|[Uu]pgrade/, "armour"], [/^(?!.*\blight\b).*\bheavy\b/, "armour"], [/^(?!.*\bheavy\b).*\blight\b|[Ii]nfantry/, "unit"],
  [/[Pp]lace|[Ll]and \d|units?\b|[Ee]vacuate|light|heavy|cubes/, "force"],
  [/\bVP\b/, "star"], [/joins?|leans?|flag|changes sides|leaves the war|neutral|opinion|occup/, "flag"],
  [/[Ss]cout|[Ii]ntelligence|[Ll]ook at|reveal|Friction/, "eye"], [/\boil\b|materials|cash|tokens?|resources?/, "crate"],
];
const ico = (text) => ICON[(ICO_RULES.find(([re]) => re.test(text)) || [0, "dot"])[1]];

// FEWER WORDS (Adam, 23 Dec 2026: "look for ways at decreasing text volume, and other symbols like plus or ampersand
// instead of an and"). terse() shortens the printed words without changing what they say: & for and, + and − for
// gains and losses, digits for small numbers, → for "towards", and a few empty phrases dropped.
const NUM = { one: 1, two: 2, three: 3, four: 4 };
function terse(t) {
  return t
    .replace(/\s*\((?:surprise|intact)\)/g, "")
    .replace(/\s*Leader icon\s*(?:\([^()]*\))?\.?/gi, "")     // the Leaders expansion is not in this game yet (Adam, card 9): no leader notes
    .replace(/\s*\([^()]*\bplaytest[^()]*\)/gi, "")
    .replace(/\s*\(this is the early version of it\)/gi, "")     // card 7 (Adam): the sentence says it without the aside          // design notes, not rules: "(decided, playtest report 27)" (Adam, card 9)
    .replace(/\b[Ff]rom now on,\s*/g, "").replace(/\b[Ii]n addition,\s*/g, "")
    .replace(/\b(?:[Tt]he )?(Axis|Allies) (?:gains?|gets?|receives?) \+?(\d+)/g, "$1 +$2")
    .replace(/\b(?:[Tt]he )?(Axis|Allies) loses? (\d+)/g, "$1 −$2")
    .replace(/(^|[.;:] )Gain (\d+)/g, "$1+$2").replace(/(^|[.;:] )Lose (\d+)/g, "$1−$2")
    .replace(/\b(one|two|three|four) (battles?|units?|cards?|steps?|seasons?|light|heavy|regions?|neutrals?)\b/gi, (m, n, w) => `${NUM[n.toLowerCase()]} ${w}`)
    .replace(/ steps? towards the (Axis|Allies)/g, " → $1").replace(/\btowards the (Axis|Allies)/g, "→ $1")
    .replace(/\b(?:each|a|per|every) season\b/g, "/ season").replace(/\bup to (\d)/gi, (m, n) => (m[0] === "U" ? "Up to " : "up to ") + n)
    .replace(/\bThe USSR is at war/g, "USSR at war").replace(/\bis placed as\b/g, "becomes").replace(/\bare placed as\b/g, "become")
    .replace(/\bin order to\b/g, "to").replace(/\bas well as\b/g, "&")
    .replace(/ and /g, " & ").replace(/ \/ /g, " / ");
}

// EFFECTS AS PICTURES (Adam, 23 Dec 2026: "where possible on cards show symbols used on the map and arrows to show
// the effect: an infantry symbol and a conversion arrow to a heavy unit symbol, +2 infantry symbols, a snapshot of a
// track and an arrow showing it going down by 1").
// gfx(e, c) turns ONE effect of the engine's card (c.eff, see js/engine/cards.js) into a small drawing, or returns
// null when it is better said in words. LIVE is the game on the screen (set by the viewer with setLive), so a track
// can be shown as it stands now, with the move drawn on it; without a game the track is shown from the middle.
let LIVE = null;
export function setLive(g) { LIVE = g; }
// the two unit signs of the map: infantry (a box with a cross) and armour (a box with an oval), in the side's colour
// A UNIT SYMBOL ON A CARD LOOKS LIKE THE MAP'S COUNTER (Adam, 24 Dec 2026, card 6: "shouldn't the lines be red like on the map,
// rather than changing the background colour to red"): a light unit is a pale box with the side's dark lines, a heavy unit
// a box in the side's deep colour with white lines. The colours are the map's own (css/cards.css, .gu).
const UNIT = (side, heavy) => `<svg class="gu ${side} ${heavy ? "hv" : "lt"}" viewBox="0 0 22 16" aria-label="${heavy ? "heavy unit" : "light unit"}"><rect x="1" y="1" width="20" height="14" rx="1.5" fill="var(--uf, #eee)" stroke="var(--us, #1d1b16)" stroke-width="1.4"/>${heavy
  ? '<ellipse cx="11" cy="8" rx="5.6" ry="3.2" fill="none" stroke="var(--us, #1d1b16)" stroke-width="1.6"/>' : '<path d="M1 1l20 14M21 1L1 15" stroke="var(--us, #1d1b16)" stroke-width="1.4"/>'}</svg>`;
// PARATROOPERS AND MARINES (Adam, 23 Dec 2026: "2 for both and just for cards"): the same unit box as the light and
// heavy symbols, in the side's colour, with a parachute or an anchor inside. For the tabs on cards only: the game has
// no paratrooper or marine unit types.
const UNIT_BOX = (side, label, inner) => `<svg class="gu ${side}" viewBox="0 0 22 16" role="img" aria-label="${label}"><rect x="1" y="1" width="20" height="14" rx="1.5" fill="currentColor" stroke="#1d1b16" stroke-width="1.2"/>${inner}</svg>`;
const UNIT_AIR = (side) => UNIT_BOX(side, "paratroopers", '<path fill="#1d1b16" d="M5.2 7.4C5.2 4.6 7.8 2.6 11 2.6s5.800 2 5.800 4.800c-.95-.8-1.950-.8-2.900 0-.95-.8-1.950-.8-2.900 0-.95-.8-1.950-.8-2.900 0-.95-.8-1.950-.8-2.900 0z"/><path fill="none" stroke="#1d1b16" stroke-width=".8" d="M5.400 7.500L10.400 11.800M16.600 7.500L11.600 11.800M8.200 7.500L10.800 11.800M13.800 7.500L11.200 11.800"/><rect fill="#1d1b16" x="9.800" y="11.500" width="2.400" height="2.500" rx=".5"/>');
const UNIT_SEA = (side) => UNIT_BOX(side, "marines", '<circle cx="11" cy="4.100" r="1.200" fill="none" stroke="#1d1b16" stroke-width="1.100"/><path fill="none" stroke="#1d1b16" stroke-width="1.200" stroke-linecap="round" d="M11 5.300v7.500M8.800 7.300h4.400M6.800 9.600c.4 2 2 3.300 4.200 3.300s3.800-1.300 4.200-3.300"/>');
// THE FOUR SEASONS as small pictures, for a card's deadline: sprout, sun, leaf, snowflake
const SEASON_ICON = {
  spring: '<svg class="gsn" viewBox="0 0 16 16" role="img" aria-label="Spring"><path d="M8 15V8.500" fill="none" stroke="#2f7d32" stroke-width="1.800" stroke-linecap="round"/><path d="M8 9.500C4.600 9.500 2.600 7.400 2.600 4.300 5.900 4.300 8 6.300 8 9.500z" fill="#3f9b43"/><path d="M8 7.500C8 4.500 9.800 2.300 13.400 2.300 13.400 5.500 11.300 7.500 8 7.500z" fill="#57b25b"/></svg>',
  summer: '<svg class="gsn" viewBox="0 0 16 16" role="img" aria-label="Summer"><circle cx="8" cy="8" r="3.300" fill="#e0a100"/><path d="M8 .8v2.400M8 12.800v2.400M.8 8h2.400M12.800 8h2.400M2.900 2.900l1.700 1.700M11.400 11.400l1.700 1.700M2.900 13.100l1.700-1.700M11.400 4.600l1.700-1.700" stroke="#e0a100" stroke-width="1.500" stroke-linecap="round"/></svg>',
  // a single leaf on the slant with its stem (Adam, 23 Dec 2026: option 4 of five)
  autumn: '<svg class="gsn" viewBox="0 0 16 16" role="img" aria-label="Autumn"><path d="M3 12.500C2.300 7 5.500 2.800 13.200 2.300 13.200 9.500 9.300 13.200 3 12.500z" fill="#d07a1c"/><path d="M2 14.300C4.500 10.500 7.500 7.300 11.300 4.600" fill="none" stroke="#7a3f0c" stroke-width="1.200" stroke-linecap="round"/><path d="M6 9.600l.2-2.600M8.300 7.300l2.700.1" fill="none" stroke="#7a3f0c" stroke-width="1" stroke-linecap="round"/></svg>',
  // six arms, each with a pair of side branches near its tip, drawn once and turned five times
  winter: '<svg class="gsn" viewBox="0 0 16 16" role="img" aria-label="Winter"><g fill="none" stroke="#1f63b0" stroke-linecap="round" stroke-linejoin="round"><g id="gsnArm"><path stroke-width="1.500" d="M8 8V1"/><path stroke-width="1.200" d="M6.200 2.300L8 4.100l1.800-1.800"/></g><use href="#gsnArm" transform="rotate(60 8 8)"/><use href="#gsnArm" transform="rotate(120 8 8)"/><use href="#gsnArm" transform="rotate(180 8 8)"/><use href="#gsnArm" transform="rotate(240 8 8)"/><use href="#gsnArm" transform="rotate(300 8 8)"/></g><circle cx="8" cy="8" r="1.300" fill="#1f63b0"/></svg>',
};
// COUNTRY FLAGS IN THE TOP LINES (Adam, 23 Dec 2026: "I'd like to use country flags with countries on some cards").
// A small flag goes in front of a country's name in the bold lines at the top of a card, which is where a country's
// own status changes: it joins a side, leans, is invaded, falls, goes to war. Regions of a big country ("N France",
// "Southern Italy") are places, not countries, and get none; the printed text below is left plain.
const NAME_FLAG = [["Low Countries", "NL"], ["Yugoslavia", "YU"], ["Bulgaria", "BG"], ["Romania", "RO"], ["Hungary", "HU"], ["Finland", "FI"], ["Sweden", "SE"],
  ["Norway", "NO"], ["Denmark", "DK"], ["Belgium", "BE"], ["Poland", "PL"], ["Greece", "GR"], ["Turkey", "TR"], ["Spain", "ES"], ["Portugal", "PT"], ["Albania", "AL"],
  ["Egypt", "EG"], ["Iraq", "IQ"], ["Iran", "IR"], ["Britain", "UK"], ["France", "FR"], ["Italy", "IT"], ["USSR", "SU"]];
const flagNames = (html) => NAME_FLAG.reduce((h, [name, code]) => (FLAGS[code]
  ? h.replace(new RegExp(`(^|[^\\w])(?<!(?:\\bN|\\bS|Northern|Southern|Eastern|Vichy|Free|French) )(${name})\\b(?![^<]*>)`), (m, a, n) => `${a}<span class="gnb"><svg class="gfl" viewBox="0 0 60 40" preserveAspectRatio="none" role="img" aria-label="flag of ${name}">${FLAGS[code]}</svg>${n}</span>`)
  : h), html);
// ANY REGION, ITS COUNTRY'S FLAG (Adam, 23 Dec 2026, cards 13, 16, 18: "French flag", "Crete flag?", "USSR flag?").
// A region named in a top line is still its country being invaded or reinforced, so the first of a country's regions
// named in a line carries that country's flag, once, unless the country's own name already has it. Which flag a region
// flies comes from the map's own table (flags.js REGION_FLAGS: Moscow = USSR, Crete = Greece, Malta = Britain,
// Libya = Italy ...). The names are the map's, the short forms the summaries use, and "Eastern Front" for the USSR.
const FLAG_COUNTRY = { UK: "Britain", FR: "France", SU: "USSR", IT: "Italy", DE: "Germany", GR: "Greece", NL: "Low Countries", DK: "Norway", PL: "Poland", FI: "Finland",
  SE: "Sweden", ES: "Spain", TR: "Turkey", RO: "Romania", HU: "Hungary", BG: "Bulgaria", YU: "Yugoslavia", AL: "Albania", EG: "Egypt", IQ: "Iraq", IR: "Iran", CZ: "Czechoslovakia", DZ: "Danzig", EE: "Baltic states" };
const SHORT_REGION = { "Northern France": "N France", "Southern France (Vichy)": "S France", "Western Germany": "W Germany", "Northern Germany": "N Germany",
  "Southern Germany & Austria": "S Germany", "Northern Italy": "N Italy", "Southern Italy": "S Italy", "Denmark & Norway": "Norway", "French North Africa": "French N Africa" };
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const REGION_FLAG = (() => {
  const by = {};                                               // flag code -> the names of its regions
  for (const r of REGIONS) { const f = (REGION_FLAGS[r.id] || [[]])[0][0]; if (!f || !FLAGS[f]) continue; (by[f] ??= []).push(r.name, r.name.replace(/&/g, "&amp;")); if (SHORT_REGION[r.name]) by[f].push(SHORT_REGION[r.name]); }
  (by.SU ??= []).push("Eastern Front");
  return Object.entries(by).map(([code, names]) => [new RegExp(`(^|[^\\w])(${[...new Set(names)].sort((a, b) => b.length - a.length).map(escRe).join("|")})(?![\\w])(?![^<]*>)`), code, FLAG_COUNTRY[code] || code]);
})();
const flagAll = (html) => REGION_FLAG.reduce((h, [re, code, name]) => (h.includes(`flag of ${name}"`) ? h
  : h.replace(re, (m, a, n) => `${a}<span class="gnb"><svg class="gfl" viewBox="0 0 60 40" preserveAspectRatio="none" role="img" aria-label="flag of ${name}">${FLAGS[code]}</svg>${n}</span>`)), flagNames(html));
// several units: ONE symbol with the number after it, as the resource symbols do (Adam, 23 Dec 2026, on card 2:
// "infantry icon and number 2 rather than showing 2 infantry icons"); a single unit is the symbol alone.
// (From 24 Dec 2026 a single unit shows its "1" too, as the resource symbols do: Adam, card 3, "do we need to add a 1 after
// each symbol to be consistent".)
const many = (svg, n) => (n <= 0 ? "" : `<span class="gun">${svg}<b>${n}</b></span>`);
// the map's own industry symbol (the factory drawn beside a region's resources), for "in an industry region"
const FACTORY = '<svg class="gf" viewBox="-2 -2 44 44" role="img" aria-label="an industry region"><path d="M0,40 V18 L13,10 V18 L26,10 V18 L32,12 V0 H40 V40 Z" fill="#444" stroke="#111" stroke-width="2.5"/></svg>';
const ARROW = '<b class="ga" aria-label="becomes">➜</b>';
const TRACKS = { wair: "West air", eair: "East air", mair: "Med air", ch: "Channel", med: "Med naval", atl: "Atlantic", bomb: "Bombing", ww: "Wonder weapons" };
// a two-way track, drawn as on the Tracks tab: Allies on the left, Axis on the right; the dot is where the marker is
// now, the arrowed boxes are where this card moves it.
const ONGOING = {
  "German-Soviet Pact": "+1 oil / season", "German-Soviet Trade Agreement": "+1 materials / season", "Afrika Korps": "North Africa attacks +1",
  "Lend-Lease": "US aid every season", "Atlantic Wall": "West coast defends +1", "Speer: self-responsibility of industry": "+1 materials / season",
  "Underground factories": "Bombing: discard 1 fewer", "Dispersed production": "Bombing: discard 1 fewer", "Dragoon": "+1 materials / season",
  "Oil campaign": "Axis −1 oil / season", "Operation Countenance": "Persian Corridor open",
  "Margarethe / Panzerfaust": "Romania & Hungary stay",     // card 91 (Adam: "ongoing effect or instant reaction"): ongoing; the game never ends it
};
const ONGOING_DROP = {           // top lines that say exactly what the tab says: the tab replaces them. A line with a condition stays.
  "Afrika Korps": /^Axis attacks in North Africa \+1$/,
};   // (Speer, Underground factories, Dispersed production and Oil campaign had NOTHING left in the text box, so their effect is back
     //  there, said in full: Adam, 24 Dec 2026, "include ongoing effect also in text box and more clearly")
// A SHORTER NEEDS TAB (Adam, 24 Dec 2026, cards 16 and 54: "could we shorten Mediterranean to med and or put red x over winter
// symbol to try and shorten the text in needs box"): in the tab only, "Mediterranean" is "Med" and "not winter" is the winter
// picture with a red cross through it.
const NOT_WINTER = `<span class="gc-seas gc-nowinter" role="img" aria-label="not in winter">${'<svg class="gsn" viewBox="0 0 16 16"><g fill="none" stroke="#1f63b0" stroke-linecap="round" stroke-width="1.300"><path d="M8 3.200v9.600M3.800 5.600l8.400 4.800M12.200 5.600l-8.400 4.800"/></g><circle cx="8" cy="8" r="6.700" fill="none" stroke="#b3261e" stroke-width="1.600"/><path d="M3.300 3.300l9.400 9.400" fill="none" stroke="#f6f1e4" stroke-width="3.400"/><path d="M3.300 3.300l9.400 9.400" fill="none" stroke="#b3261e" stroke-width="1.800" stroke-linecap="round"/></svg>'}</span>`;   // a "no entry" ring with ONE slash on a pale halo, so the red never lies along the snowflake's own arms (Adam, 24 Dec: "hard to read")
const shortNeed = (h) => h.replace(/\bMediterranean\b/g, "Med").replace(/\bnot (?:in )?winter\b/gi, NOT_WINTER);
const signedN = (n) => `${n < 0 ? "−" : "+"}${Math.abs(n)}`;
function trackTwo(key, side, n) {
  const v = LIVE ? LIVE.track[key] : 0, to = Math.max(-3, Math.min(3, v + (side === "A" ? -n : n)));
  let cells = "";
  for (let i = 3; i >= -3; i--) {
    const fill = v < 0 && i < 0 && i >= v ? "A" : v > 0 && i > 0 && i <= v ? "L" : "";
    const moved = to < v ? i < v && i >= to : to > v ? i > v && i <= to : false;
    cells += `<i class="${i === 0 ? "mid " : ""}${fill}${i === v ? " at" : ""}${moved ? " to " + side : ""}">${moved ? (to < v ? "›" : "‹") : ""}</i>`;
  }
  // THE NUMBER BESIDE EVERY TRACK (Adam, 24 Dec 2026: "for all cards with tracks that are +1 or -1 can we add +1 or -1, as some
  // cards do but not all, and remove 'step'"): + is towards the side whose card it is, as in "Western air +2".
  return `<span class="gt"><em>${TRACKS[key]} ${signedN(n)}</em>${endFlag("UK", side === "L")}<span class="gtc">${cells}</span>${endFlag("Germany", side === "A")}</span>`;
}
// WHOSE END IS WHOSE (Adam, 23 Dec 2026: "does it need to show the Axis or Allied symbol at the end it's going
// towards"): a small flag at each end of a track drawn on a card. The end this card moves the marker towards is
// bright; the other end is faded. On: true = bright.
function endFlag(power, on) {
  const f = POWER_FLAG[power];
  return f && FLAGS[f[0]] ? `<span class="gte${on ? " on" : ""}" aria-label="${power === "Germany" ? "Axis" : power === "UK" ? "Allied" : power} end"><svg viewBox="${f[1] || "10 0 40 40"}" preserveAspectRatio="xMidYMid slice">${FLAGS[f[0]]}</svg></span>` : "";
}
// a one-way track (0 up to max)
function trackOne(label, v, n, max, cls) {
  const to = Math.max(0, Math.min(max, v + n));
  let cells = `<i class="cap${v === 0 ? " at" : ""}"></i>`;                 // a slim "nought" box, so that 0 has a place for the dot
  for (let i = 1; i <= max; i++) { const moved = n > 0 ? i > v && i <= to : i <= v && i > to; cells += `<i class="${i <= v ? cls : ""}${i === v ? " at" : ""}${moved ? " to" : ""}">${moved ? (n > 0 ? "›" : "‹") : ""}</i>`; }
  // its far end belongs to the side whose track it is: Allied bombing (blue), Axis wonder weapons (grey)
  // (card 199, Adam, 24 Dec 2026: "so what the effect?") when the marker cannot move (already at 0, or at the top) there is no
  // arrow to draw, so the card says the step in words.
  const stuck = to === v && n ? `<small class="gs">now at ${v === 0 ? "0" : "the top"}: no effect yet</small>` : "";
  return `<span class="gt"><em>${label} ${signedN(n)}</em><span class="gtc">${cells}</span>${endFlag(cls === "L" ? "UK" : "Germany", n > 0)}</span>${stuck}`;
}
// THE US OPINION TRACK ON A CARD (Adam, 23 Dec 2026: "the 0 arrow 0 looks bizarre ... a pictorial representation of
// a track and an arrow showing it going right to left"). The track runs from 0 on the left to war on the right, as
// on the Tracks tab: blue up to where the marker is (the white dot), and gold arrowed boxes for where this card
// moves it: ‹ towards 0, › towards war. If the marker can't move (already at 0), the card says so in words.
function usTrack(v, n, max) {
  const to = Math.max(0, Math.min(max, v + n));
  let cells = "";
  for (let i = 0; i <= max; i++) {
    const moved = n > 0 ? i > v && i <= to : i < v && i >= to;
    cells += `<i class="${i === 0 ? "cap " : ""}${i > 0 && i <= v ? "L" : ""}${i === v ? " at" : ""}${moved ? " to" : ""}${i === max ? " war" : ""}">${moved ? (n > 0 ? "›" : "‹") : ""}</i>`;
  }
  const note = to === v ? `<small class="gs">${n < 0 ? "already at 0: no change now" : "already at war level"}</small>` : "";
  return `<span class="gt us"><em>US opinion ${n > 0 ? "+" : "−"}${Math.abs(n)}</em><span class="gtw"><span class="gtc us" aria-label="US opinion ${v}, moving to ${to} of ${max}">${cells}</span>${endFlag("US", n > 0)}</span></span>${note}`;
}
function gfx(e, c) {
  const k = e[0];
  // THE UNIT'S COLOUR IS ITS COUNTRY'S (Adam, 23 Dec 2026, card 111): Soviet units are drawn in the Soviet red of the
  // map's counters, not Allied blue. A card's units are Soviet when the pack marks the card Soviet, or when every
  // region it places them in is in the USSR. (The map has three unit colours: Axis grey, Allied blue, Soviet red.)
  const dd = design(c), sovietHere = Array.isArray(e[3]) && e[3].length > 0 && e[3].every((r) => NATION[r] === "SU");
  const s = c.side, us = c.side !== A && ((dd && dd.soviet_flag) || sovietHere) ? "S" : c.side;   // us = the colour of its units
  if (k === "upg") return many(UNIT(us, false), e[1]) + ARROW + many(UNIT(us, true), e[1]) + (e[2] && e[2] > 1 ? `<small class="gs">armour quality ${e[2]}</small>` : "");   // quality 1 is where both sides start, so saying it changes nothing (Adam, 24 Dec, card 3)
  if (k === "place") {
    const where = e[3] === "industry" ? `in ${FACTORY}` : e[3] === "front" ? "the front line" : null;
    return `<b class="gx">+</b>${many(UNIT(us, false), e[1])}${many(UNIT(us, true), e[2])}` + (where ? `<small class="gs">${where}</small>` : "");
  }
  if (k === "track" && ["wair", "eair", "mair", "ch", "med", "atl"].includes(e[1])) return trackTwo(e[1], s, e[2]);
  // (rules version 37) a SECRET PROJECT's track is not drawn on card faces, which either side may look at: the step only
  if (RULES.secret_projects && ((k === "track" && e[1] === "ww") || k === "nuc")) return `<span class="gt"><em>${k === "nuc" ? "Nuclear" : TRACKS.ww} ${signedN(k === "nuc" ? e[1] : e[2])}</em></span>`;
  if (k === "track" && (e[1] === "bomb" || e[1] === "ww")) return trackOne(TRACKS[e[1]], LIVE ? LIVE.track[e[1]] : 0, e[1] === "bomb" && s === "A" ? e[2] : e[2], 6, e[1] === "bomb" ? "L" : "A");
  if (k === "nuc") return trackOne("Nuclear", LIVE ? LIVE.nuc[s] : 0, e[1], 5, s);     // each side has its own nuclear track, 0 to 5
  if (k === "res") return `<b class="gx">+</b>${tokens(e[1])}`;
  if (k === "enemy_res") return `<b class="gwho">${s === "A" ? "Allies" : "Axis"}</b><b class="gx">−</b>${tokens(e[1])}`;   // bold like the other top lines (Adam, 24 Dec 2026, card 85)
  if (k === "op") {                                   // US opinion: the track itself, with arrows where the marker goes
    if (LIVE && LIVE.flags.us_war) return `${ICON.flag}<span>US opinion ${e[1] > 0 ? "+" : "−"}${Math.abs(e[1])}<small class="gs">the US is at war: no effect</small></span>`;
    return usTrack(LIVE ? LIVE.us : 0, e[1], RULES.us_war_at ?? 12);
  }
  return null;
}

// RESOURCES AS SYMBOLS, NOT WORDS (Adam, 23 Dec 2026: "cards shouldn't state resource but show icons, so oil symbol
// not state oil"). resIcons() works on text that is already safe HTML: "+2 oil" becomes + and the drum with a 2,
// and a bare "oil", "materials" or "cash" becomes its symbol alone.
const RES_ICON = { oil: () => TOKEN.oil, materials: () => TOKEN.materials, cash: () => TOKEN.cash };
const resIcons = (html) => html
  .replace(/([+−-])?(\s?)(\d+) (oil|materials|cash)\b/g, (m, sign, sp, n, k) => `${sign ? `<b class="gx">${sign === "-" ? "−" : sign}</b>` : sp}<span class="gc-res">${RES_ICON[k]()}<b>${n}</b></span>`)
  .replace(/(^|[\s(])(oil|materials|cash)\b(?![^<]*>)/g, (m, a, k) => `${a}<span class="gc-res">${RES_ICON[k]()}</span>`)
  // (Adam, 23 Dec 2026: "remove comma between resources") symbols standing side by side need no comma, "&" or "and"
  .replace(/(<\/span>)\s*(?:,|&amp;|&|and)\s*(?=(?:<b class="gx">[+−]<\/b>)?<span class="gc-res">)/g, "$1 ")
  // ("start the (+2 bracket on the next line") an alternative amount in brackets, such as "(+2 once France has
  // fallen)" or "(+3 with Spitfire)", goes on a line of its own
  .replace(/ \((?=[+−-]?\d+ (?:if|once|with)\b)/g, '<br>(');

// CARD TEXT AS BULLET POINTS, WITH THE BIG NEWS PICKED OUT (Adam, 23 Dec 2026).
// big(): wraps the turning points in <b class="hi">: a country joining a side, going to war, staying neutral,
// surrendering or falling. It works on the words of the card, so it needs no list of cards.
const WHO = "(?:(?:[Tt]he )?(?:USSR|US|United States|Soviet Union)|(?:[A-Z][\\w'’]+, )*[A-Z][\\w'’]+(?: (?:and|&amp;) [A-Z][\\w'’]+)?)";   // a list too: "Finland, Romania & Hungary" (card 116, Adam 24 Dec 2026: "why is Finland not red and bolded")
const BIG = new RegExp(`(${WHO} (?:joins? the (?:Axis|Allies)|(?:is |are )?at war(?: with [A-Z][\\w ]+?)?(?=[.;,)]|$)|declares? war(?: on [A-Z]\\w+)?|stays? neutral|surrenders?|has fallen|falls)|occupies eastern Poland|[Cc]an make \\w+ join|France has fallen)`, "g");
const big = (html) => html.replace(BIG, '<b class="hi">$1</b>');
// points(): the printed text as a list. A new point starts after a full stop or a semicolon (not inside brackets);
// the card's flavour line (in *italics*) is kept whole underneath. One point alone is shown as a plain line.
// skip = a pattern for points to leave out (used for "Neutrality violation" when the card carries the red tab).
// NO REPEATS (Adam, 23 Dec 2026, card 17: "states USSR at war twice ... lots of repetition on some cards"). The bold
// lines at the top of a card come from the game; the printed points under them come from the card pack, and often say
// the same thing again. said = the top lines as plain text: a printed point is left out when all but at most one of
// its meaningful words already stand in ONE of those lines (so a point that adds a detail is kept).
const STOPW = new Set("the a an of to in into on at is are up by for and its their your with from as this that it be can may or per one each".split(" "));
const wordsOf = (t) => new Set((String(t).toLowerCase().replace(/<[^>]+>/g, " ").replace(/[−–]/g, "-").replace(/\ballied\b/g, "allies")
  .replace(/\b(?:leans?|drifts?|steps?|moves?)\b/g, "lean").replace(/\bjoins\b/g, "join").replace(/\bunits\b/g, "unit").replace(/\bbattles\b/g, "battle")
  .replace(/\bstarts? at\b/g, "to").replace(/\btowards?\b/g, " ").match(/[a-z]+|\d+/g) || []).filter((w) => !STOPW.has(w)));
// ONE SECTION OF EFFECTS (Adam, 24 Dec 2026: "a lot of cards duplicate from summary to middle text, can we make this 1
// summarised section"). The lines the game itself gives come first; a printed point is added under them only if it
// says something more. Besides the word-for-word check below, a printed point that only restates the battles
// ("Invade Denmark and Norway: up to 2 battles", "Ardennes offensive: up to 2 battles into ..., first battle +1") is a
// repeat when a top line already gives the battles, unless it carries a condition of its own.
const battleRepeat = (point, said) => /\b\d+ battles?\b/.test(point) && said.some((s) => /\b\d+ battles?\b/.test(s))
  && !/\b(?:if|unless|only|winter|naval|landing|by sea|airborne|lose|loses|each|until|after|before|when|while|except|instead|against|frontage)\b/i.test(point)
  && !/[+−-]\d/.test(point.replace(/,?\s*first battle \+\d/i, ""));          // a bonus of its own ("+1 against Italian units") is news: keep it
// (cards 5, 7 and 9, Adam, 24 Dec 2026: "says the same thing in 2 different ways", "says Poland joins the Allies twice",
// "I don't think we need to state things that don't need to happen like the guarantee not being triggered"):
//  - an aside in brackets does not make a repeat new ("Poland joins the Allies (opens an eastern front)");
//  - a point is also a repeat when all but one of its words are found across the top lines taken together;
//  - a point that only says something does NOT happen is left out.
const NONEVENT = /\b(?:is|are) not (?:triggered|affected|changed)\b|\bdoes not trigger\b/i;
const repeats = (point, said) => {
  if (battleRepeat(point, said) || NONEVENT.test(point)) return true;
  // (a bracket that states a rule stays: "(stops at Leaning)", "(and Margarethe isn't in effect)", "(frontage 2)")
  const P = wordsOf(point.replace(/\(([^)]*)\)/g, (m, b) => /stops?\b|can't|cannot|n't\b|\bnot\b|\bonly\b|\bmax\b|\bif\b|unless|until|frontage|level|\d/i.test(b) ? m : " ")); if (P.size < 2 || P.size > 12) return false;
  if (said.some((s) => { const S = wordsOf(s); let miss = 0; for (const w of P) if (!S.has(w)) miss++; return miss <= 1 && P.size - miss >= 2; })) return true;
  const ALL = new Set(said.flatMap((s) => [...wordsOf(s)])); let miss = 0; for (const w of P) if (!ALL.has(w)) miss++;
  return P.size >= 4 && miss <= 1;
};
// UNITS AS SYMBOLS IN THE TOP LINES TOO (Adam, 24 Dec 2026, card 171: "should we use similar to card 3 for conversion. And check
// if any other cards have military conversions, upgrades or downgrades and switch to an arrow form"). The cards with an upgrade
// effect already draw light -> heavy with an arrow; this does the same for the phrases that come as words (Recalled to active
// duty), and puts symbols in place of "1 light + 1 heavy" (Shingle) and "+1 Allied light" (Warsaw rising).
const unitWords = (h, us) => h
  .replace(/^Upgrade (\d+) light to heavy$/, (m, n) => many(UNIT(us, false), +n) + ARROW + many(UNIT(us, true), +n))
  .replace(/\b(\d+) light \+ (\d+) heavy\b/, (m, a, b) => many(UNIT(us, false), +a) + " " + many(UNIT(us, true), +b))
  .replace(/\+(\d+) Allied light\b/, (m, n) => "+ " + many(UNIT(us, false), +n));
// the printed points that are only a key event (see KEY EVENTS GO ON TOP in face()); split as points() splits them
const BIG_WHOLE = new RegExp("^(?:" + BIG.source + ")$");
function keyPoints(text, name, said) {
  if (!text) return [];
  const t = terse(text).replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1"), items = []; let cur = "", depth = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]; cur += ch;
    if (ch === "(") depth++; else if (ch === ")") depth = Math.max(0, depth - 1);
    else if ((ch === "." || ch === ";") && depth === 0 && (i + 1 >= t.length || /\s/.test(t[i + 1]))) { items.push(cur); cur = ""; }
  }
  if (cur.trim()) items.push(cur);
  return items.map((x) => fixPoint(x.trim(), name).replace(/[.;]\s*$/, "").trim()).filter((x) => x && BIG_WHOLE.test(esc(x.replace(/\*/g, ""))) && !repeats(x.replace(/\*/g, ""), said));
}
function points(text, skip = null, vioTab = false, said = [], name = "") {
  if (!text) return "";
  const flavour = [];
  let t = terse(text).replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, (m, a, b) => { flavour.push(b.trim()); return a; });
  const items = []; let cur = "", depth = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]; cur += ch;
    if (ch === "(") depth++; else if (ch === ")") depth = Math.max(0, depth - 1);
    else if ((ch === "." || ch === ";") && depth === 0 && (i + 1 >= t.length || /\s/.test(t[i + 1])) && !/^\s*\d+$/.test(cur.slice(0, -1)))
      { items.push(cur); cur = ""; }
  }
  if (cur.trim()) items.push(cur);
  // keep **bold** whole when a bold run crosses several points
  let open = false;
  const out = items.map((s) => fixPoint(s.trim().replace(/^\*\*\s*$/, ""), name)).filter((s) => s && s !== "**" && !(skip && skip.test(s)) && !repeats(s.replace(/\*/g, ""), said))
    .map((s) => (vioTab ? s.replace(/\.\s+neutrality violation[^.;]*[.;]?\s*$/i, ".") : s))      // the same sentence when it shares a point (Fall Gelb)
    .map((s) => {
    let x = s.replace(/[.;]\s*(\*\*)?$/, "$1"); if (open) x = "**" + x;
    if ((x.match(/\*\*/g) || []).length % 2) { x += "**"; open = !open || !s.endsWith("**") ? true : false; if (s.endsWith("**")) open = false; } else if (s.includes("**")) open = false;
    return ico(x) + `<span>${afterColon(unitTokens(resIcons(big(marked(x)))))}</span>`;
  });
  // (cards 34 and 35, Adam: "change of text and format is jarring") the history note is a quiet line in the same size
  // as the rest, not a paragraph in the dialog's big type
  // THE HISTORY NOTE IS BEHIND AN "i" BUTTON (Adam, 24 Dec 2026: "an information icon, and clicking that brings up
  // historical information about this event/tech, it could save some of the italics explanatory text on the cards").
  // points() no longer prints the note; it leaves it in HISTORY for face() to put behind the button at the foot.
  HISTORY = flavour.join(" ");
  return `<ul class="gc-pts">${out.map((x) => `<li>${x}</li>`).join("")}</ul>`;
}
let HISTORY = "";
// HITLER'S WAR DIRECTIVES (Adam, 25 Dec 2026: "the Axis war plan cards could print their directive number as small flavour text,
// for example Weisung Nr. 21 on Barbarossa"; choice "1" = a small tag on the photo, and the date in the "i" note).
// Only cards whose operation had a numbered directive ("Weisung") carry one; the late-war offensives had none. Numbers and
// dates are from the published list of the directives (Wikipedia, "List of Adolf Hitler's directives", read 25 Dec 2026);
// that list dates Nr. 1 to 1 September 1939, other sources to 31 August 1939.
const DIRECTIVE = { "Fall Weiss": "1", "Fall Gelb": "6", "Weserübung": "10a", "Seelöwe": "16", "Marita": "20", "Barbarossa": "21",
  "Sonnenblume": "22", "Mercury": "28", "Taifun": "35", "Fall Blau I": "41", "Case Anton": "42", "Fall Blau II": "45" };
const CREDITS = new Map();     // picture file name -> { card, line, licence, licence_url, page }
const fileOf = (d) => (d && d.image ? String(d.image).split("/").pop() : "");
// Is this card's photograph shown? Everywhere in Claude's working copy; on the public site only once its credit is on record.
const photoShown = (d) => !!(d && d.image) && (PHOTOS === true || (PHOTOS === "credited" && CREDITS.has(fileOf(d))));
// The credits of the pictures on show, for the Photo credits page: [{ card, line, licence, licence_url, page }], by card name.
export function photoCredits() { return PHOTOS ? [...CREDITS.values()] : []; }
const HIST = new Map();        // card name -> its history note (history.json); the pack's short italic line is the fallback
// One tap on the "i" shows the note over the lower part of that card; the next tap anywhere puts it away.
if (typeof document !== "undefined") document.addEventListener("click", (ev) => {
  const open = document.querySelector(".gc-infobox"), b = ev.target.closest ? ev.target.closest(".gc-info") : null;
  if (open) open.remove();
  if (!b || (open && open.dataset.for === b.dataset.name)) return;
  ev.stopPropagation(); ev.preventDefault();
  const box = document.createElement("div"); box.className = "gc-infobox"; box.dataset.for = b.dataset.name;
  // what happened, and (for a card that lets history go another way) the "what if", kept visibly apart
  box.innerHTML = `<b>${esc(b.dataset.name)}</b>` + (b.dataset.note ? `<div class="gc-infotag real">In history</div><div class="gc-infonote">${esc(b.dataset.note)}</div>` : "") +
    (b.dataset.alt ? `<div class="gc-infoalt"><div class="gc-infotag alt">What if · this did not happen</div><div class="gc-infonote">${esc(b.dataset.alt)}</div></div>` : "") +
    (b.dataset.credit ? `<div class="gc-infotag photo">Photo</div>${b.dataset.shows ? `<div class="gc-infonote">${esc(b.dataset.shows)}</div>` : ""}<div class="gc-infonote credit">${esc(b.dataset.credit)}</div>` : "");   // (the photograph's credit: js/data/credits.json)
  b.closest(".gc").appendChild(box);
}, true);

// The 252 x 352 card itself, from a pack entry d and the engine card c.
//   full = false  the small card in a hand: name, photo, cost, what it is worth, and ONE short line of effect
//   full = true   the big card you get by tapping: the same, plus the card's whole printed text
// Layout (Adam, 20 Dec 2026): the event's COST and its weeks sit in the top right corner, because that is
// what you check most. The resources the card is worth instead ("or play for") are a tab on the photo's top
// left corner, symbols only, no words (Adam, 23 Dec 2026: "option 1, with icons in top left tab").
// st = whether the event can be played right now: { needs: its condition is not met, cost: it can't be paid for }
function face(d, c, full, st = {}) {
  const isEvent = d.side !== "Region" && d.side !== "Friction";
  // NEUTRALITY VIOLATION (Adam, 23 Dec 2026, card 11: "make that more prominent ... red text near top right of card
  // image"). Taken from the game, not from the printed words: an Axis card whose battles may go into a country that is
  // still neutral (engine: neutralViolation(): US opinion +1 for each such country invaded; Poland does not count).
  // The red tab disappears once those countries are no longer neutral, or the US is at war (then it costs nothing).
  const vio = c && isEvent && c.side === A && Array.isArray(c.eff) && !(LIVE && LIVE.flags.us_war)
    ? [...new Set(c.eff.filter((e) => e[0] === "ops" && e[4]).flatMap((e) => e[4]))]
        .filter((n) => n !== "Poland" && (!LIVE || !COUNTRIES[n] || COUNTRIES[n].some((r) => LIVE.reg[r].ctrl === "N")))
    : [];
  const cost = d.cost ? (d.cost.oil + d.cost.materials + d.cost.cash ? tokens(d.cost) : '<span class="gc-free">free</span>') : "";
  // THE DEADLINE, top right under the cost and weeks (Adam, 23 Dec 2026: "should time restrictions for playing go at
  // top right under cost?"): "⌛ Spr 1940" = play it by Spring 1940. Short season names so the box stays narrow.
  // The season is a small picture (Adam: "use autumn winter spring summer symbol ... instead of win etc"): a sprout for
  // spring, a sun for summer, a leaf for autumn, a snowflake for winter; then the year ("41/42" for a winter).
  const sideCode = d.side === "Axis" ? "A" : "L";                                   // whose card this is, for looking up card numbers
  const dirNo = d.side === "Axis" && DIRECTIVE[d.name] ? DIRECTIVE[d.name] : "";     // the directive tag on the photo
  const byM = d.play_by ? String(d.play_by).match(/^(spring|summer|autumn|winter)\s+(.*)$/i) : null;
  const playBy = !d.play_by ? "" : `<span class="gc-by" aria-label="play by ${esc(d.play_by)}">⌛ ${byM ? SEASON_ICON[byM[1].toLowerCase()] + esc(byM[2].replace(/\b19(\d\d)\/(\d\d)/, "$1/$2")) : esc(d.play_by)}</span>`;
  // INSTANT CARDS (Adam, 23 Dec 2026: "should instant cards like regional cards have a lightning symbol in the corner?"):
  // a region card is cashed the moment it is drawn and uses NO week (the rule adopted 21 Dec 2026: market_phase
  // free_regions), so its corner shows a lightning bolt and no clock. Region cards are the only cards the game plays by
  // itself on the draw. (The pack still lists "weeks: 1" for them; that is the printed game, not this one.)
  const corner = d.side === "Region" ? `<span class="gc-costbox gc-instant" aria-label="instant: cashed when drawn, no time"><span class="gc-bolt">${BOLT}</span></span>`
    : `<span class="gc-costbox" aria-label="event cost">${cost ? `<span class="gc-pay">${cost}</span>` : ""}<span class="gc-wk">${CLOCK}${d.weeks}</span></span>`;
  const mapArt = d.side === "Region" ? regionArt(d.region_id) : "";
  // A REGION CARD'S TITLE (Adam, 23 Dec 2026: "remove the starting region word, it's not needed as says region on the
  // line below. And make all heading bands on region cards the same height"): "Region: Romania (Ploesti)" is shown as
  // the title "Romania" over the line "Region · Ploesti", so every region title fits one line on the big card; the
  // band has one fixed height on region cards (cards.css) for the few that still wrap on the small card.
  const rgn = d.side === "Region" ? String(d.name).match(/^(?:Region:\s*)?(.*?)(?:\s*\(([^)]*)\))?$/) : null;
  const art = photoShown(d)
    ? `<div class="gc-art" style="background-image:url('${esc(d.image.replace("images/", "assets/cards/"))}')"></div>${mapArt ? `<span class="gc-inset">${mapArt}</span>` : ""}`   // a region card: its photo, with the region's map in the corner (Adam, 29 Dec 2026: "2 c")
    : mapArt ? `<div class="gc-art map">${mapArt}</div>`
    : `<div class="gc-art none">${d.side === "Region" ? "region card" : d.side === "Friction" ? "fog of war" : "no photo yet"}</div>`;
  // one-shot or lasting: what the GAME does with the card (c.oneShot), not only what the pack printed, so the label
  // is never blank or wrong (Adam, 23 Dec 2026). A dated card shows its "play by" season.
  const once = c && isEvent && RULES.lifespans ? !!c.oneShot : d.lifespan === "one-shot";
  // (Adam, 23 Dec 2026: "I'd prefer the bottom was for new card unlocks".) One-shot or lasting is still worth knowing
  // (does the card come round again?), so it moves to the type line under the title: ★ = one-shot (leaves the game
  // when played), ↻ = lasting (goes to your discard pile and comes back). The big card adds the word.
  const LOOP = '<svg class="gl" viewBox="0 0 16 16" role="img" aria-label="lasting"><path d="M13.200 8.300a5.200 5.200 0 1 1-1.700-4.100" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round"/><path d="M12.100 1.200v3.600H8.500" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const STAR = '<svg class="gl" viewBox="0 0 16 16" role="img" aria-label="one-shot"><path fill="currentColor" d="M8 1.200l2 4.400 4.800.5-3.600 3.200 1 4.700L8 11.600 3.800 14l1-4.700L1.200 6.100 6 5.600z"/></svg>';
  const lifeMark = !isEvent || d.lifespan === "burden" ? "" : once ? STAR : LOOP;
  // (card 12, Adam: "perhaps removing one shot text will fix that, is it needed") the star and the loop say it; no words.
  const lifeWord = !isEvent ? "" : d.lifespan === "burden" ? " · burden" : "";
  // WHAT A CARD UNLOCKS, ALL IN ONE PLACE: the strip at the bottom (Adam, 23 Dec 2026, card 3: "should all card unlocks
  // be at the bottom"). One list: the pack's own unlocks, the tech-tree cards it opens (R.tech_tree), and a country's
  // pack (with where it goes). The opponent's unlocks follow on the big card. The text box keeps only what the card
  // NEEDS first. unlOwn is also shown on the small card, on one line.
  const listOf = (t) => (t && t !== "—" ? t.split(/\s*[;,]\s*(?![^()]*\))/).map((x) => x.trim()).filter(Boolean) : []);
  // (the game puts unlocked cards, a country's pack included, on top of the draw deck: engine unlock(), R.unlock_top)
  // THE UNLOCKS STRIP, TIDIED (Adam, 24 Dec 2026: "B yes tidy up"): a country pack carries the top-of-your-deck picture
  // instead of words, a market card a price tag, and a name that is no card in this game at all ("Soviet border
  // battle", "Black Sea / Straits", "Fall Rot" ...) is left off.
  const isCard = (x) => { const n = plain(x.replace(/\s*\(.*\)\s*$/, "")); return /\bpack$/.test(n) || ALLN.has(n) || [...ALLN].some((k) => k.startsWith(n + " ")); };
  const ownList = listOf(d.unlocks_own).filter(isCard);
  // UNLOCK NUMBERS (Adam, 23 Dec 2026: "might be better to have unlock cards 102, 103 etc rather than name, and number
  // top left of card to help find card"). The pack numbers its 60 unlock cards (101 to 320). An unlocked card that
  // has a number is listed by it: "#102" on the small card, "#102 Marita" on the big one. Things without a number
  // (market upgrades, packs, rule effects) keep their names.
  // A card the pack does not number is not in the unlock stack: it is a market card that this card makes playable.
  const numbered = (x, short) => { const nm = x.replace(/\s*\(.*\)\s*$/, ""), n = unlockNo(nm);
    return n ? `${rowUnlock(nm) ? DEST.row : unlockDest()}<b>#${n}</b>${short ? "" : " " + marked(titles(x))}` : (/\bpack$/i.test(nm) ? unlockDest() : MARKET_CARD.has(plain(nm)) ? DEST.market : "") + marked(titles(x)); };
  const TC = RULES.tech_tree && c && isEvent ? RULES.tech_tree.chains : null;
  // (card 5, Adam: "is it really 2 cards ... with almost same name?" No: the pack says "Type IX", the game's card is "Type IX
  // U-boat", and both were listed. A tech link is added only if the pack's list does not already name that card.)
  const sameCard = (x, n) => { const b = x.replace(/\s*\(.*\)\s*$/, "").toLowerCase(), m = n.toLowerCase(); return b.startsWith(m) || m.startsWith(b); };
  for (const n of TC ? Object.keys(TC).filter((k) => TC[k] === c.name) : []) if (!ownList.some((x) => sameCard(x, n))) ownList.push(n);
  // UNLOCK = FETCH (rules version 5 and 6): the strip lists only cards that are really fetched when this card is played:
  // numbered unlock cards, country packs, and market cards this card leads to (a tech chain or an answer card). A link
  // the card pack prints but the game does not act on (Torch -> Husky, Bombe -> Ultra ...) is left off. Games begun
  // before version 5 have no fetching into the market, so they keep the pack's full list.
  const LINKS = RULES.unlock_market ? { ...(RULES.tech_tree ? RULES.tech_tree.chains : {}), ...(RULES.unlock_market.extra || {}) } : null;
  const fetched = (x) => { const nm = x.replace(/\s*\(.*\)\s*$/, ""); return !LINKS || !!unlockNo(nm) || /\bpack$/i.test(nm) || Object.keys(LINKS).some((k) => LINKS[k] === d.name && sameCard(x, k)); };
  const ownShown = ownList.filter(fetched);
  // THE ERA, bottom right (Adam: "maybe in the bottom right an era one, era two, era three symbol"): I, II or III in a box.
  const eraBadge = isEvent && d.era ? `<span class="gc-era" aria-label="Era ${d.era}">${["", "I", "II", "III"][d.era] || d.era}</span>` : "";
  // THE STRIP AT THE FOOT IS ALWAYS UNLOCKS, so it does not say so (Adam, 24 Dec 2026: "bottom of card is always
  // unlocks so we don't need to state that ... put allied flag at start of line for opponent unlocks" and "we only need
  // to do symbol for first card going to a location followed by rest"). Cards are grouped by where they go: one
  // picture (top of deck, war plan row, market) and then every card going there. A line for the OTHER side's cards
  // starts with the flag of the power they belong to.
  const destOf = (x) => { const nm = x.replace(/\s*\(.*\)\s*$/, ""); if (LINKS && Object.keys(LINKS).some((k) => LINKS[k] === d.name && sameCard(x, k))) return "market";     // fetched into the market, whatever its number
    return unlockNo(nm) ? (rowUnlock(nm) ? "row" : "deck") : /\bpack$/i.test(nm) ? "deck" : (RULES.allied_row || []).includes(nm) ? "row" : "market"; };
  const bare = (x, short, side) => { const nm = x.replace(/\s*\(.*\)\s*$/, ""), n = unlockNo(nm) || pileNoByName(nm, side || (c && c.side) || "A"); return n ? `<span class="gc-un"><b>#${n}</b>${short ? "" : " " + marked(titles(nm))}</span>` : marked(titles(nm)); };   // (the number and the name never part at a line end: Adam, 24 Dec, card 6)
  const grouped = (list, short, side) => ["deck", "row", "market"].map((k) => { const it = list.filter((x) => destOf(x) === k); return it.length ? `<span class="gc-ug">${DEST[k]}${it.map((x) => bare(x, short, side)).join(", ")}</span>` : ""; }).filter(Boolean).join(" ");
  const unlOwn = ownShown.length ? grouped(ownShown, !full) : "";
  const oppList = listOf(d.unlocks_opponent).filter(isCard).filter(fetched);
  const oppFlag = (() => { for (const x of oppList) { const dd = DESIGN.get(`${plain(x.replace(/\s*\(.*\)\s*$/, ""))}|${c && c.side === A ? "L" : A}`); if (dd && dd.power && roundel(dd.power)) return roundel(dd.power); }
    // a country pack has no card of its own name: use that country's flag ("Finland pack"); failing that, the other side's leading power
    for (const x of oppList) { const m = x.match(/^(.*?)\s+pack\b/i); if (m && roundel(m[1])) return roundel(m[1]); }
    return roundel(c && c.side === A ? "UK" : "Germany") || `<b>${c && c.side === A ? "Allies" : "Axis"}:</b>`; })();
  const unl = [unlOwn, oppList.length ? `<span class="gc-uo">${oppFlag}</span> ` + grouped(oppList, false, c && c.side === A ? "L" : "A") : ""].filter(Boolean).join("<br>");
  // A DAMAGED PLOESTI (rules version 11; Adam, 24 Dec 2026: "do we need another damaged version of the card now?"). On the
  // screen one card is enough: after a successful Romanian oil grab the same card shows 1 oil less and the word "damaged"
  // while the Axis holds Romania. (The engine pays by regionPay; this only makes the face agree with it.)
  const dmg = d.side === "Region" && d.region_id === "E16" && LIVE && LIVE.flags && LIVE.flags.ploesti_damaged && LIVE.reg.E16.ctrl === A ? LIVE.flags.ploesti_damaged : 0;
  if (dmg) d = { ...d, symbols: { ...d.symbols, oil: Math.max(0, d.symbols.oil - dmg) } };
  const none = d.symbols.oil + d.symbols.materials + d.symbols.cash === 0;
  // the short line: built from the engine's own effect data, so it says what this game really does
  // (the small card keeps one line; the big card lists the same points one to a line)
  // each effect as a drawing where there is one (gfx), otherwise in a few words with its icon; battles first
  // LANDINGS AND DROPS (Adam, 23 Dec 2026: "yes add an icon"). From the game's own data: an operation whose battles
  // may cross a sea (ops option sea: needs naval level 1 there, never in winter) shows an anchor; one that uses
  // airborne troops (air: ignores the naval track; jump: over one region, Market Garden) shows a parachute.
  const opx = c && isEvent && Array.isArray(c.eff) ? c.eff.filter((e) => e[0] === "ops" && e[5]).map((e) => e[5]) : [];
  // An airborne card also carries "sea" in the data (that is only how its battle crosses the water); it counts as a
  // landing too only when the pack's type line says so (Herkules: "airborne / landing"). Mercury, the drop on Crete,
  // is parachute only (Adam, 23 Dec 2026, card 16).
  const byAir = opx.some((x) => x.air || x.jump);
  // (card 175, Adam, 24 Dec 2026: "is this an amphibious landing and if so treat the card as such like other landing cards")
  // Shingle puts its units ashore by a special effect, not by an operation; it is a landing all the same.
  const landsBySpecial = !!(c && isEvent && Array.isArray(c.eff) && c.eff.some((e) => e[0] === "special" && e[1] === "anzio"));
  const bySea = landsBySpecial || (opx.some((x) => x.sea) && (!byAir || /landing/i.test(d.type || "")));
  // FALL GELB: ONE CARD, TWO PLANS (Adam, 23 Dec 2026, card 12). The game already switches by the date (engine
  // doOps(): R.gelb_all_bonus, R.manstein_from): before Spring 1940 the original plan, +1 in the first battle only;
  // from Spring 1940 the Manstein plan, +1 in every battle. The face now follows the season, as the game does:
  // gelbPlan = null (not this card), false (original plan now) or true (Manstein plan now).
  const gelbFrom = RULES.manstein_from ?? 0;
  const gelbPlan = c && isEvent && c.name === "Fall Gelb" && RULES.gelb_all_bonus ? !!LIVE && LIVE.t >= gelbFrom : null;
  const sum = [], said = [];
  // RULES VERSION 4: no attack in the West before Winter 1939/40 (RULES.gelb_from), said on the two cards it holds back
  // RULES VERSION 25: Strike West first has its own first season (RULES.sw_from, Autumn 1939), one season before Fall Gelb
  const westFrom = c && c.name === "Strike West first" && RULES.sw_from != null ? RULES.sw_from : RULES.gelb_from;
  const westWait = westFrom && c && isEvent && ["Fall Gelb", "Strike West first"].includes(c.name) ? SEASON_NAMES[westFrom] : null;
  // WHAT A CARD NEEDS SITS ON THE PHOTO, BOTTOM LEFT, WITH THE PLAY-BY DATE (Adam, 24 Dec 2026: "all prerequisites like
  // needs Poland neutral etc should be moved to bottom left of card image with season limits"). reqs collects them:
  // the pack's condition, "not before" a season, and the earlier card of a tech chain (ticked once it has been played).
  const reqs = [];
  // "once per game" is not said: a one-use card (the star) is once per game anyway (Adam, 24 Dec, card 19)
  // ... and the country is "Britain" everywhere, never "the UK" (Adam, 24 Dec, card 11: "for consistency")
  const preTxt = d.prerequisite ? d.prerequisite.replace(/;?\s*once per game\b/i, "").replace(/\bthe UK\b/g, "Britain").replace(/\bUK\b/g, "Britain").trim() : "";
  // each condition is one block, so "Channel naval Axis 2+" never parts at a line end (Adam, 24 Dec, card 14)
  if (isEvent && preTxt && preTxt !== "—") for (const part of preTxt.split(/;\s*/).filter(Boolean)) reqs.push(`<span class="gc-rq">${shortNeed(needNo(marked(part), sideCode))}</span>`);
  // A card with a first season AND a last one says so in one line (Adam, 24 Dec, card 7: "isn't it simpler to just state only in
  // ..."): Strike West first can be played in Winter 1939/40 and in Spring 1940, so "only Winter 1939/40 or Spring 1940".
  // A season in a tab is its picture and its year, as the play-by date is (Adam, 24 Dec, card 12: "state from winter 1939/40 and
  // use winter symbol"): "Winter 1939/40" -> snowflake 39/40, "Spring 1940" -> sprout 1940.
  const seasonPic = (name) => { const m = String(name).match(/^(spring|summer|autumn|winter)\s+(.*)$/i); return m ? `<span class="gc-seas" aria-label="${esc(name)}">${SEASON_ICON[m[1].toLowerCase()]}${esc(m[2].replace(/\b19(\d\d)\/(\d\d)/, "$1/$2"))}</span>` : esc(name); };
  const lastT = westWait && c.expiry != null ? c.expiry : null;
  if (westWait && lastT !== null) reqs.push(`<span class="${LIVE && LIVE.t >= westFrom && LIVE.t <= lastT ? "ok" : "wait"}">only ${lastT === westFrom ? "in " + seasonPic(westWait) : seasonPic(westWait) + (lastT === westFrom + 1 ? " or " : " to ") + seasonPic(SEASON_NAMES[lastT])}</span>`);
  else if (westWait) reqs.push(`<span class="${LIVE && LIVE.t >= westFrom ? "ok" : "wait"}">from ${seasonPic(westWait)}</span>`);                       // said = the top lines as words, for points() to drop repeats
  if (isEvent && c && c.eff) {
    const rank = (e) => (e[0] === "ops" ? 0 : e[0] === "special" && e[1] === "secondfront" ? 2 : 1);
    const effs = c.eff.map((e, i) => [e, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    // rules version 32: an effect listed twice (the doubled support cards) is drawn once, with its doubled wording (cardsummary.js TWICE)
    const isDup = (e) => e[0] === "special" && c.eff.filter((x) => x[0] === "special" && x[1] === e[1]).length === 2, seenDup = new Set();
    const effFor = (e) => (isDup(e) ? [e, e] : [e]);
    for (const e of effs) {
      if (isDup(e)) { if (seenDup.has(e[1])) continue; seenDup.add(e[1]); }
      const g1 = gfx(e, c);
      said.push(...summary({ name: c.name, side: c.side, eff: effFor(e) }, RULES).flatMap((y) => y.split(" · ")).map(terse));
      if (g1) { sum.push(`<span class="gg">${g1}</span>`); if (e[0] === "place" && !["industry", "front"].includes(e[3])) { const w = summary({ name: c.name, side: c.side, eff: effFor(e) }, RULES)[0] || ""; const at = w.includes(": ") ? w.slice(w.indexOf(": ") + 2) : ""; if (at) sum[sum.length - 1] = `<span class="gg">${g1}<small class="gs">${esc(terse(at))}</small></span>`; } }
      else for (const x of summary({ name: c.name, side: c.side, eff: effFor(e) }, RULES).flatMap((y) => y.split(" · ")).map(terse).map((y) => (gelbPlan ? y.replace(", first +1", ", each +1") : y)).map((y) => (byAir && !bySea ? y.replace(" by air & sea", " by air") : y))) sum.push(ico(x) + `<span>${afterColon(flagAll(resIcons(big(unitWords(esc(x), c.side !== A && d.soviet_flag ? "S" : c.side)))).replace(/\b([NSW]) (France|Germany|Italy|Africa)\b(?![^<]*>)/g, "$1\u00a0$2")).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")}</span>`);   // "S France" never parts at a line end; a **card name** is bold
    }
    // WHICH REGION IS "MOST THREATENED" (Adam, 25 Dec 2026: "card should say what that region is in advance"): the hold cards
    // (Hold the Line, Hedgehog defence, Fortress order, Army of Epirus) protect the region the game works out, so with a game
    // on the screen the card names that region as it stands NOW. A printed card cannot; it keeps "most threatened".
    if (LIVE && c.eff.some((e) => e[0] === "special" && (e[1] === "hold" || e[1] === "holdany"))) {
      let rid = null; try { rid = LIVE.mostThreatened(c.side, null, true); } catch (err) { rid = null; }
      const rg = rid && REGIONS.find((r) => r.id === rid), k = sum.findIndex((x) => /most threatened region/i.test(x));
      if (rg && k >= 0) sum[k] = sum[k].replace(/<\/span>$/, `<small class="gs gc-now">now: ${flagAll(esc(rg.name))}</small></span>`);
    }
    if (gelbPlan !== null) sum.push(gelbPlan ? `<span class="gc-tech">Manstein plan: +1 in every battle</span>`
      : `<span class="gc-tech">Original plan now · from ${esc(SEASON_NAMES[gelbFrom] || "")}: Manstein plan, +1 in every battle</span>`);
    if (gelbPlan !== null && LIVE && LIVE.flags.mechelen) sum.push(`<span class="gc-tech wait">Plans captured (Mechelen): every battle −1</span>`);
    if (vio.length) sum.push(usTrack(LIVE ? LIVE.us : 0, vio.length, RULES.us_war_at ?? 12) + (vio.length > 1 ? `<small class="gs">(+1 for each neutral invaded)</small>` : ""));
    if (!c.eff.length) sum.push(ico("") + `<span>No effect in this version yet</span>`);
    // THE TECHNOLOGY TREE ON THE CARD (Adam, 23 Dec 2026: "should production cards state what tech card they have
    // opened up"): "Opens: ..." on the earlier card, "Needs: ..." on the later one (a tick once it has been played).
    const T = RULES.tech_tree ? RULES.tech_tree.chains : null;
    if (T) {
      const done = (n) => !!(LIVE && LIVE.stats && LIVE.stats.played[n]);
      if (T[c.name]) reqs.push(`<span class="${done(T[c.name]) ? "ok" : "wait"}">${done(T[c.name]) ? "✓ " : ""}${withNo(esc(title(T[c.name])), sideCode)}${done(T[c.name]) ? " played" : RULES.tech_tree.mode === "strict" ? " played first" : " played, or +1 materials"}</span>`);

    }
  }
  // CARD-BY-CARD WORDING (Adam's review). JOIN[name] = { add: words joined to the last top line, drop: printed points it
  // replaces }. Card 4 (24 Dec 2026: "too wordy on last sentence, just join to previous line stating, with +1 defence this
  // season"). NOTE: the +1 defence is on the printed card but the game does not apply it yet.
  // AN ONGOING EFFECT IS NAMED IN THE TOP RIGHT TAB (Adam, 24 Dec 2026: "for cards that grant ongoing effects, should we make that
  // text in top right ... to make it easier to track"; "1, and shall we get rid of the other non ongoing effects words in the
  // top right now?"). The tab holds the effect in a few words. The landing / airborne tab keeps its unit symbol but no word,
  // and sits under it; the "Neutrality violation" words are gone (the US opinion line says it). Only effects the GAME applies
  // are listed: the two "second Reserve slot" cards are left out because the game does something else with them.
  const quality = c && isEvent && Array.isArray(c.eff) ? Math.max(0, ...c.eff.filter((e) => e[0] === "upg" && e[2] > 1).map((e) => e[2]), ...c.eff.filter((e) => e[0] === "special" && /^q[23]$/.test(e[1])).map((e) => +e[1][1])) : 0;   // (Tiger sets it by a special: "q3")
  // (rules version 36: a defence card is laid face down; the tab says so)
  const ongoing = !c || !isEvent ? "" : quality ? `Armour quality ${quality}` : ONGOING[c.name] || (RULES.polish_guess && POLISH[c.name] ? "Laid at set-up" : RULES.planted && RULES.plant_return && (isDefenceCard(c) || (RULES.deception_laid && isDeceptionCard(c))) ? "Laid face down" : RULES.secret_projects && projectOf(c, c.side) ? "Secret project" : "");
  // the tab says it INSTEAD of the body: the same words are taken out of the top lines (and "Stays face up" out of the notes)
  if (quality) { for (let i = 0; i < sum.length; i++) sum[i] = sum[i].replace(/<small class="gs">armour quality \d<\/small>/, ""); for (let i = sum.length - 1; i >= 0; i--) if (/>Armour quality \d</.test(sum[i])) sum.splice(i, 1); }
  if (ongoing && ONGOING_DROP[c.name]) for (let i = sum.length - 1; i >= 0; i--) if (ONGOING_DROP[c.name].test(sum[i].replace(/<[^>]+>/g, ""))) sum.splice(i, 1);
  // KEY EVENTS GO ON TOP, ON BOTH FACES (Adam, 24 Dec 2026, cards 116 and 117: "move the bottom line up above the italics text";
  // "should that line about 3 countries joining axis be added to the smaller card version, it seems pretty significant"). A printed
  // point that is nothing but a country joining a side, going to war, surrendering or falling (the red bold phrases) becomes
  // a top line: above the italic notes on the big card, and on the small card too. points() then leaves it out (said).
  if (isEvent) for (const k of keyPoints(noRowText(reword(d)), d.name, said)) { sum.push(`${ico(k)}<span>${flagAll(big(marked(k)))}</span>`); said.push(k.replace(/\*/g, "")); }
  const join = JOIN[d.name];
  // The words go INSIDE the line's own span: as a second span beside it they became a second column, far to the right (Adam, 24 Dec).
  if (join && sum.length) { const w = `<small class="gs gc-with">${join.tokens ? unitTokens(esc(join.add)) : esc(join.add)}</small>`, x = sum[sum.length - 1]; sum[sum.length - 1] = x.endsWith("</span>") ? x.slice(0, -7) + w + "</span>" : x + " " + w; }
  const line = full ? `<ul class="gc-pts">${sum.map((x) => `<li>${x}</li>`).join("")}</ul>` : sum.map((x) => `<span class="gc-pt">${x}</span>`).join("");
  const text = `${!isEvent && preTxt && preTxt !== "—" ? `<div class="gc-pre">Needs: ${preTxt.split(/;\s*/).filter(Boolean).map((x) => needNo(marked(x), sideCode)).join("; ")}</div>` : ""}${points(noRowText(reword(d)), new RegExp((vio.length ? "^\\**\\s*neutrality violation\\b|" : "") + (gelbPlan !== null ? "^(?:Original|Manstein) plan\\b|" : "") + "\\bpack into the (?:Axis|Allied) discard pile\\b" + (join ? "|" + join.drop : ""), "i"), vio.length > 0, said, d.name)}`;   // the red tab on the photo already says it (Adam, 23 Dec 2026)
  const textNo = replNo(text, sideCode);                                     // "Replaces #M105 Romania joins"
  const infoBtn /* after text: points() has just set HISTORY for this card. A span, not a button: the whole card sits inside a button */ = full && (HIST.get(d.name) || HISTORY || (photoShown(d) && CREDITS.has(fileOf(d)))) ? `<span role="button" tabindex="0" class="gc-info" data-name="${esc(title(d.name))}" data-credit="${esc(photoShown(d) && CREDITS.has(fileOf(d)) ? CREDITS.get(fileOf(d)).line : "")}" data-shows="${esc(photoShown(d) && CREDITS.has(fileOf(d)) ? CREDITS.get(fileOf(d)).shows || "" : "")}" data-note="${esc((HIST.get(d.name) || {}).real || HISTORY)}" data-alt="${esc((HIST.get(d.name) || {}).whatif || "")}" aria-label="History of ${esc(title(d.name))}">i</span>` : "";
  const body = isEvent
    ? `<div class="gc-sum">${line}</div>${full ? `<div class="gc-print">${textNo}</div>` : ""}`
    : (full || d.side === "Friction" ? text : "");
  // NOT PLAYABLE NOW (Adam, 21 Dec): a card whose condition isn't met is shaded with a "Not yet" banner;
  // a card that can't be paid for has its cost box in red. It can still be played for resources.
  // st.over (a reason, such as "France has fallen"): the event can never be played again, so the banner says so.
  // strict tech tree: the earlier card this one still waits for (shown on the "Not yet" banner)
  const TT = RULES.tech_tree && RULES.tech_tree.mode === "strict" && c && isEvent ? RULES.tech_tree.chains : null;
  const techWait = TT && TT[c.name] && !(LIVE && LIVE.stats && LIVE.stats.played[TT[c.name]]) ? TT[c.name] : null;
  const needs = st.over ? `<div class="gc-notyet"><b>Event over</b><span>${st.over}</span></div>`
    : st.needs ? `<div class="gc-notyet"><b>Not yet</b>${westWait && LIVE && LIVE.t < westFrom ? `<span>Not before ${esc(westWait)}</span>` : techWait ? `<span>Needs ${esc(title(techWait))} played first</span>` : preTxt && preTxt !== "—" ? `<span>${marked(preTxt)}</span>` : ""}</div>` : "";
  // A REGION CARD'S BAND SHOWS WHO HOLDS THE REGION NOW (Adam, 23 Dec 2026: "3 but if printed out they would all be
  // brown"): Axis grey, Allied blue, Soviet red (a Soviet home region or one the USSR occupies, the same rule the map
  // uses), and brown while the region is neutral or when there is no game to look at. The printed card is brown.
  const holdReg = d.side === "Region" && LIVE && LIVE.reg ? LIVE.reg[d.region_id] : null;
  const hold = !holdReg ? "" : holdReg.ctrl === A ? " hold-A" : holdReg.ctrl === "L" ? (NATION[d.region_id] === "SU" || LIVE.flags["soviet_" + d.region_id] ? " hold-S" : " hold-L") : "";
  return `<div class="gc ${d.side}${d.soviet_flag && d.side !== "Region" ? " soviet" : ""}${hold}${full ? " full" : " mini"}${st.needs || st.over ? " needs" : ""}${st.cost && !st.over ? " short" : ""}">${needs}
    <div class="gc-band">${d.unlock_number ? `<span class="gc-left"><span class="gc-no" aria-label="unlock card number ${esc(d.unlock_number)}">#${esc(d.unlock_number)}${rowUnlock(d.name) ? DEST.row : unlockDest()}</span>${roundel(d.power)}</span>` : d.side === "Region" ? (pileNo(c) ? `<span class="gc-left"><span class="gc-no" aria-label="card number ${pileNo(c)}">#${pileNo(c)}</span><span class="gc-rr">${regionRoundels(d.region_id)}</span></span>` : regionRoundels(d.region_id)) : c && (c.where === "row" || (RULES.allied_row || []).includes(c.name)) ? `<span class="gc-left"><span class="gc-no">${pileNo(c) ? "#" + pileNo(c) : ""}${DEST.row}</span>${roundel(d.power)}</span>` : pileNo(c) ? `<span class="gc-left"><span class="gc-no" aria-label="card number ${pileNo(c)}">#${pileNo(c)}</span>${roundel(d.power)}</span>` : roundel(d.power)}
      <div class="gc-title"><div class="gc-name${rgn && rgn[1].length > 20 ? " tight" : ""}">${esc(rgn ? rgn[1] : title(d.name))}</div><div class="gc-type">${lifeMark}${esc(noRowType(d.type))}${rgn && rgn[2] ? " · " + esc(rgn[2]) : ""}${dmg ? ' · <b class="gc-dmg">damaged</b>' : ""}${gelbPlan ? " · Manstein plan" : ""}${full ? lifeWord : ""}</div></div>
      ${corner}</div>
    <div class="gc-artwrap${dirNo ? " has-dir" : ""}">${art}${dirNo ? `<div class="gc-dirtab" aria-label="Führer Directive No. ${dirNo}">Weisung Nr. ${dirNo}</div>` : ""}${(lastT === null && playBy) || reqs.length ? `<div class="gc-bytab">${reqs.length ? `<span class="gc-req"><b>Needs</b> ${reqs.join("; ")}</span>` : ""}${lastT !== null ? "" : playBy}</div>` : ""}${ongoing ? `<div class="gc-ontab" aria-label="Ongoing effect: ${esc(ongoing)}"><b class="gc-oninf">∞</b>${resIcons(esc(ongoing))}</div>` : ""}${bySea || byAir ? `<div class="gc-modetab${ongoing ? " low" : ""}" aria-label="${bySea && byAir ? "A landing from the sea with airborne troops" : bySea ? "A landing from the sea" : "An airborne drop"}">${bySea ? UNIT_SEA(c.side !== A && d.soviet_flag ? "S" : c.side) : ""}${byAir ? UNIT_AIR(c.side !== A && d.soviet_flag ? "S" : c.side) : ""}</div>` : ""}${none ? "" : `<div class="gc-playtab" aria-label="${isEvent ? "or play it for these resources" : "play it for these resources"}">${tokens(d.symbols)}</div>`}</div>
    <div class="gc-body">${body}</div>
    ${(full ? unl : unlOwn) || eraBadge || infoBtn ? `<div class="gc-foot">${full ? `<span class="gc-unl">${unl}</span>` : `<span class="gc-unl one">${unlOwn}</span>`}${infoBtn}${eraBadge}</div>` : ""}
    </div>`;       // (the loose red star on Soviet cards is gone: it sat on the cost box; the red band and the Soviet flag at the left already mark them. Adam, 23 Dec 2026, card 108)
}

// A card the pack does not know (should not happen): a plain face from the engine's own data.
function plainDesign(c) {
  return { name: c.name, side: c.side === A ? "Axis" : "Allies", era: c.era, power: "", type: c.kind, value: c.sym[0] + c.sym[1] + c.sym[2],
    symbols: { oil: c.sym[0], materials: c.sym[1], cash: c.sym[2] }, cost: { oil: c.cost[0], materials: c.cost[1], cash: c.cost[2] },
    weeks: "?", lifespan: c.oneShot ? "one-shot" : "lasting", effect: "", image: null };
}

// HTML for an engine card c. attrs is put on the outer box (the screen uses it to know which card was tapped).
// full = true draws the big card with its whole printed text; otherwise the small card with the one short line.
export function cardFace(c, attrs = "", full = false, st = {}) {
  const d = design(c) || plainDesign(c);
  return `<button type="button" class="gcbox" ${attrs} aria-label="${esc(d.name)}${full ? "" : ": tap for the full card"}">${face(d, c, full, st)}</button>`;
}

// Long rules text: shrink it a little until it fits its box (the pack's own trick). Only works on cards that are showing.
// (Adam, 23 Dec 2026, card 12: "not enough room for text".) In three steps, so that no words are ever cut off: the
// words shrink a little (to 9.5px); if that is not enough the PHOTO gets shorter (down to a 56px strip); only then do
// the words shrink further.
export function fitCardText(root) {
  // TITLES ON ONE LINE (Adam, 24 Dec 2026): a title too long for its line is set smaller, down to 80% of its size; only
  // if it still does not fit is it allowed onto a second line (the heading keeps its fixed height either way).
  for (const n of root.querySelectorAll(".gc-name")) {
    n.style.fontSize = ""; n.style.whiteSpace = "nowrap";
    const base = parseFloat(getComputedStyle(n).fontSize); let f = base;
    while (n.scrollWidth > n.clientWidth + 0.5 && f > base * 0.8) { f -= 0.25; n.style.fontSize = f + "px"; }
    if (n.scrollWidth > n.clientWidth + 0.5) { n.style.whiteSpace = ""; n.style.fontSize = base * 0.9 + "px"; }      // two lines, a little smaller, still inside the fixed heading
  }
  for (const b of root.querySelectorAll(".gc-body")) {
    const art = b.parentElement.querySelector(".gc-art"), over = () => b.scrollHeight > b.clientHeight + 1;
    let f = 11; b.style.fontSize = ""; if (art) art.style.height = "";
    while (over() && f > 9.5) { f -= 0.5; b.style.fontSize = f + "px"; }
    if (art && over()) { let h = art.offsetHeight; while (over() && h > 56) { h -= 6; art.style.height = h + "px"; } }
    while (over() && f > 7.5) { f -= 0.5; b.style.fontSize = f + "px"; }
    // THE NEEDS TAB COMES DOWN OFF THE PICTURE WHERE THERE IS ROOM (Adam, 24 Dec 2026: "is there room to push the needs box and
    // text below it down more off the image it's partially blocking? If so move it down as much as you can"). The tab sits over
    // the foot of the picture; whatever height the text box has to spare is used to slide the tab (and the text under it)
    // down, at most by the tab's own height, when it is clear of the picture altogether.
    const tab = b.parentElement.querySelector(".gc-bytab");
    b.style.paddingTop = ""; if (tab) tab.style.transform = "";
    if (tab && !over()) {
      const k = b.getBoundingClientRect().height / (b.offsetHeight || 1);          // the card may be drawn scaled (the big card)
      // (scrollHeight is never less than the box, so the text's own height is measured: from the top of the box to the foot of its last line)
      const rg = document.createRange(); rg.selectNodeContents(b);
      const used = b.childNodes.length ? (rg.getBoundingClientRect().bottom - b.getBoundingClientRect().top) / (k || 1) : parseFloat(getComputedStyle(b).paddingTop);
      const spare = b.clientHeight - used - 2, shift = Math.max(0, Math.min(tab.offsetHeight, Math.floor(spare)));
      if (shift >= 2) { tab.style.transform = `translateY(${shift}px)`; b.style.paddingTop = `${parseFloat(getComputedStyle(b).paddingTop) + shift}px`; if (over()) { tab.style.transform = ""; b.style.paddingTop = ""; } }
    }
  }
}
