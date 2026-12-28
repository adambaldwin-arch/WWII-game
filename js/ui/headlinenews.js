// The headlines expansion on the screen: each headline as a newspaper cutting, with what it means.
//   why  the rule in plain words: why this headline matters
//   now  worked out from the game as it stands BEFORE the headline takes effect ("Axis oil 3 → 4")
// (The rules themselves are in js/engine/headlines.js; this file only writes about them.)
import { A, L } from "../engine/map.js";

const RES = ["oil", "materials", "cash"], WHO = { A: "Axis", L: "Allied", S: "Soviet" };
const res = (s, i, d) => (g) => `${WHO[s]} ${RES[i]}: ${g.res[s][i]} → ${Math.max(0, g.res[s][i] + d)}.`;
const lvl = (v) => (v < 0 ? `Axis ${-v}` : v > 0 ? `Allied ${v}` : "even");
const trk = (k, name, s) => (g) => { const v = g.track[k], w = Math.max(-3, Math.min(3, v + (s === A ? -1 : 1))); return w === v ? `${name} is already at ${lvl(v)}: no change.` : `${name}: ${lvl(v)} → ${lvl(w)}.`; };
const holds = (r) => (g) => { const d = g.reg[r], s = d.ctrl, n = s === A || s === L ? d.u[s][0] + d.u[s][1] : d.gar || 0; return `${d.name} is ${s === A ? "Axis" : s === L ? "Allied" : "neutral"}, ${n ? `with ${n} unit${n === 1 ? "" : "s"} defending` : "with no units in it"}.`; };
const cost = (name) => (g) => { const c = g.allCards.find((x) => x.name === name); if (!c) return ""; const k = c.cost.map((n, i) => (n ? `${n} ${RES[i]}` : "")).filter(Boolean).join(", "); return `${name} normally costs ${k || "nothing"}.`; };
const join = (...fs) => (g) => fs.map((f) => f(g)).filter(Boolean).join(" ");

