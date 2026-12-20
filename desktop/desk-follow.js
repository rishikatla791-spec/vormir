/* Did a file really change? Windows also tells of a file that was only read (its time of last access changes), and
   Vormir's own server reads the page's files all the time: taking that for new code reloads the page while it loads. */
"use strict";

const fs = require("node:fs");

/** changed(file): true when it was written, made or deleted since the last time this was asked, or since `since`. */
function realChanges({ since = Date.now(), stat = fs.statSync } = {}) {
  const known = new Map();             // file -> when it was written, null when it is gone
  return (file) => {
    let at = null;
    try { at = stat(file).mtimeMs; } catch (err) { /* gone */ }
    const same = known.has(file) ? known.get(file) === at : at !== null && at <= since;
    known.set(file, at);
    return !same;
  };
}

module.exports = { realChanges };
