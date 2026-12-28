// "What is this, and so what?" (Adam, 22 Dec 2026). Tap a track, the score, the season strip or the resource bar and
// the screen shows: where it stands now, the rules that use it, and what that means in this game at this moment.
// Every rule sentence here was written from the engine's code (js/engine/game.js), not from memory of the rule book,
// so if a rule changes there, change its sentence here.
// explain(key, g, me, R) returns { title, now, rules: [..], sowhat: [..] }.   me = "A", "L" or null (watch mode).
// For VB programmers: this file is one big Select Case on the key, building lists of sentences.
import { vpLabel } from "../engine/game.js";
import { objectiveBoard } from "../engine/objectives.js";
import { A, L, SEASON_NAMES, ERA_OF, ERA_END } from "../engine/map.js";

const AIR = { wair: ["Western air", "the West (Britain, France, the Low Countries, Scandinavia, Iberia and western Germany)", "Britain and France are at war", "west_war"],
  eair: ["Eastern air", "the East (Poland, the Balkans north of Greece, Finland, the USSR and eastern Germany)", "the USSR is at war", "ussr_war"],
  mair: ["Mediterranean air", "the Mediterranean (Italy, Yugoslavia, Greece, North Africa and the Middle East)", "Italy is at war", "italy_war"] };
const SEA = { ch: ["Channel naval", "Britain to Northern France, the Low Countries, Denmark & Norway and Northern Germany"],
  med: ["Mediterranean naval", "Italy to Sicily, Albania and Libya; Sicily, Libya and Egypt to Malta; Greece and Egypt to Crete; French North Africa to Southern France, Sicily and Gibraltar"],
  atl: ["Atlantic naval", "Britain to Gibraltar, French North Africa and the Arctic"] };
const UPKEEP = "Holding level 2 or 3 costs its holder 1 oil at the end of every season; without the oil it slips a step.";

