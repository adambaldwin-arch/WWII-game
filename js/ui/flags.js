// flags.js — simple drawings of the 1939 flags, used when the Flags button swaps region names for flags.
//
// Each flag is drawn on a 60 x 40 grid. REGION_FLAGS says which flag(s) a region shows and whether it also
// needs its name in small type: a region that is a whole country shows just the flag, a region that is only
// part of a country (Moscow, Northern France ...) shows the flag and its name.
// Germany is shown by the black cross its vehicles and aircraft carried.

const bands = (dir, ...cols) => cols.map((c, i) => dir === "h"
  ? `<rect x="0" y="${(40 / cols.length) * i}" width="60" height="${40 / cols.length + 0.5}" fill="${c}"/>`
  : `<rect x="${(60 / cols.length) * i}" y="0" width="${60 / cols.length + 0.5}" height="40" fill="${c}"/>`).join("");
const cross = (field, col, x, y, w) => `<rect width="60" height="40" fill="${field}"/><rect x="${x}" y="0" width="${w}" height="40" fill="${col}"/><rect x="0" y="${y}" width="60" height="${w}" fill="${col}"/>`;
function star(cx, cy, r, fill) {
  let pts = "";
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.4 : r;
    pts += `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)} `;
  }
  return `<polygon points="${pts}" fill="${fill}"/>`;
}

export const FLAGS = {
  UK: '<rect width="60" height="40" fill="#1f3f8f"/><path d="M0 0 L60 40 M60 0 L0 40" stroke="#fff" stroke-width="8"/><path d="M0 0 L60 40 M60 0 L0 40" stroke="#c8102e" stroke-width="3"/>' +
    '<path d="M30 0 V40 M0 20 H60" stroke="#fff" stroke-width="12"/><path d="M30 0 V40 M0 20 H60" stroke="#c8102e" stroke-width="7"/>',
  FR: bands("v", "#1f3f8f", "#fff", "#d1242f"),
  US: bands("h", "#b22234", "#fff", "#b22234", "#fff", "#b22234", "#fff", "#b22234") + '<rect width="27" height="23" fill="#3c3b6e"/>' +
    star(7, 6.5, 2.6, "#fff") + star(19, 6.5, 2.6, "#fff") + star(13, 12, 2.6, "#fff") + star(7, 17, 2.6, "#fff") + star(19, 17, 2.6, "#fff"),
  NL: bands("h", "#c8102e", "#fff", "#1f3f8f"),
  BE: bands("v", "#111", "#f2c51d", "#d1242f"),
  DK: cross("#c8102e", "#fff", 17, 16.5, 7),
  NO: cross("#ba0c2f", "#fff", 15, 14.5, 11) + '<rect x="17.5" y="0" width="6" height="40" fill="#00205b"/><rect x="0" y="17" width="60" height="6" fill="#00205b"/>',
  SE: cross("#006aa7", "#fecc00", 17, 16.5, 7),
  FI: cross("#fff", "#003580", 16, 15.5, 9),
  ES: '<rect width="60" height="40" fill="#c60b1e"/><rect y="10" width="60" height="20" fill="#ffc400"/>',
  PT: '<rect width="60" height="40" fill="#da291c"/><rect width="24" height="40" fill="#046a38"/><circle cx="24" cy="20" r="7" fill="#ffd400"/>',
  DE: '<rect width="60" height="40" fill="#7a7f86"/><rect x="24" y="4" width="12" height="32" fill="#fff"/><rect x="12" y="14" width="36" height="12" fill="#fff"/>' +
    '<rect x="26.5" y="6.5" width="7" height="27" fill="#111"/><rect x="14.5" y="16.5" width="31" height="7" fill="#111"/>',
  CZ: '<rect width="60" height="20" fill="#fff"/><rect y="20" width="60" height="20" fill="#d7141a"/><path d="M0 0 L30 20 L0 40 Z" fill="#11457e"/>',
  DZ: '<rect width="60" height="40" fill="#c8102e"/><path d="M14 5 h8 l-1 5 h-6 Z" fill="#f2c51d"/><path d="M18 13 v9 M13.5 17.5 h9 M18 25 v9 M13.5 29.5 h9" stroke="#fff" stroke-width="3"/>',
  PL: '<rect width="60" height="20" fill="#fff"/><rect y="20" width="60" height="20" fill="#dc143c"/>',
  EE: bands("h", "#0072ce", "#111", "#fff"),
  LV: '<rect width="60" height="40" fill="#9e3039"/><rect y="16" width="60" height="8" fill="#fff"/>',
  LT: bands("h", "#fdb913", "#006a44", "#c1272d"),
  SU: '<rect width="60" height="40" fill="#cc0000"/>' + star(13, 12, 7.5, "#ffd700"),
  HU: bands("h", "#cd2a3e", "#fff", "#436f4d"),
  RO: bands("v", "#002b7f", "#fcd116", "#ce1126"),
  BG: bands("h", "#fff", "#00966e", "#d62612"),
  YU: bands("h", "#0c4076", "#fff", "#c6363c"),
  GR: cross("#0d5eaf", "#fff", 25, 15, 10),
  AL: '<rect width="60" height="40" fill="#e41e20"/><path d="M30 13 L13 9 L19 19 L12 24 L24 26 L30 35 L36 26 L48 24 L41 19 L47 9 Z" fill="#111"/><circle cx="26.5" cy="9.5" r="3" fill="#111"/><circle cx="33.5" cy="9.5" r="3" fill="#111"/>',
  TR: '<rect width="60" height="40" fill="#e30a17"/><circle cx="23" cy="20" r="10" fill="#fff"/><circle cx="26" cy="20" r="8" fill="#e30a17"/>' + star(37, 20, 5, "#fff"),
  IT: bands("v", "#009246", "#fff", "#ce2b37") + '<rect x="25.5" y="13" width="9" height="12" fill="#d1242f" stroke="#1f3f8f" stroke-width="1.6"/><path d="M30 13 v12 M25.5 19 h9" stroke="#fff" stroke-width="2.2"/>',
  EG: '<rect width="60" height="40" fill="#1a7a3c"/><circle cx="27" cy="20" r="11" fill="#fff"/><circle cx="30.5" cy="20" r="9.5" fill="#1a7a3c"/>' + star(32, 14.5, 2.6, "#fff") + star(36.5, 20, 2.6, "#fff") + star(32, 25.5, 2.6, "#fff"),
  IQ: bands("h", "#111", "#fff", "#007a3d") + '<path d="M0 0 L19 13.3 L19 26.7 L0 40 Z" fill="#ce1126"/>' + star(8, 15, 2.8, "#fff") + star(8, 25, 2.8, "#fff"),
  IR: bands("h", "#239f40", "#fff", "#da0000") + '<circle cx="30" cy="20" r="4.5" fill="#e0aa2a"/>',
};

