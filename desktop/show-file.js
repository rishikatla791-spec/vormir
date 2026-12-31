/* A click on a file's name in an answer: File Explorer shows that file in its folder, or opens the folder that was named.
   The name comes from an answer, so the file itself is never opened: it could be a program. Only this PC's own drives: a
   network path would send the user's sign-in to its server. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");

const realpath = promisify(fs.realpath.native);
const LONGEST = 1000;
const LOCAL = /^[a-z]:[\\/]/i;
const CONTROL = /[\0-\x1f]/;

/** shell: Electron's. -> "" when it is shown, else what to tell the user. */
async function showFile(raw, shell) {
  if (typeof raw !== "string" || raw.length > LONGEST || !LOCAL.test(raw) || CONTROL.test(raw)) return "That isn't a file on this PC.";
  let real, folder;
  try {
    real = await realpath(raw);
    folder = (await fs.promises.stat(real)).isDirectory();
  } catch (err) {
    const name = path.basename(raw);      // the whole path is in the link's tooltip, and too long for a message
    return err.code === "ENOENT" || err.code === "ENOTDIR" ? `${name} isn't there any more.` : `Windows doesn't let Vormir look at ${name} (${err.code}).`;
  }
  if (!LOCAL.test(real)) return "That isn't a file on this PC.";      // a link that leads to another computer
  // With the \ at its end: Windows could take C:\x\tools for a program tools.exe beside that folder.
  if (folder) return shell.openPath(path.join(real, path.sep));
  shell.showItemInFolder(real);
  return "";
}

module.exports = { showFile };
