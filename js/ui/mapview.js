// mapview.js — the map on screen.
//
// It loads assets/map.svg (made from the design project's map by tools/prepare_map.py), then:
//   * colours each region by who controls it,
//   * draws the unit counters,
//   * handles dragging, pinching and tapping (touch first: this is built for iPads).
//
// The map file is used exactly as drawn. Each region shape in it carries the same ID the engine uses
// (W2, E9, ...), which is how the two are tied together.
//
// VB note: a "class" here is like a VB class module. `new MapView(...)` makes one, and the functions
// inside it (paint, flash, fit ...) are its methods.

import { A, L, NATION, REGIONS, FRONTAGE } from "../engine/map.js";
import { flagLabel } from "./flags.js";

const CONTROL_FLAGS = "none";                           // region colour shows control on screen. "all" or "changed" would add flags
// The size of the map on screen, in map units. The drawing is 5440 wide, but nothing east of 5000 is part of the
// game (only the off-map land of Central Asia and Arabia), so the screen stops there and the rest is a little bigger.
const MAP_W = 5000, MAP_H = 3700;
const FILL = { A: "#cdd0d4", L: "#bcd2ee", S: "#efc6bf", N: "#f6f1e2",   // the map's own 1939 palette
               I: "#c7d6b6" };                                              // Italy before it enters the war (grey-green)
const SVG_NS = "http://www.w3.org/2000/svg";

export class MapView {
  // stage = the element that receives touches; onTap(regionId or null) is called for a tap.
  constructor(stage, svgHolder, chipHolder, onTap) {
    this.stage = stage; this.svgHolder = svgHolder; this.chipHolder = chipHolder; this.onTap = onTap;
    this.shape = {};      // region id -> its <path>
    this.contest = {};    // region id -> hatch overlay shown while both sides have units there
    this.hl = {};         // region id -> outline used for "changed in the last action" and "selected"
    this.anchor = {};     // region id -> where its counters sit, in map units
    this.chip = {};       // region id -> the counter element
    this.chipSig = {};    // what each counter currently shows (so unchanged ones are left alone)
    this.view = { x: 0, y: 0, w: MAP_W };   // the part of the map on screen: left, top, width (map units)
    this.cw = 1; this.ch = 1;               // the stage size in screen pixels
    this.ready = false;
  }

