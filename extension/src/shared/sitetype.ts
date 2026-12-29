/** Website type detection. Runs in the browser on signals read from the page (title, description, headings, JSON-LD types, a few DOM hints);
 *  nothing here is sent anywhere until the owner confirms the type. Scores are additive and transparent so the popup can say why. */
export const SITE_TYPES = {
  commercial: "Commercial / e-commerce", educational: "Educational", government: "Government / public sector", nonprofit: "Non-profit / NGO",
  news_media: "News and media", healthcare: "Healthcare", finance: "Banking and finance", technology: "Technology / SaaS",
  community: "Social / community", entertainment: "Entertainment and gaming", travel: "Travel and hospitality", personal: "Personal / portfolio", other: "Other",
} as const;
export type SiteType = keyof typeof SITE_TYPES;

export interface PageSignals { host: string; title: string; description: string; headings: string; ldTypes: string[]; ogType: string; hasCart: boolean; hasPrice: boolean; hasLogin: boolean; lang: string }
export interface Detection { type: SiteType; confidence: number; ranked: { type: SiteType; score: number }[]; reasons: string[] }

const RULES: Record<Exclude<SiteType, "other">, { words: RegExp; ld: RegExp; tld?: RegExp }> = {
  commercial: { words: /\b(shop|store|cart|checkout|buy|sale|deals?|products?|order|delivery|price|boutique|marketplace|retail|add to (cart|bag|basket))\b/i, ld: /(Product|Offer|Store|OnlineStore|Organization|LocalBusiness|Restaurant|Brand)/ },
  educational: { words: /\b(university|college|school|academy|campus|students?|admissions?|courses?|curriculum|lecturers?|faculty|e-?learning|tuition|scholarships?)\b/i, ld: /(EducationalOrganization|CollegeOrUniversity|School|Course)/, tld: /(\.edu(\.[a-z]{2})?|\.ac\.[a-z]{2}|\.sch\.[a-z]{2}|\.sc\.ke)$/i },
  government: { words: /\b(government|ministry|county|municipal(ity)?|public service|parliament|state house|citizens?|e-?citizen|tax authority|department of)\b/i, ld: /(GovernmentOrganization|GovernmentOffice|GovernmentService)/, tld: /(\.gov(\.[a-z]{2})?|\.go\.[a-z]{2}|\.mil)$/i },
  nonprofit: { words: /\b(donate|donation|charity|foundation|ngo|non-?profit|volunteer|our mission|humanitarian|fundrais\w+)\b/i, ld: /(NGO|Nonprofit)/ },
  news_media: { words: /\b(news|breaking|headlines|editorial|journalist|opinion|newsroom|press|latest stories|subscribe to our newsletter)\b/i, ld: /(NewsArticle|NewsMediaOrganization|Article|BlogPosting|ReportageNewsArticle)/ },
  healthcare: { words: /\b(hospital|clinic|doctors?|patients?|health ?care|pharmacy|medical|appointments?|dental|wellness|diagnos\w+)\b/i, ld: /(MedicalOrganization|Hospital|Physician|MedicalClinic|Pharmacy|Dentist)/ },
  finance: { words: /\b(bank|banking|loans?|insurance|invest\w*|mortgage|savings|credit|sacco|forex|wallet|mobile money|pension|fintech)\b/i, ld: /(BankOrCreditUnion|FinancialService|InsuranceAgency|BankAccount)/ },
  technology: { words: /\b(software|saas|api|developers?|cloud|platform|devops|open source|documentation|dashboard|integrations?|ai|machine learning|startup)\b/i, ld: /(SoftwareApplication|WebApplication|MobileApplication|TechArticle)/, tld: /\.(io|dev|ai|tech|app)$/i },
  community: { words: /\b(community|forum|members?|discussions?|social network|follow|groups?|threads?|profiles?|join the conversation)\b/i, ld: /(DiscussionForumPosting|SocialMediaPosting|ProfilePage)/ },
  entertainment: { words: /\b(games?|gaming|movies?|music|streaming|watch|episodes?|tickets|concerts?|podcasts?|esports|playlist)\b/i, ld: /(VideoGame|Movie|MusicRecording|TVSeries|MusicAlbum|VideoObject)/ },
  travel: { words: /\b(hotels?|resorts?|flights?|bookings?|tours?|safaris?|travel|destinations?|holiday|accommodation|car hire|itinerary)\b/i, ld: /(Hotel|LodgingBusiness|TravelAgency|TouristAttraction|Flight|TouristTrip)/ },
  personal: { words: /\b(portfolio|my blog|about me|resume|curriculum vitae|freelance|hire me|personal website)\b/i, ld: /(Person|ProfilePage)/ },
};

