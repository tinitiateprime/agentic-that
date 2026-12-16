import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATA_STORE = "json";
process.env.BUSINESSES_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "studio-biz-"));
process.env.STUDIO_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "studio-"));

const { ImageResponse } = await import("next/og.js");
const { businessesTestHooks, createBusiness, setStaffVoices } = await import("./businesses-store.js");
const { renderTestHooks } = await import("./studio-render.js");
const {
  createPost, fetchPageText, makeLogos, renderDesign, saveBrand, savePosts, studioIdeas, studioOverview, studioTestHooks, saveStyle, setLogo,
} = await import("./studio-store.js");
const { readPostText } = await import("../studio/studio-model.js");
const { savedPostsLookup } = await import("./studio-records.js");

renderTestHooks.use(ImageResponse);

const PNG = [0x89, 0x50, 0x4e, 0x47];
const accounts = [
  { id: "acc_ig", platform: "instagram", name: "@firststep", enabled: true },
  { id: "acc_li", platform: "linkedin", name: "FirstStep", enabled: true },
  { id: "acc_ritika_li", platform: "linkedin", name: "Ritika Rao", enabled: true },
];
const personas = [{ id: "p_ritika", name: "Ritika Rao", skill: "# Ritika\nCareer coach for freshers.", accounts: { linkedin: { accountId: "acc_ritika_li" } }, linkedApps: ["linkedin"] }];
const drive = [];
const sheetRows = [];
const prompts = [];

businessesTestHooks.use({ personas: async () => personas, accounts: async () => accounts, calendar: async () => ({ people: [], posts: [] }) });
studioTestHooks.use({
  personas: async () => personas,
  accounts: async () => accounts,
  driveStatus: async () => ({ ready: true, folderUrl: "https://drive.google.com/drive/folders/media" }),
  driveFolder: async () => ({ token: "t", folderId: "folder_posts", folderUrl: "https://drive.google.com/drive/folders/posts" }),
  saveToDrive: async (_workspace, folders, files) => {
    const stored = files.map((file, index) => ({ id: `f_${drive.length}_${index}_abcdefghijklmnopqrst`, name: file.name, version: "1", url: `https://drive.google.com/file/d/f_${drive.length}_${index}/view` }));
    drive.push({ folders, files });
    return { folderUrl: "https://drive.google.com/drive/folders/posts", files: stored };
  },
  addSheetRows: async (_principal, rows) => { sheetRows.push(...rows); },
  ai: async (prompt) => {
    prompts.push(prompt);
    if (/ideas/i.test(prompt) && /JSON/.test(prompt) && !/headline/.test(prompt)) return { ideas: [{ title: "Your first project", why: "Freshers ask this most." }] };
    return {
      content: { eyebrow: "Fresher tip", headline: "One project beats ten certificates", highlight: "One project", subline: "Build something real.", points: ["Pick a problem", "Build it", "Share it"], cta: "Save this", icon: "rocket" },
      captions: { instagram: "Build one real project. #freshers #careers", facebook: "FB", linkedin: "Recruiters read projects.", x: "One project > ten certificates.", youtube: { title: "One project beats ten certificates", description: "Why" }, google: "Google words" },
      alt: "A card saying one project beats ten certificates",
      name: "one project beats ten certificates",
    };
  },
  now: () => Date.parse("2026-12-15T06:00:00Z"),
});

const owner = { workspaceId: "ws_studio", userId: "u_1" };
let businessId;

test("the brand kit starts from the kind of business and saves", async () => {
  const { business } = await createBusiness(owner, { name: "FirstStep", type: "services", accounts: { instagram: { accountId: "acc_ig" }, linkedin: { accountId: "acc_li" } } });
  businessId = business.id;
  await setStaffVoices(owner, businessId, ["p_ritika"]);
  const first = await studioOverview("ws_studio", businessId);
  assert.equal(first.brand.ready, false);
  assert.ok(first.styles.length >= 3);
  const saved = await saveBrand(owner, businessId, { ready: true, colours: { primary: "#24006B", accent: "#3BB660" }, fonts: "modern", handle: "firststep" });
  assert.equal(saved.brand.ready, true);
  assert.equal(saved.brand.colours.primary.toUpperCase(), "#24006B");
});

