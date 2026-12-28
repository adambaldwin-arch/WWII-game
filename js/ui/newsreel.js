// THE NEWSREEL (flavour only: it changes no rule). Adam, 22 Dec 2026: "some historical narrative at the start of
// the game outlining the world tension, and pre-canned narratives between seasons depending on game state".
//   opening(side)        the scene in August 1939, shown when a new game starts
//   facts(g)             a small snapshot of the game: who is at war, who holds the famous places, the tracks
//   dispatch(g, before)  a short newspaper piece for the start of a season: what changed since the last one
//                        (compared with the snapshot "before"), how the war stands, and what really happened then
// For VB programmers: NEWS is a table of rules. Each row has a test ("did this just happen?") and the words to
// print if it did. The rows are in order of importance; the first few that pass are printed.
import { A, L, SEASON_NAMES } from "../engine/map.js";

export function opening(side) {
  const you = side === A ? "You lead Germany and Italy. The plan for Poland, Fall Weiss, is on your desk, and the clock is running: the Allies grow stronger every year that the war lasts."
    : side === L ? "You lead Britain and France, and in time the Soviet Union and the United States. You are not ready. Hold on, buy time, and bring the great powers in."
    : "The computer will play both sides. Watch how the war unfolds.";
  return { kicker: "Europe, August 1939", title: "The last summer of peace", paras: [
    "Twenty years after the Great War, Europe is arming again. Germany, humiliated at Versailles and broken by the Depression, has followed Adolf Hitler since 1933. He has rebuilt the army, marched into the Rhineland, and in 1938 absorbed Austria.",
    "At Munich that autumn, Britain and France gave him the Sudetenland in exchange for a promise of peace. In March 1939 he took the rest of Czechoslovakia anyway. Appeasement was finished: Britain and France guaranteed Poland, the next country on his map.",
    "Italy has tied itself to Germany in the Pact of Steel. The United States watches from across the Atlantic, determined to stay out. And on 23 August the unthinkable: Germany and the Soviet Union, sworn enemies, sign a non-aggression pact. Poland now stands alone between them.",
    you ] };
}

// What really happened in each of the game's 24 seasons (Summer 1939 … Spring 1945).
const REAL = [
  "Germany invaded Poland on 1 September. Britain and France declared war two days later.",
  "Poland was overrun within five weeks and divided between Germany and the Soviet Union. The West settled into the “Phoney War”.",
  "The Soviet Union attacked Finland, which held out until March. The Western Front stayed quiet.",
  "Germany seized Denmark and Norway in April, then struck west on 10 May. The British army escaped from Dunkirk.",
  "France signed an armistice on 22 June. Italy joined the war, and the Battle of Britain was fought over southern England.",
  "The Blitz on London began. Italy invaded Egypt and Greece, and Germany, Italy and Japan signed the Tripartite Pact.",
  "The British routed the Italians in Libya. Rommel landed at Tripoli, and America passed Lend-Lease.",
  "Germany overran Yugoslavia and Greece, and took Crete from the air. The Bismarck was sunk.",
  "Germany invaded the Soviet Union on 22 June. By the end of the summer Smolensk had fallen and Leningrad was being cut off.",
  "Kiev fell, and the German drive on Moscow began in the mud of October.",
  "The Red Army threw the Germans back from Moscow. Japan attacked Pearl Harbor, and Germany declared war on the United States.",
  "U-boats ravaged shipping off the American coast. A Soviet offensive at Kharkov failed, and a thousand bombers raided Cologne.",
  "Tobruk fell and Rommel reached El Alamein. In Russia the Germans drove for Stalingrad and the oil of the Caucasus.",
  "Montgomery won at El Alamein, the Allies landed in French North Africa, and the Red Army surrounded the Germans at Stalingrad.",
  "The German Sixth Army surrendered at Stalingrad. At Casablanca the Allies demanded unconditional surrender.",
  "The Axis armies in Tunisia surrendered, and the U-boats were pulled out of the North Atlantic.",
  "Germany lost the great tank battle at Kursk. The Allies landed in Sicily, and Mussolini fell.",
  "Italy surrendered and the Allies landed on the mainland. The Red Army retook Kiev; Churchill, Roosevelt and Stalin met at Tehran.",
  "The siege of Leningrad was lifted after nearly 900 days. The Allies landed at Anzio.",
  "The Red Army freed the Crimea and Monte Cassino fell. Allied bombers wrecked the French railways ahead of the invasion.",
  "The Allies landed in Normandy on 6 June. In the East, Operation Bagration destroyed a German army group, and Paris was freed.",
  "The airborne gamble at Arnhem failed. Romania and Bulgaria changed sides, and the Warsaw Rising was crushed.",
  "Germany's last offensive, in the Ardennes, was beaten back. The Red Army stormed from the Vistula to the Oder.",
  "The Allies crossed the Rhine, the Red Army took Berlin, and Germany surrendered on 8 May 1945.",
];

