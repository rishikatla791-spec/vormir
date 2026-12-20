/* Requests about how Vormir itself works with the user: its mode, where something is on the screen, "tell me when",
   notes for one app, the small words people say while talking ("again", "click"). Read by desk-phrases.js under the
   same promise: a rule fits the whole request, or says null. Done by desk-talk.js. */
"use strict";

const SHOWABLE = "(?:button|icon|link|tab|menu|box|field|switch|toggle|checkbox|check box|option|bar)";
const WAY = { "dry run": "dry", dryrun: "dry", guide: "guide", background: "background", drive: "drive", normal: "drive" };
const NOTE = /^(?:(?:add|make|save|take|set) (?:a |an )?)?(?:app )?(?:note|rule|instruction) (?:for|in) (.{2,60}?) ?: ?(.+)$/i;
const IN_APP = /^(?:when(?:ever)? (?:i'?m|i am|you'?re|you are) (?:in|on|using)) (.{2,60}?),? (?:then )?((?:always|never|use|write|reply|sign|keep|don'?t|do not|speak|answer)\b.+)$/i;
const TELL = /^(?:(?:please )?(?:tell|let|notify|alert|ping|inform) me (?:know )?(?:when|once|as soon as|if)) (.+)$/i;
// "this", "my mom": nothing the app can look at.
const VAGUE = /^(?:it|this|that|he|she|they|i|you|we|someone|somebody|anyone|everyone|everything|something)\b|\b(?:mom|mum|dad|boss|friend)\b/i;

const strip = (s) => s.trim().replace(/^"([^"]+)"$/, "$1").replace(/[.!?]+$/, "").trim();

/** What is waited for in "tell me when ...": { kind, ... } or null. h: the helpers of desk-phrases.js. */
function awaited(said, c, h) {
  const s = strip(said.replace(/[, ]*(?:please|pls|plz)$/i, "")), b = s.toLowerCase();
  if (/^(?:the |my |this |that |all )?downloads? (?:is |are |has |have |gets? )?(?:finish(?:ed|es)?|done|completed?|completes|over|ready)$/.test(b)) return { kind: "download" };
  if (/^(?:the |my )?(?:internet|wi-?fi|network|connection)(?: connection)? (?:is back(?: on)?|comes back|is working(?: again)?|works(?: again)?|is on(?: again)?)$/.test(b)) return { kind: "online" };
  const full = /^(?:the |my )?battery is (?:full|charged|fully charged)$/.test(b);
  const power = full ? [null, "at least", "100"] : /^(?:the |my )?battery (?:is |gets? |drops? |falls? |goes |reaches )?(?:to )?(below|under|less than|above|over|more than|at)? ?(\d{1,3}) ?(?:%|percent)$/.exec(b);
  if (power) {
    const level = Number(power[2]);
    return level < 1 || level > 100 ? null : { kind: "battery", level, way: /below|under|less/.test(power[1] || "") ? "below" : /above|over|more/.test(power[1] || "") ? "above" : "reach" };
  }
  const state = /^(?:the )?(.+?)(?: app| window)? (closes|is closed|quits|exits|opens|is open|is opened|starts|has started)$/i.exec(s);
  if (state && !VAGUE.test(state[1])) {
    const gone = /clos|quit|exit/i.test(state[2]), open = h.findWindows(state[1], c.windows, c.apps), name = open.length ? open[0].appName : h.findApp(state[1], c.apps);
    return name && !(gone && !open.length) ? { kind: gone ? "closed" : "opened", app: name } : null;
  }
  const says = /^(?:the )?(.+?)(?: app| window)? (says|shows|stops saying|stops showing|no longer (?:says|shows)) "?([^"]{2,100})"?$/i.exec(s);
  if (says && !VAGUE.test(says[1])) {
    const open = h.findWindows(says[1], c.windows, c.apps);
    return open.length ? { kind: "text", app: open[0].appName, text: strip(says[3]), gone: /stop|no longer/i.test(says[2]) } : null;
  }
  const quoted = /^"([^"]{2,100})" (appears|shows up|comes up|is there|disappears|is gone|goes away)(?: (?:in|on) (?:the )?(.+))?$/i.exec(said.trim());
  if (quoted && quoted[3]) {
    const open = h.findWindows(quoted[3], c.windows, c.apps);
    return open.length ? { kind: "text", app: open[0].appName, text: quoted[1], gone: /disapp|gone|away/i.test(quoted[2]) } : null;
  }
  return null;
}

/** Requests read whole, before they are split at "and": the words of a note are the user's own. */
function whole(said, c, h) {
  const n = NOTE.exec(said) || IN_APP.exec(said);
  // Only for an app or a site that is known: "note for tomorrow: ..." and "when I'm in a hurry, ..." are not.
  const known = n && (h.findApp(n[1], c.apps) || h.findWindows(n[1], c.windows, c.apps).length || h.site(n[1]));
  if (known && !VAGUE.test(n[1])) return { do: "app_note", app: n[1].trim(), text: n[2].trim().replace(/^"([^"]+)"$/, "$1") };
  const t = TELL.exec(said), w = t && awaited(t[1], c, h);
  return w ? { do: "watch", ...w } : null;
}

