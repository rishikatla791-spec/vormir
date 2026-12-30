/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Files } = require("../desk-files");
const { FileRun, Planning, FILES_TOOL } = require("../file-run");
const { globOf, patternOf } = require("../file-search");

// (The PC's own temp folder is in AppData, which is off limits, so a folder in the user's own.)
function setup(t, { searchMs } = {}) {
  const home = fs.mkdtempSync(path.join(os.homedir(), ".vormir-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const data = path.join(home, "vormir-data"), shop = path.join(home, "documents", "shop"), binned = [];
  for (const d of [shop, path.join(data, "helios", "u1_c1"), path.join(home, "program")]) fs.mkdirSync(d, { recursive: true });
  const files = new Files({ places: { home, documents: path.join(home, "documents") }, noRead: [data], noWrite: [path.join(home, "program")], work: [path.join(data, "helios")],
    trash: async (p) => { binned.push(p); fs.rmSync(p); } });
  const tool = new FileRun({ files, dataDir: () => data, searchMs });
  const put = (rel, text) => { const p = path.join(shop, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  const get = (rel) => fs.readFileSync(path.join(shop, rel), "utf8"), there = (rel) => fs.existsSync(path.join(shop, rel));
  return { home, data, shop, files, tool, put, get, there, binned, run: (steps, o) => tool.run({ folder: shop, steps }, o) };
}

test("finds files by pattern, not in other people's code", async (t) => {
  const { put, run } = setup(t);
  for (const f of ["a.js", "src/b.js", "src/deep/c.JS", "src/d.css", "node_modules/x/e.js", ".github/w.yml"]) put(f, "x");
  assert.match(await run([{ do: "find", pattern: "*.js" }]), /3 files fit \*\.js \(not looked into: node_modules\)\na\.js\nsrc\/b\.js\nsrc\/deep\/c\.JS$/);
  assert.match(await run([{ do: "find", pattern: "src/*.{js,css}" }]), /2 files fit .*\nsrc\/b\.js\nsrc\/d\.css$/s);
  assert.match(await run([{ do: "find", pattern: "**/*.yml" }]), /1 file fit/);
  assert.match(await run([{ do: "find", pattern: "**/*", limit: 2 }]), /5 files fit \*\*\/\*, the first 2 shown/);
});

test("a file whose name has brackets is found by its own name", () => {
  assert.equal(globOf("app/[id]/page.js")("app/[id]/page.js"), true);
  assert.equal(globOf("*.js, *.css")("x/y.css"), true);
  assert.throws(() => globOf("../x"), /from the folder on/);
});

test("searches text, whole words and regex, with the lines around", async (t) => {
  const { put, run } = setup(t);
  put("a.js", "one\r\nprice(1)\r\npriceRange(2)\r\nlast\r\n"); put("b.txt", "Price\n"); put("bin.dat", Buffer.from([1, 0, 112, 114, 105, 99, 101]));
  assert.match(await run([{ do: "search", text: "price" }]), /"price": 2 matches in 1 file\na\.js\n2:\tprice\(1\)\n3:\tpriceRange\(2\)$/);
  assert.match(await run([{ do: "search", text: "price", whole_word: true, context: 1 }]), /1 match in 1 file\na\.js\n1-\tone\n2:\tprice\(1\)\n3-\tpriceRange\(2\)$/);
  assert.match(await run([{ do: "search", text: "PRICE", ignore_case: true }]), /3 matches in 2 files/);
  assert.match(await run([{ do: "search", regex: "^last$", files: "*.js" }]), /4:\tlast$/);
  assert.match(await run([{ do: "search", text: "nowhere" }]), /0 matches in 0 files$/);
  await assert.rejects(run([{ do: "search", regex: "(" }]), /isn't a valid regex/);
});

test("a pattern that never ends is cut off and says so", async (t) => {
  const { put, run } = setup(t, { searchMs: 700 });
  put("a.txt", `${"a".repeat(60)}!`);
  assert.match(await run([{ do: "search", regex: "(a+)+$" }]), /time ran out/);
});

test("reads files and lines with their numbers; a missing one among several doesn't stop the rest", async (t) => {
  const { put, run } = setup(t);
  put("a.txt", "one\r\ntwo\r\nthree\r\n"); put("old.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  assert.match(await run([{ do: "read", path: "a.txt" }]), /a\.txt, 3 lines\n1\tone\n2\ttwo\n3\tthree$/);
  assert.match(await run([{ do: "read", path: "a.txt", from: 2, lines: 1 }]), /lines 2 to 2 of 3\n2\ttwo$/);
  assert.match(await run([{ do: "read", paths: ["a.txt", "no.txt", "old.txt"] }]), /no\.txt: there is no such file[\s\S]*1\tcaf\u00e9$/);
  await assert.rejects(run([{ do: "read", path: "no.txt" }]), /Step 1 \(read no\.txt\) failed: There is no such file/);
});

test("an edit keeps line endings, the byte order mark and all the rest", async (t) => {
  const { put, get, shop, run } = setup(t);
  put("w.js", "\ufeffa();\r\nb();\r\nc();\r\n"); put("mixed.js", "a\r\nb\nc\r\n"); put("dollar.js", "x = 1;\n"); put("u16.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("h\u00e9\r\n", "utf16le")]));
  const said = await run([{ do: "edit", path: "w.js", old: "a();\nb();", new: "a();\nB();\nBB();" }, { do: "edit", path: "mixed.js", old: "b", new: "B" }, { do: "edit", path: "dollar.js", old: "1", new: "$& $1 $$" }, { do: "edit", path: "u16.txt", old: "h", new: "H" }]);
  assert.match(said, /^Done: 4 files changed\. Change 1 /);
  assert.equal(get("w.js"), "\ufeffa();\r\nB();\r\nBB();\r\nc();\r\n");
  assert.equal(get("mixed.js"), "a\r\nB\nc\r\n");
  assert.equal(get("dollar.js"), "x = $& $1 $$;\n");
  assert.equal(fs.readFileSync(path.join(shop, "u16.txt"), "utf16le"), "\ufeffH\u00e9\r\n");
});

test("old must be there exactly once, unless all is asked for", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "let x = 1;\nlet y = 1;\nfunction total(items) {\n");
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "= 1", new: "= 2" }]), /there 2 times \(lines 1, 2\)[\s\S]*Nothing was changed/);
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "function total(item) {", new: "x" }]), /The nearest is:\n2\tlet y = 1;\n3\tfunction total\(items\) \{/);
  await run([{ do: "edit", path: "a.js", old: "= 1", new: "= 2", all: true }]);
  assert.equal(get("a.js"), "let x = 2;\nlet y = 2;\nfunction total(items) {\n");
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "x", new: "x" }]), /are the same/);
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "", new: "x" }]), /old is empty/);
});

