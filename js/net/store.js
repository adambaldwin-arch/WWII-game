// THE SHARED-GAME STORE (28 Dec 2026): where a two-player game is kept so that both iPads can reach it.
//
// A two-player game is ONE small record that both players read and add to:
//   { code,            the game's code, e.g. "K7M2QX": the starter gives it to the other player
//     seed, rv, hl,    the game number, the rules version it was started under, headlines on or off
//     build,           the page build that started it (to warn when two iPads run different versions)
//     seats: { A, L }  who sits where: a player id for each side, or null while a seat is free
//     choices: [...]   ONE ordered list of every choice both players have made, each as a line of text (JSON)
//     created, updated }
// Each iPad rebuilds the whole game from the game number and that list, exactly as a solo game is rebuilt from
// its own list. So nothing but the list ever travels: the two screens cannot disagree about the board.
//
// Think of it as a shared score sheet on a table in another room. This file is the doorway to that room, and
// there are two rooms it can open:
//   makeFirebaseStore   Google's Firebase (the real one, on Adam's own site)
//   makeHttpStore       a tiny stand-in server used only for testing on Claude's machine (test/store-server.py)
// Both offer the SAME six calls, so the game's screens never know which one is behind the door.
// Like VB: an Interface IGameStore with two classes that Implement it.
//
//   uid()                       -> this device's player id (made once, then remembered)
//   create(rec)                 -> the new record                 (fails with "exists" if the code is in use)
//   get(code)                   -> the record, or null if there is no such game
//   seat(code, side, force)     -> the record, with this device in that seat
//                                  (fails with "taken" if someone else sits there, unless force is true)
//   append(code, index, text)   -> the record, with the choice added as number `index`
//                                  (fails with "stale" if the list is no longer `index` long: the game has moved on)
//   watch(code, fn)             -> calls fn(record) now and whenever it changes; returns a function that stops it
//
// Every call returns a Promise (VB: an Async Function): the answer comes back a moment later, over the network.

// A failure the screens can recognise by its short code ("exists", "taken", "stale", "none", "offline").
export class StoreError extends Error {
  constructor(code, text) { super(text || code); this.code = code; }
}

