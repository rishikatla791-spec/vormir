/* More requests desk-phrases.js knows, done by desk-instant-more.js: pressing and filling by name, questions with
   one answer, this PC's power, its apps and files. The same promise holds: a rule fits the whole request or says null. */
"use strict";

const { sum, convert, day } = require("./desk-answers");
const { PLACES } = require("./desk-names");

const PLACE = "(desktop|documents|downloads|pictures|music|videos)(?: folder)?";
const KIND = "(button|link|tab|menu item|menu|icon|item|option|switch|toggle)";
// "the first result", "the blue one", "here": a choice to make, not a name.
const PICKS = /^(?:it|that|this|here|there|them|on|ok go|anywhere|somewhere|anything|something|one)$|\b(?:first|second|third|fourth|last|latest|top|bottom|left|right|middle|red|blue|green|yellow|any|each|every|all|both|one|ones|times|twice|again)\b/i;
// "the box", "the x": which one isn't said.
const VAGUE = /^(?:(?:the|an?) ?)?(?:box|button|icon|field|bar|switch|toggle|check ?box|option|link|tab|menu|item|window|page|text|image|input|x|everything)?$/i;
const PC = "(?:the |my |this )?(?:pc|computer|laptop|system|windows|machine)";
const FILE_NAME = /^[^\\/:*?"<>|]{1,80}\.[a-z0-9]{2,5}$/i;

// "calender" and "calander" are how it is often typed.
const CALENDAR = "(?:my |the )?(?:google )?cal[ae]nd[ae]r";
const ANY_CALENDAR = /\bcal[ae]nd[ae]r\b/i;
// "add open gmail to calendar" is a command, "add a column to the calendar" is about building one.
const NOT_A_TITLE = /^(?:(?:open|close|set|turn|switch|play|pause|mute|send|type|click|press|delete|remove|search|show|change|move|edit|volume|brightness)\b|(?:(?:the|some|my|new|more|all) )*(?:\w+ )?(?:columns?|rows?|buttons?|views?|pages?|features?|fields?|links?|widgets?|reminders?|events?|meetings?|entr(?:y|ies)|things?|stuff)$)/i;
const TODAY = "(?: (today|now itself|today itself|itself)(?: time)?)?";
const CLEAR_MS = 3 * 3600000;

/** h: the helpers of desk-phrases.js (exactText, query, findApp, findWindows, moment, WHEN, and its word lists). */
function moreRules(h) {
  const { exactText, unquote, findApp, findWindows, moment, WHEN, CONDITION, VERB, POINTS, DAY } = h;
  const when = (said, now) => (said ? moment(said, now) : null);
  const label = (s) => {
    const quoted = /^"([^"]+)"$/.exec(s.trim());
    if (quoted) return quoted[1];
    return s.length > 60 || VAGUE.test(s.trim()) || PICKS.test(s) || CONDITION.test(s) || VERB.test(s) || /"/.test(s) ? null : s.trim();
  };
  /** "settings in whatsapp" -> the name and the open app; without one, the window in front. */
  const placed = (s, c) => {
    const m = /^(.+?) (?:in|on|of) (?:the |my )?(.+?)(?: app| window)?$/i.exec(s), open = m && !/"/.test(m[2]) ? findWindows(m[2], c.windows, c.apps, { exact: true }) : [];
    return open.length ? [m[1], { app: open[0].appName }] : [s, { front: true }];
  };

  const BY_NAME = [
    (b, s, c) => {
      const m = /^(click|tap|press|hit|double[- ]click|right[- ]click)(?: on)?(?: the)? (.+)$/i.exec(s);
      if (!m || /\b(?:ctrl|control|alt|shift|win|windows) ?\+/i.test(m[2])) return null;      // keys, not a name
      const [said, at] = placed(m[2], c), kind = new RegExp(`^(.+?) ${KIND}$`, "i").exec(said);
      const name = label(kind ? kind[1].replace(/^the /i, "") : said);
      const action = /^double/i.test(m[1]) ? "double_click" : /^right/i.test(m[1]) ? "right_click" : null;
      return name ? { do: "press", name, ...(kind && !/^(?:option|switch|toggle|icon)$/i.test(kind[2]) ? { role: kind[2].toLowerCase() } : {}), ...(action ? { action } : {}), ...at } : null;
    },
    (b, s, c) => {
      const m = /^(?:open|go to|switch to|select|choose)(?: the)? (.+?) (tab|menu)(?: (?:in|of) (?:the |my )?(.+))?$/i.exec(s);
      const [, at] = m && m[3] ? placed(`x in ${m[3]}`, c) : [null, { front: true }];
      const name = m && (!m[3] || at.app) && !/^(?:new|start|next|previous|context)$/i.test(m[1]) ? label(m[1]) : null;
      return name ? { do: "press", name, role: m[2].toLowerCase(), ...at } : null;
    },
    (b, s, c) => {
      const a = /^(?:type|write|enter|put) (.+?) (?:in|into|inside|on)(?: the)? (.+?) (?:box|field|bar)(?: (?:in|of) (?:the |my )?(.+))?$/i.exec(s), f = /^fill(?: in)?(?: the)? (.+?)(?: box| field)? with (.+)$/i.exec(s);
      const [words, name, app] = a ? a.slice(1) : f ? [f[2], f[1]] : [];
      const [, at] = app ? placed(`x in ${app}`, c) : [null, { front: true }], text = words && exactText(words);
      return text && label(name) && (!app || at.app) ? { do: "fill", name: label(name), text, ...at } : null;
    },
    (b, s, c) => {
      const t = /^(un)?tick(?: the)? (.+?)(?: (?:box|check ?box|option))?$/i.exec(s), k = /^(un)?check(?: the)? (.+?) (?:box|check ?box|option)$/i.exec(s);
      const w = /^(?:turn|switch) (on|off)(?: the)? (.+?) (?:switch|toggle|option|check ?box)$/i.exec(s), m = t || k || w;
      const [said, at] = m ? placed(m[2], c) : [], name = m && label(said);
      return name ? { do: "check", name, on: w ? /on/i.test(w[1]) : !m[1], ...at } : null;
    },
  ];

  const ANSWERS = [
    (b, s, c) => {
      const m = /^(?:what(?:'s| is)(?: the)?|calculate|compute|how much is|solve) (.+)$/.exec(b), said = m ? m[1] : c.front ? b : null, v = said && sum(said);
      return v === null || v === undefined || v === "" || Number.isNaN(v) ? null : { do: "answer", sum: v };
    },
    (b) => { const r = /\d|^how many/.test(b) ? convert(b) : null; return !r ? null : r.money ? { do: "currency", ...r.money } : { do: "answer", reply: r.reply }; },
    (b) => {
      const m = /^(?:what(?:'s| is) the |what |current )?time(?: is it)?(?: right)?(?: now)? in ([\p{L} .'-]{2,40}?)(?: right now| now)?$/u.exec(b);
      return m && !/^(?:my|the|this|here|an?)\b|\b(?:tomorrow|today|tonight|yesterday|and|or|when|if|at|right)\b/.test(m[1]) ? { do: "time_in", place: m[1] } : null;
    },
    (b, s, c) => {
      const m = /^(?:how many )?days (?:left )?(?:until|till|to|before|for) (.+)$/.exec(b) || /^how long (?:until|till) (.+)$/.exec(b), w = /^what day (?:is|was|will be)(?: it on)?(?: on)? (.+)$/.exec(b);
      const d = (m || w) && day((m || w)[1], c.now);
      // "was": the last one, when no year is said.
      const past = d && !d.dated && / was /.test(b) && d.date > c.now ? new Date(d.date.getFullYear() - 1, d.date.getMonth(), d.date.getDate()) : null;
      return d ? { do: m ? "days_until" : "weekday", date: (past || d.date).getTime() } : null;
    },
    (b, s, c) => {
      const m = c.front && (/^(?:define|(?:what(?:'s| is) the )?meaning of) (?:the word )?([a-z-]{2,30})$/.exec(b) || /^what does ([a-z-]{2,30}) mean$/.exec(b));
      return m && !POINTS.test(m[1]) && m[1] !== "life" ? { do: "define", word: m[1] } : null;
    },
    (b) => (/^(?:flip|toss) a coin$/.test(b) ? { do: "chance", of: "coin" } : /^(?:roll|throw) (?:a |the )?(?:dice|die)$/.test(b) ? { do: "chance", of: "dice" } : null),
    (b) => { const m = /^(?:pick |give me |generate )?a random number (?:between|from) (\d{1,9}) (?:and|to) (\d{1,9})$/.exec(b); return m && Number(m[1]) < Number(m[2]) ? { do: "chance", from: Number(m[1]), to: Number(m[2]) } : null; },
    (b) => { const m = /^(?:generate|create|make)(?: me)? a(?: new)?(?: strong| random| secure)* password(?: (?:of|with) (\d{1,2}) (?:characters|letters))?$/.exec(b), n = m && Number(m[1] || 16); return n >= 8 && n <= 64 ? { do: "password", length: n } : null; },
    (b) => {
      const m = /^(?:(?:what|how)(?:'s| is| will be)? the |what will the )?weather (?:be )?(tomorrow )?(?:in|at|for) ([\p{L} .'-]{2,60}?)( tomorrow)?$/u.exec(b) || /^will it rain (tomorrow )?(?:in|at) ([\p{L} .'-]{2,60}?)( tomorrow| today)?$/u.exec(b);
      const rain = /^will/.test(b), next = m && (!!m[1] || / tomorrow$/.test(m[3] || ""));
      return m && (rain || next) && !/^(?:my|the|this|next|here)\b|\b(?:tomorrow|week|weekend|and|or)\b/.test(m[2]) ? { do: "forecast", place: m[2], day: next ? 1 : 0, rain } : null;
    },
    (b, s, c) => (/^(?:show |list )?(?:me )?(?:all )?(?:the )?instant (?:commands|requests|functions)$/.test(b) || (c.front && /^(?:help|what can you do)$/.test(b)) ? { do: "help" } : null),
  ];

  const MACHINE = [
    (b) => (/^(?:what(?:'s| is) )?(?:my |the |this pc'?s )ip(?: address)?$/.test(b) ? { do: "ip" } : null),
    (b) => (new RegExp(`^how long has ${PC} been (?:on|running|up)$|^(?:pc |system )?uptime$`).test(b) ? { do: "uptime" } : null),
    (b, s, c) => {
      const m = new RegExp(`^(?:(shut ?down|turn off|power off|switch off)|(restart|reboot)) ${PC}(?: ${WHEN})?$`, "i").exec(b), at = m && when(m[3], c.now);
      return !m || (m[3] && !at) ? null : { do: "power", action: m[1] ? "shut down" : "restart", at };
    },
    (b) => (/^(?:cancel|stop|abort)(?: the)? (?:shut ?down|restart|reboot)$/.test(b) ? { do: "power", action: "cancel" } : null),
    (b) => (new RegExp(`^(?:put ${PC} to sleep|sleep ${PC}|make ${PC} sleep)$`).test(b) ? { do: "sleep" } : null),
    (b) => (/^(?:turn|switch) off (?:the |my )?(?:screen|display|monitor)$/.test(b) ? { do: "screen_off" } : null),
    (b) => {
      const m = /^(extend|duplicate|mirror) (?:the |my )?(?:screen|display|desktop|monitor)s?$/.exec(b) || /^(pc|laptop|second|external) (?:screen|display|monitor) only$/.exec(b);
      return m ? { do: "project", to: { extend: "extend", duplicate: "clone", mirror: "clone", pc: "internal", laptop: "internal", second: "external", external: "external" }[m[1]] } : null;
    },
    (b) => (/^(?:what|which) (?:apps|windows|programs) are (?:open|running)$|^(?:show|list)(?: me)?(?: all)?(?: the| my)? open (?:apps|windows)$|^what(?:'s| is) open$/.test(b) ? { do: "open_windows" } : null),
    (b, s, c) => { const m = /^is (.+?) (?:open|running)$/.exec(b), app = m && findApp(m[1], c.apps, { exact: true }); return app ? { do: "is_open", name: app } : null; },
    (b, s, c) => { const m = /^is (.+?) installed(?: on .+)?$/.exec(b); return m && c.apps && c.apps.length ? { do: "is_installed", name: m[1], found: findApp(m[1], c.apps) } : null; },
    (b, s, c) => {
      const m = /^force (?:close|quit|stop) (?:the )?(.+)$/.exec(b) || /^(?:kill|end task) (?:the )?(.+)$/.exec(b), open = m ? findWindows(m[1], c.windows, c.apps, { exact: true }) : [];
      return open.length ? { do: "force_close", name: open[0].appName, app: open[0].app, pids: [...new Set(open.map((w) => w.pid).filter(Number.isInteger))] } : null;
    },
    (b, s, c) => {
      const m = /^(install|download and install|update|upgrade) (?:the )?(?:app )?([a-z0-9][\w+#. -]{1,49}?)(?: app)?$/i.exec(s);
      // In a chat "install react" is about a project, unless it says it is an app.
      if (!c.front && !/\bapp\b/i.test(s)) return null;
      if (!m || !c.apps || !c.apps.length || /^(?:it|this|that|all|my|an?|some|windows|npm|pip|node modules|dependencies|packages?|everything|apps?|docs?|readme|vormir)\b|\b(?:using|with|via|from|in|on|to|for|and|then)\b/i.test(m[2])) return null;
      const here = findApp(m[2], c.apps), update = /^up/i.test(m[1]);
      return update && !here ? null : { do: update ? "update_app" : "install", name: here && update ? here : m[2], here: update ? null : findApp(m[2], c.apps, { exact: true }) };
    },
    (b) => (/^(?:check for |show |list |what )?app updates$|^(?:which|what) apps (?:need|have) (?:an? )?updates?$/.test(b) ? { do: "app_updates" } : null),
  ];

  const name = (s) => { const n = unquote(s); return /[\\/:*?"<>|]/.test(n) || CONDITION.test(n) || VERB.test(n) || PICKS.test(n) ? null : n; };
  const place = (p) => PLACES[p.toLowerCase()];
  const FILING = [
    (b, s) => {
      const m = /^(?:take|make|add|save|write)(?: a| this)? note(?::| that| saying)? (.+)$/i.exec(s), a = /^add (.+) to (?:my|the) notes$/i.exec(s), text = m ? m[1] : a ? a[1] : null;
      return text && !/^(?:about|on|of|to|in|for|it|this|that)\b/i.test(text) && !(a && POINTS.test(text)) && !VERB.test(text) && !/\bthat$/i.test(text) ? { do: "note", text: unquote(text) } : null;
    },
    (b) => (/^(?:show|open|read)(?: me)? (?:my|the) notes$/.test(b) ? { do: "notes" } : null),
    (b) => { const m = new RegExp(`^(?:what are |show (?:me )?|find |list )?(?:the )?(?:biggest|largest) files (?:in|on) (?:my |the )?${PLACE}$`).exec(b); return m ? { do: "folder", about: "biggest", path: place(m[1]) } : null; },
    (b) => { const m = new RegExp(`^how many files (?:are |do i have )?(?:there )?(?:in|on) (?:my |the )?${PLACE}$`).exec(b); return m ? { do: "folder", about: "count", path: place(m[1]) } : null; },
    (b) => {
      const m = new RegExp(`^(?:what(?:'s| is)|show (?:me )?(?:the )?(?:new|recent|latest) files|list (?:the )?(?:new|recent|latest) files) (?:in|on) (?:my |the )?${PLACE}$`).exec(b);
      return m ? { do: "folder", about: "recent", path: place(m[1]) } : /^what (?:did i|have i) download(?:ed)? today$/.test(b) ? { do: "folder", about: "today", path: "Downloads" } : null;
    },
    (b) => { const m = new RegExp(`^(?:tidy|tidy up|clean up|organi[sz]e|sort)(?: up)? (?:my |the )?(desktop|documents|downloads|pictures)(?: folder)?(?: by type)?$`).exec(b); return m && !/^clean/.test(b) ? { do: "tidy", path: place(m[1]) } : null; },
    (b) => (/^(?:undo|reverse) (?:the |that |my )?(?:tidy|tidy up|tidying|organi[sz]ing|sorting)$/.test(b) ? { do: "untidy" } : null),
    (b, s) => {
      const m = new RegExp(`^(?:create|make)(?: an?)?(?: new)?(?: empty)?(?: text)? file (?:called |named )?(.+?) (?:on|in)(?: the| my)? ${PLACE}$`, "i").exec(s), n = m && name(m[1]);
      return n && /^[^.]+(?:\.(?:txt|md))?$/i.test(n) ? { do: "new_file", path: `${place(m[2])}\\${/\./.test(n) ? n : `${n}.txt`}` } : null;
    },
    (b, s) => {
      const z = new RegExp(`^(?:zip|compress)(?: up)?(?: the| my)? (.+?)(?: folder| file)?(?: (?:on|in)(?: the| my)? ${PLACE})?$`, "i").exec(s), n = z && name(z[1]);
      return n && !/^(?:it|this|that|files?|folders?|everything)$/i.test(n) ? { do: "zip", name: n, place: z[2] ? place(z[2]) : null } : null;
    },
    (b, s) => {
      const u = new RegExp(`^(?:unzip|extract|unpack)(?: the| my)? (.+?\\.zip|latest download|last download)(?: (?:on|in)(?: the| my)? ${PLACE})?$`, "i").exec(s);
      return u && (name(u[1]) || /download$/i.test(u[1])) ? { do: "unzip", name: /download$/i.test(u[1]) ? null : name(u[1]), place: u[2] ? place(u[2]) : null } : null;
    },
    (b, s, c) => {
      const m = /^open(?: the| my)? (.+?)(?: folder| project)? (?:in|with) (?:vs ?code|visual studio code)$/i.exec(s), n = m && name(m[1]);
      return n && findApp("vs code", c.apps) ? { do: "open_code", name: n, opens: true } : null;
    },
    (b, s) => { const m = /^open(?: up)?(?: the| my)? (?:file )?(.+)$/i.exec(s), n = m && unquote(m[1]); return n && FILE_NAME.test(n) && name(n) ? { do: "open_named", name: n, opens: true } : null; },
    (b, s) => { const m = /^open(?: up)?(?: the| my)? (?:(?:folder (?:called |named )?(.+))|(?:(.+) folder))$/i.exec(s), n = m && name(m[1] || m[2]); return n ? { do: "open_named", name: n, folder: true, opens: true } : null; },
  ];

  const GOOGLE = [
    (b) => {
      const m = /^(?:open |create |make |start )?(?:a |an )?(?:new )?google (doc|document|sheet|slides?|presentation|form|meet|meeting)$/.exec(b);
      const go = m && /^(?:create|make|start|open a|a |new )|new /.test(b) && { d: "docs.new", s: /sheet/.test(m[1]) ? "sheets.new" : "slides.new", p: "slides.new", f: "forms.new", m: "meet.new" }[m[1][0]];
      return go ? { do: "open_url", url: `https://${go}`, name: `a new Google ${m[1]}`, opens: true } : null;
    },
    (b, s, c) => {
      const inIt = new RegExp(`^(?:in|on|to) ${CALENDAR},? (?:add|put|create|schedule)(?: an?)?(?: new)?(?: (?:event|entry)(?: (?:called|named|titled|for))?)? (.+?) ${WHEN}${TODAY}$`, "i").exec(s);
      const toIt = inIt || new RegExp(`^(?:add|put|create|schedule)(?: an?)?(?: new)?(?: (?:event|entry)(?: (?:called|named|titled|for))?)? (.+?) (?:in|on|to|into) ${CALENDAR} ${WHEN}${TODAY}$`, "i").exec(s);
      const kind = toIt ? null : new RegExp(`^(?:add|create|schedule|set up)(?: an?)?(?: new)?(?: calendar)? (?:event|meeting)(?: (?:called|named|titled|for|about))? (.+?) ${WHEN}${TODAY}$`, "i").exec(s);
      const [, words, said, today] = toIt || kind || [], at = words && when(said, c.now), soon = at - c.now.getTime();
      if (!at || (today && new Date(at).toDateString() !== c.now.toDateString())) return null;
      if (CONDITION.test(words) || VERB.test(words) || DAY.test(words) || POINTS.test(words) || ANY_CALENDAR.test(words) || NOT_A_TITLE.test(words)) return null;
      // "at 5" said at night: morning or evening? Only a time that is nearly there is clear without am or pm.
      const unsure = /^(?:at )?(?:0?[1-9]|1[0-2])(?:[:.]\d{2})?$/i.test(said.trim()) && soon > CLEAR_MS;
      return { do: "event", at, text: /^with /i.test(words) ? `Meeting ${words}` : unquote(words), ...(unsure ? { unsure } : {}), opens: true };
    },
  ];

  return [...ANSWERS, ...MACHINE, ...FILING, ...GOOGLE, ...BY_NAME];
}

module.exports = { moreRules };