test("a letters logo is made without the AI, then used", async () => {
  const { options } = await makeLogos("ws_studio", businessId, { lettersOnly: true });
  assert.equal(options.length, 1);
  const result = await setLogo(owner, businessId, { dataUrl: options[0].dataUrl, source: "letters", showsName: false });
  assert.ok(result.brand.logo);
  assert.equal(result.coloursApplied, false, "colours the owner already chose stay");
});

test("a business post: words for every app and four different designs, drawn as 1080 px PNGs", async () => {
  const { post } = await createPost(owner, businessId, { who: "business", kind: "brand", idea: "projects matter more than certificates" });
  assert.equal(post.kind, "brand");
  assert.equal(post.designs.length, 4);
  assert.equal(new Set(post.designs.map((spec) => spec.layout)).size, 4, "four different layouts");
  assert.equal(new Set(post.designs.map((spec) => spec.theme)).size, 4, "in four different colours");
  assert.ok(post.designs.every((spec) => spec.decor && spec.radius && spec.stickerShape), "in the business's own look");
  assert.match(prompts.at(-1), /you are the art director/);
  assert.ok(!post.designs.some((spec) => spec.layout === "steps"), "plain points are a list, not steps");
  assert.ok(post.designs.every((spec) => spec.branding === "full"));
  assert.match(post.captions.linkedin, /Recruiters/);
  for (const spec of post.designs) {
    const png = await renderDesign("ws_studio", businessId, { spec });
    assert.deepEqual([...png.subarray(0, 4)], PNG);
    assert.equal(png.readUInt32BE(16), 1080);
  }
});

test("saving puts the picture and its .txt in the posts folder and the sheet can find them", async () => {
  const { post } = await createPost(owner, businessId, { who: "business", kind: "brand", idea: "projects" });
  const result = await savePosts(owner, businessId, { items: post.designs.slice(0, 2).map((spec) => ({ spec, captions: post.captions, alt: post.alt, name: post.name, who: "business" })), plan: true });
  assert.equal(result.saved.length, 2);
  assert.match(result.saved[0].name, /^2026-12-15 FirstStep - one project beats ten certificates\.png$/);
  assert.notEqual(result.saved[0].name, result.saved[1].name, "names never collide");
  const last = drive.at(-1);
  assert.deepEqual(last.folders, ["FirstStep posts"]);
  const txt = last.files.find((file) => file.name.endsWith(".txt"));
  assert.equal(readPostText(txt.bytes.toString("utf8")).captions.linkedin, "Recruiters read projects.");
  const lookup = await savedPostsLookup("ws_studio");
  assert.ok(lookup.byName.get(result.saved[0].name.toLowerCase()));
  // Planned: Instagram and LinkedIn rows for each post, Ready unticked.
  assert.equal(result.planned.rows, 4);
  assert.equal(sheetRows[0][0], "Date");
  assert.ok(sheetRows.slice(1).every((row) => row[9] === false));
});

test("a personal post carries no brand; its text never names the business", async () => {
  const { post } = await createPost(owner, businessId, { who: "p_ritika", kind: "personal", idea: "my first month" });
  assert.ok(post.designs.every((spec) => spec.branding === "none"));
  assert.match(prompts.at(-1), /Do NOT mention, tag or promote the business/);
  assert.equal(post.captions.google, "");
});

test("a person's style can be saved and used by the business's other people", async () => {
  const overview = await saveStyle(owner, businessId, { name: "Ritika's Notes", layout: "notes", theme: "dark", series: "Ritika's Notes", kinds: ["niche"], owner: "p_ritika" });
  assert.ok(overview.styles.some((style) => style.name === "Ritika's Notes" && style.owner === "p_ritika"));
});

test("ideas come back, or plain ones when the AI is busy", async () => {
  const { ideas } = await studioIdeas("ws_studio", businessId, { who: "business", kind: "brand" });
  assert.ok(ideas.length >= 1);
});

