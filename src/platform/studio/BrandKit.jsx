"use client";

// The brand kit: the logo (upload it, let the AI draw three, or plain
// letters), colours (taken from the logo), a font pair, the handle and a
// tagline, with a live preview of a post. Saved once; used on every post.

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ImageUp, Loader2, Palette, RefreshCw, Sparkles, Trash2, Type, Wand2, X } from "lucide-react";
import { brandForDrawing, FONT_PAIRS } from "./brand-model";
import { designSpec } from "./studio-model";
import { logoDataUrl, renderDesignUrl, studioApi } from "./studio-client";
import personaStyles from "../personas/personas.module.css";
import styles from "./studio.module.css";

const cx = (...names) => names.filter(Boolean).join(" ");
const COLOUR_FIELDS = [
  ["primary", "Main", "Headlines, buttons"],
  ["accent", "Accent", "Highlights"],
  ["ink", "Text", "Dark words"],
  ["paper", "Background", "Light pages"],
];

export const logoUrl = (businessId, version) => `/api/businesses/${encodeURIComponent(businessId)}/studio/logo?v=${encodeURIComponent(version || "")}`;

export default function BrandKit({ business, overview, onSaved, onClose }) {
  const brand = overview.brand;
  const [colours, setColours] = useState(brand.colours);
  const [fonts, setFonts] = useState(brand.fonts);
  const [handle, setHandle] = useState(brand.handle || "");
  const [tagline, setTagline] = useState(brand.tagline || "");
  const [logo, setLogo] = useState(brand.logo);
  const [showsName, setShowsName] = useState(Boolean(brand.logo?.showsName));
  const [suggested, setSuggested] = useState(null);
  const [making, setMaking] = useState(false);
  const [logoIdea, setLogoIdea] = useState("");
  const [options, setOptions] = useState(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);
  const [theme, setTheme] = useState("light");
  const [preview, setPreview] = useState("");
  const fileBox = useRef(null);

  const drawing = useMemo(() => brandForDrawing({ colours, fonts, handle, tagline, logo: logo ? { ...logo, showsName } : null }, business), [colours, fonts, handle, tagline, logo, showsName, business]);

  // The live preview: a sample post in this brand, redrawn a moment after each change.
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const spec = designSpec({
        choice: { layout: "poster", theme },
        kind: "brand",
        content: {
          eyebrow: business.typeLabel || "New post", headline: "Your brand on every post.", highlight: "every post.",
          subline: "This is how your posts will look.", points: [{ label: "", text: "Your logo" }, { label: "", text: "Your colours" }, { label: "", text: "Your fonts" }],
          compare: null, stat: null, quote: "", cta: "Save for later", icon: "sparkles",
        },
        brand: drawing,
      });
      try {
        const url = await renderDesignUrl(business.id, spec, "", controller.signal);
        setPreview((old) => { if (old) URL.revokeObjectURL(old); return url; });
      } catch {
        // Kept as it was; the next change tries again.
      }
    }, 450);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [drawing, theme, business.id, business.typeLabel]);

  const afterLogo = (result) => {
    setLogo(result.brand.logo);
    setShowsName(Boolean(result.brand.logo?.showsName));
    if (result.coloursApplied) {
      setColours(result.brand.colours);
      setSuggested(null);
    } else {
      setSuggested(result.suggestedColours || null);
    }
    setOptions(null);
    setMaking(false);
    setNote(result.driveSaved ? { kind: "good", text: "Logo saved. Its profile-picture sizes are in Google Drive → Brand." } : { kind: "good", text: "Logo saved." });
  };

  const upload = async (file) => {
    if (!file) return;
    setBusy("upload");
    setNote(null);
    try {
      afterLogo(await studioApi(business.id, "/logo", { method: "POST", body: { dataUrl: await logoDataUrl(file), source: "upload" } }));
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const make = async () => {
    setBusy("make");
    setNote(null);
    setOptions(null);
    try {
      const result = await studioApi(business.id, "/logo/make", { method: "POST", body: { idea: logoIdea } });
      setOptions(result.options);
      if (result.note) setNote({ kind: "warn", text: result.note });
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const choose = async (option) => {
    setBusy(`choose-${option.id}`);
    try {
      afterLogo(await studioApi(business.id, "/logo", { method: "POST", body: { dataUrl: option.dataUrl, source: option.source } }));
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const letters = async () => {
    setBusy("letters");
    setNote(null);
    try {
      const result = await studioApi(business.id, "/logo/make", { method: "POST", body: { lettersOnly: true } });
      const option = result.options.find((item) => item.id === "letters");
      if (option) await choose(option);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const removeLogo = async () => {
    setBusy("remove");
    try {
      await studioApi(business.id, "/logo", { method: "DELETE" });
      setLogo(null);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    setBusy("save");
    setNote(null);
    try {
      const result = await studioApi(business.id, "/brand", { method: "POST", body: { colours, fonts, handle, tagline, logoShowsName: showsName, ready: true } });
      onSaved(result);
    } catch (reason) {
      setNote({ kind: "bad", text: reason.message });
      setBusy("");
    }
  };

  return (
    <section className={styles.panel}>
      <div className={styles.step}>
        <span className={styles.stepIcon}><Palette size={18} /></span>
        <div className={styles.grow}>
          <h2>{brand.ready ? "Your brand kit" : `Set up ${business.name}'s brand kit`}</h2>
          <p>Once, about a minute. Every post then carries your logo, colours and fonts, drawn exactly right.</p>
        </div>
        {onClose && <button type="button" className={personaStyles.ghost} onClick={onClose}><X size={15} />Close</button>}
      </div>

      <div className={styles.kit}>
        <div className={styles.kitSteps}>
          {/* 1 · Logo */}
          <div>
            <div className={styles.step}>
              <span className={styles.stepNumber}>1</span>
              <div><h3>Logo</h3><p>Have one? Upload it. No logo yet? We can make one with you.</p></div>
            </div>
            <input ref={fileBox} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
            {logo && !making ? (
              <div className={styles.logoHas}>
                <span className={styles.logoBox}><img src={logoUrl(business.id, logo.version)} alt={`${business.name} logo`} /></span>
                <div style={{ display: "grid", gap: 10 }}>
                  <div className={styles.row}>
                    <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => fileBox.current?.click()}>
                      {busy === "upload" ? <Loader2 className={personaStyles.spin} size={15} /> : <ImageUp size={15} />}Replace
                    </button>
                    <button type="button" className={personaStyles.secondary} disabled={Boolean(busy)} onClick={() => setMaking(true)}><Wand2 size={15} />Make a new one</button>
                    <button type="button" className={personaStyles.ghost} disabled={Boolean(busy)} onClick={() => void removeLogo()}><Trash2 size={14} />Remove</button>
                  </div>
                  <label className={styles.check}>
                    <input type="checkbox" checked={showsName} onChange={(event) => setShowsName(event.target.checked)} />
                    My logo already shows the name (don&apos;t type it beside the logo)
                  </label>
                </div>
              </div>
            ) : (
              <>
                <div className={styles.logoChoices}>
                  <button type="button" className={styles.start} disabled={Boolean(busy)} onClick={() => fileBox.current?.click()}>
                    <span className={styles.startIcon}>{busy === "upload" ? <Loader2 className={personaStyles.spin} size={20} /> : <ImageUp size={20} />}</span>
                    <strong>Upload my logo</strong><small>PNG with a see-through background works best.</small>
                  </button>
                  <button type="button" className={styles.start} aria-pressed={making} disabled={Boolean(busy) && busy !== "make"} onClick={() => setMaking(true)}>
                    <span className={styles.startIcon}><Sparkles size={20} /></span>
                    <strong>Make one for me</strong><small>The AI draws three symbols; your name is set in your font.</small>
                  </button>
                  <button type="button" className={styles.start} disabled={Boolean(busy)} onClick={() => void letters()}>
                    <span className={styles.startIcon}>{busy === "letters" || busy.startsWith("choose-letters") ? <Loader2 className={personaStyles.spin} size={20} /> : <Type size={20} />}</span>
                    <strong>Just use letters</strong><small>Your initials in your colours. Clean and instant.</small>
                  </button>
                </div>
                {logo && <button type="button" className={personaStyles.ghost} style={{ marginTop: 8 }} onClick={() => { setMaking(false); setOptions(null); }}><X size={14} />Keep my current logo</button>}
              </>
            )}
            {making && (
              <div className={styles.area}>
                <label className={styles.label} htmlFor="logo-idea">Anything you&apos;d like in it? (optional)</label>
                <div className={styles.row}>
                  <input id="logo-idea" className={cx(styles.input, styles.grow)} value={logoIdea} maxLength={200} placeholder="Like “a steaming dosa” or “a simple leaf”" onChange={(event) => setLogoIdea(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !busy) void make(); }} />
                  <button type="button" className={personaStyles.primary} disabled={Boolean(busy)} onClick={() => void make()}>
                    {busy === "make" ? <Loader2 className={personaStyles.spin} size={15} /> : options ? <RefreshCw size={15} /> : <Sparkles size={15} />}{options ? "Make three more" : "Make logos"}
                  </button>
                </div>
                {busy === "make" && <p className={styles.hint} style={{ marginTop: 8 }}>Drawing three logos… about 20 seconds.</p>}
                {options && (
                  <div className={styles.logoOptions}>
                    {options.map((option) => (
                      <button key={option.id} type="button" className={styles.logoOption} disabled={Boolean(busy)} onClick={() => void choose(option)}>
                        <span className={styles.logoPair}>
                          <span style={{ background: "#fff", border: "1px solid #eef0f4" }}><img src={option.dataUrl} alt="" /></span>
                          <span style={{ background: colours.primary }}><img src={option.dataUrl} alt="" /></span>
                        </span>
                        <strong>{busy === `choose-${option.id}` ? "Saving…" : option.source === "letters" ? "Letters · use this" : "Use this"}</strong>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2 · Colours */}
          <div>
            <div className={styles.step}>
              <span className={styles.stepNumber}>2</span>
              <div><h3>Colours</h3><p>{logo ? "Taken from your logo. Tap one to change it." : "Picked for your kind of business. Tap one to change it."}</p></div>
            </div>
            {suggested && (
              <p className={cx(personaStyles.notice)} style={{ alignItems: "center" }}>
                <span className={styles.swatches}>{Object.values(suggested).map((hex) => <span key={hex} className={styles.swatch} style={{ background: hex }} />)}</span>
                <span className={personaStyles.grow}>Your new logo has different colours.</span>
                <button type="button" className={personaStyles.secondary} onClick={() => { setColours(suggested); setSuggested(null); }}>Use the logo&apos;s colours</button>
              </p>
            )}
            <div className={styles.colours}>
              {COLOUR_FIELDS.map(([key, label, use]) => (
                <div key={key} className={styles.colour}>
                  <label>
                    <input type="color" value={colours[key]} onChange={(event) => setColours((current) => ({ ...current, [key]: event.target.value.toUpperCase() }))} aria-label={`${label} colour`} />
                    <span><strong>{label}</strong><small>{colours[key]}</small></span>
                  </label>
                  <span className={styles.hint}>{use}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 3 · Fonts */}
          <div>
            <div className={styles.step}>
              <span className={styles.stepNumber}>3</span>
              <div><h3>Fonts</h3><p>How your headlines look.</p></div>
            </div>
            <div className={styles.fonts}>
              {FONT_PAIRS.map((pair) => (
                <button key={pair.id} type="button" className={styles.font} aria-pressed={fonts === pair.id} onClick={() => setFonts(pair.id)}>
                  <b style={{ fontFamily: `"Studio ${pair.heading}", system-ui`, fontWeight: pair.headingWeight }}>Aa</b>
                  <span>{pair.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 4 · Name on posts */}
          <div>
            <div className={styles.step}>
              <span className={styles.stepNumber}>4</span>
              <div><h3>On every post</h3><p>Shown next to your logo, so people can find you.</p></div>
            </div>
            <div className={styles.fieldPair}>
              <div>
                <label className={styles.label} htmlFor="brand-handle">Your handle</label>
                <div className={styles.at}><span>@</span><input id="brand-handle" className={styles.input} value={handle} maxLength={40} placeholder="yourbusiness" onChange={(event) => setHandle(event.target.value.replace(/\s+/g, "").replace(/^@+/, ""))} /></div>
              </div>
              <div>
                <label className={styles.label} htmlFor="brand-tagline">Tagline (optional)</label>
                <input id="brand-tagline" className={styles.input} value={tagline} maxLength={60} placeholder="Like “Home-style South Indian food”" onChange={(event) => setTagline(event.target.value)} />
              </div>
            </div>
          </div>

          {note && <p className={cx(personaStyles.notice, personaStyles[note.kind])} role={note.kind === "bad" ? "alert" : "status"}>{note.text}</p>}
          <div className={styles.row}>
            <button type="button" className={styles.make} disabled={Boolean(busy)} onClick={() => void save()}>
              {busy === "save" ? <Loader2 className={personaStyles.spin} size={18} /> : <Check size={18} />}{brand.ready ? "Save brand kit" : "Looks good, start creating"}
            </button>
            {!logo && <span className={styles.hint}>No logo? Posts show your initials until you add one.</span>}
          </div>
        </div>

        <aside className={styles.preview} aria-label="Preview">
          <span className={styles.designImage}>
            {preview ? <img src={preview} alt="A sample post in your brand" /> : <span className={styles.shimmer} />}
          </span>
          <div className={styles.segments} style={{ justifySelf: "center" }}>
            {[["light", "Light"], ["dark", "Dark"], ["brand", "Colour"]].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>{label}</button>
            ))}
          </div>
          <small>A sample post. Your real posts get your own words.</small>
        </aside>
      </div>
    </section>
  );
}
