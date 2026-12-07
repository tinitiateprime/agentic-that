"use client";

import Link from "next/link";
import { BarChart3, BookUser, CalendarDays, Contact, LayoutGrid, TrendingUp, ClipboardList, FileSpreadsheet, Globe2, Home, LogOut, Menu, MessageCircle, MessageCircleMore, MonitorDown, PhoneCall, PlugZap, Send, Settings2, SquarePen, UserCog, Users, UsersRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CompanionBridgeBanner, CompanionBridgePill } from "./CompanionBridge";
import CompanionUpdateBanner from "./CompanionUpdateBanner";
import styles from "./product-shell.module.css";
import { BrandSymbol } from "./BrandMark";
import CompanySwitcher from "./CompanySwitcher";
import { isShellPath } from "./shell-routes";
import { isPersonaOnly } from "./access-catalog";

// Two levels. The slim rail on the left lists everything you can do; sections with
// sub-pages (Messages, Personas, More) open a second panel beside it. Everything else is one click.
const sections = [
  // Home starts with the business persona (its own home, or making one).
  { id: "apps", label: "Home", icon: Home, href: "/apps" },
  { id: "all-tools", label: "All tools", icon: LayoutGrid, href: "/apps/all", notPersonaOnly: true },
  { id: "connections", label: "Accounts", icon: PlugZap, href: "/config-manager", anyCapability: ["publishing.accounts.configure", "messaging.configure"] },
  {
    id: "messages",
    label: "Messages",
    icon: MessageCircleMore,
    capability: "messaging.view",
    children: [
      { id: "messaging", label: "Send to everyone", description: "One message, all channels", href: "/messaging", icon: Send },
      { id: "whatsapp", label: "WhatsApp", description: "Chats, contacts, templates", href: "/dashboard", icon: MessageCircle },
      { id: "telegram", label: "Telegram", description: "Chats, groups, channels", href: "/console", icon: MessageCircle },
    ],
  },
  // Publishing: one click opens its start page (upload and post, or a Google
  // Sheet); its pages show under it while you're in them.
  {
    id: "publish",
    label: "Publishing",
    icon: SquarePen,
    href: "/publishing",
    direct: true,
    notPersonaOnly: true,
    children: [
      { id: "publishing", label: "Upload and post", description: "Write, post and schedule", href: "/publishing/post", icon: SquarePen },
      { id: "publishing-sheet", label: "Google Sheet", description: "Schedule posts from a sheet", href: "/publishing/sheet", icon: FileSpreadsheet, capability: "publishing.view" },
    ],
  },
  // Personas: for the company, Home is its persona, so this shows only to a
  // person with their own login: their own calendar and posts.
  {
    id: "personas",
    label: "My posts",
    icon: Contact,
    href: "/personas",
    personaOnlyItem: true,
    // The company (Publishing view), or a person with their own login (only their own posts).
    anyCapability: ["publishing.view", "publishing.personas.self"],
    selfChildren: [
      { id: "personas-calendar", label: "My calendar", description: "Your niche and personal posts", href: "/personas", icon: CalendarDays },
      { id: "personas-manage", label: "My posts", description: "Add your posts and photos", href: "/personas/manage", icon: UserCog },
    ],
  },
  // Websites and Phone AI are hidden for now: remove "hidden" to show them again.
  { id: "website", label: "Websites", icon: Globe2, href: "/website-studio", hidden: true },
  // Contact Master on its own page; the same contacts are inside Groups too.
  { id: "contacts", label: "Contacts", icon: BookUser, href: "/contact-master" },
  { id: "groups", label: "Groups", icon: Users, href: "/group-manager" },
  { id: "phone", label: "Phone AI", icon: PhoneCall, href: "/phone-front-desk", hidden: true },
  { id: "content", label: "Activity", icon: ClipboardList, href: "/content-manager", anyCapability: ["publishing.view", "messaging.view"] },
  // Social Manager: post analytics across platforms (and, next, the inbox).
  { id: "social-manager", label: "Social Manager", icon: TrendingUp, href: "/social-manager" },
  // Every member of a company can read its reports.
  { id: "reports", label: "Reports", icon: BarChart3, href: "/workspace-reports" },
];

