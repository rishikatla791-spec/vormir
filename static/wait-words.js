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
    "Assembling the answer", "Bargaining for more time", "Searching 14,000,605 futures",
    "Snapping it into place", "Calling down the Bifrost", "Charging the arc reactor",
    "Asking the Infinity Stones", "Opening a portal", "Suiting up", "Checking every timeline",
    "Powering the repulsors", "Forging it in Nidavellir", "Polishing the shield",
    "Tuning the vibranium", "Climbing to Vormir", "Jumping to hyperspace",
  ];
  const desktop = Boolean(window.vormirDesktop);
  const text = (word) => (/[.!?…”]$|” \S+$/.test(word) ? word : `${word}…`);
  window.VORMIR_WAIT = Object.freeze({ words: desktop ? QUOTES : SPIRIT, desktop, text, QUOTES, SPIRIT });
})();
