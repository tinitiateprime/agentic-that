export const ACCESS_LEVELS = ["none", "view", "operate", "configure"];

export const CAPABILITY_CATALOG = Object.freeze({
  workspace: Object.freeze([
    "workspace.team.manage",
  ]),
  publishing: Object.freeze([
    "publishing.view",
    "publishing.content.create",
    "publishing.content.edit",
    "publishing.destinations.select",
    "publishing.submissions.create",
    "publishing.schedule.manage",
    "publishing.accounts.configure",
    "publishing.execute",
    // A person of the company who posts as one persona: only that persona's own
    // posts and calendar, nothing else in Publishing (no publishing.view).
    "publishing.personas.self",
  ]),
  scraping: Object.freeze([
    "scraping.view",
    "scraping.run",
    "scraping.analyze",
    "scraping.configure",
  ]),
  messaging: Object.freeze([
    "messaging.view",
    "messaging.operate",
    "messaging.configure",
  ]),
  website: Object.freeze([
    "website.view",
    "website.generate",
    "website.configure",
  ]),
});

export const CAPABILITY_KEYS = Object.freeze(Object.values(CAPABILITY_CATALOG).flat());

export const LIVE_ACCESS_CATALOG = Object.freeze({
  website: Object.freeze([
    "website.ai-website-studio",
  ]),
  messaging: Object.freeze([
    "messaging.whatsapp",
    "messaging.telegram",
    "messaging.ai-phone-front-desk",
  ]),
  publishing: Object.freeze([
    "publishing.instagram",
    "publishing.youtube",
    "publishing.facebook",
    "publishing.x",
    "publishing.linkedin",
    "publishing.reddit",
  ]),
  scraping: Object.freeze([
    "scraping.instagram",
    "scraping.facebook",
  ]),
});

export const ACCESS_RESOURCE_KEYS = Object.freeze([
  ...Object.keys(LIVE_ACCESS_CATALOG),
  ...Object.values(LIVE_ACCESS_CATALOG).flat(),
]);

export const SERVICE_AUDIENCE_RESOURCES = Object.freeze({
  telegram: Object.freeze(["messaging.telegram"]),
  publishing: LIVE_ACCESS_CATALOG.publishing,
  scraping: LIVE_ACCESS_CATALOG.scraping,
});

const publishingViewer = Object.freeze(["publishing.view"]);
const publishingUploader = Object.freeze([
  ...publishingViewer,
  "publishing.content.create",
  "publishing.content.edit",
  "publishing.destinations.select",
  "publishing.submissions.create",
]);
const publishingScheduler = Object.freeze([
  ...publishingViewer,
  "publishing.schedule.manage",
]);
const publishingManager = CAPABILITY_CATALOG.publishing;
const scrapingViewer = Object.freeze(["scraping.view"]);
const scrapingOperator = Object.freeze([
  ...scrapingViewer,
  "scraping.run",
  "scraping.analyze",
]);
const scrapingManager = CAPABILITY_CATALOG.scraping;
const messagingViewer = Object.freeze(["messaging.view"]);
const messagingOperator = Object.freeze([...messagingViewer, "messaging.operate"]);
const messagingManager = CAPABILITY_CATALOG.messaging;
const websiteViewer = Object.freeze(["website.view"]);
const websiteCreator = Object.freeze(["website.view", "website.generate"]);
const websiteManager = CAPABILITY_CATALOG.website;

function capabilityGrants(capabilities) {
  return capabilities.map((resourceKey) => Object.freeze({ resourceKey, accessLevel: "operate" }));
}

export const OPERATIONAL_ROLE_CATALOG = Object.freeze([
  Object.freeze({
    id: "role_workspace_owner",
    name: "Workspace Owner",
    description: "Manages the workspace team and has manager capability inside entitled modules.",
    capabilities: Object.freeze([
      ...CAPABILITY_CATALOG.workspace,
      ...CAPABILITY_CATALOG.publishing,
      ...CAPABILITY_CATALOG.scraping,
      ...CAPABILITY_CATALOG.messaging,
      ...CAPABILITY_CATALOG.website,
    ]),
  }),
  Object.freeze({ id: "role_publishing_viewer", name: "Publishing Viewer", description: "Read-only Publishing access.", capabilities: publishingViewer }),
  Object.freeze({ id: "role_publishing_uploader", name: "Content Uploader", description: "Creates content, selects destinations, and hands submissions to a Scheduler.", capabilities: publishingUploader }),
  Object.freeze({ id: "role_publishing_scheduler", name: "Scheduler", description: "Creates schedules and schedules submitted content without changing it.", capabilities: publishingScheduler }),
  Object.freeze({ id: "role_publishing_manager", name: "Publishing Manager", description: "Full Publishing operations and configuration.", capabilities: publishingManager }),
  Object.freeze({ id: "role_publishing_persona", name: "Persona (own posts only)", description: "A person of the company who posts as their persona: sees and adds only their own posts and calendar.", capabilities: Object.freeze(["publishing.personas.self"]) }),
  Object.freeze({ id: "role_scraping_viewer", name: "Scraping Viewer", description: "Views and exports workspace scraping results.", capabilities: scrapingViewer }),
  Object.freeze({ id: "role_scraping_operator", name: "Scraping Operator", description: "Runs scrapers, comparisons, and supported analysis.", capabilities: scrapingOperator }),
  Object.freeze({ id: "role_scraping_manager", name: "Scraping Manager", description: "Full Scraping operations and configuration.", capabilities: scrapingManager }),
  Object.freeze({ id: "role_messaging_viewer", name: "Messaging Viewer", description: "Read-only Messaging access.", capabilities: messagingViewer }),
  Object.freeze({ id: "role_messaging_operator", name: "Messaging Operator", description: "Operates workspace messaging.", capabilities: messagingOperator }),
  Object.freeze({ id: "role_messaging_manager", name: "Messaging Manager", description: "Full Messaging operations and configuration.", capabilities: messagingManager }),
  Object.freeze({ id: "role_website_viewer", name: "Website Viewer", description: "Views AI Website Studio projects and delivery status.", capabilities: websiteViewer }),
  Object.freeze({ id: "role_website_creator", name: "Website Creator", description: "Creates, delivers, retries, and monitors AI-generated websites.", capabilities: websiteCreator }),
  Object.freeze({ id: "role_website_manager", name: "Website Manager", description: "Full AI Website Studio operations and configuration.", capabilities: websiteManager }),
].map((role) => Object.freeze({
  ...role,
  grants: Object.freeze(capabilityGrants(role.capabilities)),
})));