const moreChildren = [
  { id: "team", label: "Your team", description: "Invite people, set access", href: "/workspace-team", icon: UsersRound, capability: "workspace.team.manage" },
  { id: "companion", label: "Desktop helper", description: "Needed for social posting", href: "/companion/download", icon: MonitorDown },
  { id: "admin", label: "Admin Center", description: "Users, roles and workspaces", href: "/admin-center", icon: Settings2, admin: true },
];

export function billingLabel(user) {
  if (user?.billingStatus === "trialing" && !user.trialStartsAt) {
    return "Trial ready · starts with first service";
  }
  if (user?.billingStatus === "trialing" && user.trialEndsAt) {
    const days = Math.max(0, Math.ceil((new Date(user.trialEndsAt).getTime() - Date.now()) / 86_400_000));
    return `Free trial · ${days} day${days === 1 ? "" : "s"} left`;
  }
  if (user?.billingStatus === "expired") return "Free trial expired";
  if (user?.billingStatus === "past_due") return "Payment past due";
  if (user?.billingStatus === "payment_pending") return "Payment pending";
  return "";
}

// onNavigate is set by the frame host (ShellHost): menu links then open their screen in
// the frame instead of navigating this page. Inside the frame, this menu is hidden
// (html[data-framed]) and the page tells the host which item to highlight.
// Screens that need the desktop helper (Companion): only these show its banners.
const COMPANION_SCREENS = new Set(["publishing", "publishing-sheet", "social-manager", "connections", "all-tools", "content"]);

