"use client";

// The Create tab: a branded post in three steps.
//   1 Who it's for: the business, or one of its people (about their work:
//     branded; about their life: no brand), and the style.
//   2 How to start: their photo or video, their idea, or ideas we suggest;
//     plus an optional reference (a YouTube link at a time, a web page, a
//     screenshot, a note).
//   3 Pick: the AI art director's four designs of the same words, every other
//     layout in several looks, or posters the AI paints (spelling checked, the
//     real logo added); the text for every app. Tick the ones they like and save
//     them to Google Drive (the picture and a .txt with the same name),
//     optionally adding them to the posting sheet.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, BookOpen, Briefcase, Building2, CalendarPlus, ChartNoAxesColumnIncreasing, Check, ChevronDown, CircleDot, Clapperboard,
  Columns2, Copy, ExternalLink, FileText, FolderOpen, Frame, Hash, Heart, Image as ImageIcon, ImagePlus, Lightbulb, Link2, ListChecks, Loader2,
  Megaphone, NotebookPen, Paintbrush, Palette, PanelLeft, PanelTop, PenLine, Plus, Quote, RectangleHorizontal, RefreshCw, ScrollText,
  Shuffle, Sparkles, Trash2, Type, Upload, Wand2, X,
} from "lucide-react";
import { FaFacebook, FaGoogle, FaGoogleDrive, FaInstagram, FaLinkedin, FaXTwitter, FaYoutube } from "react-icons/fa6";
import BrandKit, { logoUrl } from "./BrandKit";
import { coloursFromPalette, designName, KIND_LABELS, LAYOUTS, stylesFor, THEME_LABELS } from "./brand-model";
import { CAPTION_LIMITS, describeReference, formatSeconds, galleryFor, nextDesign, parseReference, restyle, STUDIO_VERSION, variationsOf } from "./studio-model";
import { fileKind, photoDataUrl, renderDesignUrl, studioApi, uploadVideoToDrive, videoFrames } from "./studio-client";
import personaStyles from "../personas/personas.module.css";
import styles from "./studio.module.css";

const cx = (...names) => names.filter(Boolean).join(" ");
const APPS = [
  ["instagram", "Instagram", FaInstagram],
  ["facebook", "Facebook", FaFacebook],
  ["linkedin", "LinkedIn", FaLinkedin],
  ["x", "X", FaXTwitter],
  ["youtube", "YouTube", FaYoutube],
  ["google", "Google", FaGoogle],
];
const initials = (name) => (String(name).match(/\p{L}+/gu) || ["?"]).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
const firstName = (name) => String(name || "").split(/\s+/)[0];
const SAVE_BATCH = 3;
const STAGES = ["Reading what you gave us…", "Writing the words…", "Writing the text for each app…", "Choosing four designs for your post…"];
const LAYOUT_ICONS = {
  poster: Type, announce: Megaphone, bigtype: Type, hero: PanelTop, plate: CircleDot, split: PanelLeft, menu: ScrollText, photo: ImageIcon,
  magazine: BookOpen, banner: RectangleHorizontal, frame: Frame, steps: ChartNoAxesColumnIncreasing, list: ListChecks, compare: Columns2,
  stat: Hash, quote: Quote, notes: NotebookPen, personal: PenLine, personalPhoto: ImageIcon,
};

