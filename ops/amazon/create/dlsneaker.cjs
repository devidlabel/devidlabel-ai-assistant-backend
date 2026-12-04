// Devid Label Como sneakers (SHOES) Amazon IT listing spec
const M = "APJ6JRA9NG5V4";
const IMG = "https://cdn.shopify.com/s/files/1/1014/1545/3013/files/devid-label-como-sneaker-in-nappa-e-camoscio-premium-";
const EMAIL = "devidlabel@hotmail.it";
const PRICE = 139;
const t = (value) => [{ value, language_tag: "it_IT", marketplace_id: M }];
const v = (value) => [{ value, marketplace_id: M }];
const COLORS = [
  { k: "BIANCO", c: "Bianco", s: "Bianco", g: "unisex", n: 5, stem: "bianco-dl-dls-bianco-foto-", sz: { 36: 2, 37: 1, 39: 1 }, tab: "bianco" },
  { k: "RIPOR NERO", c: "Bianco con talloncino nero", s: "Bianco", g: "unisex", n: 5, stem: "nero-dl-dls-ripor-nero-foto-", sz: { 46: 1 }, tab: "nero" },
  { k: "RIPOR VERDE", c: "Bianco con talloncino verde", s: "Bianco", g: "male", n: 5, stem: "bianco-dl-dls-ripor-verde-foto-", sz: { 40: 1, 46: 1 }, tab: "verde" },
  { k: "BLU ROYAL", c: "Bianco con talloncino blu royal", s: "Bianco", g: "male", n: 4, stem: "bianco-dl-dls-blu-royal-foto-", sz: { 46: 1 }, tab: "blu royal" },
  { k: "RIPOR LILLA", c: "Bianco con talloncino lilla", s: "Bianco", g: "female", n: 4, stem: "bianco-dl-dls-ripor-lilla-foto-", sz: { 37: 1, 40: 1 }, tab: "lilla" },
  { k: "RIPOR PLATINO", c: "Bianco con talloncino platino", s: "Bianco", g: "female", n: 4, stem: "dl-dls-ripor-platino-foto-", sz: { 36: 1, 37: 1 }, tab: "platino" },
];
const BUL = (col) => [
  "PELLE NAPPA E CAMOSCIO: sneaker bassa unisex in pelle naturale bianca di alta qualità, con talloncino posteriore in pelle " + col.tab + " per un dettaglio ricercato",
  "ARTIGIANALE, DESIGNED IN ITALY: realizzata a mano con cura artigianale e materiali selezionati, per una calzata raffinata e una durata nel tempo",
  "COMFORT TUTTO IL GIORNO: interno foderato in pelle morbida, plantare estraibile e suola in gomma colore crema con effetto vintage",
  "STILE VERSATILE: linea pulita e minimal che si abbina a jeans, chino, gonne e abiti, dal casual al più elegante",
  "DEVID LABEL: brand italiano di moda. Scegli la tua taglia dal 36 al 46: disponibilità limitata per colore e numero",
];
const DESC = (col) => "<p>La sneaker Como di Devid Label è una scarpa bassa in pelle naturale bianca con inserti in camoscio, pensata per chi cerca un look pulito e senza tempo. Talloncino posteriore in pelle " + col.tab + ".</p><p>Interno foderato in pelle, plantare estraibile, suola in gomma color crema con effetto vintage. Lavorazione artigianale con materiali selezionati.</p><p>Per pulire: spazzola morbida e panno umido, evitare lavaggi in lavatrice.</p>";
const KW = "sneakers pelle bianche scarpe basse artigianali made in italy unisex minimal";
function common(col, gender) {
  return {
    brand: t("Devid Label"), manufacturer: t("M.A.R.E. S.R.L."), model_name: t("Como"),
    country_of_origin: v("IT"),
    material: t("Pelle di vitello nappa e camoscio"),
    outer: [{ material: [{ value: "Pelle", language_tag: "it_IT" }], marketplace_id: M }],
    inner: [{ material: [{ value: "Pelle", language_tag: "it_IT" }], marketplace_id: M }],
    sole_material: t("Gomma"),
    lining_description: t("Pelle"),
    toe_style: t("Punta tonda"),
    bullet_point: BUL(col).map((value) => ({ value, language_tag: "it_IT", marketplace_id: M })),
    product_description: t(DESC(col)),
    generic_keyword: t(KW),
    target_gender: v(gender),
    age_range_description: t("Adulto"),
    style: t("Sneaker casual"),
    special_size_type: t("Standard"),
    water_resistance_level: v("not_water_resistant"),
    number_of_items: v(1), item_package_quantity: v(1),
    supplier_declared_has_product_identifier_exemption: v(true),
    gpsr_safety_attestation: v(true),
    gpsr_manufacturer_reference: [{ gpsr_manufacturer_email_address: EMAIL, marketplace_id: M }],
    dsa_responsible_party_address: v(EMAIL),
    compliance_upper_material: v("animal_leather"),
    compliance_shoe_type: v("walking_shoe"),
    compliance_sole_material: v("rubber"),
    compliance_shoes_securing_method: v("lace_up"),
    compliance_height_map: v("not_covering_the_ankle"),
    compliance_is_handmade: v("true"),
    compliance_is_disposable: v("false"),
    compliance_toe_style: v("other"),
    compliance_sole_construction_type: v("sole_affix_upper_by_adhesive"),
    compliance_inner_sole_material: v("other"),
    compliance_shoe_special_feature: v("other"),
    compliance_age_range: v(gender === "female" ? "women" : gender === "male" ? "men" : "women"),
    batteries_required: v(false),
    model_number: v("DLS"),
    leather_type: t("Nappa e camoscio"),
    lifestyle: t("Casual"),
    strap_type: t("Nessuno"),
    height_map: t("Sotto la caviglia"),
    shaft: [{ height: [{ value: "Alla caviglia", language_tag: "it_IT" }], marketplace_id: M }],
    closure: [{ type: [{ value: "Lacci", language_tag: "it_IT" }], marketplace_id: M }],
    list_price: [{ currency: "EUR", value_with_tax: PRICE, marketplace_id: M }],
  };
}
const items = [];
const parent = common(COLORS[0], "unisex");
parent.item_name = t("Devid Label Como Sneaker Basse in Pelle Nappa e Camoscio, Fatte a Mano, Made in Italy");
parent.parentage_level = v("parent");
parent.variation_theme = [{ name: "COLOR/SIZE" }];
delete parent.gpsr_safety_attestation; delete parent.compliance_age_range;
parent.main_product_image_locator = [{ media_location: IMG + COLORS[0].stem + "01.jpg", marketplace_id: M }];
items.push({ sku: "DL_DLS_PARENT", productType: "SHOES", attributes: parent });
for (const col of COLORS) {
  for (const [sz, q] of Object.entries(col.sz)) {
    const n = Number(sz);
    const gender = col.g === "unisex" ? (n <= 39 ? "female" : "male") : col.g;
    const a = common(col, col.g);
    a.compliance_age_range = v(gender === "female" ? "women" : "men");
    a.item_name = t("Devid Label Como Sneaker Basse in Pelle e Camoscio - " + col.c + " - Taglia " + sz);
    a.color = [{ value: col.c, standardized_values: [col.s], language_tag: "it_IT", marketplace_id: M }];
    a.footwear_size = [{ size_system: "eu_footwear_size_system", size_class: "numeric", size: "numeric_" + sz, age_group: "adult", width: "medium", gender: gender === "female" ? "women" : "men", marketplace_id: M }];
    a.parentage_level = v("child");
    a.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: "DL_DLS_PARENT", marketplace_id: M }];
    a.main_product_image_locator = [{ media_location: IMG + col.stem + "01.jpg", marketplace_id: M }];
    for (let k = 2; k <= col.n; k++) a["other_product_image_locator_" + (k - 1)] = [{ media_location: IMG + col.stem + "0" + k + ".jpg", marketplace_id: M }];
    a.condition_type = v("new_new");
    a.purchasable_offer = [{ marketplace_id: M, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: PRICE }] }] }];
    a.fulfillment_availability = [{ fulfillment_channel_code: "DEFAULT", quantity: q, marketplace_id: M }];
    items.push({ sku: "DL_DLS " + col.k + "_" + sz + " EU", productType: "SHOES", attributes: a });
  }
}
module.exports = { items };
