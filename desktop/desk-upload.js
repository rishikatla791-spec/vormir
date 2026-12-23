/* A file of this PC for a web page (the upload step of browse-steps.js). A page can tell Helios to upload anything, and
   words can be read wrongly, so neither Helios nor the text of a message decides: Vormir shows its own card with the
   file and the site, and only the user's click on it allows that one upload. Helios can't press Vormir's own windows.
   What was read before the question is what is given, so the file can't be another one by then. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { kindOf } = require("./desk-web-parts");

const MAX_BYTES = 10 * 1024 * 1024;
const SHOWN = 70;
// Signs that turn the reading direction round could make a name look like another.
const TRICKS = /[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
/** The end is what counts of a long address or path ("indeed.com.….evil.com"), so that is what stays. */
const tail = (s) => { const t = String(s).replace(TRICKS, "?"); return t.length > SHOWN ? `\u2026${t.slice(-SHOWN)}` : t; };
const size = (n) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** files: desk-files.js; ask({ title, reason }) -> true when the user allowed it. -> { name, type, data } */
async function fileToGive({ files, ask, readOnly = () => false }, input, host) {
  if (readOnly()) throw new Error("Not uploaded: this request asked only to read.");
  const file = files.resolve(input), st = await fs.promises.stat(file).catch(() => null);
  if (!st || !st.isFile()) throw new Error(`There is no file ${file}. Find it with desktop_find_file.`);
  if (st.size > MAX_BYTES) throw new Error("That file is over 10 MB, the most that is uploaded this way. Ask the user to choose it on the page themselves.");
  const bytes = await fs.promises.readFile(file), name = path.basename(file);
  if (!await ask({ title: `upload ${tail(name)} to ${tail(host)}`, reason: `${tail(file)} (${size(bytes.length)}). The site gets this file.` })) {
    throw new Error(`Not uploaded: the user didn't allow ${name} for ${host} on Vormir's card. Don't try another way; tell them what the file was for.`);
  }
  return { name, type: kindOf(name), data: bytes.toString("base64") };
}

module.exports = { fileToGive };
