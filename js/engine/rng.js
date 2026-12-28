// rng.js — the game's random number generator.
//
// WHY THIS EXISTS
// Dice rolls, shuffles and every other random choice in the game come from here.
// It is an exact copy of the generator Python uses (the "Mersenne Twister",
// random.Random), so a game started from the same seed plays out identically in
// the Python simulator and in the browser. That lets us test the JavaScript port
// move by move against the 40+ playtests already run in Python.
//
// For VB programmers: a JavaScript "class" is like a VB class module. "new Rng(5)"
// is like "Set r = New Rng" followed by a call to its constructor with 5.
// ">>> 0" forces a number to an unsigned 32-bit integer (VB's Long, but unsigned).
// Math.imul multiplies two 32-bit integers the way C does (wrapping on overflow).

export class Rng {
  constructor(seed = 0) {
    this.mt = new Uint32Array(624); // the generator's internal state (624 numbers)
    this.mti = 625;
    this.seed(seed);
  }

  // --- Seeding: Python's init_by_array, with the seed split into 32-bit pieces.
  seed(seed) {
    let n = BigInt(Math.abs(Math.trunc(seed)));
    const key = [];
    do { key.push(Number(n & 0xffffffffn)); n >>= 32n; } while (n > 0n);
    this._initGenrand(19650218);
    const mt = this.mt;
    let i = 1, j = 0;
    for (let k = Math.max(624, key.length); k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1664525)) + key[j] + j) >>> 0;
      i++; j++;
      if (i >= 624) { mt[0] = mt[623]; i = 1; }
      if (j >= key.length) j = 0;
    }
    for (let k = 623; k > 0; k--) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = ((mt[i] ^ Math.imul(prev, 1566083941)) - i) >>> 0;
      i++;
      if (i >= 624) { mt[0] = mt[623]; i = 1; }
    }
    mt[0] = 0x80000000;
  }

  _initGenrand(s) {
    const mt = this.mt;
    mt[0] = s >>> 0;
    for (let i = 1; i < 624; i++) {
      const prev = mt[i - 1] ^ (mt[i - 1] >>> 30);
      mt[i] = (Math.imul(prev, 1812433253) + i) >>> 0;
    }
    this.mti = 624;
  }

  // One raw 32-bit random number.
  _genrand() {
    const mt = this.mt;
    if (this.mti >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.mti = 0;
    }
    let y = mt[this.mti++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  // A decimal number from 0 up to (not including) 1, like VB's Rnd.
  random() {
    const a = this._genrand() >>> 5, b = this._genrand() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }

  // k random bits (k up to 32).
  _getrandbits(k) {
    return this._genrand() >>> (32 - k);
  }

  // A whole number from 0 to n-1, exactly as Python picks it.
  randbelow(n) {
    if (n <= 0) return 0;
    const k = 32 - Math.clz32(n); // number of bits needed to write n
    let r = this._getrandbits(k);
    while (r >= n) r = this._getrandbits(k);
    return r;
  }

  randrange(n) { return this.randbelow(n); }

  // Pick one item from a list.
  choice(list) {
    if (!list.length) throw new Error("choice from an empty list");
    return list[this.randbelow(list.length)];
  }

  // Shuffle a list in place (Python's random.shuffle).
  shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = this.randbelow(i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // k different items picked from a list (Python's random.sample).
  sample(population, k) {
    const n = population.length;
    if (k > n) throw new Error("sample larger than population");
    const result = new Array(k);
    let setsize = 21;
    if (k > 5) setsize += 4 ** Math.ceil(Math.log(k * 3) / Math.log(4));
    if (n <= setsize) {
      const pool = population.slice();
      for (let i = 0; i < k; i++) {
        const j = this.randbelow(n - i);
        result[i] = pool[j];
        pool[j] = pool[n - i - 1];
      }
    } else {
      const selected = new Set();
      for (let i = 0; i < k; i++) {
        let j = this.randbelow(n);
        while (selected.has(j)) j = this.randbelow(n);
        selected.add(j);
        result[i] = population[j];
      }
    }
    return result;
  }

  // Save and restore the generator's position, for saved games.
  getState() { return { mt: Array.from(this.mt), mti: this.mti }; }
  setState(st) { this.mt = Uint32Array.from(st.mt); this.mti = st.mti; }
}