const SOVIET = ["E6", "E8", "E9", "E10", "E11", "E12", "E13", "E14"];
export function facts(g) {
  const f = g.flags, c = (r) => g.reg[r].ctrl;
  return {
    t: g.t, vp: g.vp - 2, us: g.us, nucA: g.nuc.A, nucL: g.nuc.L,
    west: !!f.west_war, france: !!f.france_fallen, italy: !!f.italy_war, ussr: !!f.ussr_war, usa: !!f.us_war, poland: !!f.poland_attacked,
    ctrl: Object.fromEntries(Object.keys(g.reg).map((r) => [r, c(r)])),
    track: { ...g.track },
    joined: ["Spain", "Sweden", "Turkey"].map((n) => f["joined_" + n] || ""),
    lost: SOVIET.filter((r) => c(r) === A).length,
  };
}

// took(r, s): region r has just passed to side s
const took = (r, s) => Object.assign((n, b) => n.ctrl[r] === s && b.ctrl[r] !== s, { r });   // (.r = the region the rule is about)
const now = (k) => (n, b) => n[k] && !b[k];
// The rules, most important first: [test, headline, sentence]
const NEWS = [
  [took("G1", L), "Berlin falls", "Allied soldiers are in Berlin. The Reich that was to last a thousand years is dying in its own capital."],
  [took("W1", A), "Invasion!", "German troops are ashore in Britain. For the first time in nine centuries an invader holds English soil."],
  [took("E9", A), "Moscow falls", "The swastika flies over the Kremlin. The Soviet government has fled east, and the world asks whether Russia can fight on."],
  [now("usa"), "America at war", "The United States has entered the war. Its factories can out-build every other power combined, if its armies can be brought across the ocean in time."],
  [now("ussr"), "War in the East", "Germany and the Soviet Union are at war. Their pact lies in pieces, and the largest armies ever assembled are marching across a front a thousand miles long."],
  [now("france"), "France has fallen", "France is beaten. German troops parade down the Champs-Élysées, and Britain fights on alone behind the Channel."],
  [(n, b) => n.france && took("W2", L)(n, b), "France liberated", "Allied armies have broken into Northern France. Church bells ring in towns that have waited years for this day."],
  [took("W2", A), "Northern France lost", "The Germans hold Northern France, and the Channel ports lie open before them."],
  [now("west"), "War!", "Britain and France have declared war on Germany. Gas masks are handed out in London and Paris, and the children are sent to the country."],
  [now("italy"), "Italy joins the war", "Mussolini has led Italy into the war at Germany's side. The Mediterranean is now a battlefield."],
  [took("M1", L), "Italy invaded", "The Allies are in Northern Italy, and the Axis is being pulled apart at its southern end."],
  [took("M2", L), "Allies land in Italy", "Allied troops hold Southern Italy. The first of the Axis homelands has been breached."],
  [took("E13", A), "The Volga reached", "German tanks stand on the Volga. Stalin has ordered: not one step back."],
  [took("E13", L), "Victory on the Volga", "The Red Army has retaken the Don and Volga country. The road west lies open."],
  [took("E6", A), "Leningrad taken", "Leningrad, the cradle of the Revolution, has fallen to the Germans."],
  [took("E14", A), "The Caucasus overrun", "The Germans hold the Caucasus and its oil. The Red Army's tanks may soon run dry."],
  [took("E11", A), "Ukraine overrun", "The Germans have overrun Ukraine, the granary and coal-cellar of the Soviet Union."],
  [took("E11", L), "Ukraine freed", "The Red Army is back in Ukraine, and the Germans are falling back to the west."],
  [took("E9", L), "Moscow retaken", "The red flag flies over the Kremlin again."],
  [took("M11", A), "Egypt lost", "The Axis are in Egypt. Suez, and the short road to India and the oilfields, is in their hands."],
  [took("M10", L), "Libya cleared", "The desert army has driven the Axis from Libya."],
  [took("M4", A), "Malta falls", "Malta, bombed for months, has surrendered. Axis convoys now cross to Africa unmolested."],
  [took("M12", A), "North Africa changes hands", "French North Africa is in Axis hands, and the western Mediterranean with it."],
  [took("E1", A), "Poland overrun", "Poland has been overrun in a new kind of war, fought with tanks and dive-bombers at a speed no army has seen before."],
  [took("W5", A), "Norway seized", "Germany has seized Denmark and Norway, and with them the iron-ore route and the North Sea coast."],
  [took("W3", A), "The Low Countries fall", "The Low Countries are overrun, and the road into France is open."],
  [took("M8", A), "Greece falls", "Greece has fallen, and the swastika flies over the Acropolis."],
  [took("M7", A), "Yugoslavia overrun", "Yugoslavia has been broken up in days. In the mountains, the partisans are gathering."],
  [took("E16", A), "Romania in the Axis camp", "Romania and its oilfields at Ploesti now serve the Axis war machine."],
  [(n, b) => n.joined.some((s, i) => s && !b.joined[i]), "A neutral takes sides", (n, b) => { const i = n.joined.findIndex((s, j) => s && !b.joined[j]); return `${["Spain", "Sweden", "Turkey"][i]} has entered the war on the ${n.joined[i] === A ? "Axis" : "Allied"} side. One of Europe's last neutrals is neutral no longer.`; }],
  [(n, b) => n.nucA >= 3 && b.nucA < 3, "Rumours from German laboratories", "Whispers reach London of a German weapon of unimaginable power. Nobody knows how close it is."],
  [(n, b) => n.nucL >= 3 && b.nucL < 3, "A secret project", "Somewhere in the American desert a city that is on no map is growing fast."],
  [(n, b) => n.track.bomb >= 3 && b.track.bomb < 3, "Germany's cities burn", "Night after night the bombers come. Whole districts of German cities are rubble."],
  [(n, b) => n.track.atl < 0 && b.track.atl >= 0, "The U-boat peril", "U-boats are sinking ships faster than they can be built. Britain's larder is emptying."],
  [(n, b) => n.track.atl >= 2 && b.track.atl < 2, "The Atlantic secured", "The convoys are getting through. The U-boats are being hunted from the air and the sea."],
  [(n, b) => n.track.ww >= 3 && b.track.ww < 3, "Wonder weapons", "Flying bombs and rockets are falling. Germany promises that worse is to come."],
  [(n, b) => n.vp < 0 && b.vp >= 0, "The tide turns", "For the first time, the Allies hold the upper hand."],
  [(n, b) => n.vp > 0 && b.vp <= 0, "Axis ascendant", "The Axis has seized the initiative, and the map of Europe is being redrawn."],
];