// A new game code: six letters and digits, leaving out the ones that are easily misread (0 O 1 I L).
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newCode() {
  const pick = new Uint32Array(6);
  crypto.getRandomValues(pick);
  return [...pick].map((n) => CODE_CHARS[n % CODE_CHARS.length]).join("");
}
// What a person typed, tidied into a code: capitals only, spaces and dashes dropped.
export const tidyCode = (text) => String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// ---------------------------------------------------------------------------------------------------------------
// THE STAND-IN (testing only): a small web server keeps the records in its memory. See test/store-server.py.
// `base` is the server's address, e.g. "http://127.0.0.1:8770".
export function makeHttpStore(base) {
  const ME_KEY = "wwii-me";
  const call = async (path, body) => {
    let r;
    try { r = await fetch(base + path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined); }
    catch (e) { throw new StoreError("offline", "The shared game could not be reached."); }
    const x = await r.json();
    if (x.error) throw new StoreError(x.error);
    return x.rec === undefined ? x : x.rec;
  };
  return {
    kind: "http",
    async uid() {
      let id = null;
      try { id = localStorage.getItem(ME_KEY); } catch (e) { /* no storage */ }
      if (!id) { id = "p" + newCode() + newCode(); try { localStorage.setItem(ME_KEY, id); } catch (e) { /* no storage */ } }
      return id;
    },
    create(rec) { return call("/create", { rec }); },
    get(code) { return call("/get?code=" + encodeURIComponent(code)); },
    async seat(code, side, force = false) { return call("/seat", { code, side, uid: await this.uid(), force }); },
    append(code, index, text) { return call("/append", { code, index, text }); },
    // (the stand-in has no live line: it simply asks again every half second)
    watch(code, fn) {
      let on = true, last = "";
      const tick = async () => {
        if (!on) return;
        try { const rec = await this.get(code), sig = rec ? rec.choices.length + "|" + JSON.stringify(rec.seats) : ""; if (on && rec && sig !== last) { last = sig; fn(rec); } } catch (e) { /* try again next time */ }
        if (on) setTimeout(tick, 500);
      };
      tick();
      return () => { on = false; };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// FIREBASE (the real store). `config` is the block of settings the Firebase console gives for the web app.
// The Firebase code is loaded from Google when it is first needed, so a solo game never loads it.
//   Sign-in: "anonymous": each device gets a player id with no account and no password.
//   Where:   Cloud Firestore, one document per game in the collection "games", named by the game's code.
// The list of choices is kept as lines of text because Firestore cannot hold a list inside a list.
// NOT YET TRIED AGAINST A REAL FIREBASE PROJECT: written from Firebase's own instructions (28 Dec 2026).
const FIREBASE_VERSION = "13.5.1";
export function makeFirebaseStore(config) {
  const at = (name) => `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-${name}.js`;
  let ready = null;      // loaded once, then kept
  const load = () => (ready ||= (async () => {
    const [appLib, authLib, fs] = await Promise.all([import(at("app")), import(at("auth")), import(at("firestore"))]);
    const app = appLib.initializeApp(config), auth = authLib.getAuth(app), db = fs.getFirestore(app);
    if (!auth.currentUser) await authLib.signInAnonymously(auth);
    return { fs, db, me: auth.currentUser.uid, ref: (code) => fs.doc(db, "games", code) };
  })().catch((e) => { ready = null; throw new StoreError("offline", "The shared game could not be reached."); }));
  const net = async (work) => {
    const f = await load();
    try { return await work(f); }
    catch (e) { if (e instanceof StoreError) throw e; throw new StoreError("offline", "The shared game could not be reached."); }
  };
  return {
    kind: "firebase",
    async uid() { return (await load()).me; },
    create(rec) {
      return net(async ({ fs, db, ref }) => fs.runTransaction(db, async (tx) => {
        const was = await tx.get(ref(rec.code));
        if (was.exists()) throw new StoreError("exists");
        tx.set(ref(rec.code), rec);
        return rec;
      }));
    },
    get(code) { return net(async ({ fs, ref }) => { const d = await fs.getDoc(ref(code)); return d.exists() ? d.data() : null; }); },
    seat(code, side, force = false) {
      return net(async ({ fs, db, ref, me }) => fs.runTransaction(db, async (tx) => {
        const d = await tx.get(ref(code));
        if (!d.exists()) throw new StoreError("none");
        const rec = d.data();
        if (rec.seats[side] && rec.seats[side] !== me && !force) throw new StoreError("taken");
        const seats = { ...rec.seats, [side]: me };
        tx.update(ref(code), { seats, updated: Date.now() });
        return { ...rec, seats };
      }));
    },
    append(code, index, text) {
      return net(async ({ fs, db, ref }) => fs.runTransaction(db, async (tx) => {
        const d = await tx.get(ref(code));
        if (!d.exists()) throw new StoreError("none");
        const rec = d.data();
        if (rec.choices.length !== index) throw new StoreError("stale");
        const choices = [...rec.choices, text];
        tx.update(ref(code), { choices, updated: Date.now() });
        return { ...rec, choices };
      }));
    },
    watch(code, fn) {
      let stop = null, on = true;
      load().then(({ fs, ref }) => { if (on) stop = fs.onSnapshot(ref(code), (d) => { if (on && d.exists()) fn(d.data()); }, () => { /* the line dropped: Firebase reconnects by itself */ }); }).catch(() => { /* offline */ });
      return () => { on = false; if (stop) stop(); };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// WHICH STORE THIS COPY OF THE PAGE USES. Returns null when it has none: two-player games are then not offered.
//   js/net/config.js      holds the Firebase settings on Adam's own site (empty in Claude's working copy)
//   ?store=<address>      (testing only) the stand-in server
export async function openStore() {
  const test = new URLSearchParams(location.search).get("store");
  if (test && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(test)) return makeHttpStore(test);
  try {
    const { FIREBASE_CONFIG } = await import("./config.js");
    if (FIREBASE_CONFIG && FIREBASE_CONFIG.projectId) return makeFirebaseStore(FIREBASE_CONFIG);
  } catch (e) { /* no settings file: no store */ }
  return null;
}