export const HL_NEWS = {
  "Czech arsenal seized": { head: "Skoda Works in German Hands", why: "Heavy units roll better dice than light ones, so Germany's opening attacks hit harder.", now: (g) => `Germany starts with ${Object.values(g.reg).reduce((n, d) => n + d.u.A[1], 0)} heavy units; this makes 2 more.` },
  "Polish mobilisation delayed": { head: "Warsaw Told: Do Not Provoke Berlin", why: "A +1 on the first battle makes a quick conquest of Poland much more likely.", now: holds("E1") },
  "Westwall": { head: "Siegfried Line Declared Complete", why: "France cannot easily strike into Germany while the Axis is busy in the East.", now: holds("G2") },
  "Four-Year Plan stockpiles": { head: "Reich Fuel Reserves Full", why: "Oil pays for Moves, big operations and the upkeep of air and naval tracks.", now: res(A, 0, 1) },
  "Legion Condor veterans": { head: "Spain's Veterans Come Home", why: "A +1 on the first battle of Fall Gelb, the attack through the Low Countries into France.", now: holds("W3") },
  "German–Soviet credit agreement": { head: "Berlin and Moscow Sign Trade Deal", why: "Materials build units, and the trade agreement card then keeps Soviet oil and grain flowing for free.", now: join(res(A, 1, 1), cost("German-Soviet Trade Agreement")) },
  "Appeasement lingers": { head: "“Peace Is Still Possible,” Says London", why: "Materials build units: the Allies start two light units (or one heavy) short.", now: res(L, 1, -2) },
  "Military Training Act": { head: "Britain Calls Up Its Young Men", why: "Materials build units: two more light units, or one heavy, before the storm breaks.", now: res(L, 1, 2) },
  "Anglo-Polish alliance": { head: "Britain Signs Pact with Poland", why: "A −1 on the first battle makes it likelier that Poland holds for a season, costing Germany time.", now: holds("E1") },
  "Roosevelt's appeal": { head: "Roosevelt Appeals to the Dictators", why: "A little of everything: materials for a unit and cash for cards from the market.", now: join(res(L, 1, 1), res(L, 2, 1)) },
  "Gleiwitz incident": { head: "“Polish Attack” on German Radio Station", why: "The Axis nearly always play Fall Weiss in 1939, so this is 2 materials for the Allies in all but name.", now: res(L, 1, 2) },
  "Einstein–Szilárd letter": { head: "Scientists Warn the President", why: "The first step on the Allied nuclear track comes cheaper.", now: cost("Uranium Committee") },
  "Khalkhin Gol": { head: "Zhukov Routs Japanese on Mongolian Border", why: "The Soviet stockpile grows while the USSR is at peace, and the Siberian divisions come cheaper when needed.", now: join(res("S", 1, 1), cost("Siberian reserves")) },
  "Polish Enigma handover": { head: "Polish Codebreakers Share a Secret", why: "Bombe is the Allies' intelligence card; it comes cheaper.", now: cost("Bombe") },

  "Operation Drumbeat": { head: "U-Boats Strike off American Coast", why: "The Atlantic track decides how much of the Allies' income gets through, and whether America's army can cross.", now: trk("atl", "Atlantic naval", A) },
  "Second Battle of Kharkov": { head: "Red Army Offensive Ends in Disaster", why: "One Soviet heavy unit is lost before the summer campaign begins.", now: holds("E13") },
  "Fall of Tobruk": { head: "Tobruk Falls: 33,000 Prisoners", why: "For one season the Axis attack into Egypt at +1. Take Egypt and Suez is cut.", now: holds("M11") },
  "Sevastopol falls": { head: "Sevastopol Falls After 250-Day Siege", why: "The disputed Black Sea region becomes Axis outright.", now: holds("E12") },
  "Malta under siege": { head: "Malta: 3,000 Raids and Counting", why: "Oil pays for Allied Moves, operations and track upkeep.", now: res(L, 0, -1) },
  "Channel Dash": { head: "German Battleships Run the Channel", why: "The Channel track guards Britain against invasion and, later, carries Overlord.", now: trk("ch", "Channel naval", A) },
  "Leuna synthetic fuel": { head: "Synthetic Fuel Output at Record", why: "Oil is the Axis's scarcest resource in the middle years.", now: res(A, 0, 1) },
  "Soviet factories relocated": { head: "Whole Factories Moved Beyond the Urals", why: "Three materials is three light units for the Eastern Front.", now: res(L, 1, 3) },
  "Malta holds": { head: "Convoy Reaches Malta: Island Fights On", why: "For a year, attacks on Malta are at −1 and Herkules, the invasion of Malta, costs 1 more.", now: join(holds("M4"), cost("Herkules")) },
  "Ultra in the desert": { head: "Eighth Army “Reads Rommel's Mail”", why: "For one season every Axis attack in Libya, Egypt and French North Africa is at −1.", now: holds("M11") },
  "Arcadia Conference": { head: "Churchill in Washington: “Germany First”", why: "Materials for a unit and cash for the market.", now: join(res(L, 1, 1), res(L, 2, 1)) },
  "Thousand-bomber raid": { head: "1,000 Bombers Over Cologne", why: "The Bombing track cuts German production as it climbs.", now: (g) => `Bombing of Germany: ${g.track.bomb} → ${Math.min(6, g.track.bomb + 1)}.` },
  "Arctic convoys get through": { head: "Murmansk Convoy Fights Its Way In", why: "Oil for the Allies while the Arctic route stays open.", now: res(L, 0, 1) },
  "St Nazaire raid": { head: "Commandos Wreck Great Dock at St Nazaire", why: "The Atlantic track decides how much Allied income gets through.", now: trk("atl", "Atlantic naval", L) },

  "Rommel's Atlantic Wall": { head: "Rommel Inspects the Atlantic Wall", why: "Overlord's first battle, the landing itself, is at −1.", now: holds("W2") },
  "Panzer reserve in the West": { head: "Panzer Divisions Held Near Paris", why: "A light unit in Northern France becomes heavy, ready to meet the invasion.", now: holds("W2") },
  "V-1 sites ready": { head: "Flying Bombs Fall on London", why: "Materials build Allied units.", now: res(L, 1, -1) },
  "Fighter Programme": { head: "Fighter Output Soars Despite the Bombing", why: "The Bombing track falls a step, so German production recovers.", now: (g) => `Bombing of Germany: ${g.track.bomb} → ${Math.max(0, g.track.bomb - 1)}.` },
  "Margarethe": { head: "German Troops Occupy Hungary", why: "For a year the Allied card Hungary defects costs 1 more cash.", now: join(holds("E15"), cost("Hungary defects")) },
  "Fuel stockpile": { head: "Reich Hoards Fuel for the Decisive Battle", why: "Oil for one more Move or operation in the last year.", now: res(A, 0, 1) },
  "Gothic Line": { head: "Kesselring Digs In Across Italy", why: "For one season Allied attacks into Northern Italy are at −1.", now: holds("M1") },
  "Fortitude": { head: "Patton's “Army” Massing Opposite Calais", why: "Overlord's first battle, the landing itself, is at +1.", now: holds("W2") },
  "Maskirovka": { head: "Quiet on the Central Front, Berlin Believes", why: "Bagration's first battle is at +1.", now: () => "" },
  "French Resistance": { head: "Rail Lines Cut Across France", why: "For one season the Axis cannot move units into Northern France: no reinforcements for the landing beaches.", now: holds("W2") },
  "Mulberry harbours": { head: "Floating Harbours Towed to France", why: "Oil and materials to feed the invasion.", now: join(res(L, 1, 1), res(L, 0, 1)) },
  "Big Week": { head: "Six Days of Raids on German Aircraft Plants", why: "Air superiority gives an extra die in battles in that theatre.", now: trk("wair", "Western air", L) },
  "Transportation Plan": { head: "Bombers Wreck French Railways", why: "For one season Axis Moves into France cost 1 more oil.", now: (g) => `The Axis hold ${g.res.A[0]} oil.` },
  "Oil campaign begins": { head: "Bombers Hit Ploesti and Leuna", why: "Oil is what the Axis runs out of first.", now: res(A, 0, -1) },
};