export default function StudioCreate({ business }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState("");
  const [editingKit, setEditingKit] = useState(false);

  const load = useCallback(async () => {
    try {
      setOverview(await studioApi(business.id));
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }, [business.id]);
  useEffect(() => { void load(); }, [load]);

  if (!overview) {
    return error
      ? <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{error}</p>
      : <div className={styles.panel}><div className={personaStyles.empty}><Loader2 className={personaStyles.spin} size={22} />Opening Create…</div></div>;
  }

  if (!overview.brand.ready || editingKit) {
    return (
      <div className={styles.page}>
        <BrandKit
          business={business}
          overview={overview}
          onSaved={(next) => { setOverview(next); setEditingKit(false); }}
          onClose={overview.brand.ready ? () => setEditingKit(false) : null}
        />
      </div>
    );
  }

  return (
    <>
      {overview.version && overview.version !== STUDIO_VERSION && (
        <p className={cx(personaStyles.notice, personaStyles.warn)} role="status" style={{ alignItems: "center" }}>
          <RefreshCw size={16} /><span className={styles.grow}>Create was updated. Refresh the page to get the new version.</span>
          <button type="button" className={personaStyles.secondary} onClick={() => window.location.reload()}><RefreshCw size={15} />Refresh</button>
        </p>
      )}
      <Maker business={business} overview={overview} onOverview={setOverview} onEditKit={() => setEditingKit(true)} />
    </>
  );
}

// ---------------------------------------------------------------------------

const hexDistance = (a, b) => {
  const parts = (hex) => [1, 3, 5].map((at) => parseInt(String(hex).slice(at, at + 2), 16) || 0);
  const [x, y] = [parts(a), parts(b)];
  return Math.sqrt(x.reduce((total, part, index) => total + (part - y[index]) ** 2, 0));
};

function BrandStrip({ business, overview, onEdit, onOverview }) {
  const { brand } = overview;
  const [busy, setBusy] = useState(false);
  const fromLogo = brand.logo?.palette?.length ? coloursFromPalette(brand.logo.palette, brand.colours) : null;
  const differs = fromLogo && (hexDistance(fromLogo.primary, brand.colours.primary) > 60 || hexDistance(fromLogo.accent, brand.colours.accent) > 60);
  const useLogoColours = async () => {
    setBusy(true);
    try { onOverview(await studioApi(business.id, "/brand", { method: "POST", body: { colours: fromLogo } })); } finally { setBusy(false); }
  };
  return (
    <>
    {differs && (
      <div className={cx(personaStyles.notice, personaStyles.warn)} style={{ alignItems: "center", margin: 0 }}>
        <Palette size={16} />
        <span className={styles.grow}>Your posts don&apos;t use your logo&apos;s colours.</span>
        <span className={styles.swatches}>{["primary", "accent"].map((key) => <span key={key} className={styles.swatch} style={{ background: fromLogo[key] }} title={fromLogo[key]} />)}</span>
        <button type="button" className={personaStyles.secondary} disabled={busy} onClick={() => void useLogoColours()}>{busy ? <Loader2 className={personaStyles.spin} size={15} /> : <Check size={15} />}Use my logo&apos;s colours</button>
      </div>
    )}
    <div className={styles.strip}>
      <span className={styles.stripLogo}>
        {brand.logo ? <img src={logoUrl(business.id, brand.logo.version)} alt="" /> : <b style={{ color: brand.colours.primary }}>{initials(business.name)}</b>}
      </span>
      <div className={cx(styles.stripText, styles.grow)}>
        <strong>{business.name}&apos;s brand kit</strong>
        <small>{brand.handle ? `@${brand.handle} · ` : ""}{overview.fonts.find((pair) => pair.id === brand.fonts)?.label || "Modern"} fonts · on every post</small>
      </div>
      <span className={styles.swatches}>{["primary", "accent", "ink", "paper"].map((key) => <span key={key} className={styles.swatch} style={{ background: brand.colours[key] }} title={brand.colours[key]} />)}</span>
      <button type="button" className={personaStyles.secondary} onClick={onEdit}><Palette size={15} />Edit brand kit</button>
    </div>
    </>
  );
}

function Maker({ business, overview, onOverview, onEditKit }) {
  const people = overview.people;
  const [who, setWho] = useState("business");
  const [kind, setKind] = useState("brand");
  const [styleId, setStyleId] = useState("");
  const [styleMaker, setStyleMaker] = useState(false);
  const [start, setStart] = useState("idea");
  const [idea, setIdea] = useState("");
  const [media, setMedia] = useState(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [ideas, setIdeas] = useState(null);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [skipped, setSkipped] = useState([]);
  const [reference, setReference] = useState({ open: false, link: "", from: "", to: "", note: "", use: "both", image: "", imageName: "" });
  const [making, setMaking] = useState(false);
  const [stage, setStage] = useState(0);
  const [post, setPost] = useState(null);
  const [postMedia, setPostMedia] = useState(null);
  // The AI's pictures of what the post names (up to four); the designs follow the one chosen.
  const [pictures, setPictures] = useState([]);
  const [showName, setShowNameState] = useState(overview.brand.showName !== false);
  const [aiPicture, setAiPicture] = useState(true);
  const [usedIdea, setUsedIdea] = useState("");
  const [picturing, setPicturing] = useState(false);
  const [content, setContent] = useState(null);
  const [captions, setCaptions] = useState(null);
  const [designs, setDesigns] = useState([]);
  const [view, setView] = useState("ai");
  const [painting, setPainting] = useState(false);
  const [picked, setPicked] = useState([]);
  const [app, setApp] = useState("instagram");
  const [notes, setNotes] = useState([]);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState("");
  const [saved, setSaved] = useState(null);
  const [overDrop, setOverDrop] = useState(false);
  const fileBox = useRef(null);
  const shotBox = useRef(null);
  const results = useRef(null);

  const person = people.find((item) => item.id === who) || null;
  const styleList = useMemo(() => stylesFor(kind, overview.styles.filter((style) => !style.builtIn), { people, who }), [kind, overview.styles, people, who]);
  const style = styleList.find((item) => item.id === styleId) || styleList[0];
  useEffect(() => { if (!styleList.some((item) => item.id === styleId)) setStyleId(styleList[0]?.id || ""); }, [styleList, styleId]);

  const chooseWho = (id) => {
    setWho(id);
    setKind(id === "business" ? "brand" : kind === "brand" ? "niche" : kind);
    setIdeas(null);
  };

  // ---- Media
  const pickFile = async (file) => {
    if (!file) return;
    const type = fileKind(file);
    if (!type) { setProblem("Use a photo (JPG, PNG, WebP) or a video (MP4, MOV, WebM)."); return; }
    setMediaBusy(true);
    setProblem("");
    try {
      if (type === "photo") {
        const photo = await photoDataUrl(file);
        setMedia({ kind: "photo", file, photo, preview: photo, name: file.name });
      } else {
        if (file.size > 2 * 1024 ** 3) throw new Error("That video is over 2 GB.");
        const { frames, cover, duration } = await videoFrames(file);
        setMedia({ kind: "video", file, frames, cover, preview: cover, name: file.name, duration });
      }
      setStart("media");
    } catch (reason) {
      setProblem(reason.message);
    } finally {
      setMediaBusy(false);
    }
  };

  // ---- Ideas
  const loadIdeas = async (skip = skipped) => {
    setIdeasBusy(true);
    try {
      const result = await studioApi(business.id, "/ideas", { method: "POST", body: { who, kind, skip } });
      setIdeas(result.ideas);
    } catch (reason) {
      setProblem(reason.message);
    } finally {
      setIdeasBusy(false);
    }
  };
  useEffect(() => { if (start === "ideas" && !ideas && !ideasBusy) void loadIdeas([]); }, [start, ideas]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setIdeas(null); setSkipped([]); }, [who, kind]);

  // ---- Reference
  const parsedReference = useMemo(() => {
    if (!reference.link.trim() && !reference.image && !reference.note.trim()) return null;
    const time = reference.from ? `${reference.from}${reference.to ? ` to ${reference.to}` : ""}` : "";
    return parseReference({ link: reference.link, time, note: reference.note, use: reference.use, hasImage: Boolean(reference.image) });
  }, [reference]);
  const setLink = (link) => {
    setReference((current) => {
      const next = { ...current, link };
      const found = parseReference({ link });
      if (found?.type === "youtube" && found.window.at !== undefined && !current.from) next.from = formatSeconds(found.window.at);
      return next;
    });
  };
  const pickShot = async (file) => {
    if (!file) return;
    try {
      const image = await photoDataUrl(file, 1200);
      setReference((current) => ({ ...current, image, imageName: file.name, open: true }));
    } catch (reason) {
      setProblem(reason.message);
    }
  };

  // ---- Designs
  // Each design belongs to a group: "ai" (the AI art director's picks), a
  // layout (that layout in several looks) or "painted" (posters the AI painted).
  // The photo (or video cover) the designs were made with, kept even if the owner picks another file later.
  const coverPhoto = postMedia?.kind === "photo" ? postMedia.photo : postMedia?.kind === "video" ? postMedia.cover : "";
  const draw = useCallback(async (key, spec, photo = coverPhoto) => {
    setDesigns((current) => current.map((item) => (item.key === key ? { ...item, spec, loading: true, error: "", stale: false } : item)));
    try {
      const url = await renderDesignUrl(business.id, spec, photo);
      setDesigns((current) => current.map((item) => {
        if (item.key !== key) return item;
        if (item.url?.startsWith("blob:")) URL.revokeObjectURL(item.url);
        return { ...item, url, loading: false };
      }));
    } catch (reason) {
      setDesigns((current) => current.map((item) => (item.key === key ? { ...item, loading: false, error: reason.message } : item)));
    }
  }, [business.id, coverPhoto]);

  const drawn = useRef(null);
  const forget = (items) => items.forEach((item) => item.url?.startsWith("blob:") && URL.revokeObjectURL(item.url));

  const make = async () => {
    setProblem("");
    setNotes([]);
    setSaved(null);
    if (parsedReference?.problem) { setProblem(parsedReference.problem); return; }
    if (start === "media" && !media) { setProblem("Add a photo or video first."); return; }
    if (start !== "media" && !idea.trim() && !parsedReference) { setProblem(start === "ideas" ? "Pick one of the ideas first." : "Write your idea first, even a few words."); return; }
    setMaking(true);
    setStage(0);
    const timer = window.setInterval(() => setStage((value) => Math.min(value + 1, STAGES.length - 1)), 3500);
    try {
      const result = await studioApi(business.id, "/create", {
        method: "POST",
        body: {
          who, kind, styleId: style?.id || "", idea, aiPicture: start !== "media" && aiPicture,
          photo: start === "media" && media?.kind === "photo" ? media.photo : undefined,
          frames: start === "media" && media?.kind === "video" ? media.frames : undefined,
          reference: parsedReference ? { link: reference.link, time: reference.from ? `${reference.from}${reference.to ? ` to ${reference.to}` : ""}` : "", note: reference.note, use: reference.use, image: reference.image || undefined } : undefined,
        },
      });
      forget(designs);
      const used = start === "media" ? media : null;
      const photo = used?.kind === "photo" ? used.photo : used?.kind === "video" ? used.cover : "";
      const fresh = result.post.designs.map((spec, index) => ({ key: `${Date.now()}-ai${index}`, group: "ai", photo, spec, url: "", loading: true, error: "" }));
      setPictures([]);
      drawn.current = result.post.content;
      setPost(result.post);
      setPostMedia(used);
      setContent(result.post.content);
      setCaptions(result.post.captions);
      setDesigns(fresh);
      setView("ai");
      setPicked(fresh.length ? [fresh[0].key] : []);
      setApp("instagram");
      setNotes(result.notes || []);
      setUsedIdea(idea);
      window.setTimeout(() => results.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      if (result.post.picture) {
        // A picture of what the post is about comes next; the designs wait for it.
        setMaking(false);
        await makePicture(result.post, fresh);
        return;
      }
      fresh.forEach((item) => void draw(item.key, item.spec, photo));
    } catch (reason) {
      setProblem(reason.message);
    } finally {
      window.clearInterval(timer);
      setMaking(false);
    }
  };

  // The AI's pictures of the things the post names (dishes, products), four
  // angles; the AI's picks are made around the first, the others when chosen.
  // Designs already picked stay (each keeps its own picture).
  const makePicture = async (forPost, current) => {
    setPicturing(true);
    try {
      const result = await studioApi(business.id, "/picture", { method: "POST", body: { picture: forPost.picture, kind: forPost.kind } });
      const photos = result.photos?.length ? result.photos : [result.photo];
      const photo = photos[0];
      const base = { ...current[0].spec, content: drawn.current || current[0].spec.content, photo: true };
      const fresh = forPost.photoPlan.map((choice, index) => ({ key: `${Date.now()}-p${index}`, group: "ai", photo, spec: restyle(base, choice), url: "", loading: true, error: "" }));
      const kept = designs.filter((item) => picked.includes(item.key) && item.photo);
      forget(designs.filter((item) => !kept.includes(item)));
      setPictures(photos);
      setPostMedia({ kind: "photo", photo, preview: photo, name: "AI picture", ai: true });
      setPost((value) => (value ? { ...value, choices: forPost.photoChoices, hasPhoto: true } : value));
      setDesigns([...kept, ...fresh]);
      setView("ai");
      setPicked(kept.length ? kept.map((item) => item.key) : fresh.length ? [fresh[0].key] : []);
      fresh.forEach((item) => void draw(item.key, item.spec, photo));
    } catch (reason) {
      setNotes([`${reason.message}`]);
      current.forEach((item) => void draw(item.key, item.spec, ""));
    } finally {
      setPicturing(false);
    }
  };

  // Designs of the picture on screen.
  const here = (item, photo = coverPhoto) => (item.photo || "") === (photo || "");
  const shownIn = (group, photo = coverPhoto) => designs.filter((item) => item.group === group && here(item, photo));
  const baseSpec = () => designs.find((item) => !item.painted)?.spec;
  const looksOf = (items) => items.map((item) => ({ layout: item.spec.layout, theme: item.spec.theme, logoAt: item.spec.logoAt, variant: item.spec.variant || 0 }));
  const candidatesFor = (group, count = 12) => (group === "ai" ? post.choices : variationsOf({ layout: group, kind: post.kind, house: post.house, count }));

  // Posters painted by the AI: the unpicked ones are replaced, the picked ones stay.
  const paint = async (photo = coverPhoto) => {
    const base = baseSpec();
    if (!base || painting) return;
    setPainting(true);
    const holders = [0, 1].map((index) => ({ key: `${Date.now()}-painted${index}`, group: "painted", painted: true, photo, spec: { ...base, content }, url: "", loading: true, error: "", check: null }));
    setDesigns((current) => [...current.filter((item) => item.group !== "painted" || !here(item, photo) || picked.includes(item.key)), ...holders]);
    try {
      const { posters } = await studioApi(business.id, "/paint", {
        method: "POST",
        body: { content, kind: post.kind, who: post.who, photo: photo || undefined, picture: photo ? "" : post.picture || "" },
      });
      setDesigns((current) => {
        let at = 0;
        return current.map((item) => {
          if (!holders.some((holder) => holder.key === item.key)) return item;
          const poster = posters[at];
          at += 1;
          return poster ? { ...item, url: poster.image, loading: false, check: poster.check } : null;
        }).filter(Boolean);
      });
    } catch (reason) {
      setDesigns((current) => current.filter((item) => !holders.some((holder) => holder.key === item.key)));
      setNotes([reason.message]);
    } finally {
      setPainting(false);
    }
  };

  // A layout in the bar: its looks are drawn the first time it's opened.
  const openView = (group, photo = coverPhoto) => {
    setView(group);
    if (group === "painted") {
      if (!shownIn("painted", photo).length) void paint(photo);
      return;
    }
    const existing = shownIn(group, photo);
    if (existing.length) {
      existing.filter((item) => item.stale).forEach((item) => void draw(item.key, { ...item.spec, content }, item.photo));
      return;
    }
    const base = baseSpec();
    if (!base) return;
    const choices = group === "ai" ? post.photoPlan || [] : variationsOf({ layout: group, kind: post.kind, house: post.house, count: 4 });
    const fresh = choices.map((choice, index) => ({ key: `${Date.now()}-${group}${index}`, group, photo, spec: restyle({ ...base, content, photo: Boolean(photo) }, choice), url: "", loading: true, error: "" }));
    setDesigns((current) => [...current, ...fresh]);
    fresh.forEach((item) => void draw(item.key, item.spec, photo));
  };

  // Another of the AI's pictures: its designs come up in the same place (made the first time).
  const choosePicture = (photo) => {
    if (photo === coverPhoto) return;
    setPostMedia((current) => ({ ...current, photo, preview: photo }));
    openView(view === "painted" ? "ai" : view, photo);
  };

  // The business's name beside the logo, on or off: every design follows, and it's remembered.
  const setShowName = async (value) => {
    setShowNameState(value);
    const now = (item) => (item.group === view && here(item)) || picked.includes(item.key);
    const next = designs.map((item) => (item.painted ? item : { ...item, spec: { ...item.spec, brand: { ...item.spec.brand, showName: value } }, stale: !now(item) }));
    setDesigns(next);
    next.filter((item) => !item.painted && now(item)).forEach((item) => void draw(item.key, item.spec, item.photo));
    try { onOverview(await studioApi(business.id, "/brand", { method: "POST", body: { showName: value } })); } catch { /* the designs still follow */ }
  };

  const another = (key) => {
    const current = designs.find((item) => item.key === key);
    if (!current || current.painted) return;
    const choice = nextDesign(candidatesFor(current.group), looksOf(shownIn(current.group)));
    if (!choice) { setNotes(["That's every look this layout has. Try another layout in the bar."]); return; }
    void draw(key, restyle({ ...current.spec, content }, choice), current.photo);
  };

  const addDesign = () => {
    if (view === "painted") { void paint(); return; }
    const base = shownIn(view)[0]?.spec || baseSpec();
    const choice = base && nextDesign(candidatesFor(view), looksOf(shownIn(view)));
    if (!choice) { setNotes(["That's every look here. Try another layout in the bar."]); return; }
    const key = `${Date.now()}-more`;
    const spec = restyle({ ...base, content }, choice);
    setDesigns((current) => [...current, { key, group: view, photo: coverPhoto, spec, url: "", loading: true, error: "" }]);
    void draw(key, spec, coverPhoto);
  };

  // Words changed: what's on screen and what's picked are redrawn a moment
  // after the owner stops typing; the rest when they're opened. (Painted
  // posters keep the words they were painted with.)
  useEffect(() => {
    if (!content || content === drawn.current) return undefined;
    const timer = window.setTimeout(() => {
      drawn.current = content;
      const now = (item) => !item.painted && ((item.group === view && here(item)) || picked.includes(item.key));
      setDesigns((current) => current.map((item) => (item.painted || now(item) ? item : { ...item, stale: true })));
      designs.filter(now).forEach((item) => void draw(item.key, { ...item.spec, content }, item.photo));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [content]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePick = (key) => {
    if (postMedia?.kind === "video") { setPicked([key]); return; }
    setPicked((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  };

  // ---- Save
  const save = async (plan) => {
    const chosen = designs.filter((item) => picked.includes(item.key));
    if (!chosen.length) return;
    setSaving(plan ? "plan" : "drive");
    setProblem("");
    try {
      const base = { captions, alt: post.alt, name: post.name, who: post.who };
      let items = chosen.map((item) => (item.painted
        ? { ...base, spec: { ...item.spec, content }, painted: item.url }
        : { ...base, spec: { ...item.spec, content }, photo: item.photo || undefined }));
      if (postMedia?.kind === "video") {
        const target = await studioApi(business.id, "/video-target", { method: "POST", body: { by: post.by, name: post.name, extension: (postMedia.name.split(".").pop() || "mp4") } });
        const videoFileId = await uploadVideoToDrive(target, postMedia.file, (percent) => setSaving(`video-${percent}`));
        if (!videoFileId) throw new Error("Google Drive didn't confirm the video. Try again.");
        items = [{ ...items[0], videoFileId, cover: true }];
      }
      const all = { saved: [], folderUrl: "", planned: { rows: 0, skipped: [] } };
      for (let at = 0; at < items.length; at += SAVE_BATCH) {
        setSaving(`${plan ? "plan" : "drive"}-${at}`);
        const result = await studioApi(business.id, "/save", { method: "POST", body: { items: items.slice(at, at + SAVE_BATCH), plan } });
        all.saved.push(...result.saved);
        all.folderUrl = result.folderUrl || all.folderUrl;
        all.planned.rows += result.planned?.rows || 0;
        all.planned.skipped.push(...(result.planned?.skipped || []));
      }
      setSaved({ ...all, plan });
      onOverview(await studioApi(business.id));
    } catch (reason) {
      setProblem(reason.message);
    } finally {
      setSaving("");
    }
  };

  const brandNote = kind === "brand"
    ? `Your logo, colours and name: ${business.name}'s own post.`
    : kind === "niche"
      ? `Brand colours, a small logo and “${person?.name || "their name"} · ${business.name}”: their post about their work.`
      : `No logo, no business name, no brand colours: just ${firstName(person?.name) || "them"}.`;
  const captionApps = APPS.filter(([id]) => id !== "google" || kind === "brand");
  const isVideo = postMedia?.kind === "video";
  const ideaChanged = Boolean(post) && start !== "media" && idea.trim() !== usedIdea.trim();
  const gallery = post ? galleryFor({ content: content || post.content, kind: post.kind, hasPhoto: Boolean(coverPhoto) }) : [];
  const pickedIn = (group) => designs.filter((item) => item.group === group && picked.includes(item.key)).length;
  const visible = designs.filter((item) => item.group === view && here(item));
  const pickedWith = (photo) => designs.filter((item) => item.photo === photo && picked.includes(item.key)).length;
  const viewText = view === "ai"
    ? "The AI chose these four for your post. Tap to pick. Every layout is in the bar."
    : view === "painted"
      ? "Painted by the AI with your words. We read every word back and add your real logo."
      : `${LAYOUTS[view]?.label || "This layout"} in different looks.`;

  return (
    <div className={styles.page}>
      <BrandStrip business={business} overview={overview} onEdit={onEditKit} onOverview={onOverview} />

      {/* 1 · Who */}
      <section className={styles.panel}>
        <div className={styles.step}>
          <span className={styles.stepNumber}>1</span>
          <div><h2>Who is this post for?</h2><p>The business itself, or one of its people.</p></div>
        </div>
        <div className={styles.chips}>
          <button type="button" className={styles.chip} aria-pressed={who === "business"} onClick={() => chooseWho("business")}><Building2 size={16} />{business.name}</button>
          {people.map((item) => (
            <button key={item.id} type="button" className={styles.chip} aria-pressed={who === item.id} onClick={() => chooseWho(item.id)}>
              <span className={styles.avatar}>{initials(item.name)}</span>{item.name}
            </button>
          ))}
        </div>
        {person && (
          <div style={{ marginTop: 14 }}>
            <span className={styles.label}>What&apos;s it about?</span>
            <div className={styles.segments}>
              <button type="button" aria-pressed={kind === "niche"} onClick={() => setKind("niche")}><Briefcase size={15} />Their work</button>
              <button type="button" aria-pressed={kind === "personal"} onClick={() => setKind("personal")}><Heart size={15} />Their own life</button>
            </div>
          </div>
        )}
        <p className={styles.brandNote}><Palette size={15} />{brandNote}</p>

        <div className={styles.divider} />
        <div className={styles.row}>
          <label className={styles.label} htmlFor="studio-style" style={{ margin: 0 }}>Style</label>
          <select id="studio-style" className={styles.select} style={{ maxWidth: 320 }} value={style?.id || ""} onChange={(event) => setStyleId(event.target.value)}>
            {styleList.map((item) => (
              <option key={item.id} value={item.id}>{item.name}{item.ownerName ? ` · ${item.ownerName}'s` : ""}{item.builtIn ? " (built in)" : ""}</option>
            ))}
          </select>
          <button type="button" className={personaStyles.secondary} onClick={() => setStyleMaker((value) => !value)}><Plus size={15} />New style</button>
          {style && !style.builtIn && <DeleteStyle business={business} style={style} onOverview={onOverview} />}
        </div>
        {style?.ownerName && !style.mine && person && <p className={styles.hint} style={{ marginTop: 8 }}>{style.ownerName}&apos;s look with {firstName(person.name)}&apos;s own name and signature, in a slightly different accent.</p>}
        {styleMaker && <StyleMaker business={business} kind={kind} who={who} person={person} onClose={() => setStyleMaker(false)} onSaved={(next, name) => { onOverview(next); setStyleMaker(false); const made = next.styles.filter((item) => item.name === name).pop(); if (made) setStyleId(made.id); }} />}
      </section>

      {/* 2 · Start */}
      <section className={styles.panel}>
        <div className={styles.step}>
          <span className={styles.stepNumber}>2</span>
          <div><h2>How do you want to start?</h2><p>We write the words for the picture and the text for every app.</p></div>
        </div>
        <div className={styles.starts}>
          {[
            ["media", ImagePlus, "My photo or video", "We put it in your brand's frame."],
            ["idea", Lightbulb, "My idea", "A few words are enough."],
            ["ideas", Sparkles, "Give me ideas", `Three ideas for ${kind === "brand" ? business.name : firstName(person?.name)}.`],
          ].map(([id, Icon, title, text]) => (
            <button key={id} type="button" className={styles.start} aria-pressed={start === id} onClick={() => setStart(id)}>
              {start === id && <span className={styles.tick}><Check size={13} /></span>}
              <span className={styles.startIcon}><Icon size={20} /></span>
              <strong>{title}</strong><small>{text}</small>
            </button>
          ))}
        </div>

        <input ref={fileBox} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" hidden onChange={(event) => { void pickFile(event.target.files?.[0]); event.target.value = ""; }} />
        {start === "media" && (
          <div className={styles.area}>
            {media ? (
              <div className={styles.picked}>
                <img src={media.preview} alt="" />
                <div className={styles.grow}>
                  <strong>{media.name}</strong>
                  <small>{media.kind === "video" ? <span className={styles.videoBadge}><Clapperboard size={11} />Video · {formatSeconds(media.duration || 0)}</span> : "Photo"}</small>
                  <small>{media.kind === "video" ? "The video goes to Drive as it is; the design becomes its cover." : "Placed inside the designs."}</small>
                </div>
                <button type="button" className={personaStyles.ghost} onClick={() => fileBox.current?.click()}><RefreshCw size={14} />Change</button>
                <button type="button" className={personaStyles.ghost} onClick={() => setMedia(null)} aria-label="Remove"><X size={15} /></button>
              </div>
            ) : (
              <div
                className={styles.drop}
                data-over={overDrop}
                role="button"
                tabIndex={0}
                onClick={() => fileBox.current?.click()}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") fileBox.current?.click(); }}
                onDragOver={(event) => { event.preventDefault(); setOverDrop(true); }}
                onDragLeave={() => setOverDrop(false)}
                onDrop={(event) => { event.preventDefault(); setOverDrop(false); void pickFile(event.dataTransfer.files?.[0]); }}
              >
                {mediaBusy ? <Loader2 className={personaStyles.spin} size={26} /> : <Upload size={26} />}
                <strong>{mediaBusy ? "Opening it…" : "Drop a photo or video here, or click to choose"}</strong>
                <span className={styles.hint}>JPG, PNG, WebP · MP4, MOV, WebM</span>
              </div>
            )}
            <label className={styles.label} htmlFor="studio-about" style={{ marginTop: 12 }}>Anything to say about it? (optional)</label>
            <input id="studio-about" className={styles.input} value={idea} maxLength={600} placeholder="Like “our new weekend thali” or “first day of the batch”" onChange={(event) => setIdea(event.target.value)} />
          </div>
        )}
        {start !== "media" && (
          <label className={styles.check} style={{ marginTop: 12 }}>
            <input type="checkbox" checked={aiPicture} onChange={(event) => setAiPicture(event.target.checked)} />
            <ImagePlus size={15} />Make an AI photo of what I mention (dishes, products, a place). For the real thing, use “My photo or video”.
          </label>
        )}
        {start === "idea" && (
          <div className={styles.area}>
            <textarea className={styles.textarea} value={idea} maxLength={600} placeholder={kind === "personal" ? "Like “what I learned from my first month”" : kind === "niche" ? "Like “one project beats ten certificates”" : "Like “our weekend thali is back” or “why freshers should build one project”"} onChange={(event) => setIdea(event.target.value)} />
          </div>
        )}
        {start === "ideas" && (
          <div className={styles.area}>
            <div className={styles.ideaList}>
              {ideas && !ideasBusy && !ideas.length && <span className={styles.hint}>No more ideas right now. Write your own with “My idea”.</span>}
              {!ideas || ideasBusy ? [0, 1, 2].map((index) => <span key={index} className={styles.loadingLine} />) : ideas.map((item) => (
                <button key={item.id} type="button" className={styles.ideaItem} onClick={() => { setIdea(item.title); setStart("idea"); }}>
                  <strong>{item.title}</strong><small>{item.why}</small>
                </button>
              ))}
            </div>
            <button type="button" className={personaStyles.ghost} style={{ marginTop: 8 }} disabled={ideasBusy} onClick={() => { const skip = [...skipped, ...(ideas || []).map((item) => item.title)]; setSkipped(skip); void loadIdeas(skip); }}>
              <RefreshCw size={14} />Other ideas
            </button>
          </div>
        )}

        {/* Reference */}
        <div className={styles.reference}>
          <button type="button" className={styles.referenceHead} aria-expanded={reference.open} onClick={() => setReference((current) => ({ ...current, open: !current.open }))}>
            <Link2 size={16} />Add a reference <small>· optional: a YouTube link at a time, a web page, a screenshot</small>
            <ChevronDown className={styles.chevron} size={16} />
          </button>
          {reference.open && (
            <div className={styles.referenceBody}>
              <div>
                <label className={styles.label} htmlFor="ref-link">Link</label>
                <input id="ref-link" className={styles.input} value={reference.link} placeholder="https://youtu.be/… or any web page" onChange={(event) => setLink(event.target.value)} />
              </div>
              {parsedReference?.type === "youtube" && (
                <div className={styles.times}>
                  <div>
                    <label className={styles.label} htmlFor="ref-from">From (min:sec)</label>
                    <input id="ref-from" className={styles.input} value={reference.from} placeholder="2:15" onChange={(event) => setReference((current) => ({ ...current, from: event.target.value }))} />
                  </div>
                  <div>
                    <label className={styles.label} htmlFor="ref-to">To (optional)</label>
                    <input id="ref-to" className={styles.input} value={reference.to} placeholder="3:00" onChange={(event) => setReference((current) => ({ ...current, to: event.target.value }))} />
                  </div>
                </div>
              )}
              {parsedReference && parsedReference.type !== "none" && (
                <span className={cx(styles.found, parsedReference.problem && styles.warn)}>
                  {parsedReference.problem ? <X size={15} /> : <Check size={15} />}
                  {parsedReference.problem || `${describeReference(parsedReference)}${parsedReference.type === "youtube" ? (parsedReference.window.whole ? " · add a time to use one part" : " · only this part is used") : ""}`}
                </span>
              )}
              <input ref={shotBox} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { void pickShot(event.target.files?.[0]); event.target.value = ""; }} />
              <div className={styles.row}>
                {reference.image ? (
                  <span className={styles.picked} style={{ padding: 6 }}>
                    <img src={reference.image} alt="" style={{ width: 56, height: 56 }} />
                    <small>{reference.imageName}</small>
                    <button type="button" className={personaStyles.ghost} onClick={() => setReference((current) => ({ ...current, image: "", imageName: "" }))} aria-label="Remove screenshot"><X size={14} /></button>
                  </span>
                ) : (
                  <button type="button" className={personaStyles.secondary} onClick={() => shotBox.current?.click()}><ImagePlus size={15} />Add a screenshot of a post you like</button>
                )}
              </div>
              <div>
                <label className={styles.label} htmlFor="ref-note">What should we take from it? (optional)</label>
                <input id="ref-note" className={styles.input} value={reference.note} maxLength={400} placeholder="Like “the tip at 2:15, but for freshers”" onChange={(event) => setReference((current) => ({ ...current, note: event.target.value }))} />
              </div>
              <div>
                <span className={styles.label}>Use it for</span>
                <div className={styles.segments}>
                  {[["idea", "The idea"], ["look", "The look"], ["both", "Both"]].map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={reference.use === id} onClick={() => setReference((current) => ({ ...current, use: id }))}>{label}</button>
                  ))}
                </div>
              </div>
              <span className={styles.hint}>It&apos;s only inspiration: the post is written in your own words, never copied.</span>
            </div>
          )}
        </div>

        {problem && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert" style={{ marginTop: 14 }}>{problem}</p>}
        <div className={styles.makeRow}>
          <button type="button" className={styles.make} disabled={making || mediaBusy || picturing} onClick={() => void make()}>
            {making ? <Loader2 className={personaStyles.spin} size={18} /> : <Sparkles size={18} />}{post ? "Make new designs" : "Make 4 designs"}
          </button>
          {making && <span className={styles.working} role="status">{STAGES[stage]}</span>}
          {!making && picturing && <span className={styles.working} role="status">Making the picture…</span>}
          {!making && !picturing && ideaChanged && <span className={styles.working}>Your idea changed: press “Make new designs” to use it.</span>}
        </div>
      </section>

      {/* 3 · Pick */}
      {post && (
        <section className={styles.panel} ref={results}>
          <div className={styles.step}>
            <span className={styles.stepNumber}>3</span>
            <div className={styles.grow}>
              <h2>Pick the ones you like</h2>
              <p>{isVideo ? "Pick the cover for your video." : viewText}{post.reference ? ` Reference: ${post.reference}.` : ""}</p>
            </div>
            <button type="button" className={personaStyles.secondary} disabled={painting} onClick={addDesign}>
              {view === "painted" ? <Paintbrush size={15} /> : <Plus size={15} />}{view === "painted" ? "Paint again" : "More designs"}
            </button>
          </div>
          {picturing && <p className={personaStyles.notice}><Loader2 className={personaStyles.spin} size={16} />Making four pictures of what your post is about, then the designs. About 20 seconds.</p>}
          {pictures.length > 0 && !picturing && (
            <div className={styles.pictureBox}>
              <div className={styles.pictureHead}>
                <div className={styles.grow}>
                  <strong>AI pictures</strong>
                  <small>Tap a picture to see posts made with it. For your real dishes or products, use “My photo or video”.</small>
                </div>
                <button type="button" className={personaStyles.secondary} disabled={picturing} onClick={() => void makePicture(post, designs.filter((item) => !item.painted))}><RefreshCw size={14} />New pictures</button>
              </div>
              <div className={styles.pictureRow}>
                {pictures.map((photo, index) => (
                  <button key={index} type="button" className={styles.pictureChoice} aria-pressed={photo === coverPhoto} aria-label={`Picture ${index + 1}`} onClick={() => choosePicture(photo)}>
                    <img src={photo} alt="" />
                    {photo === coverPhoto && <span className={styles.pictureOn}><Check size={13} strokeWidth={3} /></span>}
                    {pickedWith(photo) > 0 && <b>{pickedWith(photo)} picked</b>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className={styles.layoutBar} aria-label="Layouts">
            <button type="button" className={styles.layoutChip} data-special="true" aria-pressed={view === "ai"} onClick={() => openView("ai")}>
              <Sparkles size={15} />AI picks{pickedIn("ai") > 0 && <b>{pickedIn("ai")}</b>}
            </button>
            {[...gallery.filter((item) => item.fits), ...gallery.filter((item) => !item.fits)].map((item) => {
              const Icon = LAYOUT_ICONS[item.layout] || Type;
              return (
                <button key={item.layout} type="button" className={styles.layoutChip} aria-pressed={view === item.layout} disabled={!item.fits} title={item.why || item.label} onClick={() => openView(item.layout)}>
                  <Icon size={15} />{item.label}{pickedIn(item.layout) > 0 && <b>{pickedIn(item.layout)}</b>}
                </button>
              );
            })}
            {!isVideo && (
              <button type="button" className={styles.layoutChip} data-special="true" aria-pressed={view === "painted"} onClick={() => openView("painted")}>
                <Paintbrush size={15} />AI painted{pickedIn("painted") > 0 && <b>{pickedIn("painted")}</b>}
              </button>
            )}
          </div>
          {view === "painted" && (
            <p className={styles.viewNote}>
              {painting ? <Loader2 className={personaStyles.spin} size={15} /> : <Paintbrush size={15} />}
              {painting ? "The AI is painting two posters with your words. About 30 seconds." : "A look no template has. Changed the words? Press “Paint again”."}
            </p>
          )}
          {notes.map((text) => <p key={text} className={cx(personaStyles.notice, personaStyles.warn)}>{text}</p>)}
          {post.kind !== "personal" && (
            <label className={styles.check} style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={showName} onChange={(event) => void setShowName(event.target.checked)} />
              Show “{business.name}” beside the logo (turn off when your logo is enough)
            </label>
          )}

          <div className={styles.designs}>
            {visible.map((item) => {
              const isPicked = picked.includes(item.key);
              const label = item.painted ? "AI painted" : designName(item.spec);
              const slips = item.check ? [...item.check.missing.map((word) => `“${word}” is missing`), ...item.check.extra.map((word) => `“${word}” wasn't asked for`)] : [];
              return (
                <div key={item.key} className={styles.design} data-picked={isPicked}>
                  <button type="button" className={styles.designImage} disabled={item.loading && !item.url} onClick={() => togglePick(item.key)} aria-pressed={isPicked} aria-label={`${label}, ${isPicked ? "picked" : "not picked"}`}>
                    {item.url && <img src={item.url} alt={`${label} design`} />}
                    {item.loading && <span className={styles.shimmer} />}
                  </button>
                  <div className={styles.designFoot}>
                    <button type="button" className={styles.pick} onClick={() => togglePick(item.key)} aria-hidden="true" tabIndex={-1}>
                      <i>{isPicked && <Check size={13} strokeWidth={3} />}</i>{label}
                    </button>
                    {item.painted
                      ? item.check?.ok === true
                        ? <span className={cx(styles.checkBadge, styles.checkOk)}><Check size={12} />Words checked</span>
                        : item.check?.ok === false
                          ? <span className={cx(styles.checkBadge, styles.checkWarn)} title={slips.join(", ")}><AlertTriangle size={12} />Check the words</span>
                          : null
                      : <button type="button" className={styles.iconButton} disabled={item.loading} onClick={() => another(item.key)} title="Another look"><Shuffle size={14} />Another</button>}
                  </div>
                  {item.painted && item.check?.ok === false && <small className={styles.hint} style={{ color: "#8a5a00" }}>{slips.join(" · ")}</small>}
                  {item.error && <small className={styles.hint} style={{ color: "#b42318" }}>{item.error}</small>}
                </div>
              );
            })}
          </div>

          <div className={styles.divider} />
          <div className={styles.twoCols}>
            <WordsEditor content={content} onChange={setContent} showQuote={Boolean(post.content.quote)} />
            <Captions apps={captionApps} app={app} onApp={setApp} captions={captions} onChange={setCaptions} />
          </div>
        </section>
      )}

      {post && (
        <>
          {saved ? (
            <SavedPanel saved={saved} onAgain={() => setSaved(null)} />
          ) : (
            <div className={styles.saveBar}>
              <div>
                <strong>{picked.length} picked</strong>
                <small>{overview.drive.ready ? `Saved to Google Drive → Media → ${business.name} posts, each with its text.` : "Saving needs Google Drive."}</small>
              </div>
              {!overview.drive.ready ? (
                <a className={personaStyles.secondary} href="/publishing/sheet"><FaGoogleDrive />Set up Google Drive</a>
              ) : (
                <div className={styles.saveButtons}>
                  <button type="button" className={styles.drive} disabled={!picked.length || Boolean(saving)} onClick={() => void save(false)}>
                    {saving && !saving.startsWith("plan") ? <Loader2 className={personaStyles.spin} size={16} /> : <FaGoogleDrive />}
                    {saving.startsWith("video-") ? `Uploading video ${saving.slice(6)}%` : "Save to Drive"}
                  </button>
                  <button type="button" className={personaStyles.secondary} style={{ minHeight: 42 }} disabled={!picked.length || Boolean(saving)} onClick={() => void save(true)} title="Also add rows to the posting sheet (Ready unticked)">
                    {saving.startsWith("plan") ? <Loader2 className={personaStyles.spin} size={16} /> : <CalendarPlus size={16} />}Save and plan in sheet
                  </button>
                </div>
              )}
            </div>
          )}
          {!overview.drive.ready && <p className={cx(personaStyles.notice, personaStyles.warn)}>{overview.drive.reason}</p>}
        </>
      )}

      {overview.recent.length > 0 && <Recent recent={overview.recent} folderUrl={overview.drive.folderUrl} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function WordsEditor({ content, onChange, showQuote }) {
  const set = (key, value) => onChange({ ...content, [key]: value });
  const setPoint = (index, key, value) => onChange({ ...content, points: content.points.map((point, at) => (at === index ? { ...point, [key]: value } : point)) });
  return (
    <div>
      <div className={styles.step} style={{ marginBottom: 12 }}>
        <span className={styles.stepIcon}><PenLine size={17} /></span>
        <div><h3>Words on the picture</h3><p>Change anything; the designs update by themselves.</p></div>
      </div>
      <div className={styles.wordsGrid}>
        <div>
          <label className={styles.label} htmlFor="w-headline">Headline</label>
          <input id="w-headline" className={styles.input} value={content.headline} maxLength={70} onChange={(event) => set("headline", event.target.value)} />
        </div>
        <div className={styles.fieldPair}>
          <div>
            <label className={styles.label} htmlFor="w-highlight">Words to colour</label>
            <input id="w-highlight" className={styles.input} value={content.highlight} maxLength={40} placeholder="From the headline" onChange={(event) => set("highlight", event.target.value)} />
          </div>
          <div>
            <label className={styles.label} htmlFor="w-eyebrow">Small top line</label>
            <input id="w-eyebrow" className={styles.input} value={content.eyebrow} maxLength={28} onChange={(event) => set("eyebrow", event.target.value)} />
          </div>
        </div>
        <div>
          <label className={styles.label} htmlFor="w-subline">Second line</label>
          <input id="w-subline" className={styles.input} value={content.subline} maxLength={100} onChange={(event) => set("subline", event.target.value)} />
        </div>
        {content.points.length > 0 && (
          <div>
            <span className={styles.label}>Points</span>
            <div className={styles.wordsGrid}>
              {content.points.map((point, index) => (
                <div key={index} className={styles.points}>
                  <input className={styles.input} value={point.label} maxLength={18} placeholder="Label" aria-label={`Point ${index + 1} label`} onChange={(event) => setPoint(index, "label", event.target.value)} />
                  <input className={styles.input} value={point.text} maxLength={48} aria-label={`Point ${index + 1}`} onChange={(event) => setPoint(index, "text", event.target.value)} />
                </div>
              ))}
            </div>
          </div>
        )}
        {content.compare && (
          <div className={styles.fieldPair}>
            {["left", "right"].map((side) => (
              <div key={side}>
                <label className={styles.label} htmlFor={`w-${side}`}>{side === "left" ? "Left side" : "Right side"}</label>
                <input id={`w-${side}`} className={styles.input} value={content.compare[side].title} maxLength={32}
                  onChange={(event) => onChange({ ...content, compare: { ...content.compare, [side]: { ...content.compare[side], title: event.target.value } } })} />
                <input className={styles.input} style={{ marginTop: 6 }} value={content.compare[side].note} maxLength={56} aria-label={`${side} side note`}
                  onChange={(event) => onChange({ ...content, compare: { ...content.compare, [side]: { ...content.compare[side], note: event.target.value } } })} />
              </div>
            ))}
          </div>
        )}
        {content.stat && (
          <div className={styles.fieldPair}>
            <div>
              <label className={styles.label} htmlFor="w-stat">Big number</label>
              <input id="w-stat" className={styles.input} value={content.stat.value} maxLength={8} onChange={(event) => onChange({ ...content, stat: { ...content.stat, value: event.target.value } })} />
            </div>
            <div>
              <label className={styles.label} htmlFor="w-stat-label">What it means</label>
              <input id="w-stat-label" className={styles.input} value={content.stat.label} maxLength={60} onChange={(event) => onChange({ ...content, stat: { ...content.stat, label: event.target.value } })} />
            </div>
          </div>
        )}
        {showQuote && (
          <div>
            <label className={styles.label} htmlFor="w-quote">Quote or tip</label>
            <input id="w-quote" className={styles.input} value={content.quote} maxLength={130} onChange={(event) => set("quote", event.target.value)} />
          </div>
        )}
        <div>
          <label className={styles.label} htmlFor="w-cta">Button words</label>
          <input id="w-cta" className={styles.input} value={content.cta} maxLength={24} placeholder="Like “Save for later”" onChange={(event) => set("cta", event.target.value)} />
        </div>
      </div>
    </div>
  );
}

function Captions({ apps, app, onApp, captions, onChange }) {
  const [copied, setCopied] = useState(false);
  const current = apps.some(([id]) => id === app) ? app : apps[0][0];
  const value = current === "youtube" ? captions.youtube.description : captions[current];
  const limit = CAPTION_LIMITS[current];
  const setValue = (text) => onChange(current === "youtube" ? { ...captions, youtube: { ...captions.youtube, description: text } } : { ...captions, [current]: text });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(current === "youtube" ? `${captions.youtube.title}\n\n${value}` : value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div>
      <div className={styles.step} style={{ marginBottom: 12 }}>
        <span className={styles.stepIcon}><FileText size={17} /></span>
        <div><h3>Text for each app</h3><p>Written for each app&apos;s rules and search. Saved with the picture.</p></div>
      </div>
      <div className={styles.appTabs} role="tablist">
        {apps.map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" aria-pressed={current === id} aria-selected={current === id} onClick={() => onApp(id)}><Icon />{label}</button>
        ))}
      </div>
      <div className={styles.caption}>
        {current === "youtube" && (
          <input className={styles.input} style={{ marginBottom: 8 }} value={captions.youtube.title} maxLength={100} aria-label="YouTube title" placeholder="Title"
            onChange={(event) => onChange({ ...captions, youtube: { ...captions.youtube, title: event.target.value } })} />
        )}
        <textarea className={styles.textarea} value={value} aria-label={`${current} text`} onChange={(event) => setValue(event.target.value)} />
        <div className={styles.count}>
          <span className={value.length > limit ? styles.over : ""}>{value.length.toLocaleString()} / {limit.toLocaleString()}</span>
          <button type="button" className={styles.iconButton} onClick={() => void copy()}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied" : "Copy"}</button>
        </div>
      </div>
    </div>
  );
}

function SavedPanel({ saved, onAgain }) {
  return (
    <div className={styles.done} role="status">
      <h3><Check size={18} />Saved to Google Drive</h3>
      <ul>
        {saved.saved.map((item) => (
          <li key={item.name}><Check size={15} /><span><b>{item.name}</b> and <b>{item.txtName}</b></span></li>
        ))}
      </ul>
      {saved.plan && (
        <p className={styles.hint} style={{ margin: 0 }}>
          {saved.planned.rows ? `${saved.planned.rows} row${saved.planned.rows === 1 ? "" : "s"} added to your posting sheet, one day apart from tomorrow, Ready unticked: check them and tick Ready.` : "No rows were added: link accounts first (Your business → Accounts, or the person's own accounts)."}
          {saved.planned.skipped.length > 0 && ` No linked accounts for ${saved.planned.skipped.join(", ")}.`}
        </p>
      )}
      <div className={styles.tip}>
        <Lightbulb size={16} />
        <span>In your posting sheet, pick the picture in the <b>Media</b> column and its text for that row&apos;s app fills in by itself. Edit the .txt in Drive and the sheet uses the new words.</span>
      </div>
      <div className={styles.row}>
        {saved.folderUrl && <a className={styles.drive} href={saved.folderUrl} target="_blank" rel="noreferrer"><FolderOpen size={16} />Open the folder in Drive<ExternalLink size={13} /></a>}
        <a className={personaStyles.secondary} href="/publishing/sheet">Open the posting sheet page</a>
        <button type="button" className={personaStyles.ghost} onClick={onAgain}>Pick more from these designs</button>
      </div>
    </div>
  );
}

function Recent({ recent, folderUrl }) {
  return (
    <section className={styles.panel}>
      <div className={styles.step} style={{ marginBottom: 12 }}>
        <span className={styles.stepIcon}><FaGoogleDrive /></span>
        <div className={styles.grow}><h3>Saved lately</h3><p>In Google Drive, ready to pick in the posting sheet.</p></div>
        {folderUrl && <a className={personaStyles.ghost} href={folderUrl} target="_blank" rel="noreferrer"><FolderOpen size={14} />Drive folder</a>}
      </div>
      <div className={styles.recent}>
        {recent.slice(0, 8).map((item) => (
          <a key={item.fileId} className={styles.recentItem} href={item.url || folderUrl || "#"} target="_blank" rel="noreferrer">
            {item.video ? <Clapperboard size={15} /> : <ImagePlus size={15} />}
            <span>{item.name}</span>
            <span className={styles.kindBadge} data-kind={item.kind}>{KIND_LABELS[item.kind] || item.kind}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Styles: make one (pick, describe in words, or from a screenshot), or remove one.

function DeleteStyle({ business, style, onOverview }) {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className={personaStyles.ghost} disabled={busy} title={`Remove “${style.name}”`} onClick={async () => {
      if (!window.confirm(`Remove the style “${style.name}”? Posts already saved don't change.`)) return;
      setBusy(true);
      try { onOverview(await studioApi(business.id, `/styles/${encodeURIComponent(style.id)}`, { method: "DELETE" })); } finally { setBusy(false); }
    }}><Trash2 size={14} />Remove</button>
  );
}

function StyleMaker({ business, kind, who, person, onClose, onSaved }) {
  const [draft, setDraft] = useState({ name: "", layout: kind === "niche" ? "notes" : kind === "personal" ? "personal" : "auto", theme: kind === "niche" ? "dark" : "light", series: kind === "niche" ? "" : "", signature: kind !== "brand", note: "" });
  const [describe, setDescribe] = useState("");
  const [shot, setShot] = useState("");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const shotBox = useRef(null);
  const layouts = Object.entries(LAYOUTS).filter(([, layout]) => layout.kinds.includes(kind));

  const read = async () => {
    setBusy("read");
    setProblem("");
    try {
      const result = await studioApi(business.id, "/styles/describe", { method: "POST", body: { description: describe, image: shot || undefined, kind } });
      setDraft((current) => ({ ...current, ...result.style, name: current.name || result.style.name }));
    } catch (reason) {
      setProblem(reason.message);
    } finally {
      setBusy("");
    }
  };
  const save = async () => {
    setBusy("save");
    setProblem("");
    const name = draft.name.trim() || "My style";
    try {
      const next = await studioApi(business.id, "/styles", { method: "POST", body: { ...draft, name, kinds: [kind], owner: kind === "brand" ? "business" : who } });
      onSaved(next, name);
    } catch (reason) {
      setProblem(reason.message);
      setBusy("");
    }
  };

  return (
    <div className={styles.styleMaker}>
      <div className={styles.row}>
        <strong className={styles.grow}>New {KIND_LABELS[kind].toLowerCase()} style{person && kind !== "brand" ? ` for ${firstName(person.name)}` : ""}</strong>
        <button type="button" className={personaStyles.ghost} onClick={onClose}><X size={14} />Close</button>
      </div>
      <div>
        <label className={styles.label} htmlFor="style-describe">Describe the look, or add a post you like (optional)</label>
        <div className={styles.row}>
          <input id="style-describe" className={cx(styles.input, styles.grow)} value={describe} maxLength={400} placeholder="Like “dark, bold yellow headline, a numbered tips series”" onChange={(event) => setDescribe(event.target.value)} />
          <input ref={shotBox} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) setShot(await photoDataUrl(file, 1000)); }} />
          <button type="button" className={personaStyles.secondary} onClick={() => shotBox.current?.click()}>{shot ? <Check size={15} /> : <ImagePlus size={15} />}{shot ? "Post added" : "Add a post"}</button>
          <button type="button" className={personaStyles.primary} disabled={Boolean(busy) || (!describe.trim() && !shot)} onClick={() => void read()}>
            {busy === "read" ? <Loader2 className={personaStyles.spin} size={15} /> : <Wand2 size={15} />}Fill it in
          </button>
        </div>
      </div>
      <div className={styles.styleRow}>
        <div>
          <label className={styles.label} htmlFor="style-name">Name</label>
          <input id="style-name" className={styles.input} value={draft.name} maxLength={40} placeholder={kind === "niche" ? "Like “Fresher Notes”" : "Like “Bold & bright”"} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </div>
        <div>
          <label className={styles.label} htmlFor="style-layout">Layout</label>
          <select id="style-layout" className={styles.select} value={draft.layout} onChange={(event) => setDraft({ ...draft, layout: event.target.value })}>
            <option value="auto">Let us choose for each post</option>
            {layouts.map(([id, layout]) => <option key={id} value={id}>{layout.label}</option>)}
          </select>
        </div>
      </div>
      <div className={styles.styleRow}>
        <div>
          <span className={styles.label}>Colours</span>
          <div className={styles.segments}>
            {(kind === "personal" ? ["light", "dark"] : ["light", "dark", "brand", "accent"]).map((id) => (
              <button key={id} type="button" aria-pressed={draft.theme === id} onClick={() => setDraft({ ...draft, theme: id })}>{THEME_LABELS[id]}</button>
            ))}
          </div>
        </div>
        {kind === "niche" && (
          <div>
            <label className={styles.label} htmlFor="style-series">Series name (optional)</label>
            <input id="style-series" className={styles.input} value={draft.series} maxLength={28} placeholder="Like “Fresher Notes” (numbered 01, 02…)" onChange={(event) => setDraft({ ...draft, series: event.target.value })} />
          </div>
        )}
      </div>
      {kind !== "brand" && (
        <label className={styles.check}><input type="checkbox" checked={draft.signature} onChange={(event) => setDraft({ ...draft, signature: event.target.checked })} />Handwritten signature</label>
      )}
      {kind !== "brand" && <span className={styles.hint}>Any of {business.name}&apos;s people can use this style later, with their own name and signature.</span>}
      {problem && <p className={cx(personaStyles.notice, personaStyles.bad)} role="alert">{problem}</p>}
      <div className={styles.row}>
        <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void save()}>{busy === "save" ? <Loader2 className={personaStyles.spin} size={15} /> : <Check size={15} />}Save style</button>
      </div>
    </div>
  );
}
