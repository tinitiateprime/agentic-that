// Business types. A business persona is a restaurant, a clothing shop, a
// salon…; its type decides what AgenticThat asks when it's created, what its
// posts are about, how often it posts, and what each part of its solution
// (posts, link page, Google, website, WhatsApp, phone) is for.
//
// Pure data: shared by the website (forms, the persona home) and the server
// (the AI brief, the skill).

/**
 * @typedef {{ perWeek: number, times: string[] }} AppCadence
 * @typedef {{
 *   id: string, label: string, example: string,
 *   offeringsLabel: string, offeringsPlaceholder: string,
 *   audience: string, voice: string, avoid: string,
 *   themes: string[],
 *   cadence: Record<string, AppCadence>,
 *   uses: Record<string, string>,
 * }} BusinessType
 */

/** @type {BusinessType[]} */
export const BUSINESS_TYPES = [
  {
    id: "restaurant",
    label: "Restaurant or café",
    example: "South Indian restaurant in Koramangala, Bengaluru, known for ghee roast dosa",
    offeringsLabel: "Menu highlights",
    offeringsPlaceholder: "Ghee roast dosa; Filter coffee; Weekend thali (one per line, or separated by ;)",
    audience: "Families, office-goers and food lovers who live or work nearby.",
    voice: "Warm and inviting, like the owner greeting regulars at the door. Simple words, a little mouth-watering.",
    avoid: "Never invent prices, offers or opening hours. No health claims about food. Never criticise other restaurants.",
    themes: ["Dish of the day", "Behind the kitchen", "Offers and festival specials", "Happy customers and reviews", "Our story and our people"],
    cadence: {
      instagram: { perWeek: 5, times: ["12:00"] },
      facebook: { perWeek: 3, times: ["18:30"] },
      x: { perWeek: 2, times: ["11:30"] },
    },
    uses: {
      posts: "Dishes, specials and kitchen stories, timed before lunch and dinner",
      link: "Menu, order on WhatsApp, call to book, directions",
      google: "Your map pin, hours and reviews where people search for food nearby",
      website: "Menu, gallery, location and table booking",
      whatsapp: "Orders, table bookings and today's specials",
      phone: "Answers calls about hours, bookings and the menu",
    },
  },
  {
    id: "clothing",
    label: "Clothing or fashion shop",
    example: "Women's ethnic wear boutique in Jaipur with handblock-printed kurtas",
    offeringsLabel: "What you sell",
    offeringsPlaceholder: "Handblock kurtas; Cotton sarees; Festive sets (one per line, or separated by ;)",
    audience: "Shoppers who care about style, fit and value, nearby and online.",
    voice: "Stylish and friendly, like a shop assistant who loves helping people put an outfit together.",
    avoid: "Never invent prices, discounts or stock. No body shaming. Never copy other brands' photos or names.",
    themes: ["New arrivals", "Outfit ideas and styling tips", "Sale and festive offers", "Customer looks and reviews", "How it's made"],
    cadence: {
      instagram: { perWeek: 6, times: ["19:00"] },
      facebook: { perWeek: 3, times: ["13:00"] },
      youtube: { perWeek: 1, times: ["18:00"] },
    },
    uses: {
      posts: "New arrivals, outfit ideas and offers, in the evening when people browse",
      link: "Shop the catalogue, ask on WhatsApp, visit the store",
      google: "Your store on the map, hours and reviews for people shopping nearby",
      website: "Collections, size guide, store location",
      whatsapp: "Catalogue, sizes and stock questions, order updates",
      phone: "Answers calls about stock, sizes and store hours",
    },
  },
  {
    id: "salon",
    label: "Salon, spa or beauty",
    example: "Unisex salon in Pune for haircuts, colour and bridal makeup",
    offeringsLabel: "Services",
    offeringsPlaceholder: "Haircut and styling; Hair colour; Bridal makeup (one per line, or separated by ;)",
    audience: "People nearby who want to look and feel their best, and brides-to-be.",
    voice: "Friendly and confident, like a favourite stylist: practical tips, a little glamour.",
    avoid: "Never invent prices or offers. No medical or skin-treatment promises. Never share a client's photo without their consent.",
    themes: ["Before and after", "Care tips", "Trending looks", "Offers and packages", "Meet the team"],
    cadence: {
      instagram: { perWeek: 5, times: ["18:00"] },
      facebook: { perWeek: 3, times: ["12:30"] },
    },
    uses: {
      posts: "Transformations, care tips and offers",
      link: "Book an appointment, WhatsApp, call, directions",
      google: "Your salon on the map with reviews and hours",
      website: "Services, price list, gallery and booking",
      whatsapp: "Appointment booking and reminders",
      phone: "Takes appointment requests and answers questions about services",
    },
  },
  {
    id: "fitness",
    label: "Gym or fitness studio",
    example: "Women-only gym in Hyderabad with strength training and Zumba",
    offeringsLabel: "Classes and plans",
    offeringsPlaceholder: "Strength training; Zumba; Personal training (one per line, or separated by ;)",
    audience: "Busy people nearby who want to get fit and stay consistent.",
    voice: "Energetic and encouraging, like a coach who believes in every member.",
    avoid: "Never promise weight loss or medical results. No body shaming. Never invent fees or offers.",
    themes: ["Workout tips", "Member stories", "Class schedule and events", "Nutrition basics", "Offers and trial classes"],
    cadence: {
      instagram: { perWeek: 6, times: ["07:00"] },
      facebook: { perWeek: 3, times: ["19:00"] },
      youtube: { perWeek: 1, times: ["18:00"] },
    },
    uses: {
      posts: "Workout tips, member stories and class updates",
      link: "Book a trial, WhatsApp, call, directions",
      google: "Your gym on the map with reviews and hours",
      website: "Classes, plans, trainers and a trial sign-up",
      whatsapp: "Trial bookings, class reminders and renewals",
      phone: "Answers calls about plans, timings and trials",
    },
  },
  {
    id: "shop",
    label: "Shop or local store",
    example: "Organic grocery store in Chennai with home delivery",
    offeringsLabel: "What you sell",
    offeringsPlaceholder: "Fresh vegetables; Cold-pressed oils; Millet snacks (one per line, or separated by ;)",
    audience: "Households and regular shoppers nearby.",
    voice: "Helpful and neighbourly, like a shopkeeper who knows every regular by name.",
    avoid: "Never invent prices, stock or delivery times. No health claims about products.",
    themes: ["New in store", "Tips and how-tos", "Offers of the week", "Happy customers", "Behind the counter"],
    cadence: {
      instagram: { perWeek: 4, times: ["10:00"] },
      facebook: { perWeek: 4, times: ["17:30"] },
    },
    uses: {
      posts: "New stock, weekly offers and tips",
      link: "Order on WhatsApp, call, directions",
      google: "Your store on the map with hours and reviews",
      website: "Products, delivery area and contact",
      whatsapp: "Orders, delivery updates and offers",
      phone: "Answers calls about stock, orders and hours",
    },
  },
  {
    id: "services",
    label: "Professional service or coaching",
    example: "Placement coaching institute in Delhi for freshers and career switchers",
    offeringsLabel: "Services",
    offeringsPlaceholder: "Resume review; Interview coaching; Weekend batches (one per line, or separated by ;)",
    audience: "People who need this expertise and want someone they can trust.",
    voice: "Knowledgeable and approachable: clear advice, real examples, no jargon.",
    avoid: "Never guarantee results. Never invent fees, numbers or client names.",
    themes: ["Expert tips", "Client success stories", "Common mistakes", "Offers and batches", "Our team"],
    cadence: {
      linkedin: { perWeek: 4, times: ["09:30"] },
      instagram: { perWeek: 3, times: ["19:00"] },
      facebook: { perWeek: 2, times: ["13:00"] },
    },
    uses: {
      posts: "Tips, success stories and new batches",
      link: "Book a call, WhatsApp, visit the office",
      google: "Your office on the map with reviews",
      website: "Services, results, team and an enquiry form",
      whatsapp: "Enquiries, follow-ups and reminders",
      phone: "Answers enquiries and takes call-back requests",
    },
  },
  {
    id: "other",
    label: "Other business",
    example: "Pet grooming and boarding in Kochi",
    offeringsLabel: "What you offer",
    offeringsPlaceholder: "One per line, or separated by ;",
    audience: "Customers who need what the business offers.",
    voice: "Friendly, clear and helpful.",
    avoid: "Never invent prices, offers, facts or reviews.",
    themes: ["What we offer", "Tips", "Offers", "Happy customers", "Behind the scenes"],
    cadence: {
      instagram: { perWeek: 4, times: ["18:00"] },
      facebook: { perWeek: 3, times: ["13:00"] },
    },
    uses: {
      posts: "What you offer, tips and offers",
      link: "WhatsApp, call, directions and your links",
      google: "Your business on the map with reviews and hours",
      website: "What you offer, gallery and contact",
      whatsapp: "Enquiries and orders",
      phone: "Answers calls and takes messages",
    },
  },
];

const byId = new Map(BUSINESS_TYPES.map((type) => [type.id, type]));

/** The business type, or "Other business" when it isn't known. */
export function businessType(id) {
  return byId.get(String(id || "")) || byId.get("other");
}

export function isBusinessType(id) {
  return byId.has(String(id || ""));
}

/** What the website needs to show the types (the form and the home page). */
export function businessTypeChoices() {
  return BUSINESS_TYPES.map(({ id, label, example, offeringsLabel, offeringsPlaceholder, themes, uses }) => ({ id, label, example, offeringsLabel, offeringsPlaceholder, themes, uses }));
}