test("one edit in every file that fits: a rename", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "price(1); priceRange(price);\r\n"); put("b/b.js", "price()\n"); put("c.js", "nothing\n"); put("node_modules/n.js", "price()\n"); put("run.bat", "price\n");
  const said = await run([{ do: "edit", files: "**/*", old: "price", new: "cost", whole_word: true }]);
  assert.match(said, /Edited 2 files .*a\.js \(2\), b\/b\.js \(1\)\nLeft as they are:\nrun\.bat: Helios doesn't make \.bat files/);
  assert.equal(get("a.js"), "cost(1); priceRange(cost);\r\n");
  assert.equal(get("node_modules/n.js"), "price()\n");
  await assert.rejects(run([{ do: "edit", files: "*.css", old: "price", new: "cost" }]), /No file that fits \*\.css has that text/);
});

test("what a step says for all its edits holds for each", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "ab a b a\n");
  await run([{ do: "edit", path: "a.js", all: true, whole_word: true, edits: [{ old: "a", new: "1" }, { old: "b", new: "2" }] }]);
  assert.equal(get("a.js"), "ab 1 2 1\n");
});

test("whole words of a text that begins with another sign", () => {
  assert.deepEqual("a.card .cards .card".match(patternOf({ text: ".card", wholeWord: true })), [".card", ".card"]);
});

test("all or nothing: when a later step fails, nothing was written", async (t) => {
  const { put, get, there, run } = setup(t);
  put("a.js", "one\n");
  await assert.rejects(run([{ do: "write", path: "new/x.js", text: "x" }, { do: "edit", path: "a.js", old: "one", new: "two" }, { do: "edit", path: "a.js", old: "gone", new: "x" }]), /Step 3 .*failed[\s\S]*Nothing was changed\.\n\nBefore it:\n1\. New file new\/x\.js/);
  assert.equal(get("a.js"), "one\n"); assert.equal(there("new"), false);
});

test("when a file can't be written, those before it are put back", async (t) => {
  const { put, get, there, data, run } = setup(t);
  put("a.js", "one\n"); const locked = put("b.js", "one\n"); fs.chmodSync(locked, 0o444);
  await assert.rejects(run([{ do: "write", path: "new/x.js", text: "x" }, { do: "edit", files: "*.js", old: "one", new: "two" }]), /write-protected or open in another program\. Nothing was changed/);
  fs.chmodSync(locked, 0o666);
  assert.deepEqual([get("a.js"), get("b.js"), there("new")], ["one\n", "one\n", false]);
  assert.deepEqual(fs.readdirSync(path.join(data, "file-history")), []);
});

test("a file somebody else changed meanwhile is left alone", async (t) => {
  const { put, get, tool, run } = setup(t);
  put("a.js", "one\n");
  const keep = tool._commit.bind(tool);
  tool._commit = (it) => { put("a.js", "theirs\n"); return keep(it); };
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "one", new: "two" }]), /changed by something else in the meantime/);
  assert.equal(get("a.js"), "theirs\n");
});

