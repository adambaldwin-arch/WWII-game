// DRAFT CARDS: cards written for Adam to review that are NOT in the game. The card review shows them after the Friction card.
// There are none at the moment: the five desert drafts of 25 Dec 2026 (and Taranto raid) went into the game with rules
// version 19 and now live in desert.js. To show a new draft, add its record here (the engine's "extra card" format) and its
// face to DESIGN_EXTRA in js/ui/cardface.js.
export const DRAFT_CARDS = [];
export const DRAFT_UNLOCKS = {};
export const DRAFT_NAMES = DRAFT_CARDS.map((c) => c.name);
// (kept for the test scripts: VARIANT=drafts adds whatever is here)
export function draftVariant() { return { cards: DRAFT_CARDS.map((c) => ({ ...c })), unlocks: { ...DRAFT_UNLOCKS } }; }