export function classify(sig: PageSignals): Detection {
  const score = new Map<SiteType, number>();
  const why = new Map<SiteType, string[]>();
  const add = (t: SiteType, n: number, reason: string) => { score.set(t, (score.get(t) ?? 0) + n); (why.get(t) ?? why.set(t, []).get(t)!).push(reason); };
  const text = `${sig.title} ${sig.description} ${sig.headings} ${sig.host}`;
  for (const [t, r] of Object.entries(RULES) as [Exclude<SiteType, "other">, (typeof RULES)[keyof typeof RULES]][]) {
    if (r.tld?.test(sig.host)) add(t, 6, `the address ends like a ${SITE_TYPES[t].toLowerCase()} site`);
    const hits = new Set((text.match(new RegExp(r.words.source, "gi")) ?? []).map((h) => h.toLowerCase()));
    if (hits.size) add(t, Math.min(6, hits.size * 1.5), `mentions ${[...hits].slice(0, 3).join(", ")}`);
    if (sig.ldTypes.some((x) => r.ld.test(x)) && !(t === "commercial" && sig.ldTypes.every((x) => /^(Organization|LocalBusiness|Brand)$/.test(x)))) add(t, 5, "structured data describes it that way");
  }
  if (sig.hasCart) add("commercial", 5, "has a cart or checkout");
  if (sig.hasPrice) add("commercial", 2, "shows prices");
  if (/^(article|blog)$/i.test(sig.ogType)) add("news_media", 2, "page is marked as an article");
  if (/^(product|og:product)/i.test(sig.ogType)) add("commercial", 3, "page is marked as a product");
  if (/\.org(\.[a-z]{2})?$/i.test(sig.host)) add("nonprofit", 2, "uses a .org address");
  const ranked = [...score.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([type, n]) => ({ type, score: Math.round(n * 10) / 10 }));
  if (!ranked.length || ranked[0].score < 3) return { type: "other", confidence: 0.2, ranked: ranked.slice(0, 3), reasons: ["not enough clear signals on this page"] };
  const top = ranked[0], second = ranked[1]?.score ?? 0;
  return { type: top.type, confidence: Math.min(0.95, Math.round((0.45 + (top.score - second) / (top.score + second + 4) + Math.min(0.25, top.score / 40)) * 100) / 100), ranked: ranked.slice(0, 4), reasons: why.get(top.type)?.slice(0, 3) ?? [] };
}

/** Runs inside the page via chrome.scripting.executeScript: returns plain data only (no DOM nodes). Self-contained on purpose. */
export function readPageSignals(): PageSignals {
  const q = (s: string) => document.querySelector(s);
  const meta = (n: string) => q(`meta[name="${n}"],meta[property="${n}"]`)?.getAttribute("content") ?? "";
  const ld: string[] = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") { const o = v as Record<string, unknown>; const t = o["@type"]; if (typeof t === "string") ld.push(t); else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && ld.push(x)); walk(o["@graph"]); } };
      walk(JSON.parse(s.textContent ?? "null"));
    } catch { /* malformed JSON-LD is ignored */ }
  });
  const heads = [...document.querySelectorAll("h1,h2,nav a")].slice(0, 40).map((h) => (h.textContent ?? "").trim().slice(0, 60)).join(" ");
  const hasCart = !!q('[href*="cart" i],[href*="checkout" i],[class*="cart" i],[id*="cart" i],[aria-label*="cart" i],button[name="add-to-cart"]');
  const hasPrice = !!q('[itemprop="price"],[class*="price" i],[data-price]') || /\b(KES|KSh|USD|\$|€|£)\s?\d/.test(document.body?.innerText.slice(0, 4000) ?? "");
  const hasLogin = !!q('input[type="password"],a[href*="login" i],a[href*="sign-in" i]');
  return { host: location.hostname, title: document.title.slice(0, 160), description: (meta("description") || meta("og:description")).slice(0, 300), headings: heads, ldTypes: ld.slice(0, 20), ogType: meta("og:type"), hasCart, hasPrice, hasLogin, lang: document.documentElement.lang || "" };
}