// How the war stands, when nothing else fills the column.
function mood(n) {
  const out = [];
  if (!n.west) out.push("Europe holds its breath. The diplomats have run out of words.");
  else if (!n.france && n.ctrl.W2 === L && n.ctrl.W3 !== A && n.ctrl.W4 !== A && n.t <= 4) out.push("In the West the armies face each other from behind their fortifications, and wait.");
  if (n.france && !n.ussr && !n.usa) out.push("Britain stands alone, and wonders how long.");
  if (n.ussr && n.lost >= 4) out.push(`${n.lost} of the Soviet Union's eight home regions are under German occupation.`);
  else if (n.ussr && n.lost === 0) out.push("The Red Army holds every mile of Soviet soil.");
  else if (n.ussr) out.push("In the East the front sways back and forth across a ruined land.");
  if (!n.usa && n.us >= 8) out.push("In America the isolationists are losing the argument. War feels close.");
  else if (!n.usa && n.west) out.push("Across the Atlantic, America watches and stays out.");
  if (n.t % 4 === 2) out.push("Winter has closed in on the fronts.");
  if (n.vp >= 3) out.push("The Axis is close to a victory that would end the war on its terms.");
  else if (n.vp <= -4) out.push("The Allies can see the end of the war from here.");
  return out;
}

export function dispatch(g, before) {
  const n = facts(g), hits = before ? NEWS.filter(([test]) => test(n, before)) : [];
  const top = hits.slice(0, 2), told = top.map((h) => h[0].r);                 // told = regions already written about
  const paras = top.map((h) => (typeof h[2] === "function" ? h[2](n, before) : h[2]));
  // other regions that changed hands, named plainly
  if (before) {
    // from = who held it before: the other side (it was taken) or nobody (a neutral: invaded, or it joined)
    const gone = (s, neutral) => Object.keys(n.ctrl).filter((r) => n.ctrl[r] === s && before.ctrl[r] !== s && ((before.ctrl[r] !== A && before.ctrl[r] !== L) === neutral) && !told.includes(r)).map((r) => g.reg[r].name);
    const list = (a) => (a.length > 3 ? a.slice(0, 3).join(", ") + " and more" : a.length === 2 ? a.join(" and ") : a.join(", "));
    const bits = [], say = (a, words) => { if (a.length) bits.push(words(list(a), a.length)); };
    say(gone(A, false), (x) => `the Axis has taken ${x}`);
    say(gone(A, true), (x, k) => `${x} ${k === 1 ? "is" : "are"} now in Axis hands`);
    say(gone(L, false), (x) => `the Allies have taken ${x}`);
    say(gone(L, true), (x, k) => `${x} ${k === 1 ? "is" : "are"} now in the Allied camp`);
    if (bits.length) paras.push((told.some(Boolean) ? "Elsewhere, " : "Since the last report, ") + bits.join("; ") + ".");
  }
  const m = mood(n);
  if (paras.length < 2) paras.push(...m.slice(0, 2)); else if (m.length) paras.push(m[0]);
  if (!paras.length) paras.push("The fronts are quiet. Both sides are gathering their strength.");
  return { kicker: SEASON_NAMES[g.t], title: hits.length ? hits[0][1] : n.west ? "From the fronts" : "Peace, for now", paras, real: g.t >= 1 ? REAL[g.t - 1] : "", realWhen: g.t >= 1 ? SEASON_NAMES[g.t - 1] : "" };
}
