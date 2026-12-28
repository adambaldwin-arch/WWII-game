// util.js — small helpers that copy Python's behaviour exactly.
// Python's max()/min() return the FIRST best item; its sort is stable; tuples compare item by item.
// Matching these details is what lets the JavaScript replay a Python game move for move.

// Compare two keys. A key can be a number, a true/false value or a list of them (like a Python tuple).
export function cmp(a, b) {
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = cmp(a[i], b[i]);
      if (c) return c;
    }
    return a.length - b.length;
  }
  const x = typeof a === "boolean" ? +a : a, y = typeof b === "boolean" ? +b : b;
  return x < y ? -1 : x > y ? 1 : 0;
}

// The first item with the largest key (Python max(list, key=...)).
export function maxBy(list, key) {
  let best, bk, first = true;
  for (const x of list) {
    const k = key(x);
    if (first || cmp(k, bk) > 0) { best = x; bk = k; first = false; }
  }
  return best;
}

// The first item with the smallest key (Python min(list, key=...)).
export function minBy(list, key) {
  let best, bk, first = true;
  for (const x of list) {
    const k = key(x);
    if (first || cmp(k, bk) < 0) { best = x; bk = k; first = false; }
  }
  return best;
}

// A sorted copy (Python sorted(list, key=...)). Keys are worked out once each, in list order,
// exactly as Python does, which matters when a key uses a random number.
export function sortBy(list, key) {
  const dec = list.map((x, i) => [key(x), i, x]);
  dec.sort((p, q) => cmp(p[0], q[0]) || p[1] - q[1]);
  return dec.map((d) => d[2]);
}

// Remove the first matching item from a list (Python list.remove).
export function removeFirst(list, x) {
  const i = list.indexOf(x);
  if (i < 0) throw new Error("removeFirst: item not in list");
  list.splice(i, 1);
}

export const sum = (list) => list.reduce((t, v) => t + v, 0);

// Add up decimal numbers exactly the way Python's sum() does (Python 3.12+ corrects the rounding
// error as it goes — "Neumaier summation"). Plain adding can differ in the last decimal place,
// which is enough to change which of two nearly equal options the computer player picks.
export function pySum(list) {
  let s = 0, c = 0;
  for (const x of list) {
    const t = s + x;
    if (Math.abs(s) >= Math.abs(x)) c += (s - t) + x;
    else c += (x - t) + s;
    s = t;
  }
  return c ? s + c : s;
}