// region id -> [the flag(s) it shows, does it also show its name?]
const part = (...f) => [f, true], whole = (...f) => [f, false];
export const REGION_FLAGS = {
  W1: whole("UK"), W2: part("FR"), W3: whole("NL", "BE"), W4: part("FR"), W5: whole("DK", "NO"), W6: whole("SE"), W7: whole("ES", "PT"), W8: part("UK"),
  G1: part("DE"), G2: part("DE"), G3: part("DE"), G4: part("DE"), G5: whole("CZ"), G6: whole("DZ"),
  E1: whole("PL"), E2: part("PL"), E3: whole("EE", "LV", "LT"), E4: whole("FI"), E5: part("FI"),
  E6: part("SU"), E7: part("SU"), E8: part("SU"), E9: part("SU"), E10: part("SU"), E11: part("SU"), E12: part("SU"), E13: part("SU"), E14: part("SU"),
  E15: whole("HU"), E16: whole("RO"), E17: whole("BG"),
  M1: part("IT"), M2: part("IT"), M3: part("IT"), M4: part("UK"), M5: part("GR"), M6: whole("AL"), M7: whole("YU"), M8: whole("GR"), M9: whole("TR"),
  M10: part("IT"), M11: whole("EG"), M12: part("FR"), M13: part("UK", "FR"), M14: whole("IQ"), M15: whole("IR"),
};

// The SVG for one region's flag label, centred on (cx, baseline y) where its printed name is; fs = the name's font size.
export function flagLabel(id, name, cx, y, fs) {
  const [flags, showName] = REGION_FLAGS[id] || [[], true];
  const h = fs * 0.95, w = h * 1.5, gap = fs * 0.14, sfs = fs * 0.58;
  const nameW = showName ? name.length * sfs * 0.56 + gap * 2 : 0;
  let x = cx - (flags.length * w + (flags.length - 1) * gap + nameW) / 2, out = "";
  for (const f of flags) {
    out += `<svg x="${x.toFixed(1)}" y="${(y - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" viewBox="0 0 60 40" preserveAspectRatio="none">${FLAGS[f]}</svg>` +
      `<rect x="${x.toFixed(1)}" y="${(y - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="none" stroke="#111" stroke-width="2.5"/>`;
    x += w + gap;
  }
  if (showName) out += `<text x="${(x + gap).toFixed(1)}" y="${(y - h * 0.22).toFixed(1)}" font-size="${sfs.toFixed(1)}" font-weight="700" fill="#151515" paint-order="stroke" stroke="#ffffffb0" stroke-width="7">${name.replace(/&/g, "&amp;")}</text>`;
  return out;
}
