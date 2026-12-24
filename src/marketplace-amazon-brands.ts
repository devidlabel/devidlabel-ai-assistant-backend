/**
 * What Amazon needs to know about each brand we sell: the name it accepts, who makes the goods and who answers for them
 * in the EU (GPSR). Every contact comes from a public source, from an invoice or from the account's own list of verified
 * manufacturers; see ops/amazon/gpsr-fix/contacts.json for the source of each one. Never a contact of ours for a brand
 * that is not ours. The address must be, letter by letter, the one of a record already in Seller Central (Account health,
 * General Product Safety Regulation): Amazon takes an address without a record as no address at all. An importer
 * answers for the goods but does not make them: it is never written as the maker. `origin` only where the shop's owner or
 * an invoice said so for the whole brand: otherwise the country recorded on the product, or in its supplier's list, counts,
 * and a product without one gets no new page.
 */
export type AmazonBrand = { name: string; maker: string; person: string; origin?: string; /** The shop's model field says too little: the title is the better source. */ namedByTitle?: true };

const brand = (name: string, maker: string, person = maker, origin?: string, namedByTitle?: true): AmazonBrand => ({ name, maker, person, ...(origin ? { origin } : {}), ...(namedByTitle ? { namedByTitle } : {}) });
const BRANDS: Record<string, AmazonBrand> = {
  "devid label": brand("Devid Label", "www.devidlabel.com", "devidlabel@hotmail.it", "IT"),
  "mc2 saint barth": brand("MC2 Saint Barth", "info@mc2saintbarth.com", "http://www.mc2saintbarth.com", "CN"),
  "refrigiwear": brand("Refrigiwear", "info@refrigiwear.com"),
  "k-way": brand("K-Way", "info@basicnet.it"),
  "colmar originals": brand("Colmar Originals", "infoedatabreach@mmcol.it", "amministrazionemmc@legalmail.it"),
  "replay": brand("Replay", "replayjeans.com", "info@replay.it"),
  "ecoalf": brand("ECOALF", "contacto@ecoalf.com"),
  "4b12": brand("4B12", "amministrazione@medusashoes.com", undefined, "IT"),
  "rains": brand("Rains", "www.rains.com", "mail@rains.com"),
  "g-star": brand("G-STAR", "support@g-star.com"),
  "fessura": brand("Fessura", "https://www.fessura.com"),
  "flower mountain": brand("Flower Mountain", "gspr@falc.biz", "http://www.falc.biz"),
  "puraai": brand("Puraai", "info@puraai.it", undefined, "CN"),
  "back70": brand("Back 70 streetwear", "office@back70.it", undefined, "CN", true),
  "peuterey": brand("Peuterey", "https://www.peuterey.com/it", "http://www.peuterey.it"),
  "distretto 12": brand("Distretto 12", "cs@distretto12.com"),
  "marcelo burlon - county of milan": brand("County Of Milan", "https://www.marceloburlon.eu"),
  "superga": brand("Superga", "https://www.superga.com"),
  "grace & mila": brand("Grace & Mila", "eshop@graceandmila.com", undefined, "CN"),
  "manila grace": brand("Manila Grace", "customer@manilagrace.com", "https://www.manilagrace.com"),
  "roy roger's workwear": brand("Roy Roger's", "info@royrogers.it", "https://www.royrogers.it"),
  "palm angels": brand("Palm Angels", "https://www.palmangels.com"),
  "red sox": brand("Red Sox", "info@rede.it", undefined, "IT"),
  "polo ralph lauren": brand("Polo Ralph Lauren", "https://www.ralphlauren.it"),
  "pro-keds": brand("Pro-Keds", "customercare@prokeds1949.com", "https://www.prokeds1949.com", "CN"),
  "montereggi": brand("Montereggi", "orfatti@orfatti.it", "https://shop.orfatti.it"),
  "ko samui": brand("Ko Samui", "www.apachefactory.com", undefined, "IT"),
  "sprayground": brand("Sprayground", "https://www.sprayground.com", "zes@zuccheroescimmie.it"),
  "goorin bros.": brand("Goorin Bros.", "support@goorin.com", "customerservice@313distribution.com"),
  "mou": brand("Mou", "moucustomerservices@artcrafts.it"),
  "verb to do": brand("Verb to do", "info@verbtodo.com"),
  "disclaimer": brand("Disclaimer", "info@modaeffe.it", "http://www.modaeffe.it"),
};
/** Pages of our own brand are ours in every country: they are made there, with their texts, not only offered on. */
export const isOwnBrand = (vendor: string | null | undefined): boolean => (vendor ?? "").trim().toLowerCase() === "devid label";
/** Where the current writer puts back, within the hour, a brand name Amazon refuses (tried on 2026-12-24): nothing is opened or written again there until it is gone. */
export const oldNamePutBack = (vendor: string | null | undefined, market: string): boolean => /^marcelo burlon/i.test((vendor ?? "").trim()) && (market === "DE" || market === "FR");
export const brandOf = (vendor: string | null | undefined): AmazonBrand | null => BRANDS[(vendor ?? "").trim().toLowerCase()] ?? null;