  // ---------------------------------------------------------------- loading
  async load(url) {
    const text = await (await fetch(url)).text();
    this.svgHolder.innerHTML = text;
    const svg = (this.svg = this.svgHolder.querySelector("svg"));
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    // a hatch pattern for regions where both sides have units
    const defs = svg.querySelector("defs");
    defs.insertAdjacentHTML("beforeend",
      '<pattern id="contested" width="46" height="46" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
      '<rect width="20" height="46" fill="#1a1a1a" fill-opacity=".3"/></pattern>');

    // THE EASTERN SOVIET REGIONS (Arctic, Leningrad, Moscow, Central Russia, Don-Volga): the printed board fans them
    // out into long wedges to fill its top-right corner. Until 23 Dec 2026 the screen hid the tails behind a straight
    // eastern edge drawn here. Now the map file itself has them as compact blocks that stop at about the Archangel -
    // Volga line, with the land beyond as out-of-play ground marked "Urals" (tools/prepare_map.py, fix_russia), so no
    // cover is needed. The Urals shape has no region id, so a tap on it selects nothing.

    // The sea routes (dashed blue lines with a dot at each end, and the dotted cards-only links) and the
    // off-map info boxes (Arctic convoys, Cape & India route, Persian Corridor, with their leader lines)
    // can be switched off with the Routes button. They are tagged here so one CSS rule can hide them.
    for (const el of svg.querySelectorAll('path[stroke="#1d4f73"][stroke-dasharray], circle[r="11"][fill="#1d4f73"]')) el.classList.add("route");
    // The hatching that marks Vichy France (Southern France, French North Africa) only appears once France has fallen.
    for (const p of svg.querySelectorAll('path[fill="url(#vichy)"]')) p.classList.add("vichy");
    // The printed garrison shields (and Vichy's V1) are replaced on screen by neutral counters (see paint),
    // so they are hidden here.
    for (const p of svg.querySelectorAll('path[stroke-width="3.5"]')) {
      if (!/Q/.test(p.getAttribute("d")) || !["#fff", "#efe9f7"].includes(p.getAttribute("fill"))) continue;
      p.classList.add("gar-print");
      if (p.nextElementSibling && p.nextElementSibling.tagName === "text") p.nextElementSibling.classList.add("gar-print");
    }
    // LEANING. Spain, Sweden and Turkey show a two-sided flag token in place of the printed strip icon:
    // the Axis side or the Allied side while the country leans that way, and nothing while it is neutral.
    // (Once a country has joined a side its units and colour show it, so the token goes.)
    const COUNTRY = { W7: "Spain", W6: "Sweden", M9: "Turkey" };
    this.lean = {};
    let owner = null;
    for (const el of [...svg.querySelectorAll("text, rect")]) {
      const m = el.tagName === "text" && /^([A-Z]\d+) · /.exec(el.textContent);
      if (m) { owner = m[1]; continue; }
      if (el.tagName !== "rect" || el.getAttribute("height") !== "16" || el.getAttribute("width") !== "40" || !COUNTRY[owner]) continue;
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "lean");
      g.setAttribute("transform", `translate(${+el.getAttribute("x") + 22} ${+el.getAttribute("y") + 8})`);
      el.nextElementSibling && el.nextElementSibling.tagName === "line" && el.nextElementSibling.remove();
      el.replaceWith(g);
      this.lean[COUNTRY[owner]] = g;
    }
    // TERRAIN. The printed line under each name ("W2 · Mixed 3": region code, terrain, dice a side) is not
    // shown as text. The Terrain button switches on, for every region, a texture over its colour and, where
    // that line was, the terrain's name with one little die for each die a side can roll there.
    // (This must come after the code above, which uses the printed line to find each region's icons.)
    svg.querySelector("defs").insertAdjacentHTML("beforeend", TERRAIN_PATTERNS);
    const terrainOf = Object.fromEntries(REGIONS.map((r) => [r.id, r.terrain]));
    const nameOf = Object.fromEntries(REGIONS.map((r) => [r.id, r.name]));
    for (const t of [...svg.querySelectorAll("text")]) {
      const m = /^([A-Z]\d+) · /.exec(t.textContent);
      if (!m || !terrainOf[m[1]]) continue;
      const terr = terrainOf[m[1]], n = FRONTAGE[terr] ?? 3;
      const fs = parseFloat(t.getAttribute("font-size")), cx = +t.getAttribute("x"), y = +t.getAttribute("y");
      // the terrain word, then one little cube and "×2", "×3" or "×4": the dice each side can roll there
      const d = fs * 0.95, gap = fs * 0.16, wordW = terr.length * fs * 0.56, numW = fs * 1.05, total = wordW + gap * 3 + d + gap * 0.6 + numW;
      const x = cx - total / 2 + wordW + gap * 3;
      const dice = `<g transform="translate(${x.toFixed(1)} ${(y - d * 0.86).toFixed(1)}) scale(${(d / 20).toFixed(3)})">${CUBE}</g>` +
        `<text x="${(x + d + gap * 0.6).toFixed(1)}" y="${y}" font-size="${fs}" font-weight="700" fill="#151515" paint-order="stroke" stroke="#ffffffb0" stroke-width="7">×${n}</text>`;
      // FLAGS. The Flags button swaps each printed name for the region's 1939 flag (see flags.js).
      const nameEl = t.previousElementSibling, fl = document.createElementNS(SVG_NS, "g");
      nameEl.classList.add("rname");
      fl.setAttribute("class", "flag-label");
      fl.innerHTML = flagLabel(m[1], nameOf[m[1]].replace(/ \(.*\)$/, "").replace("Southern Germany", "S. Germany"), +nameEl.getAttribute("x"), +nameEl.getAttribute("y"), parseFloat(nameEl.getAttribute("font-size")));
      nameEl.after(fl);
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "terr-label");
      g.innerHTML = `<text x="${(cx - total / 2 + wordW).toFixed(1)}" y="${y}" text-anchor="end" font-size="${fs}" fill="#3a3a3a" paint-order="stroke" stroke="#ffffffb0" stroke-width="7">${terr}</text>${dice}`;
      t.replaceWith(g);
      const shape = svg.querySelector(`path[id="${m[1]}"]`), tex = document.createElementNS(SVG_NS, "path");
      tex.setAttribute("d", shape.getAttribute("d"));
      tex.setAttribute("class", "terr");
      tex.setAttribute("fill", `url(#t-${terr})`);
      shape.after(tex);
    }
    this.showTerrain(this.terrainOn ?? false);
    this.showFlags(this.flagsOn ?? false);
    const boxes = document.createElementNS(SVG_NS, "g");
    boxes.setAttribute("class", "offboxes");
    const main = svg.querySelector(":scope > g");
    for (const el of [...svg.children]) if (main.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) boxes.appendChild(el);
    svg.appendChild(boxes);
    this.showRoutes(this.routesOn ?? false);

    // region shapes: remember each one and lay two outlines over it
    for (const p of svg.querySelectorAll("path[id]")) {
      const id = p.id;
      p.classList.add("region");
      this.shape[id] = p;
      const mk = (cls) => { const o = document.createElementNS(SVG_NS, "path"); o.setAttribute("d", p.getAttribute("d")); o.setAttribute("class", cls); return o; };
      this.contest[id] = mk("contest"); this.hl[id] = mk("hl");
      p.after(this.contest[id], this.hl[id]);
    }

    // Counters sit on the roomiest spot inside each region, clear of its printed name and icons.
    // tools/prepare_map.py works the spots out and stores them on each shape as data-spot="x,y,room"
    // (room = half-height of the biggest counter-shaped box that fits there, in map units).
    for (const [id, p] of Object.entries(this.shape)) {
      const [x, y, room] = (p.dataset.spot || "0,0,0").split(",").map(Number);
      this.anchor[id] = { x, y, room };
    }
    for (const id of Object.keys(this.shape)) {
      const d = document.createElement("div");
      d.className = "cg";
      d.dataset.id = id;                       // tapping a counter selects its region
      this.chipHolder.appendChild(d);
      this.chip[id] = d;
    }

    this.listen();
    new ResizeObserver(() => this.resized()).observe(this.stage);
    this.ready = true;
    if (this.marked) this.mark(this.marked);
    this.resized(true);
  }

  // ---------------------------------------------------------------- showing the game
  // Colour the regions and redraw the counters from the game g.
  paint(g) {
    if (!this.ready) return;
    this.paintStrips(g);
    this.svg.classList.toggle("vichy-on", !!g.flags.france_fallen);
    for (const [id, d] of Object.entries(g.reg)) {
      // SOVIET-OCCUPIED (Adam, 23 Dec 2026: "why didn't the USSR take east Poland, it just became Allied"): a region
      // the USSR has occupied under the pact (eastern Poland, the Baltic states, Bessarabia: flags soviet_E2/E3/E5)
      // is drawn as Soviet, in the Soviet colour with the Soviet flag and counters, exactly like a Soviet home region.
      const occupied = d.ctrl === L && !!g.flags["soviet_" + id];
      const soviet = d.ctrl === L && (NATION[id] === "SU" || occupied);
      // ITALY NOT YET AT WAR: its regions (Italy, Sicily, Albania, Libya) can't attack or be attacked, so they get
      // their own shade. The moment Italy enters the war they turn the normal Axis grey. Screen only: Italy has
      // no resource pool of its own, unlike the USSR.
      const italyWaiting = d.ctrl === A && NATION[id] === "IT" && !g.flags.italy_war;
      this.shape[id].style.fill = d.ctrl === A ? (italyWaiting ? FILL.I : FILL.A) : d.ctrl === L ? (soviet ? FILL.S : FILL.L) : FILL.N;
      const a = d.u.A, l = d.u.L, both = a[0] + a[1] > 0 && l[0] + l[1] > 0;
      this.contest[id].classList.toggle("on", both);
      // Allied counters in the Soviet Union (and anywhere in the East once the USSR is at war) are drawn as Soviet.
      const su = NATION[id] === "SU" || occupied || (g.flags.ussr_war && id.startsWith("E"));
      // A neutral region shows its garrison: the light units it would defend with if invaded
      // (Vichy's garrison in purple, as printed on the board).
      const gar = d.ctrl !== A && d.ctrl !== L && d.gar ? [d.gar, 0] : [0, 0];
      // CONTROL FLAG: every region a side controls flies that side's flag, whether or not any units are there
      // (CONTROL_FLAGS = "all"). With "changed", only regions taken since the start (this.start) fly one.
      const held = d.ctrl === A || d.ctrl === L;
      const show = CONTROL_FLAGS === "all" ? held : CONTROL_FLAGS === "changed" ? held && this.start && this.start[id] !== d.ctrl : false;
      const flag = show ? (d.ctrl === A ? "A" : su ? "S" : "L") : "";
      const sig = `${a}|${l}|${su}|${gar}|${flag}`;
      if (this.chipSig[id] !== sig) {
        this.chipSig[id] = sig;
        this.chip[id].innerHTML = (flag ? controlFlag(flag) : "") + counter("ax", a) + counter(su ? "su" : "al", l) + counter(id === "W4" || id === "M12" ? "vi" : "ne", gar);
        this.chip[id].hidden = !flag && a[0] + a[1] + l[0] + l[1] + gar[0] === 0;
        this.apply();                              // its size may have changed: re-place it
      }
    }
  }

  // Show each leaning token: Axis side, Allied side, or none.
  paintStrips(g) {
    for (const [c, el] of Object.entries(this.lean || {})) {
      const side = g.flags["joined_" + c] ? null : g.align[c] < 0 ? A : g.align[c] > 0 ? L : null;
      if (el.dataset.side !== String(side)) { el.dataset.side = String(side); el.innerHTML = side ? LEAN_TOKEN[side] : ""; }
    }
  }

  // Outline the regions that changed in the last action (the list replaces the previous one).
  flash(ids) {
    if (!this.ready) return;
    for (const [id, o] of Object.entries(this.hl)) {
      o.classList.remove("on");
      if (ids.includes(id)) { void o.getBoundingClientRect(); o.classList.add("on"); } // re-reading the size restarts the animation
    }
  }

  // Show or hide all the unit counters (armies and neutral garrisons), to see the bare map.
  showUnits(on) {
    this.unitsOn = on;
    this.chipHolder.hidden = !on;
    if (on && this.ready) this.apply();          // sizes are only known while they are showing: re-place them
  }

  // Flags in place of region names, or the names back.
  showFlags(on) {
    this.flagsOn = on;
    if (this.svg) this.svg.classList.toggle("flags-on", on);
  }

  // Show or hide the terrain textures and labels.
  showTerrain(on) {
    this.terrainOn = on;
    if (this.svg) this.svg.classList.toggle("terrain-on", on);
  }

  // Show or hide the sea routes and info boxes (they are only a reminder: the game knows every link anyway).
  showRoutes(on) {
    this.routesOn = on;
    if (this.svg) this.svg.classList.toggle("no-routes", !on);
  }

  // Bring some regions into view (for the battle display): centred a little high, because the battle panel
  // covers the bottom of the map. Returns nothing; the old view can be kept with { ...map.view } beforehand.
  focus(ids) {
    const pts = ids.map((id) => this.anchor[id]).filter(Boolean);
    if (!pts.length || !this.cw) return;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), ((Math.max(...ys) - Math.min(...ys)) * this.cw) / this.ch);
    const v = this.view;
    v.w = Math.min(this.fitWidth(), Math.max(2100, span * 2.4 + 1000));
    const h = (v.w * this.ch) / this.cw;
    v.x = (Math.max(...xs) + Math.min(...xs)) / 2 - v.w / 2;
    v.y = (Math.max(...ys) + Math.min(...ys)) / 2 - h * 0.36;
    this.apply();
  }

  // A short floating label over a region (for example "−1" when a unit is lost). It fades by itself.
  burst(id, text, cls = "", dx = 0) {
    const a = this.anchor[id];
    if (!a || !this.ready) return;
    const k = this.cw / this.view.w, el = document.createElement("div");
    el.className = "burst " + cls; el.textContent = text;
    el.style.left = ((a.x - this.view.x) * k + dx).toFixed(0) + "px";
    el.style.top = ((a.y - this.view.y) * k).toFixed(0) + "px";
    this.stage.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  // Mark the regions the player may choose from right now (a gold outline); an empty list clears the marks.
  mark(ids) {
    this.marked = ids || [];
    if (!this.ready) return;
    const on = new Set(this.marked);
    for (const [k, o] of Object.entries(this.hl)) o.classList.toggle("cand", on.has(k));
  }

  select(id) {
    if (!this.ready) return;
    for (const [k, o] of Object.entries(this.hl)) o.classList.toggle("sel", k === id);
    for (const [k, c] of Object.entries(this.chip)) c.classList.toggle("sel", k === id);
  }

  // ---------------------------------------------------------------- the view (pan and zoom)
  fitWidth() { return Math.max(MAP_W, (MAP_H * this.cw) / this.ch); }   // view width that shows the whole map

  resized(first) {
    const r = this.stage.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const wasFit = first || this.view.w >= this.fitWidth() - 1;
    this.cw = r.width; this.ch = r.height;
    if (wasFit) this.fit(); else this.apply();
  }

  fit() { this.view.w = this.fitWidth(); this.apply(); }

  // Keep the view inside sensible limits, then move the drawing and the counters.
  apply() {
    const v = this.view, fitW = this.fitWidth();
    v.w = Math.min(fitW, Math.max(650, v.w));
    const h = (v.w * this.ch) / this.cw;
    v.x = v.w >= MAP_W ? (MAP_W - v.w) / 2 : Math.min(MAP_W - v.w, Math.max(0, v.x));
    v.y = h >= MAP_H ? (MAP_H - h) / 2 : Math.min(MAP_H - h, Math.max(0, v.y));
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {               // at most one redraw per screen frame
      this.raf = 0;
      const hh = (v.w * this.ch) / this.cw, k = this.cw / v.w;   // k = screen pixels per map unit
      this.svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${hh}`);
      this.chipHolder.style.setProperty("--chip", Math.min(17, Math.max(10.5, 13 * Math.pow(k / 0.16, 0.3))).toFixed(1) + "px");
      // A counter sits centred on its spot. If it is too big for the room around the spot (small regions,
      // or the whole map on screen) it becomes a pin: lifted above the spot on a short stem ending in a dot,
      // so it is always clear which region it belongs to. Sizes are read first, then everything is moved.
      // (room is the half-height of the biggest counter-shaped box, 3.6 times as wide as tall, that fits at the spot)
      const ids = Object.keys(this.anchor), size = ids.map((id) => [this.chip[id].offsetWidth / 2, this.chip[id].offsetHeight / 2]);
      ids.forEach((id, i) => {
        const a = this.anchor[id], el = this.chip[id], [hw, hh] = size[i], r = a.room * k;
        const pin = hh > 0 && (hh > r * 1.15 || hw > 3.6 * r * 1.15);
        el.classList.toggle("pin", pin);
        el.style.transform = `translate(${((a.x - v.x) * k).toFixed(1)}px, ${((a.y - v.y) * k).toFixed(1)}px) ` +
          (pin ? "translate(-50%, calc(-100% - 12px))" : "translate(-50%, -50%)");
      });
    });
  }

  // Zoom by `factor` keeping the map point under screen position (sx, sy) where it is.
  zoomAt(factor, sx = this.cw / 2, sy = this.ch / 2) {
    const v = this.view, mx = v.x + (sx * v.w) / this.cw, my = v.y + (sy * v.w) / this.cw;
    v.w = Math.min(this.fitWidth(), Math.max(650, v.w / factor));
    v.x = mx - (sx * v.w) / this.cw; v.y = my - (sy * v.w) / this.cw;
    this.apply();
  }

  // ---------------------------------------------------------------- touch and mouse
  listen() {
    const st = this.stage, pts = new Map();   // the fingers currently down: id -> {x, y}
    let start = null, pinch = null, moved = false, downAt = 0, lastTap = { t: 0, x: 0, y: 0 };
    const local = (e) => { const r = st.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const beginDrag = () => { const [p] = pts.values(); start = { x: p.x, y: p.y, vx: this.view.x, vy: this.view.y }; };

    st.addEventListener("pointerdown", (e) => {
      st.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) { moved = false; downAt = performance.now(); beginDrag(); }
      else if (pts.size === 2) {
        const [p, q] = [...pts.values()];
        pinch = { dist: Math.hypot(p.x - q.x, p.y - q.y) || 1, mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, v: { ...this.view } };
        moved = true;
      }
    });

    st.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, local(e));
      const v = this.view;
      if (pts.size === 1 && start) {
        const p = pts.get(e.pointerId), dx = p.x - start.x, dy = p.y - start.y;
        if (!moved && Math.hypot(dx, dy) < 7) return;        // a small wobble still counts as a tap
        moved = true; st.classList.add("dragging");
        v.x = start.vx - (dx * v.w) / this.cw; v.y = start.vy - (dy * v.w) / this.cw;
        this.apply();
      } else if (pts.size === 2 && pinch) {
        const [p, q] = [...pts.values()];
        const dist = Math.hypot(p.x - q.x, p.y - q.y) || 1, cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
        const v0 = pinch.v, mapX = v0.x + (pinch.mx * v0.w) / this.cw, mapY = v0.y + (pinch.my * v0.w) / this.cw;
        v.w = Math.min(this.fitWidth(), Math.max(650, (v0.w * pinch.dist) / dist));
        v.x = mapX - (cx * v.w) / this.cw; v.y = mapY - (cy * v.w) / this.cw;
        this.apply();
      }
    });

    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      st.classList.remove("dragging");
      if (pts.size === 1) { pinch = null; beginDrag(); return; }   // one finger lifted after a pinch: carry on dragging
      if (pts.size > 0) return;
      pinch = null;
      if (e.type === "pointercancel" || moved || performance.now() - downAt > 600) return;
      // ---- a tap
      const now = performance.now();
      if (now - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) { this.zoomAt(2, p.x, p.y); lastTap.t = 0; return; }
      lastTap = { t: now, x: p.x, y: p.y };
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const chip = hit && hit.closest && hit.closest(".cg");
      this.onTap(chip ? chip.dataset.id : hit && hit.classList && hit.classList.contains("region") ? hit.id : null);
    };
    st.addEventListener("pointerup", up);
    st.addEventListener("pointercancel", up);

    st.addEventListener("wheel", (e) => {
      e.preventDefault();
      const p = local(e);
      this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018)), p.x, p.y);
    }, { passive: false });
  }
}

// One side's counter in a region, drawn with the military map signs: light units (infantry) as a box with
// an X on the pale part, heavy units (armour) as a box with an oval, the shape of tank tracks, on the solid part.
// Each always shows its number beside the sign.
export function counter(cls, u) {
  if (u[0] + u[1] === 0) return "";
  return `<span class="chip ${cls}">${u[0] ? `<b class="lt">${INFANTRY}${u[0]}</b>` : ""}${u[1] ? `<b class="hv">${ARMOUR}${u[1]}</b>` : ""}</span>`;
}
const INFANTRY = '<svg class="sym" viewBox="0 0 30 20" aria-hidden="true"><rect x="1.5" y="1.5" width="27" height="17"/><path d="M1.5 1.5 L28.5 18.5 M28.5 1.5 L1.5 18.5"/></svg>';
const ARMOUR = '<svg class="sym" viewBox="0 0 30 20" aria-hidden="true"><rect x="1.5" y="1.5" width="27" height="17"/><rect x="6.5" y="6" width="17" height="8" rx="4"/></svg>';

// Terrain textures, drawn faintly over a region's colour so who controls it still shows.
export const TERRAIN_PATTERNS =
  '<pattern id="t-Mountain" width="84" height="56" patternUnits="userSpaceOnUse"><path d="M8 46 L26 14 L44 46 M50 30 L62 10 L76 34" fill="none" stroke="#4d3d2c" stroke-opacity=".5" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/></pattern>' +
  '<pattern id="t-Desert" width="46" height="46" patternUnits="userSpaceOnUse"><circle cx="10" cy="12" r="4" fill="#9a6f1e" fill-opacity=".55"/><circle cx="33" cy="35" r="4" fill="#9a6f1e" fill-opacity=".55"/></pattern>' +
  '<pattern id="t-Open" width="80" height="60" patternUnits="userSpaceOnUse"><path d="M10 20 h22 M48 50 h22" stroke="#3f6a33" stroke-opacity=".4" stroke-width="5" stroke-linecap="round"/></pattern>' +
  '<pattern id="t-Mixed" width="90" height="74" patternUnits="userSpaceOnUse"><g fill="none" stroke="#2c5a2c" stroke-opacity=".5" stroke-width="5" stroke-linecap="round"><circle cx="22" cy="20" r="10"/><path d="M22 30 v12"/><circle cx="66" cy="50" r="10"/><path d="M66 60 v10"/></g></pattern>' +
  '<pattern id="t-City" width="34" height="34" patternUnits="userSpaceOnUse"><path d="M0 2 H34 M2 0 V34" stroke="#2a2a2a" stroke-opacity=".32" stroke-width="4"/></pattern>' +
  '<pattern id="t-Island" width="64" height="34" patternUnits="userSpaceOnUse"><path d="M0 18 q8 -10 16 0 t16 0 t16 0 t16 0" fill="none" stroke="#1d4f73" stroke-opacity=".45" stroke-width="4.5"/></pattern>' +
  '<pattern id="t-Arctic" width="76" height="76" patternUnits="userSpaceOnUse"><path d="M20 8 v24 M8 20 h24 M11.5 11.5 l17 17 M28.5 11.5 l-17 17 M58 46 v24 M46 58 h24 M49.5 49.5 l17 17 M66.5 49.5 l-17 17" stroke="#4f7596" stroke-opacity=".5" stroke-width="4" stroke-linecap="round"/></pattern>';

// A little die drawn as a cube on a 20 x 20 grid (used on the map, in the Key and on the region card).
export const CUBE =
  '<path d="M10 1 L19 5.5 L10 10 L1 5.5 Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>' +
  '<path d="M1 5.5 L10 10 V19.5 L1 15 Z" fill="#d9d9d9" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>' +
  '<path d="M19 5.5 L10 10 V19.5 L19 15 Z" fill="#b5b5b5" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/>' +
  '<circle cx="10" cy="5.5" r="1.5" fill="#111"/><circle cx="5.5" cy="12.5" r="1.4" fill="#111"/><circle cx="14.5" cy="12.5" r="1.4" fill="#111"/>';

// The two sides of the leaning token, drawn round the point (0, 0): the Axis cross and the Allied star.
export const LEAN_TOKEN = {
  A: '<circle r="23" fill="#2b2d30" stroke="#111" stroke-width="3"/><path d="M-4.5 -14 h9 v9.5 h9.5 v9 h-9.5 v9.5 h-9 v-9.5 h-9.5 v-9 h9.5 Z" fill="#111" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/>',
  L: '<circle r="23" fill="#1f4f9a" stroke="#111" stroke-width="3"/><polygon points="0,-15.5 4.6,-5 16,-4.8 7,2.6 10,14 0,7.4 -10,14 -7,2.6 -16,-4.8 -4.6,-5" fill="#fff"/>',
};

// The control flag: a rectangular flag on a pole with the side's sign (Axis cross, Allied star, Soviet gold star).
const FLAG_SIGN = {
  A: ['#2b2d30', '<path d="M26.5 9 h5 v6 h6 v5 h-6 v6 h-5 v-6 h-6 v-5 h6 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>'],
  L: ['#1f4f9a', '<polygon points="29,8.5 31.5,14.6 38,14.7 33,18.9 34.7,25.2 29,21.6 23.3,25.2 25,18.9 20,14.7 26.5,14.6" fill="#fff"/>'],
  S: ['#b01e28', '<polygon points="29,8.5 31.5,14.6 38,14.7 33,18.9 34.7,25.2 29,21.6 23.3,25.2 25,18.9 20,14.7 26.5,14.6" fill="#ffd700"/>'],
};
export function controlFlag(side) {
  const [fill, sign] = FLAG_SIGN[side];
  return `<svg class="cflag" viewBox="0 0 52 52" aria-label="${side === "A" ? "Axis" : side === "S" ? "Soviet" : "Allied"} control"><path d="M9 4 V50" stroke="#111" stroke-width="4.5" stroke-linecap="round"/>` +
    `<rect x="11" y="5" width="36" height="25" fill="${fill}" stroke="#111" stroke-width="2.5"/>${sign}</svg>`;
}