test("later steps see what earlier ones changed", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "one\n");
  const said = await run([{ do: "edit", path: "a.js", old: "one", new: "two" }, { do: "write", path: "b.js", text: "two\n" }, { do: "search", text: "two" }, { do: "edit", files: "*.js", old: "two", new: "three" }, { do: "read", path: "b.js" }]);
  assert.match(said, /"two": 2 matches in 2 files/); assert.match(said, /1\tthree/);
  assert.deepEqual([get("a.js"), get("b.js")], ["three\n", "three\n"]);
});

test("a file that exists is only replaced when that is said", async (t) => {
  const { put, get, run } = setup(t);
  put("a.txt", "one\r\n");
  await assert.rejects(run([{ do: "write", path: "a.txt", text: "x" }]), /already exists/);
  await run([{ do: "write", path: "a.txt", text: "x\ny\n", overwrite: true }]);
  assert.equal(get("a.txt"), "x\r\ny\r\n");
});

test("undo takes back the newest change, once, and never over a later one", async (t) => {
  const { put, get, there, binned, run } = setup(t);
  put("a.js", "one\n");
  await run([{ do: "edit", path: "a.js", old: "one", new: "two" }, { do: "write", path: "n.js", text: "n" }]);
  await run([{ do: "edit", path: "a.js", old: "two", new: "three" }]);
  await assert.rejects(run([{ do: "undo", change: 1 }]), /changed again after change 1/);
  await run([{ do: "undo" }]); assert.equal(get("a.js"), "two\n");
  await assert.rejects(run([{ do: "undo", change: 2 }]), /taken back already/);
  await run([{ do: "undo" }]);
  assert.deepEqual([get("a.js"), there("n.js"), binned.length], ["one\n", false, 1]);
  await assert.rejects(run([{ do: "undo" }]), /no change in this folder/);
  await assert.rejects(run([{ do: "undo" }, { do: "find" }]), /a call of its own/);
});

test("keys and private data are never read, found, searched or changed", async (t) => {
  const { put, home, data, run } = setup(t);
  put(".env", "SECRET=price"); put("a.js", "price"); fs.writeFileSync(path.join(data, "vormir.db"), "x");
  assert.match(await run([{ do: "search", text: "price" }]), /1 match in 1 file \(1 file or folder with keys or private data left out\)/);
  for (const s of [{ do: "read", path: ".env" }, { do: "write", path: "shop.env", text: "x" }, { do: "read", path: path.join(data, "vormir.db") }]) await assert.rejects(run([s]), /never opens it/);
  await assert.rejects(run([{ do: "write", path: path.join(home, "program", "x.js"), text: "x" }]), /never changes it/);
  await assert.rejects(run([{ do: "write", path: "x.bat", text: "x" }]), /doesn't make \.bat/);
  await assert.rejects(run([{ do: "write", path: "x.zip", text: "x" }]), /archive/);
});

test("Helios's own working folder is open, though it lies in Vormir's data", async (t) => {
  const { data, tool } = setup(t), folder = path.join(data, "helios", "u1_c1");
  await tool.run({ folder, steps: [{ do: "write", path: "a.js", text: "x" }] });
  assert.match(await tool.run({ folder, steps: [{ do: "find" }] }), /\na\.js$/);
  await assert.rejects(tool.run({ folder, steps: [{ do: "write", path: ".env", text: "x" }] }), /never opens it/);
  await assert.rejects(tool.run({ folder, steps: [{ do: "read", path: "..\\..\\vormir.db" }] }), /never opens it/);
});

test("in Plan mode it only looks; stopped, it changes nothing", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "one\n");
  assert.match(await run([{ do: "read", path: "a.js" }], { onlyLook: "Plan mode." }), /1\tone/);
  for (const s of [{ do: "edit", path: "a.js", old: "one", new: "two" }, { do: "write", path: "b", text: "" }, { do: "undo" }]) await assert.rejects(run([s], { onlyLook: "Plan mode." }), /failed: Plan mode/);
  let asked = 0;
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "one", new: "two" }], { stopped: () => (asked += 1) > 1 }), /stopped this/);
  assert.equal(get("a.js"), "one\n");
});

test("a wrong call says what to give", async (t) => {
  const { tool, run, shop } = setup(t);
  await assert.rejects(run([]), /Give steps/); await assert.rejects(run([{ do: "dance" }]), /do is one of find, search/);
  await assert.rejects(tool.run({ steps: [{ do: "read", path: "a.js" }] }), /Give folder/);
  await assert.rejects(tool.run({ folder: path.join(shop, "no"), steps: [{ do: "find" }] }), /There is no folder/);
  assert.match(await tool.run({ folder: shop, steps: JSON.stringify([{ do: "find" }]) }), /0 files/);
  assert.equal(FILES_TOOL.name, "files_run");
});