test("web references never reach private addresses", async () => {
  await assert.rejects(fetchPageText("http://127.0.0.1/admin"));
  await assert.rejects(fetchPageText("http://169.254.169.254/latest/meta-data"));
  await assert.rejects(fetchPageText("http://localhost:3000/"));
});

test("no photo but the post names dishes: an AI picture is offered, then made, and the designs use it", async () => {
  const { makePostPicture } = await import("./studio-store.js");
  const sharp = (await import("sharp")).default;
  const asked = [];
  studioTestHooks.use({
    ai: async () => ({
      eyebrow: "Fresh every morning", headline: "Idly, dosa and vada are ready", highlight: "ready", subline: "Hot breakfast and fresh juice.",
      captions: { instagram: "Breakfast is ready #idly #dosa", facebook: "Breakfast is ready" },
      picture: "Soft idlis, a crisp dosa and medu vada with chutneys, and a glass of fresh fruit juice, on a banana leaf",
    }),
    makeImage: async ({ prompt }) => {
      asked.push(prompt);
      return { mimeType: "image/png", bytes: await sharp({ create: { width: 64, height: 64, channels: 3, background: "#d08a2a" } }).png().toBuffer() };
    },
  });
  const { post } = await createPost(owner, businessId, { who: "business", kind: "brand", idea: "Idly, dosa, vada, fruite jucie are ready" });
  assert.match(post.picture, /idlis/);
  assert.ok(post.photoChoices.some((choice) => choice.layout === "photo"));
  assert.ok(post.photoPlan.length === 4 && post.photoPlan.filter((choice) => ["hero", "plate", "photo", "split", "menu", "banner", "magazine", "frame"].includes(choice.layout)).length >= 3, "the picture leads the designs");
  const { photo, photos } = await makePostPicture("ws_studio", businessId, { picture: post.picture, kind: "brand" });
  assert.match(photo, /^data:image\/jpeg;base64,/);
  assert.equal(photos.length, 4, "four pictures to choose from");
  assert.equal(new Set(asked.slice(0, 4)).size, 4, "each from another angle");
  assert.match(asked[0], /No people's faces. No text/);
  const png = await renderDesign("ws_studio", businessId, { spec: { ...post.designs[0], layout: "photo", photo: true }, photo });
  assert.equal(png.readUInt32BE(16), 1080);
  // Turned off, or with the owner's own photo: no AI picture.
  const off = await createPost(owner, businessId, { who: "business", kind: "brand", idea: "Idly is ready", aiPicture: false });
  assert.equal(off.post.picture, "");
});

test("the AI's picks are drawn, and every new layout draws with a photo, a sticker and the logo anywhere", async () => {
  const sharp = (await import("sharp")).default;
  studioTestHooks.use({
    ai: async () => ({
      eyebrow: "Morning special", headline: "Hot idly and vada are ready", highlight: "are ready", subline: "Fresh chutney and sambar.", sticker: "Ready now", cta: "Order now",
      points: [{ label: "Soft", text: "Idly" }, { label: "Crispy", text: "Vada" }, { label: "Fresh", text: "Fruit juice" }],
      captions: { instagram: "Ready! #idly", facebook: "Ready!" },
      designs: [{ layout: "announce", colours: "accent", logo: "stamp" }, { layout: "bigtype", colours: "dark", logo: "badge" }],
    }),
  });
  const { post } = await createPost(owner, businessId, { who: "business", kind: "brand", idea: "idly and vada ready", aiPicture: false });
  assert.equal(post.designs[0].layout, "announce");
  assert.equal(post.designs[0].theme, "accent");
  assert.equal(post.designs[0].logoAt, "stamp");
  assert.equal(post.designs[1].logoAt, "badge");
  assert.equal(post.designs[0].content.sticker, "Ready now");
  const photoBytes = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#c98a3a" } }).jpeg().toBuffer();
  const photo = `data:image/jpeg;base64,${photoBytes.toString("base64")}`;
  const looks = [["hero", "top"], ["hero", "badge"], ["plate", "bar"], ["split", "badge"], ["menu", "top"], ["magazine", "masthead"], ["banner", "badge"], ["poster", "badge"], ["bigtype", "top"]];
  for (const [layout, logoAt] of looks) {
    const png = await renderDesign("ws_studio", businessId, { spec: { ...post.designs[0], layout, logoAt, photo: true, theme: "light" }, photo });
    assert.equal(png.readUInt32BE(16), 1080, layout);
  }
  // Every arrangement of the photo layouts draws, for the business and for a person, with the name on or off.
  const arranged = ["photo", "banner", "magazine", "hero", "split", "frame", "menu", "plate"];
  for (const layout of arranged) {
    for (const variant of [0, 1, 2, 3]) {
      const kind = variant === 2 && layout !== "magazine" && layout !== "plate" ? "niche" : "brand";
      const brand = { ...post.designs[0].brand, showName: variant !== 3 };
      const png = await renderDesign("ws_studio", businessId, { spec: { ...post.designs[0], kind, brand, layout, variant, logoAt: variant === 1 ? "badge" : post.designs[0].logoAt, photo: true }, photo });
      assert.equal(png.readUInt32BE(16), 1080, `${layout} ${variant}`);
    }
  }
  // The arrangement reaches the drawing: the same words, colours and logo place draw differently.
  const same = { ...post.designs[0], layout: "banner", theme: "brand", logoAt: "pill", photo: true };
  const drawn = await Promise.all([0, 1, 2, 3].map((variant) => renderDesign("ws_studio", businessId, { spec: { ...same, variant }, photo })));
  assert.equal(new Set(drawn.map((png) => png.toString("base64"))).size, 4, "four different pictures");
});

test("AI painted posters carry the real logo, have their words read back, and save as they are", async () => {
  const { paintPost } = await import("./studio-store.js");
  const sharp = (await import("sharp")).default;
  const asked = [];
  studioTestHooks.use({
    makeImage: async ({ prompt }) => {
      asked.push(prompt);
      return { mimeType: "image/png", bytes: await sharp({ create: { width: 512, height: 512, channels: 3, background: "#0c3b20" } }).png().toBuffer() };
    },
    askWithMedia: async () => ({ words: "Hot idly are raedy Order now FirstStep" }),
  });
  const content = { headline: "Hot idly are ready", cta: "Order now" };
  const { posters } = await paintPost(owner, businessId, { content, kind: "brand" });
  assert.equal(posters.length, 2);
  assert.match(asked[0], /spelled exactly like this/);
  assert.match(asked[0], /"Hot idly are ready"/);
  assert.match(asked[0], /top-left corner/);
  assert.deepEqual(posters[0].check, { ok: false, missing: ["ready"], extra: ["raedy"] }, "the business's own name on the logo doesn't count");
  const result = await savePosts(owner, businessId, { items: [{ spec: { kind: "brand", content }, painted: posters[0].image, captions: { instagram: "Ready" }, name: "idly ready", who: "business" }] });
  assert.match(result.saved[0].name, /idly ready\.png$/);
  const saved = drive.at(-1).files.find((file) => file.name.endsWith(".png"));
  assert.equal(saved.bytes.readUInt32BE(16), 1080);
  await assert.rejects(paintPost(owner, businessId, { content: { headline: "" } }), /headline/);
});

test("the name beside the logo can be turned off, and it's remembered", async () => {
  const overview = await saveBrand(owner, businessId, { showName: false });
  assert.equal(overview.brand.showName, false);
  assert.equal(overview.drawing.showName, false);
  assert.equal(typeof overview.version, "number", "the page can tell when Create was updated");
  const { post } = await createPost(owner, businessId, { who: "business", kind: "brand", idea: "projects", aiPicture: false });
  assert.ok(post.designs.every((spec) => spec.brand.showName === false));
  for (const spec of post.designs.slice(0, 2)) assert.equal((await renderDesign("ws_studio", businessId, { spec })).readUInt32BE(16), 1080);
  assert.equal((await saveBrand(owner, businessId, { showName: true })).brand.showName, true);
});
