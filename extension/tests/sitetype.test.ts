import { describe, expect, it } from "vitest";
import { classify, readPageSignals, type PageSignals } from "../src/shared/sitetype";

const base: PageSignals = { host: "x.com", title: "", description: "", headings: "", ldTypes: [], ogType: "", hasCart: false, hasPrice: false, hasLogin: false, lang: "en" };
const c = (o: Partial<PageSignals>) => classify({ ...base, ...o });

describe("website type detection", () => {
  it("recognises educational sites from the address alone", () => expect(c({ host: "www.uonbi.ac.ke", title: "Home" }).type).toBe("educational"));
  it("recognises government sites", () => expect(c({ host: "www.kra.go.ke", title: "Tax portal for citizens" }).type).toBe("government"));
  it("recognises shops from cart and prices", () => expect(c({ host: "duka.co.ke", title: "Duka", hasCart: true, hasPrice: true }).type).toBe("commercial"));
  it("uses structured data", () => expect(c({ host: "x.org", title: "Kijani", ldTypes: ["Hospital"] }).type).toBe("healthcare"));
  it("recognises news", () => expect(c({ host: "daily.example", title: "Breaking news and headlines", ldTypes: ["NewsArticle"] }).type).toBe("news_media"));
  it("recognises banking", () => expect(c({ host: "kcb.example", title: "Loans, savings and mobile banking" }).type).toBe("finance"));
  it("falls back to other when there is no signal", () => { const d = c({ title: "Hello" }); expect(d.type).toBe("other"); expect(d.confidence).toBeLessThan(0.3); });
  it("explains itself", () => expect(c({ host: "shop.example", title: "Shop deals", hasCart: true }).reasons.length).toBeGreaterThan(0));
  it("the in-page reader is self-contained (it is serialised into the page)", () => {
    const src = readPageSignals.toString();
    expect(src).not.toMatch(/SITE_TYPES|RULES|classify|__name/);
  });
});