export const OPERATIONAL_ROLE_IDS = Object.freeze(OPERATIONAL_ROLE_CATALOG.map((role) => role.id));

export const SERVICE_AUDIENCE_CAPABILITIES = Object.freeze({
  telegram: CAPABILITY_CATALOG.messaging,
  publishing: CAPABILITY_CATALOG.publishing,
  scraping: CAPABILITY_CATALOG.scraping,
});

// Public signup bundles are deliberately system-owned. They can grant module
// configuration, but global Admin Center access remains a separate flag.
export const SELF_SERVICE_ROLE_CATALOG = Object.freeze([
  Object.freeze({
    id: "role_self_website",
    name: "AI Website Studio access",
    description: "Generate, deliver, and publish complete AI-created business websites.",
    grants: Object.freeze([{ resourceKey: "website", accessLevel: "configure" }]),
  }),
  Object.freeze({
    id: "role_self_messaging",
    name: "Messaging access",
    description: "WhatsApp and Telegram messaging, operations, and account connections.",
    grants: Object.freeze([{ resourceKey: "messaging", accessLevel: "configure" }]),
  }),
  Object.freeze({
    id: "role_self_publishing",
    name: "Publishing access",
    description: "Create, schedule, publish, and configure all live publishing destinations.",
    grants: Object.freeze([{ resourceKey: "publishing", accessLevel: "configure" }]),
  }),
  Object.freeze({
    id: "role_self_scraping",
    name: "Scraping access",
    description: "Run and configure the live Instagram and Facebook scrapers.",
    grants: Object.freeze([{ resourceKey: "scraping", accessLevel: "configure" }]),
  }),
  Object.freeze({
    id: "role_self_full_access",
    name: "Full module access",
    description: "All currently live AI Website, Messaging, Publishing, and Scraping modules.",
    grants: Object.freeze([
      { resourceKey: "messaging", accessLevel: "configure" },
      { resourceKey: "publishing", accessLevel: "configure" },
      { resourceKey: "scraping", accessLevel: "configure" },
      { resourceKey: "website", accessLevel: "configure" },
    ]),
  }),
]);

export function accessLevelRank(level) {
  const rank = ACCESS_LEVELS.indexOf(level);
  return rank < 0 ? 0 : rank;
}

export function normalizeAccessLevel(level) {
  return ACCESS_LEVELS.includes(level) ? level : "none";
}

export function accessCategory(resourceKey) {
  return String(resourceKey || "").split(".")[0];
}

export function isKnownAccessResource(resourceKey) {
  return ACCESS_RESOURCE_KEYS.includes(resourceKey);
}

export function isKnownCapability(capability) {
  return CAPABILITY_KEYS.includes(capability);
}

export function capabilityModule(capability) {
  const category = String(capability || "").split(".")[0];
  return Object.hasOwn(CAPABILITY_CATALOG, category) ? category : "";
}

export function accessResourceForService(service) {
  if (!service?.category || !service?.slug) return "";
  if (service.category === "publishing") return `publishing.${service.platform || service.slug}`;
  if (service.category === "scraping") {
    return `scraping.${String(service.slug).replace(/-public-data$/, "")}`;
  }
  return `${service.category}.${service.slug}`;
}

export function accessSatisfies(actual, required) {
  return accessLevelRank(actual) >= accessLevelRank(required);
}

export function fullAccessMap(level = "configure") {
  return Object.fromEntries(ACCESS_RESOURCE_KEYS.map((key) => [key, normalizeAccessLevel(level)]));
}

export const PERSONA_SELF_CAPABILITY = "publishing.personas.self";
export const PERSONA_ROLE_ID = "role_publishing_persona";

/** Someone whose only Publishing access is their own persona (no Publishing view). */
export function isPersonaOnly(capabilities = []) {
  const list = Array.isArray(capabilities) ? capabilities : [];
  return list.includes(PERSONA_SELF_CAPABILITY) && !list.includes("publishing.view");
}