test("a plan under way counts for its own chat, and for a call that doesn't say its chat", () => {
  let now = 0;
  const p = new Planning({ now: () => now });
  p.tell("q", 5, true);
  assert.deepEqual([5, 6, null].map((c) => !!p.why(c)), [true, false, true]);
  p.tell("q", 5, false); assert.equal(p.why(null), "");
  p.tell("r", 5, true); now = 2 * 3600000; assert.equal(p.why(5), "");
});

// What a reviewer found (2026-12-31).
test("yes and no may come as text, anything else is refused", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "price priceRange\n");
  await run([{ do: "edit", files: "a.js", old: "price", new: "cost", whole_word: "true" }]);
  assert.equal(get("a.js"), "cost priceRange\n");
  await assert.rejects(run([{ do: "edit", path: "a.js", old: "cost", new: "x", all: "maybe" }]), /all is true or false/);
  await assert.rejects(run([{ do: "edit", path: "a.js", edits: [{ old: "cost", new: "x", whole_word: 1 }] }]), /whole_word is true or false/);
  assert.match(await run([{ do: "search", text: "COST", ignore_case: "true" }]), /1 match/);
});

test("Helios's working folders can't be removed as a whole", async (t) => {
  const { data, files } = setup(t), all = path.join(data, "helios");
  await assert.rejects(files.remove(all), /never opens it/);
  await assert.rejects(files.remove(path.join(all, "u1_c1")), /main folders/);
  await assert.rejects(files.move(path.join(all, "u1_c1"), "Documents"), /main folders/);
  assert.ok(fs.existsSync(path.join(all, "u1_c1")));
});

test("very many places in one file are changed in a moment", async (t) => {
  const { put, get, run } = setup(t);
  put("a.txt", "x\n".repeat(300000));
  const begun = Date.now();
  assert.match(await run([{ do: "edit", path: "a.txt", old: "x", new: "y", all: true }]), /300000 places/);
  assert.ok(Date.now() - begun < 3000, `${Date.now() - begun} ms`);
  assert.equal(get("a.txt"), "y\n".repeat(300000));
});

test("undo after a change was brought back takes that one", async (t) => {
  const { put, get, run } = setup(t);
  put("x", "1\n"); put("y", "1\n");
  await run([{ do: "edit", path: "x", old: "1", new: "2" }]); await run([{ do: "edit", path: "y", old: "1", new: "2" }]);
  await run([{ do: "undo" }]); await run([{ do: "undo", change: 3 }]); assert.equal(get("y"), "2\n");
  await run([{ do: "undo" }]);
  assert.deepEqual([get("x"), get("y")], ["2\n", "1\n"]);
});

test("undo in a folder doesn't pass over a newer change that reaches outside it", async (t) => {
  const { put, get, shop, tool, run } = setup(t);
  put("in/a", "1\n"); put("b", "1\n");
  await run([{ do: "edit", path: "in/a", old: "1", new: "2" }]);
  await run([{ do: "edit", path: "in/a", old: "2", new: "3" }, { do: "edit", path: "b", old: "1", new: "2" }]);
  await assert.rejects(tool.run({ folder: path.join(shop, "in"), steps: [{ do: "undo" }] }), /change 2 .*outside.*change: 2/);
  assert.equal(get("in/a"), "3\n");
});

test("only a new file is marked like a download, never one that was there", async (t) => {
  const { put, shop, run } = setup(t), mark = (f) => fs.existsSync(`${path.join(shop, f)}:Zone.Identifier`);
  put("pom.xml", "<a/>\n");
  await run([{ do: "edit", path: "pom.xml", old: "a", new: "b" }, { do: "write", path: "new.csv", text: "=1\n" }]);
  assert.deepEqual([mark("pom.xml"), mark("new.csv")], [false, true]);
});

test("an edit that fits nowhere is said, not dropped", async (t) => {
  const { put, get, run } = setup(t);
  put("a.js", "one\n");
  await assert.rejects(run([{ do: "edit", files: "*.js", edits: [{ old: "one", new: "two" }, { old: "missing", new: "x" }] }]), /edit 2: .*"missing"/);
  assert.equal(get("a.js"), "one\n");
});

test("a new file that could only be written in part is taken away again", async (t) => {
  const { there, run, tool } = setup(t);
  tool._fill = async (file, bytes) => { await file.write(bytes.subarray(0, 2)); throw Object.assign(new Error("There is no room on the disk"), { code: "ENOSPC" }); };
  await assert.rejects(run([{ do: "write", path: "d/a.txt", text: "hello" }]), /no room on the disk\. Nothing was changed/);
  assert.equal(there("d"), false);
});