function talkRules(h) {
  const { findWindows, findApp, CONDITION, VERB } = h;
  const here = (name, c) => {
    const m = /^(.+?) (?:in|on) (?:the |my )?(.+?)(?: app| window)?$/i.exec(name), open = m ? findWindows(m[2], c.windows, c.apps, { exact: true }) : [];
    return open.length ? [strip(m[1]), { app: open[0].appName }] : [strip(name), { front: true }];
  };
  return [
    (b) => {
      const m = /^(?:turn on |switch to |switch on |use |go to |start |enable )?(?:the )?(dry[- ]?run|guide|background|drive|normal)( mode)?(?: on)?$/.exec(b), name = m && m[1].replace("-", " ");
      if (m && (m[2] || /^dry/.test(name))) return { do: "way", way: WAY[name] };
      return /^(?:turn off|switch off|stop|exit|leave|end|disable) (?:the )?(?:dry[- ]?run|guide|background)(?: mode)?$/.test(b) ? { do: "way", way: "drive" } : null;
    },
    // Whom messages may go to. Only these plain sentences, so nothing else opens it by accident.
    (b) => {
      const others = "(?:others|other people|anyone|anybody|everyone|the people i name)";
      if (new RegExp(`^(?:(?:now )?you (?:can|may)|allow|i allow you to|start) (?:send|sending)(?: messages?)? to ${others}(?: (?:again|now))?$`).test(b)) return { do: "only_me", on: false };
      return new RegExp(`^(?:(?:only |just )?send(?: messages?)? (?:only )?to (?:me|myself)(?: only)?|(?:don'?t|do not|never|stop|no) send(?:ing)?(?: (?:anything|messages?))? to (?:${others}|any other people))$`).test(b) && /\b(?:only|just|don'?t|do not|never|stop|no)\b/.test(b) ? { do: "only_me", on: true } : null;
    },
    (b) => (/^(?:what|which) mode(?: (?:is (?:it|this|on)|are you in|am i in|is on))?$/.test(b) ? { do: "way" } : null),
    (b, s, c) => {
      if (/^(?:use|you can use|you may use) (?:all|every|any) (?:the |my )?apps?(?: again)?$/.test(b)) return { do: "only" };
      const m = /^(?:only (?:use|work in|look at)|use only|work only in) (?:the )?(.+?)(?: app)?$/i.exec(s), open = m ? findWindows(m[1], c.windows, c.apps, { exact: true }) : [];
      return open.length ? { do: "only", app: String(open[0].app).toLowerCase(), name: open[0].appName } : null;
    },
    (b, s, c) => (c.front && /^(?:again|once more|one more time|(?:do|scroll) (?:it |that )?again|a (?:little|bit) more|(?:a (?:little|bit) )further)$/.test(b) ? { do: "again", less: /little|bit/.test(b), front: true } : null),
    (b, s, c) => {
      const m = c.front && /^(left |right |middle )?(double )?click(?: (?:here|there))?$/.exec(b);
      return m ? { do: "click_here", button: (m[1] || "left").trim(), clicks: m[2] ? 2 : 1, front: true } : null;
    },
    (b, s, c) => {
      const m = /^scroll (up|down) (?:(a bit|a little|a little bit|slightly)|(\d{1,2})(?: times| lines| steps)?)$/.exec(b);
      return m && (!m[3] || Number(m[3]) > 0) ? { do: "scroll", direction: m[1], amount: m[2] ? 2 : Number(m[3]), front: true } : null;
    },
    (b, s, c) => {
      const w = new RegExp(`^(?:where(?:'s| is)|show me where|show me|find|point (?:to|at|out)) (?:the |my )?(.+? ${SHOWABLE}(?: (?:in|on) .+)?)(?: is)?$`, "i").exec(s), p = /^(point (?:to|at)|circle|highlight|put a box (?:round|around)|draw an arrow to) (?:the |my )?(.+)$/i.exec(s);
      if (!w && !p) return null;
      const [said, at] = here(w ? w[1] : p[2], c), name = said.replace(new RegExp(` ${SHOWABLE}$`, "i"), "");
      if (!name || name.length > 60 || CONDITION.test(name) || VERB.test(name) || /^(?:it|this|that|here|there|first|last|next|which|what|where|the|my|an?)\b/i.test(name)) return null;
      const shape = p && (/^point/i.test(p[1]) ? "point" : /arrow/i.test(p[1]) ? "arrow" : /box|highlight/i.test(p[1]) ? "box" : "circle");
      return c.front || at.app ? { do: "show", name, shape: shape || "circle", ...at } : null;
    },
    (b) => (/^(?:clear|remove|hide) (?:the )?(?:marks?|circles?|arrows?|drawings?|highlights?)$/.test(b) ? { do: "unmark" } : null),
    (b) => (/^(?:what are you (?:watching|waiting for)|(?:show|list) (?:my |the )?(?:watches|alerts))$/.test(b) ? { do: "watches" } : /^(?:stop watching|cancel (?:the |my |all )?(?:watch|watches|alerts?))$/.test(b) ? { do: "watches", clear: true } : null),
    (b, s) => {
      const m = /^(?:(show|list|what are|read)(?: me)? )?(?:my |the )?(?:app )?notes (?:for|in) (.+)$/i.exec(s), f = /^(?:forget|delete|remove|clear) (?:my |the |all )*(?:app )?notes (?:for|in) (.+)$/i.exec(s);
      return f ? { do: "app_notes", app: strip(f[1]), clear: true } : m ? { do: "app_notes", app: strip(m[2]) } : /^(?:show|list) (?:my |the |all )*app notes$/i.test(s) ? { do: "app_notes" } : null;
    },
    (b) => (/^(?:how fast was (?:that|it)|how long did (?:that|it) take)$/.test(b) ? { do: "how_fast" } : null),
    (b) => (/^(?:check (?:my |the )?(?:setup|set up)|check vormir|is everything (?:working|ok|okay|ready)|run a check(?:up)?)$/.test(b) ? { do: "checkup" } : null),
  ];
}

module.exports = { talkRules, whole };