export function explain(key, g, me, R) {
  const f = g.flags, t = g.track, era = ERA_OF[g.t];
  const b4 = g.t >= (R.b4_from ?? 0), seaAir = b4 ? R.seelowe_air ?? 3 : 3, merAir = (b4 ? R.mercury_air : null) ?? R.ab_lvl ?? 3;
  const win = !!R.sealion_window && g.t >= (R.sealion_window_from ?? 0);          // the Seelöwe window is in the rules
  const side = (s) => (s === A ? "the Axis" : "the Allies") + (me === s ? " (you)" : "");
  const Side = (s) => side(s).replace(/^t/, "T");
  const other = (s) => (s === A ? L : A);
  const lvl = (v) => (v < 0 ? `Axis ${-v}` : v > 0 ? `Allied ${v}` : "even");
  const holder = (v) => (v < 0 ? A : v > 0 ? L : null);
  const board = objectiveBoard(g), row = (trk) => board.rows.find((r) => r.track === trk);
  const names = (ids) => ids.map((r) => g.reg[r].name).join(", ");
  const scoredAfter = SEASON_NAMES[+Object.keys(ERA_END).find((x) => ERA_END[x] === era)];
  const objective = (trk, out) => {             // a public track objective, if this game has it
    const r = row(trk); if (!r) return;
    const need = (x) => `${lvl(x)}${Math.abs(x) === 3 ? "" : ` or better for them`}`;
    out.push(`This game has the objective "${r.label}" (${r.vp} VP). At this era's scoring the Axis score it if the track is at ${need(r.history - 1)}; the Allies score it if it is at ${need(r.history + 1)}. Scored now: ${r.scorer ? side(r.scorer) : "nobody"}.`);
  };

  // ---------------------------------------------------------------- the three air tracks
  if (AIR[key]) {
    const [title, where, war, flag] = AIR[key], v = t[key], h = holder(v), n = Math.abs(v);
    const rules = [
      `In every battle in ${where}, a side at level 1 or more adds an air die to its roll, attacking or defending. The die has three blank faces, two +1 and one +2.`,
      `Raise it a step with the Invest action (2 of any resources, 2 weeks) once ${war}, or with cards.`, UPKEEP ];
    if (key === "wair") rules.push(`Allied 2 or more lets the Allies invest in Bombing, and Market Garden and Plunder need it. Seelöwe needs Axis ${seaAir}${seaAir < 3 ? " or more" : ""}, with Channel naval at Axis 2 or more.`);
    if (key === "mair") rules.push(`Mercury (Crete) needs Axis ${merAir} or more; Herkules (Malta) needs Axis 1 or more.`);
    if (key === "eair") rules.push("Barbarossa sets it to Axis 2 at a stroke.");
    const so = [];
    if (!f[flag]) so.push(`Not in play yet: nobody can invest here until ${war}.`);
    if (!h) so.push("Nobody rolls the air die here. The first step either way is worth about +0.7 in every battle in this theatre.");
    else {
      so.push(`${Side(h)} roll the air die in every battle here, about +0.7 a battle. ${Side(other(h))} need ${n} Invest step${n === 1 ? "" : "s"} (${2 * n} resources) to cancel it.`);
      if (n >= 2) so.push(`Staying at ${n} costs ${side(h)} 1 oil a season.`);
    }
    if (key === "wair" && f.west_war) so.push(v >= 2 ? "The Allies can invest in Bombing now." : `The Allies cannot invest in Bombing yet: they need ${2 - v} more step${2 - v === 1 ? "" : "s"} here.`);
    objective(key, so);
    return { title, now: lvl(v), rules, sowhat: so };
  }

  // ---------------------------------------------------------------- the three naval tracks
  if (SEA[key]) {
    const [title, links] = SEA[key], v = t[key], h = holder(v), n = Math.abs(v), seaOpen = (R.move_sea_open || []).includes(key);
    const rules = [
      `It covers the sea crossings: ${links}.`,
      // RULES VERSION 18 (Adam, 25 Dec 2026): on a sea listed in move_sea_open (the Mediterranean) units may MOVE across unless
      // the enemy holds the track at 2 or more, the same test as supply. Landings still need level 1 or more of your own.
      seaOpen ? "To land across one of them a side needs level 1 or more here. To move units across, it is enough that the enemy is not at level 2 or more. Landings are never possible in winter."
        : "To move units or land across one of them a side needs level 1 or more here. Landings are never possible in winter.",
      "If the enemy holds it at level 2 or more, your supply cannot cross. Units out of supply lose 1 at the end of each season.",
      key === "atl" ? "The Allies may invest in it at any time, the Axis once at war with Britain and France (2 of any resources, 2 weeks). Cards move it too."
        : key === "ch" ? (win ? "While France has fallen and the US is neutral, both sides may invest in it (2 of any resources, 2 weeks). Once the US is at war only the Allies may."
          : "Only the Allies may invest in it, and only once the US is at war. Otherwise it is moved by cards.")
        : R.invest_med && g.t >= (R.invest_med_from ?? 0) ? "Both sides may invest in it once Italy is at war (2 of any resources, 2 weeks). The card Greek fleet to Alexandria moves it too."
        : "It cannot be invested in: only cards move it.",
      UPKEEP ];
    if (key === "atl") rules.push("At Axis 2 or more the Allies lose 1 materials every season, US opinion rises 1 more each winter while the US is neutral, and the Arctic convoy to the USSR stops. At Axis 1 or more the Type VIIC U-boat's event also costs the Allies 1 cash.",
      "US opinion reaching 6, and again 12, moves it one step towards the Allies.");
    if (key === "ch" && R.ch_france) rules.push(`When France falls, the Channel ports pass to the Axis: this track moves ${R.ch_france} towards the Axis.`);   // rules version 30
    if (key === "ch") rules.push(`Seelöwe needs Axis 2 or more (with Western air at Axis ${seaAir}${seaAir < 3 ? " or more" : ""}). Overlord needs Allied 1 or more.`);
    if (key === "med") rules.push("Shingle (Anzio) needs Allied 1 or more.");
    const so = [];
    if (!h) so.push(seaOpen ? "Neither side can land across it. Both can move units and draw supply across it." : "Neither side can move or land across it. Supply crosses for both.");
    else {
      const o = other(h);
      so.push(seaOpen ? `${Side(h)} can move and land across it. ` + (n >= 2 ? `${Side(o)} can neither move units nor draw supply across it.` : `${Side(o)} can move units across it but cannot land. Supply still crosses for both.`)
        : `${Side(h)} can move and land across it; ${side(o)} cannot.` + (n >= 2 ? ` ${Side(o)} cannot draw supply across it either.` : " Supply still crosses for both."));
      if (n >= 2) {
        const sup = g.suppliedSet(o), out = Object.keys(g.reg).filter((r) => g.units(r, o) > 0 && !sup.has(r) && (g.reg[r].ctrl === o || g.disputed(r)));
        so.push(out.length ? `${Side(o)} have units out of supply now in: ${names(out)}.` : `No ${o === A ? "Axis" : "Allied"} units are out of supply at the moment.`);
        so.push(`Staying at ${n} costs ${side(h)} 1 oil a season.`);
      }
    }
    if (key === "atl" && f.west_war) so.push(v <= -2 ? "The Allies are losing 1 materials every season to the U-boats." : `The U-boats are not costing the Allies materials: that starts at Axis 2 (${v + 2} step${v + 2 === 1 ? "" : "s"} away).`);
    if (key === "ch" && win && f.france_fallen && !f.us_war && g.reg.W1.ctrl === L)
      so.push(`The invasion window is open: the Axis need the Channel at Axis 2 (${v + 2} step${v + 2 === 1 ? "" : "s"} away) and Western air at Axis ${seaAir} (${Math.max(0, t.wair + seaAir)} away) to play Seelöwe, by Spring 1941.`);
    objective(key, so);
    return { title, now: lvl(v), rules, sowhat: so };
  }

  switch (key) {
    // -------------------------------------------------------------- bombing and wonder weapons
    case "bomb": {
      const v = t.bomb, n = Math.max(0, Math.min(2, Math.floor(v / 3)) - (f.dispersed ? (R.dispersed_stack ? Math.min(2, f.dispersed) : 1) : 0));   // (rules version 35: Underground factories takes a second card off)
      return { title: "Bombing of Germany", now: `${v} of 6`, rules: [
        "At the start of every season, straight after the draw, the Axis lose cards from their hand to the discard pile: 1 card at levels 3 to 5, 2 cards at level 6. Their least useful cards go first.",
        "The Allies raise it with the Invest action (2 of any resources, 2 weeks), but only while Western air is at Allied 2 or more, and with cards such as Berlin raid.",
        R.dispersed_stack ? "The Axis card Dispersed production takes 1 off the number of cards lost, and Underground factories, played after it, takes off 1 more."
          : "The Axis card Dispersed production takes 1 off the number of cards lost." ],
        sowhat: [n ? `The Axis are losing ${n} card${n === 1 ? "" : "s"} a season to the bombing.` : v >= 3 ? "The Axis are losing no cards to the bombing now: their dispersed factories cancel it." : `No effect yet. The Axis start losing a card a season at level 3 (${Math.max(0, 3 - v)} step${3 - v === 1 ? "" : "s"} away).`,
          !f.west_war ? "" : t.wair >= 2 ? "The Allies can invest in it now." : `The Allies cannot invest in it yet: Western air is ${lvl(t.wair)} and has to be Allied 2.`].filter(Boolean) };
    }
    case "ww": {
      const v = t.ww, n = v >= 5 ? 2 : v >= 3 ? 1 : 0;
      return { title: "Wonder weapons", now: `${v} of 6`, rules: [
        "At the start of every season the Allies lose cards from their hand to the discard pile: 1 card at levels 3 and 4, 2 cards at levels 5 and 6. Their least useful cards go first.",
        "Only Axis cards raise it (Uranverein is the first). It cannot be invested in.",
        "Level 4 or more at the end of Era 3 is one of the secret objectives the Axis may hold." ],
        sowhat: [n ? `The Allies are losing ${n} card${n === 1 ? "" : "s"} a season to the V-weapons.` : `No effect yet. The Allies start losing a card a season at level 3 (${3 - v} step${3 - v === 1 ? "" : "s"} away).`] };
    }
    // -------------------------------------------------------------- nuclear research
    case "nucA": case "nucL": {
      const s = key === "nucA" ? A : L, v = g.nuc[s], left = 5 - v;
      return { title: `Nuclear research: ${s === A ? "Axis" : "Allies"}`, now: `${v} of 5`, rules: [
        "Only research cards move it, and they unlock one another in a chain. " + (s === A
          ? "Axis: Uranverein, then Heavy water plant or Uranium ore, then Kaiser Wilhelm Institute, then German nuclear programme."
          : "Allies: Uranium Committee, then MAUD Report, then Quebec Agreement, then Manhattan Project."),
        "Reaching 5 scores 1 VP at once, and the Race for the bomb objective as well if it is in play.",
        "It also moves Spain, Sweden and Turkey two steps towards that side: a neutral one joins it, one leaning the other way swings over.",
        s === L ? "If the US is still neutral, US opinion jumps 2." : "If the US is still neutral, US opinion stands still for a season." ],
        sowhat: [left ? `${Side(s)} need ${left} more step${left === 1 ? "" : "s"}. Each step is a card bought, drawn and paid for, so this is a long project: at least ${left} season${left === 1 ? "" : "s"}, usually many more.` : `${Side(s)} have finished: the points are scored.`,
          row("race") === undefined && !board.rows.some((r) => r.race) ? "" : "Race for the bomb is one of this game's public objectives."].filter(Boolean) };
    }
    // -------------------------------------------------------------- US opinion
    case "us": {
      const warAt = R.us_war_at ?? 12;
      const rules = [
        "It rises 1 at the end of every season. Cards and events can add at most 1 more in a season, or push it down.",
        "At 4 or more: Cash and Carry, each season the Allies turn 1 cash into 1 materials. At 6, and again at 12, the Atlantic naval track moves one step to the Allies.",
        "Lend-Lease to the Allies every season: 1 materials from 9, 1 oil and 1 materials from 12, 1 oil and 2 materials once the US is at war.",
        `At ${warAt}, or at the end of Spring 1943 at the latest, the US enters the war as a third Allied power: 2 more weeks a season, its own set of standard actions, and US production and units every season.` ];
      if (f.us_war) return { title: "US opinion", now: "the US is at war", rules, sowhat: ["The US is in: the Allies have its extra weeks, actions and production for the rest of the game."] };
      const at = Math.min(15, g.t + Math.max(0, warAt - g.us - 1));
      const next = [4, 6, 9, 12, warAt].find((k) => k > g.us);
      if (next === undefined) return { title: "US opinion", now: `${g.us} of ${warAt}`, rules, sowhat: ["It has reached the top: the US enters the war when this season ends."] };
      return { title: "US opinion", now: `${g.us} of ${warAt}`, rules, sowhat: [
        `Left alone, the US enters the war at the end of ${SEASON_NAMES[at]}. Every extra step the Allies add brings that a season nearer; every step the Axis take off pushes it back.`,
        `Next milestone: ${next} (${next - g.us} step${next - g.us === 1 ? "" : "s"} away).` ] };
    }
    // -------------------------------------------------------------- armour quality
    case "quality": {
      const q = g.quality, reroll = R.q2 === "reroll" && g.t >= (R.q2_from ?? 0);
      return { title: "Armour quality", now: `Axis ${q.A} · Allies ${q.L}`, rules: [
        "In a battle a light unit rolls a die marked 1, 1, 1, 2, 2, 3 and a heavy unit one marked 1, 2, 2, 2, 3, 3.",
        reroll ? "At quality 2, in each battle one of its heavy dice that shows a 1 is rolled again (the ringed die in the battle display)." : "Levels 1 and 2 change nothing by themselves.",
        "Once a side's armour quality is 3, its heavy units roll a better die: 2, 2, 2, 3, 3, 3.",
        "Tank cards raise it: each shows the quality it brings (Panzer III and the A-13 bring 1, the T-34 brings 2)." ],
        sowhat: [A, L].map((s) => (q[s] >= 3 ? `${Side(s)} have the better heavy die: about half a point more for each heavy unit in a battle.` : reroll && q[s] === 2 ? `${Side(s)} are at 2: one heavy die showing a 1 is rolled again in each of their battles. The better die comes at 3.` : `${Side(s)} are at ${q[s]}: no effect until ${reroll ? 2 : 3}.`)) };
    }
    // -------------------------------------------------------------- the score
    case "vp": {
      const axisAt = R.thresholds[String(era)], alliedAt = era < 3 ? (R.allied_early != null ? -R.allied_early : -99) : (R.allied_win_at ?? 0);
      let landing = g.vp; for (const r of board.rows) if (r.scorer) landing += r.scorer === A ? r.vp : -r.vp;
      const ax = axisAt - landing, al = landing - alliedAt;
      return { title: "Victory points", now: `the marker is on ${vpLabel(g.vp)}`, rules: [
        "The marker moves only when points are scored, and nearly all of that happens when an era ends: after Autumn 1941, Autumn 1943 and Spring 1945.",
        "At a scoring each objective pays its VP to a side that holds it when history says the other side should. Secret objectives and the nuclear race pay as well.",
        "The Axis win if the marker is at Axis +5 or more at the Era 1 or Era 2 scoring, or at Axis +3 or more at the end.",
        "The Allies win if the marker is at 0 or on their side at the end, or at Allied 10 at an earlier scoring. Anything else at the end is a draw." ],
        sowhat: [
          `If Era ${era} were scored now (after ${scoredAfter}), the public objectives would put the marker on ${vpLabel(landing)}. That is the faint marker on the track.`,
          ax <= 0 ? "That would be an Axis win." : al <= 0 ? "That would be an Allied win." : `From there the Axis would be ${ax} VP short of winning at this scoring${era < 3 ? `, the Allies ${al} VP short` : `, and the Allies ${al} VP short of a win (a draw as it stands)`}.`,
          "Secret objectives are not counted here, so the real landing spot can differ by a few VP." ] };
    }
    // -------------------------------------------------------------- the calendar
    case "seasons": {
      const endT = +Object.keys(ERA_END).find((x) => ERA_END[x] === era), left = endT - g.t;
      return { title: "Seasons and eras", now: `${SEASON_NAMES[g.t]}: season ${g.t + 1} of 24, Era ${era}`, rules: [
        "The game runs for 24 seasons, Summer 1939 to Spring 1945, in three eras. An era is scored when it ends: after Autumn 1941, Autumn 1943 and Spring 1945.",
        "Each season: draw, market, free move, then actions in turn until both sides are out of weeks, then income.",
        "In winter there are no sea landings, and Axis attacks in the East are at −1.",
        "A new era brings a new market, and each side retires 3 cards from its deck. Cards with a play-by date leave the game once it has passed." ],
        sowhat: [left === 0 ? `This is the last season of Era ${era}: it is scored when the season ends.` : `Era ${era} is scored in ${left + 1} seasons' time, at the end of ${SEASON_NAMES[endT]}. Objectives only count at that moment.`,
          g.t % 4 === 2 ? "It is winter now: no landings, and the Axis attack at −1 in the East." : (g.t + 1) % 4 === 2 ? "Next season is winter: no landings, and the Axis attack at −1 in the East." : ""].filter(Boolean) };
    }
    // -------------------------------------------------------------- weeks
    case "weeks": {
      const sc = g.season, T = R.time_track, c = T.cost;
      const so = [];
      if (sc) for (const s of [A, L]) so.push(`${Side(s)} have used ${sc.clock[s]} of ${sc.limit[s]} weeks${sc.done[s] ? " and have finished" : `: ${Math.max(0, sc.limit[s] - sc.clock[s])} left`}.`);
      if (sc && !sc.done.A && !sc.done.L) so.push(`${Side(sc.clock.A < sc.clock.L ? A : sc.clock.L < sc.clock.A ? L : sc.first)} act next.`);
      return { title: "Weeks", now: sc ? `Axis ${sc.clock.A}/${sc.limit.A} · Allies ${sc.clock.L}/${sc.limit.L}` : "", rules: [
        `Each side has ${T.per_power[0]} weeks a season, plus ${T.per_power[1]} for each further power it has at war. The Axis get ${T.axis_bonus + (b4 && !(R.axis_week_span && (g.t > R.axis_week_span[1] || g.t < R.axis_week_span[0])) ? R.axis_week_extra || 0 : 0)} more${(R.axis_week_extra || 0) > 0 && b4 && R.initiative_note
          // rules version 32 (Adam, 26 Dec 2026): the extra week has a name, THE INITIATIVE. If axis_week_span gives it an end, that is said too.
          ? (R.axis_week_span && R.axis_week_span[1] < 99
            ? (g.t > R.axis_week_span[1] ? ` (they lost the initiative after ${SEASON_NAMES[R.axis_week_span[1]]}, and the week that came with it)` : g.t < R.axis_week_span[0] ? `, and ${R.axis_week_extra} more from ${SEASON_NAMES[R.axis_week_span[0]]} until ${SEASON_NAMES[R.axis_week_span[1]]} for holding the initiative` : `: ${R.axis_week_extra} of them for holding the initiative, which lasts until ${SEASON_NAMES[R.axis_week_span[1]]}`)
            : (R.axis_week_span && g.t < R.axis_week_span[0] ? `, and ${R.axis_week_extra} more from ${SEASON_NAMES[R.axis_week_span[0]]} for holding the initiative` : `: ${R.axis_week_extra} of them for holding the initiative`))
          : R.axis_week_span && R.axis_week_span[1] < 99 && (R.axis_week_extra || 0) > 0 ? (g.t > R.axis_week_span[1] ? " (their extra week ended with 1941)" : ", one of them only until the end of 1941") : ""}.`,
        `Every action uses weeks. Cards: a big operation ${c.bigop} (a war plan 3), an operation of two or more battles ${c.op2}, of one battle ${c.op1}, any other event ${c.event}. Attack, Build, Move, Upgrade and Invest: ${c.build} each. A card for its resources, the Reserve, Scout, or clearing Friction: 1.`,
        "Whoever has used fewer weeks acts next. When your weeks are gone your season is over, and the cards still in your hand stay there.",
        "The market step, the free move and region cards cashed at the draw use no weeks." ], sowhat: so };
    }
    // -------------------------------------------------------------- resources
    // -------------------------------------------------------------- face-down cards (rules versions 36, 38, 39)
    // Help text asked for by Adam (27 Dec 2026): what a face-down card is, how it is turned up, and how to look at one.
    case "facedown": {
      const mine = me ? g.faceDown(me).filter((x) => !x.sprung).length : 0, theirs = me ? g.enemyFaceDown(me).length : 0;
      const rules = [
        "Defence cards (Hold the Line, Hedgehog defence, Fortress order and the others) are free and take 1 week. They are laid face down: the other side sees a card back, not which card or where it is.",
        "The first battle against a region the card protects turns it up. From then on it gives its +1 defence as printed until the season ends, and is then discarded.",
        "If nothing has turned it up by the end of the season, its owner may take it back into hand (it fills a place, so one new card fewer is drawn) or let it go to the discard pile.",
        "An Intelligence action can name one enemy region: the enemy must show any face-down defence card that protects it." ];
      if (R.deception_laid) rules.push(
        "Deception cards (Mincemeat, Double Cross, Fortitude) are laid the same way, so the Axis cannot tell one from a defence card. The first battle of the Allies' next operation that season turns it up: Axis defence cards and the Atlantic Wall do not count against that operation, and its first battle is +1.",
        "An Axis face-down defence card on a region that operation attacks is turned up and discarded with no effect. An Intelligence action cannot find a deception card: it protects no region.");
      if (R.polish_guess) rules.push(
        "Poland: at set-up the Allies lay one of three Polish cards face down (air, overland or sea). When the Axis play Fall Weiss they choose its way in. If it matches, Poland and eastern Poland defend at +1 that season and the Axis lose 1 more unit in the first battle. The Axis may name Poland with an Intelligence action first, to see the card.");
      const so = !me ? ["You are watching: both sides' face-down cards are shown to you."]
        : [mine ? `You have ${mine} card${mine === 1 ? "" : "s"} face down. Only you can see what ${mine === 1 ? "it is" : "they are"}.` : "You have no card face down.",
          theirs ? `${Side(other(me))} have ${theirs} face-down card${theirs === 1 ? "" : "s"} you have not seen.` : `${Side(other(me))} have no face-down card that you have not seen.`];
      return { title: "Face-down cards", now: me ? `Yours: ${mine} · theirs, not seen: ${theirs}` : "Watching", rules, sowhat: so };
    }
    // -------------------------------------------------------------- secret projects (rules version 37)
    case "projects": {
      const foe = me ? other(me) : null, nm = { nuc: "bomb project", ww: "rocket project" };
      const list = !me ? [] : me === L ? ["nuc", "ww"] : ["nuc"];           // what the enemy has that I could find (the rockets are Axis only)
      const so = !me ? ["You are watching: nothing is hidden from you."]
        : list.map((k) => (g.found[me][k] ? `You have found the ${foe === A ? "Axis" : "Allied"} ${nm[k]}: you can see its track and its cards.` : `The ${foe === A ? "Axis" : "Allied"} ${nm[k]} is secret: its track shows "?" until you find it.`));
      return { title: "Secret projects", now: me ? list.map((k) => `${foe === A ? "Axis" : "Allied"} ${nm[k]}: ${g.found[me][k] ? "found" : "not found"}`).join(" · ") : "Watching", rules: [
        "Each side's bomb (its nuclear research) and the Axis rockets (the Wonder Weapons track) are secret projects. Their cards are played face down: the other side learns only that a secret project card was played.",
        "Until you find an enemy project, its track shows \"?\" to you and its cards are card backs.",
        "To find one, use an Intelligence action and choose the project. Alsos also finds the Axis bomb project, and Operation Most III the Axis rocket project, when played.",
        "Heavy water sabotage, Hydra (Peenemünde) and Crossbow can be played only against a project you have found. After one of them hits, the project goes dark and must be found again." ],
        sowhat: so };
    }
    // -------------------------------------------------------------- the Intelligence action (rules versions 36 and 37)
    case "intel": {
      const cost = me ? g.intelCost(me) : 1, used = me ? (g.actionsCount[me].intel || 0) >= 1 : false;
      const venlo = !!R.venlo && g.t <= g.venloT + 1, shut = !!R.venlo && g.t === g.venloT;
      const rules = [
        "An Intelligence action costs 1 card from your hand and 1 week. Each side may use it once a season.",
        `Choose one${R.intel_objectives ? "" : " of three"}: NAME AN ENEMY REGION, and the enemy must show any face-down defence card that protects it, or say there is none; LOOK AT THE ENEMY'S RESERVE CARD, which then loses the +1 it would have had as a prepared operation; ${R.intel_objectives ? "" : "or "}FIND AN ENEMY SECRET PROJECT${R.intel_objectives ? "; or SEE ONE OF THEIR SECRET OBJECTIVES, one you have not seen, picked at random" : ""}.`,
        `What you saw stays listed on the enemy's table until the season ends${R.intel_objectives ? " (a secret objective stays listed for the rest of the game)" : ""}.`,
        "Spy cards look without an action: Bombe, Ultra and B-Dienst at the enemy's hand or deck; Captured French plans, Double Cross and the Mechelen incident at the enemy's Reserve card." ];
      if (R.venlo) rules.push("Venlo incident (an Axis card): this season and the next an Allied Intelligence action costs 2 cards, and in the season it is played the Allies cannot name a region or find a project.");
      const so = !me ? ["You are watching."]
        : [used ? "You have used your Intelligence action this season." : `You have not used it this season. It would cost you ${cost} card${cost === 1 ? "" : "s"} and 1 week.`,
          me === L && venlo ? (shut ? "The Venlo incident is in force: it costs 2 cards, and this season you can only look at the Reserve card." : "The Venlo incident is still in force: it costs 2 cards this season.") : ""].filter(Boolean);
      return { title: "Intelligence", now: me ? (used ? "Used this season" : `Not used this season · ${cost} card${cost === 1 ? "" : "s"}, 1 week`) : "Watching", rules, sowhat: so };
    }
    case "res": {
      const s = me || A, pool = g.res[s], K = R.carry ?? 0;
      const save = R.buildup ? g.bigOpReserve(s) : [0, 0, 0];
      const keep = [0, 1, 2].map((i) => Math.min(save[i], pool[i])), rest = [0, 1, 2].map((i) => pool[i] - keep[i]);
      let k = R.carry_half ? Math.max(K, Math.floor((rest[0] + rest[1] + rest[2]) / 2)) : K;
      for (const i of [0, 1, 2].sort((a, b) => rest[b] - rest[a])) { const x = Math.min(k, rest[i]); keep[i] += x; k -= x; }
      const lost = pool[0] + pool[1] + pool[2] - keep[0] - keep[1] - keep[2];
      return { title: "Resources", now: `${s === A ? "Axis" : "Allies"}: ${pool[0]} oil, ${pool[1]} materials, ${pool[2]} cash`, rules: [
        "Oil pays for attacks, moves, operations and holding tracks. Materials pay for units: 1 for a light unit, 2 for a heavy one, 1 to upgrade. Cash pays for diplomacy and trade.",
        "Any mix of the three pays for a market card (its value) or an Invest step (2).",
        `At the end of a season you keep half of what you have not spent, and never fewer than ${K} in all, counted from your biggest pile first. What a big operation in your hand or Reserve costs is kept on top of that.`,
        "Income arrives at the end of the season, from the regions you control (their cards are cashed when drawn) and from trade and Lend-Lease." ],
        sowhat: [lost > 0 ? `If the season ended now ${side(s)} would keep ${keep[0]} oil, ${keep[1]} materials and ${keep[2]} cash, and lose ${lost}. Spend, or the surplus is wasted.` : `If the season ended now ${side(s)} would keep everything.`,
          save[0] + save[1] + save[2] > 0 ? `That includes ${save[0]} oil, ${save[1]} materials and ${save[2]} cash set aside for a big operation.` : ""].filter(Boolean) };
    }
  }

  // ---------------------------------------------------------------- the three neutrals with a flag
  if (["Spain", "Sweden", "Turkey"].includes(key)) {
    const a = g.align[key], j = f["joined_" + key];
    const drift = { Spain: "Spain leans to the Axis while France has fallen and the Allies hold none of Northern France, Southern France and French North Africa; to the Allies once they hold one of them.",
      Sweden: "Sweden leans to the Axis while the Axis hold Denmark & Norway; to the Allies if they hold Denmark & Norway or Finland (or the Baltic States from Summer 1944).",
      Turkey: "Turkey leans to the Axis while the Axis hold Greece or the Caucasus; to the Allies if they hold Romania or Bulgaria (or Greece, after fighting there)." }[key];
    const trade = { Spain: "Leaning Allied, Spain gives the Allies 1 cash a season.", Sweden: "Leaning Allied, Sweden costs the Axis 1 materials a season.", Turkey: "Leaning Allied, Turkey gives the Allies 1 materials a season." }[key];
    const so = j ? [`${key} has joined ${side(j)}: its units fight for them and the flag no longer matters.`]
      : a < 0 ? [`${key} leans to the Axis: each season the Axis swap 1 cash for 1 materials there, if they have the cash.`]
      : a > 0 ? [trade.replace("Leaning Allied, ", "Leaning Allied now: ")] : [`${key} is neutral: no trade either way.`];
    return { title: key, now: j ? `joined ${side(j)}` : a < 0 ? "leaning Axis" : a > 0 ? "leaning Allied" : "neutral", rules: [
      "The flag shows which side it leans to. A card puts your flag on a neutral, or takes the other side's flag off.",
      `Leaning Axis, each season the Axis swap 1 cash for 1 materials there (it happens by itself if they have the cash). ${trade}`,
      `At the end of each season the flag can move by itself. ${drift} When neither holds, a flag comes back off.`,
      "It joins a side only through a card, or if it is invaded (then it joins the other side)." ], sowhat: so };
  }
  return null;
}
