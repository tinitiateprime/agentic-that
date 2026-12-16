import assert from "node:assert/strict";
import test from "node:test";
import {
  brandingFor, cleanBrand, coloursFromPalette, contrast, paletteFromPixels, stylesFor, styleForPerson, cleanStyle, textOn,
} from "./brand-model.js";
import {
  captionForApp, cleanCaptions, cleanContent, designChoices, describeReference, fileBase, fileWords, firstDesigns, nextDesign,
  parseReference, parseSeconds, parseTimeRange, postText, readPostText, fitCaption,
} from "./studio-model.js";
import { applyCells, fillCells, savedFor } from "./sheet-fill.js";

test("branding: business full, work posts carry the person, personal posts none", () => {
  assert.equal(brandingFor("brand"), "full");
  assert.equal(brandingFor("niche"), "person");
  assert.equal(brandingFor("personal"), "none");
});

test("references: YouTube link with a time, a range, the whole video, social, web, invalid", () => {
  const at = parseReference({ link: "https://youtu.be/dQw4w9WgXcQ?t=135" });
  assert.equal(at.type, "youtube");
  assert.equal(at.videoId, "dQw4w9WgXcQ");
  assert.deepEqual(at.window, { start: 125, end: 185, at: 135 });

  const range = parseReference({ link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", time: "2:15 to 3:00" });
  assert.equal(range.window.start, 135);
  assert.equal(range.window.end, 180);
  assert.match(describeReference(range), /2:15 to 3:00/);

  const long = parseReference({ link: "https://www.youtube.com/shorts/dQw4w9WgXcQ", time: "1:00-20:00" });
  assert.ok(long.window.end - long.window.start <= 300, "a range is capped at five minutes");

  const whole = parseReference({ link: "youtube.com/watch?v=dQw4w9WgXcQ" });
  assert.equal(whole.window.whole, true);

  const insta = parseReference({ link: "https://www.instagram.com/p/abc/" });
  assert.equal(insta.type, "social");
  assert.ok(insta.problem, "asks for a screenshot");
  assert.equal(parseReference({ link: "https://www.instagram.com/p/abc/", hasImage: true }).problem, "");

  assert.equal(parseReference({ link: "https://example.com/blog/post" }).type, "web");
  assert.equal(parseReference({ link: "javascript:alert(1)" }).type, "invalid");
  assert.equal(parseReference({}), null);
  assert.equal(parseReference({ note: "warm colours" }).type, "none");
});

test("times read the ways people type them", () => {
  assert.equal(parseSeconds("2:15"), 135);
  assert.equal(parseSeconds("1:02:03"), 3723);
  assert.equal(parseSeconds("90s"), 90);
  assert.equal(parseSeconds("1m30s"), 90);
  assert.deepEqual(parseTimeRange("0:30 - 1:10"), { start: 30, end: 70 });
});

test("file names: no commas (the sheet splits Media on them) and no characters Drive or Windows dislike", () => {
  assert.equal(fileWords('Tips, tricks: "best" #1/2'), "Tips tricks best 1 2");
  assert.equal(fileBase({ date: "2026-12-16", by: "Ritika Rao", name: "1 project, not 10 certificates" }), "2026-12-16 Ritika Rao - 1 project not 10 certificates");
});

test("the .txt beside the picture reads back after someone edits it", () => {
  const captions = cleanCaptions({
    instagram: "Insta words #one #two", facebook: "FB words", linkedin: "LinkedIn words", x: "Short",
    youtube: { title: "A title", description: "Desc" }, google: "Google words",
  }, "brand");
  const text = postText({ captions, alt: "A purple card", title: "Headline", by: "FirstStep", kind: "brand", media: "x.png" });
  assert.match(text, /===== INSTAGRAM =====\nInsta words/);
  const edited = text.replace("FB words", "New FB words\nwith two lines").replace(/\n/g, "\r\n");
  const back = readPostText(edited);
  assert.equal(back.captions.facebook, "New FB words\nwith two lines");
  assert.equal(back.captions.youtube.title, "A title");
  assert.equal(back.alt, "A purple card");
  assert.equal(readPostText("no headings here"), null);
});

test("captions keep to each app's limits and personal posts get no Google text", () => {
  assert.ok(fitCaption("x", "word ".repeat(200)).length <= 275);
  const personal = cleanCaptions({ instagram: "hi", google: "should go" }, "personal");
  assert.equal(personal.google, "");
  assert.equal(captionForApp(personal, "youtube"), "");
  assert.equal(captionForApp({ instagram: "i", facebook: "f" }, "threads"), "f");
});

test("designs: three different layouts first, then 'another' never repeats one on screen", () => {
  const content = cleanContent({ headline: "One project beats ten certificates", points: ["Pick a problem", "Build it", "Share it"], quote: "Show, don't tell" });
  const choices = designChoices({ content, kind: "niche", style: { layout: "notes", theme: "dark" } });
  const first = firstDesigns(choices);
  assert.equal(first.length, 3);
  assert.equal(new Set(first.map((item) => item.layout)).size, 3);
  assert.equal(first[0].layout, "notes");
  const next = nextDesign(choices, first);
  assert.ok(!first.some((item) => item.layout === next.layout && item.theme === next.theme));
  assert.ok(designChoices({ content, kind: "personal", style: null }).every((item) => ["personal"].includes(item.layout)));
});

test("words: the coloured words must be in the headline", () => {
  assert.equal(cleanContent({ headline: "Build one project", highlight: "one project" }).highlight, "one project");
  assert.equal(cleanContent({ headline: "Build one project", highlight: "something else" }).highlight, "");
});

test("colours from a logo: a colourful primary, a different accent, readable text", () => {
  const pixels = [];
  for (let i = 0; i < 400; i += 1) pixels.push(36, 0, 107, 255);
  for (let i = 0; i < 150; i += 1) pixels.push(59, 182, 96, 255);
  for (let i = 0; i < 600; i += 1) pixels.push(255, 255, 255, 255);
  for (let i = 0; i < 300; i += 1) pixels.push(200, 30, 30, 0); // see-through: ignored
  const colours = coloursFromPalette(paletteFromPixels(pixels));
  assert.equal(colours.primary.toUpperCase(), "#24006B");
  assert.equal(colours.accent.toUpperCase(), "#3BB660");
  assert.ok(contrast(textOn(colours.primary), colours.primary) >= 4.5);
});

test("brand kit input is cleaned", () => {
  const brand = cleanBrand({ ready: true, colours: { primary: "red", accent: "#abc" }, handle: "@First Step!", fonts: "nope" }, {});
  assert.equal(brand.ready, true);
  assert.match(brand.colours.accent, /^#[0-9A-F]{6}$/i);
  assert.match(brand.colours.primary, /^#[0-9A-F]{6}$/i);
  assert.ok(!brand.handle.includes("@") && !brand.handle.includes(" "));
});

test("one person's style can be used by another, with their own name", () => {
  const style = cleanStyle({ name: "Ritika's Notes", layout: "notes", theme: "dark", series: "Ritika's Notes", kinds: ["niche"] }, { id: "s1", owner: "p1" });
  const people = [{ id: "p1", name: "Ritika" }, { id: "p2", name: "Arjun" }];
  const list = stylesFor("niche", [style], { people, who: "p2" });
  const found = list.find((item) => item.id === "s1");
  assert.equal(found.ownerName, "Ritika");
  assert.equal(found.mine, false);
  const used = styleForPerson(style, { who: "p2", ownerName: "Ritika", name: "Arjun" });
  assert.equal(used.series, "Arjun's Notes");
  assert.equal(used.accentShift, 28);
  assert.equal(styleForPerson(style, { who: "p1" }), style);
  assert.ok(!stylesFor("personal", [style], { people }).some((item) => item.id === "s1"));
});

test("sheet: a row with a saved picture and no text gets the text for its app; typed words stay", () => {
  const record = { kind: "niche", video: false, captions: cleanCaptions({ instagram: "IG text", linkedin: "LI text", youtube: { title: "YT title", description: "YT desc" } }, "niche") };
  const lookup = { byName: new Map([["2026-12-16 ritika - notes.png", record]]), byId: new Map([["1AbCdEfGhIjKlMnOpQrStUvWx", record]]) };
  assert.equal(savedFor("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view", lookup), record);
  const columns = { text: 5, title: 7, kind: 8 };
  const rows = [
    { number: 2, mediaName: "2026-12-16 Ritika - notes.png", app: "linkedin", text: "", title: "", kind: "" },
    { number: 3, mediaName: "2026-12-16 Ritika - notes.png", app: "youtube", text: "", title: "", kind: "Niche" },
    { number: 4, mediaName: "2026-12-16 Ritika - notes.png", app: "instagram", text: "Typed by hand", title: "", kind: "" },
    { number: 5, mediaName: "other.png", app: "instagram", text: "", title: "", kind: "" },
  ];
  const cells = fillCells(rows, columns, lookup);
  assert.deepEqual(cells, [
    { row: 2, column: 5, value: "LI text" },
    { row: 2, column: 8, value: "Niche" },
    { row: 3, column: 5, value: "YT desc" },
    { row: 3, column: 7, value: "YT title" },
  ]);
  const values = applyCells([["h"], ["a"], ["b"]], cells);
  assert.equal(values[1][5], "LI text");
  assert.equal(values[2][7], "YT title");
});

test("a dark green and gold logo is a green brand (the green isn't taken for the text colour)", () => {
  const pixels = [];
  for (let i = 0; i < 500; i += 1) pixels.push(16, 61, 38, 255); // deep green
  for (let i = 0; i < 160; i += 1) pixels.push(196, 140, 30, 255); // gold
  for (let i = 0; i < 80; i += 1) pixels.push(10, 10, 10, 255); // black
  for (let i = 0; i < 600; i += 1) pixels.push(255, 255, 255, 255);
  const colours = coloursFromPalette(paletteFromPixels(pixels));
  assert.equal(colours.primary.toUpperCase(), "#103D26");
  assert.equal(colours.accent.toUpperCase(), "#C48C1E");
  assert.notEqual(colours.ink, colours.primary);
});

test("the owner's idea leads, and the AI may describe a photo of what it names", async () => {
  const { contentPrompt, readContent } = await import("./studio-model.js");
  const prompt = contentPrompt({ business: { name: "Bella Cucina", profile: { city: "Austin" } }, skill: "# Bella Cucina\nItalian.", kind: "brand", idea: "Idly, dosa, vada, fruite jucie are ready" });
  assert.match(prompt, /IS the topic/);
  assert.match(prompt, /Idly, dosa, vada/);
  assert.match(prompt, /"picture"/);
  assert.doesNotMatch(contentPrompt({ business: { name: "B", profile: {} }, skill: "", kind: "brand", idea: "x", hasPhoto: true }), /"picture": if/);
  const words = readContent({ headline: "Hot idly and dosa now", captions: { instagram: "Ready!" }, picture: "Idli, dosa and vada on a banana leaf" });
  assert.equal(words.picture, "Idli, dosa and vada on a banana leaf");
});

test("art direction: the AI's picks lead, every design differs, and unfit picks are left out", async () => {
  const { directDesigns, readArt, contentPrompt } = await import("./studio-model.js");
  const { houseStyle } = await import("./brand-model.js");
  const content = cleanContent({ headline: "Hot idly and vada are ready", sticker: "Ready now", points: [{ label: "Soft", text: "Idly" }, { label: "Crispy", text: "Vada" }] });
  const house = houseStyle({ type: "restaurant", id: "biz_1" });
  const art = readArt([
    { layout: "announce", colours: "brand", logo: "stamp", decor: "dots" },
    { layout: "hero", colours: "light", logo: "top" },
    { layout: "made-up", colours: "purple" },
    { layout: "bigtype", colours: "brand", logo: "nowhere" },
  ]);
  assert.deepEqual(art.map((item) => item.layout), ["announce", "hero", "bigtype"], "unknown layouts are dropped");
  assert.equal(art[2].logoAt, "", "unknown logo spots are dropped");
  // Without a photo the photo layout can't be used; the others fill in.
  const plain = directDesigns({ content, kind: "brand", art, house });
  assert.equal(plain.length, 4);
  assert.deepEqual(plain.slice(0, 2).map((item) => item.layout), ["announce", "bigtype"]);
  assert.ok(!plain.some((item) => item.layout === "hero"));
  assert.equal(new Set(plain.map((item) => item.layout)).size, 4, "four different layouts");
  assert.equal(new Set(plain.map((item) => item.theme)).size, 4, "and four different colours");
  assert.equal(plain[0].logoAt, "stamp");
  assert.equal(plain[0].decor, "dots");
  // With a photo, the photo layouts come in.
  const withPhoto = directDesigns({ content, kind: "brand", art, house, hasPhoto: true });
  assert.ok(withPhoto.some((item) => item.layout === "hero"));
  // The prompt tells the AI about every layout and this business's own touches.
  const prompt = contentPrompt({ business: { name: "NK", profile: {} }, skill: "", kind: "brand", idea: "x", layouts: ["poster", "hero", "menu"], house });
  assert.match(prompt, /art director/);
  assert.match(prompt, /- menu: a list of items/);
  assert.match(prompt, /"sticker"/);
});

test("every business gets its own look, and layouts fit only the words they suit", async () => {
  const { houseStyle } = await import("./brand-model.js");
  const { galleryFor, layoutFits, variationsOf } = await import("./studio-model.js");
  const one = houseStyle({ type: "restaurant", id: "biz_a" });
  assert.deepEqual(houseStyle({ type: "restaurant", id: "biz_a" }), one, "the same business always looks the same");
  assert.ok(["icons", "dots", "blob", "arch"].includes(one.decors[0]));
  const looks = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => JSON.stringify(houseStyle({ type: "restaurant", id }))));
  assert.ok(looks.size >= 3, "restaurants don't all look alike");
  assert.notDeepEqual(houseStyle({ type: "gym", id: "x" }).decors, houseStyle({ type: "salon", id: "x" }).decors);
  const dishes = cleanContent({ headline: "Breakfast is ready", points: [{ label: "Soft", text: "Idly" }, { label: "Crispy", text: "Dosa" }] });
  assert.equal(layoutFits("menu", { content: dishes, kind: "brand", hasPhoto: true }), true);
  assert.equal(layoutFits("menu", { content: dishes, kind: "brand", hasPhoto: false }), false, "photo layouts need a photo");
  assert.equal(layoutFits("steps", { content: dishes, kind: "brand" }), false, "a list of dishes is never steps");
  assert.equal(layoutFits("steps", { content: cleanContent({ headline: "x", points: [{ label: "Week 1", text: "a" }, { label: "Week 2", text: "b" }] }), kind: "brand" }), true);
  const gallery = galleryFor({ content: dishes, kind: "brand", hasPhoto: false });
  assert.equal(gallery.find((item) => item.layout === "hero").why, "Needs a photo");
  assert.equal(gallery.find((item) => item.layout === "compare").why, "Needs two sides");
  assert.ok(gallery.find((item) => item.layout === "poster").fits);
  const variations = variationsOf({ layout: "poster", kind: "brand", house: one });
  assert.equal(variations.length, 4);
  assert.equal(new Set(variations.map((item) => item.theme)).size, 4);
  assert.ok(new Set(variations.map((item) => item.logoAt)).size >= 2, "the logo moves");
  assert.deepEqual(variations.map((item) => item.variant), [0, 1, 2, 3], "four arrangements, not only four colours");
  const twelve = variationsOf({ layout: "banner", kind: "brand", house: one, count: 12 });
  assert.equal(new Set(twelve.map((item) => `${item.variant}/${item.theme}`)).size, 12, "\"Another\" keeps finding new looks");
  assert.equal(variationsOf({ layout: "personal", kind: "personal" }).length, 2);
});
