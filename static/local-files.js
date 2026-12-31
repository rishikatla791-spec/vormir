/* Files Helios names in an answer, as file:// links. No page can open those itself. In the desktop app the name is a
 * button that shows the file in its folder (desktop/show-file.js); in a browser, maybe on another device, it is only a
 * name, with the file's place as its tooltip. Loaded before md-pipeline.js and main.js. */

"use strict";

window.localFiles = (() => {
  const LINE = /#L\d+(?:-L?\d+)?$/i;      // "#L12" names a line; any other # belongs to the file's name

  /** "file:///C:/My%20Site/a.js#L7" -> "C:\My Site\a.js"; "" for anything but a file on one of this PC's drives. */
  function pathOf(url) {
    const rest = /^file:\/\/\/?([a-z](?::|%3a)\/.*)$/i.exec(String(url || "").replace(/\\/g, "/").replace(LINE, ""));
    if (!rest) return "";
    // Each run of %xx by itself: a bare % elsewhere in the name ("100%.txt") stays as it was written.
    const path = rest[1].replace(/(?:%[0-9a-f]{2})+/gi, (run) => { try { return decodeURIComponent(run); } catch (e) { return run; } });
    return path.replace(/\//g, "\\");
  }

  async function show(path) {
    let problem = "";
    try { problem = await window.vormirDesktop.files.show(path); } catch (e) { problem = `The file couldn't be shown: ${e.message}`; }
    if (problem) window.toast(problem);
  }

  /** The names of files in container (span.local-file, their place in title) become buttons in the desktop app. */
  function wire(container) {
    if (!(window.vormirDesktop && window.vormirDesktop.files)) return;
    for (const name of container.querySelectorAll("span.local-file[title]")) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "local-file";
      button.title = name.title;
      button.append(...name.childNodes);
      button.addEventListener("click", () => show(button.title));
      name.replaceWith(button);
    }
  }

  return { pathOf, wire };
})();
