/* What Vormir says while it works, in place of "Loading…" (Rishi, 2026-12-26: Marvel lines).
 *
 * The desktop app is Rishi's own, so it quotes the films. app.vormir.space is public,
 * so it says lines in the same spirit in Vormir's own words, never the films' lines.
 *   VORMIR_WAIT.words       the set for this app
 *   VORMIR_WAIT.text(word)  as shown: "…" added unless the line already ends itself
 * Load before main.js, look.js and ws-session.js. */
(() => {
  "use strict";
  const QUOTES = [
    "“I can do this all day.” Cap",
    "“I am Iron Man.” Tony",
    "“I am Groot.” Groot",
    "“Wakanda forever!” T'Challa",
    "“Dormammu, I've come to bargain.” Strange",
    "“We have a Hulk.” Tony",
    "“That's my secret: I'm always angry.” Banner",
    "“Avengers, assemble.” Cap",
    "“On your left.” Sam",
    "“I love you 3000.” Morgan",
    "“Puny god.” Hulk",
    "“Whatever it takes.” Cap",
    "“We're in the endgame now.” Strange",
    "“Part of the journey is the end.” Tony",
    "“I'm with you till the end of the line.” Bucky",
    "“Genius, billionaire, playboy, philanthropist.” Tony",
  ];
  const SPIRIT = [
    // the stones and Vormir
    "Climbing to Vormir", "Trading for the Soul Stone", "Lining up all six stones", "Reading the Mind Stone",
    "Bending time a little", "Folding space for a shortcut", "Asking the Infinity Stones",
    // tech and suits
    "Charging the arc reactor", "Calibrating the nanotech", "Asking J.A.R.V.I.S. to check",
    "Rebooting the Mark 85", "Spinning up the Quinjet", "Printing a new suit", "Powering the repulsors",
    // magic and realms
    "Opening a portal", "Checking the Eye of Agamotto", "Rewinding the timeline",
    "Stepping into the mirror dimension", "Shrinking to the quantum realm", "Calling down the Bifrost",
    "Checking every timeline", "Jumping to hyperspace",
    // the team
    "Assembling the answer", "Suiting up", "Polishing the shield", "Lifting Mjolnir",
    "Forging it in Nidavellir", "Tuning the vibranium", "Waking the Hulk, gently", "Bargaining for more time",
    // fun ones
    "Searching 14,000,605 futures", "Finding the one that works", "Snapping it into place",
    "Asking Groot (he said Groot)", "Waiting for the post-credits scene",
  ];
  const desktop = Boolean(window.vormirDesktop);
  const text = (word) => (/[.!?…”]$|” \S+$/.test(word) ? word : `${word}…`);
  window.VORMIR_WAIT = Object.freeze({ words: desktop ? QUOTES : SPIRIT, desktop, text, QUOTES, SPIRIT });
})();
