// Builds the Amazon IT listing spec for Devid Label Mirtos chino pants (parent + color x size children).
const M = "APJ6JRA9NG5V4";
const B = "https://cdn.shopify.com/s/files/1/1014/1545/3013/files/";
const SIZES = ["42", "44", "46", "48", "50", "52", "54"];
const COUNTRY = process.env.MIRTOS_COUNTRY || "AL";
const PRICE = 119.9;
const COLORS = [
  { k: "NERO", s: "Nero", sku: "DL_MIRTOS NERO", c: "Nero", fam: "A", img: "devid-label-mirtos-pantalone-chino-skinny-nero-dl-mirtos-nero-foto-", n: 5, q: [2,4,3,6,6,1,1], pair: "Il nero è il colore jolly del guardaroba: perfetto con camicie bianche, maglieria, polo e giacche, da sneakers a mocassini." },
  { k: "MILITARY", s: "Verde", sku: "DL_MIRTOS MILITARY", c: "Verde militare", fam: "A", img: "devid-label-mirtos-pantalone-chino-skinny-dl-mirtos-military-foto-", n: 5, q: [2,4,2,5,5,2,1], pair: "Il verde militare dà carattere al look: abbinalo a bianco, beige, nero o denim, con sneakers o anfibi." },
  { k: "CALCE", s: "Beige", sku: "DL_MIRTOS CALCE", c: "Beige", fam: "A", img: "devid-label-mirtos-pantalone-chino-skinny-beige-dl-mirtos-calce-foto-", n: 4, q: [1,4,3,3,6,1,2], pair: "Il beige è sempre elegante e luminoso: ideale con blu navy, bianco, azzurro e verde oliva." },
  { k: "BIANCO", s: "Bianco", sku: "DL_MIRTOS BIANCO", c: "Bianco", fam: "A", img: "devid-label-mirtos-pantalone-chino-skinny-bianco-dl-mirtos-bianco-foto-", n: 2, q: [1,0,2,4,6,2,2], pair: "Il bianco è fresco e di tendenza: perfetto con blu navy, azzurro, polo colorate e sneakers bianche." },
  { k: "BLU NAVY", s: "Blu", sku: "DL_MIRTOS BLU NAVY", c: "Blu navy", fam: "A", img: "devid-label-mirtos-pantalone-chino-skinny-blu-navy-dl-mirtos-blu-navy-foto-", n: 5, q: [1,3,4,3,6,1,2], pair: "Il blu navy è il classico intramontabile: ottimo con bianco, grigio, beige e camicie chiare, anche con blazer." },
  { k: "MATTONE", s: "Marrone", sku: "DL_MIRTOS MATTONE", c: "Mattone", fam: "A", img: "devid-label-mirtos-pantalone-chino-skinny-dl-mirtos-mattone-foto-", n: 4, q: [1,2,1,2,2,1,1], pair: "Il mattone è una tinta calda e originale: abbinalo a bianco, blu navy, denim e toni neutri." },
  { k: "BLU", s: "Blu", sku: "DL_MIRTOS_14004-BLU", c: "Blu", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-blu-dl-mirtos-14004-blu-foto-", n: 5, q: [0,5,3,5,6,2,1], pair: "Il blu intenso si abbina con bianco, grigio, beige e denim, con sneakers, mocassini o blazer." },
  { k: "CARTADAZUCCHERO", s: "Blu", sku: "DL_MIRTOS_14004-CARTADAZUCCHERO", c: "Carta da zucchero", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-dl-mirtos-14004-cartadazucchero-foto-", n: 6, q: [2,3,5,5,6,4,2], pair: "La tonalità carta da zucchero è fresca e raffinata: si abbina a bianco, beige, blu navy, grigio chiaro e denim." },
  { k: "NEWTABACCO", s: "Marrone", sku: "DL_MIRTOS_14004-NEWTABACCO", c: "New tabacco", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-dl-mirtos-14004-newtabacco-foto-", n: 5, q: [2,6,6,9,7,6,3], pair: "Il tabacco è caldo e attuale: perfetto con bianco, beige, blu navy, denim e nero." },
  { k: "GRIGIOSC", s: "Grigio", sku: "DL_MIRTOS_14004-GRIGIOSC", c: "Grigio scuro", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-grigio-dl-mirtos-14004-grigiosc-foto-", n: 5, q: [2,5,5,9,7,6,3], pair: "Il grigio scuro è versatile e moderno: si abbina a bianco, nero, denim e blu navy, dal casual al più curato." },
  { k: "CAMEL", s: "Marrone", sku: "DL_MIRTOS_14004-CAMEL", c: "Cammello", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-camel-dl-mirtos-14004-camel-foto-", n: 6, q: [1,4,6,5,6,5,2], pair: "Il colore cammello è naturale e caldo: ottimo con bianco, blu navy, verde oliva e denim." },
  { k: "VERDEPOLVERE", s: "Verde", sku: "DL_MIRTOS_14004-VERDEPOLVERE", c: "Verde salvia", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-verde-dl-mirtos-14004-verdepolvere-foto-", n: 6, q: [2,4,4,6,6,4,1], pair: "Il verde salvia è delicato e di stagione: perfetto con t-shirt, camicie chiare, maglieria leggera e sneakers." },
  { k: "VERDEARMY", s: "Verde", sku: "DL_MIRTOS_14004-VERDEARMY", c: "Verde army", fam: "B", img: "devid-label-mirtos-pantalone-chino-skinny-verde-dl-mirtos-14004-verdearmy-foto-", n: 6, q: [2,6,6,7,9,6,3], pair: "Il verde army è deciso ma facile da abbinare: con bianco, beige, nero, grigio o denim, per look casual e urban." },
];
const t = (value) => [{ value, language_tag: "it_IT", marketplace_id: M }];
const v = (value) => [{ value, marketplace_id: M }];
const KEYWORDS = "pantalone chino uomo slim, pantaloni uomo eleganti casual, chinos skinny cotone elasticizzato, pantalone uomo quattro stagioni, regalo per lui, pantaloni uomo estivi invernali, pantalone aderente uomo";
function bullets(col) {
  const b3 = col.fam === "A"
    ? "DETTAGLI DI CARATTERE: gabardina di cotone sostenuta con microrotture sul davanti, taschino a filo sul lato destro, tasche posteriori a filo. Chiusura con bottone e zip, passanti per cintura e fondo rifinito."
    : "DETTAGLIO DISTINTIVO DEVID LABEL: rivetto tono su tono sotto la zip, chiusura con bottone e zip coperta, tasche laterali oblique e tasche posteriori a filetto, passanti per cintura e fondo gamba rifinito.";
  return [
    "VESTIBILITÀ SKINNY, LINEA PULITA: chino aderente e slanciato su tutta la gamba, senza stringere. Un taglio moderno che sta bene con sneakers, mocassini e polacchini.",
    "COTONE STRETCH 4 STAGIONI: 97% cotone e 3% elastan. Tessuto morbido e resistente con la giusta elasticità per muoversi liberamente, comodo dalla mattina alla sera in ogni stagione.",
    b3,
    "COLORE " + col.c.toUpperCase() + ": " + col.pair,
    "DESIGNED IN ITALY: pantalone uomo Devid Label, taglie italiane dalla 42 alla 54. Verifica la tua misura nella tabella taglie prima dell'acquisto."
  ];
}
function description(col) {
  const intro = col.fam === "A"
    ? "Il chino Mirtos di Devid Label è realizzato in gabardina di cotone sostenuta, leggermente elasticizzata, con microrotture sul davanti, taschino a filo sul lato destro e tasche posteriori a filo. La vestibilità slim regolare e il tessuto quattro stagioni lo rendono un capo da avere sempre nell'armadio."
    : "Il chino Mirtos di Devid Label interpreta il classico pantalone in chiave skinny e contemporanea. Il cotone stretch (97% cotone, 3% elastan) è morbido e leggero, adatto a tutte le stagioni, e il rivetto tono su tono sotto la zip è il dettaglio che lo rende riconoscibile.";
  return "<p>" + intro + "</p><p><strong>Colore " + col.c + ".</strong> " + col.pair + "</p><p>Composizione: 97% cotone, 3% elastan. Chiusura con bottone e zip, passanti per cintura. Taglie italiane 42-54. Designed in Italy.</p>";
}
function common(col) {
  const a = {
    brand: t("Devid Label"),
    manufacturer: t("M.A.R.E. S.R.L."),
    model_name: t("Mirtos"),
    country_of_origin: v(COUNTRY),
    fabric_type: t("97% cotone, 3% elastan"),
    material: [{ value: "Cotone", language_tag: "it_IT", marketplace_id: M }, { value: "Elastan", language_tag: "it_IT", marketplace_id: M }],
    bullet_point: bullets(col).map((value) => ({ value, language_tag: "it_IT", marketplace_id: M })),
    product_description: t(description(col)),
    generic_keyword: t(KEYWORDS),
    target_gender: v("male"),
    department: t("Uomo"),
    age_range_description: t("Adulto"),
    fit_type: t("Skinny"),
    pants_form_type: v("chino_pants"),
    fabric_stretchability: v("stretchable"),
    care_instructions: t("Lavaggio in lavatrice a 30 gradi, non candeggiare, stirare a bassa temperatura"),
    number_of_items: v(1),
    item_package_quantity: v(1),
    supplier_declared_has_product_identifier_exemption: v(true),
    gpsr_safety_attestation: v(true),
    gpsr_manufacturer_reference: [{ gpsr_manufacturer_email_address: "devidlabel@hotmail.it", marketplace_id: M }],
    dsa_responsible_party_address: v("devidlabel@hotmail.it"),
    variation_theme: [{ name: "COLOR/SIZE" }],
    item_type_name: t("Pantaloni casual"),
    outer: [{ material: [{ value: "Cotone", language_tag: "it_IT" }], marketplace_id: M }],
    water_resistance_level: v("not_water_resistant"),
    leg: [{ style: [{ value: "Skinny", language_tag: "it_IT" }], marketplace_id: M }],
    closure: [{ type: [{ value: "Bottone", language_tag: "it_IT" }, { value: "Cerniera", language_tag: "it_IT" }], marketplace_id: M }],
    style: t("Chino"),
    special_size_type: t("Standard"),
    rise: [{ style: [{ value: "Vita media", language_tag: "it_IT" }], marketplace_id: M }],
    weave_type: t("Twill"),
    list_price: [{ currency: "EUR", value_with_tax: PRICE, marketplace_id: M }],
  };
  return a;
}
const items = [];
const parentSku = "DL_MIRTOS_PARENT";
const p0 = common(COLORS[0]);
delete p0.color; delete p0.gpsr_safety_attestation;
p0.item_name = t("Devid Label Mirtos Pantaloni Uomo Chino Skinny in Cotone Stretch 4 Stagioni, Vestibilità Slim, Designed in Italy");
p0.bullet_point = bullets({ fam: "B", c: "in tante tonalità", pair: "Disponibile in 13 colori, dal nero al blu navy, dal beige al verde salvia: scegli la tinta che preferisci e abbinala a sneakers, mocassini, camicie e maglieria." }).map((value) => ({ value, language_tag: "it_IT", marketplace_id: M }));
p0.parentage_level = v("parent");
items.push({ sku: parentSku, productType: "PANTS", attributes: p0 });
for (const col of COLORS) {
  SIZES.forEach((sz, i) => {
    if (!col.q[i]) return;
    const a = common(col);
    a.item_name = t("Devid Label Pantaloni Uomo Mirtos Chino Skinny Cotone Stretch 4 Stagioni - " + col.c + " - Taglia " + sz);
    a.color = [{ value: col.c, standardized_values: [col.s], language_tag: "it_IT", marketplace_id: M }];
    a.bottoms_size = [{ size_system: "as6", size_class: "numeric", size: "numeric_" + sz, body_type: "regular", height_type: "regular", marketplace_id: M }];
    a.parentage_level = v("child");
    a.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: parentSku, marketplace_id: M }];
    a.main_product_image_locator = [{ media_location: B + col.img + "01.jpg", marketplace_id: M }];
    for (let k = 2; k <= Math.min(col.n, 9); k++) a["other_product_image_locator_" + (k - 1)] = [{ media_location: B + col.img + String(k).padStart(2, "0") + ".jpg", marketplace_id: M }];
    a.condition_type = v("new_new");
    a.purchasable_offer = [{ marketplace_id: M, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: PRICE }] }] }];
    a.fulfillment_availability = [{ fulfillment_channel_code: "DEFAULT", quantity: col.q[i], marketplace_id: M }];
    items.push({ sku: col.sku + "_" + sz, productType: "PANTS", attributes: a });
  });
}
module.exports = { items };
