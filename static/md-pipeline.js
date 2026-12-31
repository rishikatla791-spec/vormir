/* Markdown rendering pipeline for Helios responses.
 *
 * marked → DOMPurify → KaTeX → highlight.js
 *
 * Borrowed from Blob Browser's approach (hackathon audit, 2026-12-30),
 * adapted for Vormir's dark UI and self-hosted CSP ('self' only).
 *
 * Loaded after the four vendor scripts and local-files.js; exposes window.mdPipeline.render().
 */

"use strict";

window.mdPipeline = (() => {
  // ── marked configuration ──────────────────────────────────────────

  const renderer = new marked.Renderer();
  const attribute = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Offset headings: # becomes h3 (the page owns h1/h2).
  renderer.heading = ({ tokens, depth }) => {
    const level = Math.min(depth + 2, 6);
    const text = marked.Parser.parseInline(tokens, marked.defaults);
    return `<h${level}>${text}</h${level}>`;
  };

  // Links: block javascript:/data: schemes, open externally.
  renderer.link = ({ href, title, tokens }) => {
    const text = marked.Parser.parseInline(tokens, marked.defaults);
    // A file on this PC: its name, which local-files.js makes a button in the desktop app.
    const file = window.localFiles.pathOf(href);
    if (file) return `<span class="local-file" title="${attribute(file)}">${text}</span>`;
    if (!/^(https?:\/\/|mailto:|\/)/i.test(href || "")) return text;
    const t = title ? ` title="${DOMPurify.sanitize(title)}"` : "";
    return `<a href="${DOMPurify.sanitize(href)}" target="_blank" rel="noopener noreferrer"${t}>${text}</a>`;
  };

  // Images: only own files and data: URIs (same policy as the hand-written renderer).
  renderer.image = ({ href, title, text }) => {
    if (/^\/api\/|^\/static\/|^data:/i.test(href || "")) {
      const t = title ? ` title="${DOMPurify.sanitize(title)}"` : "";
      return `<img src="${DOMPurify.sanitize(href)}" alt="${DOMPurify.sanitize(text || "")}" loading="lazy" class="md-img"${t}>`;
    }
    if (/^https:\/\//i.test(href || "")) {
      const host = new URL(href).hostname;
      const label = text ? ` (${DOMPurify.sanitize(text)})` : "";
      return `<a href="${DOMPurify.sanitize(href)}" target="_blank" rel="noopener noreferrer" class="ext-image">Open image from ${host}${label}</a>`;
    }
    return DOMPurify.sanitize(text || "");
  };

  // Code blocks: a wrapper div with language label + copy button.
  // Highlighting happens as a post-pass so DOMPurify doesn't strip hljs classes.
  renderer.code = ({ text, lang }) => {
    const language = (lang || "").split(/\s+/)[0].toLowerCase();
    const label = language || "text";
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<div class="code-block" data-lang="${DOMPurify.sanitize(label)}">`
      + `<div class="code-head"><span class="code-lang">${label}</span></div>`
      + `<pre tabindex="0"><code class="${language ? "language-" + language : ""}">${escaped}</code></pre>`
      + `</div>`;
  };

  // Tables: wrap in a scrollable container (class matches main.css's .table-wrap).
  renderer.table = ({ header, rows }) => {
    const hcells = header.map(c => {
      const align = c.align ? ` style="text-align:${c.align}"` : "";
      return `<th${align}>${marked.Parser.parseInline(c.tokens, marked.defaults)}</th>`;
    }).join("");
    const body = rows.map(row => {
      const cells = row.map(c => {
        const align = c.align ? ` style="text-align:${c.align}"` : "";
        return `<td${align}>${marked.Parser.parseInline(c.tokens, marked.defaults)}</td>`;
      }).join("");
      return `<tr>${cells}</tr>`;
    }).join("");
    return `<div class="table-wrap"><table><thead><tr>${hcells}</tr></thead><tbody>${body}</tbody></table></div>`;
  };

  marked.use({ renderer, breaks: true, gfm: true });

  // ── DOMPurify configuration ───────────────────────────────────────

  const PURIFY_CFG = {
    FORBID_TAGS: ["style", "form", "button", "textarea", "select",
                  "iframe", "object", "embed", "video", "audio", "script"],
    FORBID_ATTR: ["style", "srcset", "onerror", "onload", "onclick",
                  "onmouseover", "onfocus"],
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ["target", "rel", "tabindex"],
  };

  // ── Math protection ───────────────────────────────────────────────
  // Shields $...$ and $$...$$ from marked so LaTeX isn't parsed as Markdown.

  const MATH_PLACEHOLDER = "\x00MATH";
  let _mathStore = [];

  function protectMath(text) {
    _mathStore = [];
    let idx = 0;
    // Display math first ($$...$$), then inline ($...$).
    return text
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
        _mathStore.push({ display: true, expr });
        return MATH_PLACEHOLDER + (idx++) + "\x00";
      })
      .replace(/(?<!\$)\$(?!\$)(.+?)\$(?!\$)/g, (_, expr) => {
        _mathStore.push({ display: false, expr });
        return MATH_PLACEHOLDER + (idx++) + "\x00";
      });
  }

  function restoreMath(container) {
    if (!_mathStore.length || typeof katex === "undefined") return;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const hits = [];
    while (walker.nextNode()) {
      if (walker.currentNode.nodeValue.includes(MATH_PLACEHOLDER)) {
        hits.push(walker.currentNode);
      }
    }
    const re = new RegExp(MATH_PLACEHOLDER.replace("\x00", "\\x00") + "(\\d+)\\x00", "g");
    for (const node of hits) {
      const frag = document.createDocumentFragment();
      let last = 0;
      const val = node.nodeValue;
      for (const m of val.matchAll(re)) {
        if (m.index > last) frag.appendChild(document.createTextNode(val.slice(last, m.index)));
        const entry = _mathStore[Number(m[1])];
        if (entry) {
          const span = document.createElement("span");
          try {
            katex.render(entry.expr, span, {
              displayMode: entry.display,
              throwOnError: false,
              trust: false,
              strict: false,
            });
          } catch (e) {
            span.textContent = entry.display ? `$$${entry.expr}$$` : `$${entry.expr}$`;
            span.className = "md-math-err";
          }
          frag.appendChild(span);
        }
        last = m.index + m[0].length;
      }
      if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
    _mathStore = [];
  }

  // ── Syntax highlighting ───────────────────────────────────────────

  function highlightCode(container) {
    if (typeof hljs === "undefined") return;
    for (const code of container.querySelectorAll("pre code[class*='language-']")) {
      hljs.highlightElement(code);
    }
    // Auto-detect language for code blocks without one.
    for (const code of container.querySelectorAll("pre code:not([class*='language-']):not(.hljs)")) {
      if (code.textContent.trim().length > 20) {
        hljs.highlightElement(code);
      }
    }
  }

  // ── Copy buttons on code blocks ───────────────────────────────────

  const COPY_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"'
    + ' fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15" fill="none"'
    + ' stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"'
    + ' fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function addCopyButtons(container) {
    for (const block of container.querySelectorAll(".code-block")) {
      const head = block.querySelector(".code-head");
      if (!head || head.querySelector(".copy-btn")) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "copy-btn";
      btn.setAttribute("aria-label", "Copy code");
      btn.title = "Copy";
      btn.innerHTML = COPY_SVG;
      btn.addEventListener("click", async () => {
        const code = block.querySelector("code");
        const text = code ? code.textContent : "";
        try {
          await navigator.clipboard.writeText(text);
          btn.innerHTML = CHECK_SVG;
          btn.classList.add("is-done");
          setTimeout(() => { btn.innerHTML = COPY_SVG; btn.classList.remove("is-done"); }, 1600);
        } catch (e) { /* clipboard not available */ }
      });
      head.appendChild(btn);
    }
  }

  // ── File-output cards ─────────────────────────────────────────────
  // Links to /api/outputs/... become file cards (matching existing behavior).

  function upgradeFileLinks(container) {
    for (const a of container.querySelectorAll('a[href^="/api/outputs/"]')) {
      a.classList.add("att-file", "file-card");
    }
  }

  // ── The pipeline ──────────────────────────────────────────────────

  function render(text) {
    const src = protectMath(String(text || ""));
    const html = marked.parse(src);
    const clean = DOMPurify.sanitize(html, PURIFY_CFG);

    const container = document.createElement("div");
    container.innerHTML = clean;

    restoreMath(container);
    highlightCode(container);
    addCopyButtons(container);
    upgradeFileLinks(container);

    // Return a DocumentFragment so the caller can use replaceChildren().
    const frag = document.createDocumentFragment();
    while (container.firstChild) frag.appendChild(container.firstChild);
    return frag;
  }

  return { render };
})();