export default function ProductShell({ user, active = "apps", companionBridge, embedded = false, onNavigate, children }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const initial = String(user?.name || user?.email || "A").charAt(0).toUpperCase();
  const capabilities = Array.isArray(user?.capabilities) ? user.capabilities : [];
  // A person who only posts as their persona sees just their own Personas pages.
  const personaOnly = isPersonaOnly(capabilities);
  const allowed = (item) => (
    !(item.notPersonaOnly && personaOnly)
    && !(item.personaOnlyItem && !personaOnly)
    && (!item.capability || capabilities.includes(item.capability))
    && (!item.anyCapability || item.anyCapability.some((capability) => capabilities.includes(capability)))
    && (!item.admin || user?.isGlobalAdmin)
  );

  const hrefFor = (item) => {
    if (item.id === "connections") return capabilities.includes("messaging.configure")
      ? "/config-manager?service=messaging"
      : "/config-manager?service=publishing";
    // Without posting access, Publishing opens Create with AI.
    if (item.id === "publish") return capabilities.includes("publishing.view") ? "/publishing" : "/publishing/ai";
    if (item.id === "publishing") return capabilities.includes("publishing.view") ? "/publishing/post" : "/publishing/ai";
    if (item.id === "content") return capabilities.includes("messaging.view")
      ? "/content-manager?service=messaging"
      : "/content-manager?service=publishing";
    return item.href;
  };

  const visibleMore = moreChildren.filter(allowed);
  const railSections = [
    ...sections.filter((section) => !section.hidden && allowed(section)).map((section) => (
      // Personas: one link for the company; its own pages for a person with their own login.
      personaOnly && section.selfChildren ? { ...section, children: section.selfChildren }
      : section.children
      ? { ...section, children: section.children.filter(allowed).map((child) => (personaOnly && child.selfLabel ? { ...child, label: child.selfLabel, description: child.selfDescription } : child)) }
      : section
    )),
    { id: "more", label: "More", icon: null, children: visibleMore },
  ];

  const sectionOf = (id) => railSections.find((section) => section.id === id || section.children?.some((child) => child.id === id));
  const activeSection = sectionOf(active);
  // The second panel is a flyout: it opens when you click a section with sub-pages and
  // closes when you click anywhere else, press Escape, or pick a page.
  const [previewId, setPreviewId] = useState(null);
  const sidebarRef = useRef(null);
  const panelSection = railSections.find((section) => section.id === previewId && section.children?.length);

  useEffect(() => {
    if (!previewId) return undefined;
    const onPointerDown = (event) => {
      if (sidebarRef.current && !sidebarRef.current.contains(event.target)) setPreviewId(null);
    };
    const onKeyDown = (event) => { if (event.key === "Escape") setPreviewId(null); };
    // A click inside the frame doesn't reach this document; it moves focus out of this window.
    const onBlur = () => setPreviewId(null);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [previewId]);

  useEffect(() => {
    if (window.self === window.top || !active) return;
    window.parent.postMessage({ type: "agentic:active", active }, window.location.origin);
  }, [active]);

  async function signOut() {
    await Promise.allSettled([
      fetch("/api/platform-auth/logout", { method: "POST" }),
      fetch("/api/telegram/auth/session", { method: "DELETE" }),
      fetch("/api/whatsapp/auth/logout", { method: "POST" }),
    ]);
    window.sessionStorage.removeItem("agenticthat-publish-queue-session");
    window.sessionStorage.removeItem("agenticthat-publish-account-summary");
    window.location.href = "/";
  }

  const close = () => { setMenuOpen(false); setPreviewId(null); };

  // In the frame host, every workspace link in the menu (including the company
  // switcher's) opens in the frame. Other links, such as the home page, leave it.
  const openInFrame = (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target?.closest?.("a[href]");
    if (!anchor || (anchor.target && anchor.target !== "_self")) return;
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin || !isShellPath(url.pathname)) return;
    event.preventDefault();
    onNavigate(`${url.pathname}${url.search}${url.hash}`);
    close();
  };

  function ChildLink({ child, section }) {
    const Icon = child.icon;
    const on = active === child.id;
    return (
      <Link className={on ? styles.navActive : ""} href={hrefFor(child)} onClick={close} aria-current={on ? "page" : undefined} key={child.id}>
        <Icon size={18} />
        <span className={styles.navCopy}><strong>{child.label}</strong><small>{child.description}</small></span>
      </Link>
    );
  }

  const moreOpen = panelSection?.id === "more";

  // The bar across the top (like Google's): the company you're in on the
  // left, your account on the right. On phones both stay in the slide-out menu.
  const topBar = (
    <header className={styles.topBar} onClickCapture={onNavigate ? openInFrame : undefined}>
      <CompanySwitcher user={user} variant="bar" />
      <AccountMenu user={user} initial={initial} links={visibleMore} onSignOut={signOut} hrefFor={hrefFor} />
    </header>
  );

  return (
    <div className={`${styles.productShell} ${embedded ? styles.embedded : ""}`}>
      <header className={styles.mobileHeader}>
        <Link className={styles.mobileBrand} href="/apps"><span><BrandSymbol size={19} /></span><strong>AgenticThat</strong></Link>
        <button type="button" onClick={() => setMenuOpen((open) => !open)} aria-label="Toggle navigation" aria-expanded={menuOpen}>
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </header>

      {menuOpen && <button className={styles.sidebarBackdrop} type="button" aria-label="Close navigation" onClick={close} />}

      <aside ref={sidebarRef} className={`${styles.sidebar} ${menuOpen ? styles.sidebarOpen : ""}`} data-frame-host={onNavigate ? "" : undefined} onClickCapture={onNavigate ? openInFrame : undefined}>
        <nav className={styles.rail} aria-label="Main navigation">
          <Link className={styles.brandMark} href="/apps" onClick={close} title="AgenticThat home"><BrandSymbol size={20} /></Link>

          <div className={styles.railItems}>
            {railSections.filter((section) => section.id !== "more").map((section) => {
              const Icon = section.icon;
              const isActive = activeSection?.id === section.id;
              const open = panelSection?.id === section.id;
              const className = `${styles.railItem} ${isActive ? styles.railActive : ""} ${open && !isActive ? styles.railOpen : ""}`;
              const inlineOpen = open || isActive;
              return (
                <div key={section.id}>
                  {section.children && !section.direct ? (
                    <button type="button" className={className} aria-expanded={open} aria-current={isActive ? "page" : undefined} onClick={() => setPreviewId(open ? null : section.id)}>
                      <Icon size={21} /><span>{section.label}</span>
                    </button>
                  ) : (
                    <Link className={className} href={hrefFor(section)} aria-current={isActive ? "page" : undefined} onClick={close}>
                      <Icon size={21} /><span>{section.label}</span>
                    </Link>
                  )}
                  {inlineOpen && section.children && (
                    <div className={styles.inlineChildren}>
                      {section.children.map((child) => <ChildLink child={child} section={section} key={child.id} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Phones only: on wider screens the company and account are in the top bar. */}
          <div className={styles.railFooter}>
            {/* The company you are working in; click it to switch company (like Slack). */}
            <CompanySwitcher user={user} variant="rail" />
            <button type="button" className={`${styles.railItem} ${activeSection?.id === "more" ? styles.railActive : ""} ${moreOpen && activeSection?.id !== "more" ? styles.railOpen : ""}`} aria-expanded={moreOpen} onClick={() => setPreviewId(moreOpen ? null : "more")}>
              <span className={styles.accountAvatar}>{initial}</span><span>More</span>
            </button>
            {(moreOpen || activeSection?.id === "more") && (
              <div className={styles.inlineChildren}>
                {visibleMore.map((child) => <ChildLink child={child} section={null} key={child.id} />)}
                <button className={styles.signOut} type="button" onClick={signOut}><LogOut size={17} /><span>Sign out</span></button>
              </div>
            )}
          </div>
        </nav>

        {panelSection && (
          <nav className={styles.panel} aria-label={panelSection.label}>
            <h2>{panelSection.id === "more" ? "More" : panelSection.label}</h2>
            {panelSection.children.map((child) => <ChildLink child={child} section={panelSection} key={child.id} />)}
            {panelSection.id === "more" && (
              <>
                <CompanionBridgePill />
                <section className={styles.account} aria-label="Signed-in workspace">
                  <span className={styles.accountAvatar}>{initial}</span>
                  <span className={styles.accountCopy}>
                    <strong>{user?.name || "Your workspace"}</strong>
                    <small>{user?.businessName || user?.email || "Personal workspace"}</small>
                    {billingLabel(user) && <small>{billingLabel(user)}</small>}
                  </span>
                </section>
                <button className={styles.signOut} type="button" onClick={signOut}><LogOut size={17} /><span>Sign out</span></button>
              </>
            )}
          </nav>
        )}
      </aside>

      <div className={`${styles.productContent} ${onNavigate ? styles.hostContent : ""}`}>
        {topBar}
        {(companionBridge ?? COMPANION_SCREENS.has(active)) && <CompanionBridgeBanner />}
        {(companionBridge ?? COMPANION_SCREENS.has(active)) && <CompanionUpdateBanner />}
        {children}
      </div>
    </div>
  );
}

/** Your account, top right: who you're signed in as, team, desktop helper, admin and sign out. */
function AccountMenu({ user, initial, links, onSignOut, hrefFor }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => { if (wrapper.current && !wrapper.current.contains(event.target)) setOpen(false); };
    const onKeyDown = (event) => { if (event.key === "Escape") setOpen(false); };
    const onBlur = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    // A click inside the frame moves focus out of this window.
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [open]);

  return (
    <div className={styles.accountWrap} ref={wrapper}>
      <button
        type="button"
        className={styles.accountButton}
        aria-haspopup="menu"
        aria-expanded={open}
        title={user?.email ? `${user?.name || "Your account"} · ${user.email}` : "Your account"}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.accountAvatar}>{initial}</span>
      </button>
      {open && (
        <div className={styles.accountMenu} role="menu" aria-label="Your account">
          <div className={styles.accountHead}>
            <span className={`${styles.accountAvatar} ${styles.accountAvatarLarge}`}>{initial}</span>
            <span className={styles.accountCopy}>
              <strong>{user?.name || "Your account"}</strong>
              {user?.email && <small>{user.email}</small>}
              {billingLabel(user) && <small>{billingLabel(user)}</small>}
            </span>
          </div>
          {links.map((item) => {
            const Icon = item.icon;
            return (
              <Link key={item.id} role="menuitem" href={hrefFor(item)} className={styles.accountItem} onClick={() => setOpen(false)}>
                <Icon size={17} />
                <span><strong>{item.label}</strong><small>{item.description}</small></span>
              </Link>
            );
          })}
          <button type="button" role="menuitem" className={styles.signOut} onClick={onSignOut}><LogOut size={17} /><span>Sign out</span></button>
        </div>
      )}
    </div>
  );
}
