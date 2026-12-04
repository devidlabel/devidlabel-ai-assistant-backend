// Back 70 sneakers Amazon IT spec (brand in portfolio)
const M = "APJ6JRA9NG5V4";
const EMAIL = "office@back70.it";
const F = "https://cdn.shopify.com/s/files/1/1014/1545/3013/files/";
const t = (value) => [{ value, language_tag: "it_IT", marketplace_id: M }];
const v = (value) => [{ value, marketplace_id: M }];
const c5 = (s, n, ext, ver) => [1,2,3,4,5].map((i) => s + "-foto-0" + i + ".jpg?v=" + ver[i-1]);
const P = [
 ["BK70_108051-000016","Mohair","Leo Camel/Butter","Marrone",129,["IMG_2737-dimensionigrandi.png?v=1789649963","IMG_2738-dimensionigrandi.png?v=1789649963","IMG_2739-dimensionigrandi.png?v=1789649963","IMG_2741-dimensionigrandi.png?v=1789649964","IMG_2742-dimensionigrandi.png?v=1789649963"],{37:[1,"8052855362330"],38:[2,"8052855362347"],40:[1,"8052855362361"]}],
 ["BK70_108055-000004","XXL Fur","Leo Cuoio/Butter","Marrone",159,["back70-sneaker-xxl-fur-leo-cuoio-butter-bk70-108055-000004-foto-01.jpg?v=1787834398","back70-sneaker-xxl-fur-leo-cuoio-butter-bk70-108055-000004-foto-02.jpg?v=1787834398","back70-sneaker-xxl-fur-leo-cuoio-butter-bk70-108055-000004-foto-03.jpg?v=1787834399","back70-sneaker-xxl-fur-leo-cuoio-butter-bk70-108055-000004-foto-04.jpg?v=1787834399","back70-sneaker-xxl-fur-leo-cuoio-butter-bk70-108055-000004-foto-05.jpg?v=1787834400"],{37:[1,"8052855363689"],38:[2,"8052855363696"],40:[1,"8052855363719"]}],
 ["BK70_108005-000310","Cloud Fur","Leopard Taupe/Milk","Beige",159,["back70-sneaker-cloud-fur-leopard-taupe-milk-bk70-108005-000310-foto-01.jpg?v=1787834395","back70-sneaker-cloud-fur-leopard-taupe-milk-bk70-108005-000310-foto-02.jpg?v=1787834395","back70-sneaker-cloud-fur-leopard-taupe-milk-bk70-108005-000310-foto-03.jpg?v=1787834395","back70-sneaker-cloud-fur-leopard-taupe-milk-bk70-108005-000310-foto-04.jpg?v=1787834396","back70-sneaker-cloud-fur-leopard-taupe-milk-bk70-108005-000310-foto-05.jpg?v=1787834396"],{37:[1,"8059558730749"],38:[2,"8059558730756"],39:[1,"8059558730763"]}],
 ["BK70_108005-000315","Cloud Fur","Coffee/Milk","Marrone",159,["back70-sneaker-cloud-fur-coffee-milk-bk70-108005-000315-foto-01.jpg?v=1787834392","back70-sneaker-cloud-fur-coffee-milk-bk70-108005-000315-foto-02.jpg?v=1787834392","back70-sneaker-cloud-fur-coffee-milk-bk70-108005-000315-foto-03.jpg?v=1787834393","back70-sneaker-cloud-fur-coffee-milk-bk70-108005-000315-foto-04.jpg?v=1787834395","back70-sneaker-cloud-fur-coffee-milk-bk70-108005-000315-foto-07.jpg?v=1787834414"],{38:[2,"8059558731029"],39:[2,"8059558731036"]}],
 ["BK70_108051-000001","Mohair","Black/Butter","Nero",129,["IMG_2743-dimensionigrandi.png?v=1789649906","IMG_2744-dimensionigrandi.png?v=1789649906","IMG_2745-dimensionigrandi.png?v=1789649906","IMG_2746-dimensionigrandi.png?v=1789649906","IMG_2747-dimensionigrandi.png?v=1789649906"],{37:[1,"8052855361074"],38:[1,"8052855361081"]}],
 ["BK70_108051-000007","Mohair","Coffee/Pink","Marrone",129,["IMG_2734-dimensionigrandi.png?v=1789649865","IMG_2735-dimensionigrandi.png?v=1789649866","IMG_2736-dimensionigrandi.png?v=1789649865","IMG_2732-dimensionigrandi.png?v=1789649865","IMG_2733-dimensionigrandi.png?v=1789649866"],{37:[1,"8052855361524"],38:[2,"8052855361531"],39:[2,"8052855361548"]}],
];
const items = [];
const base = (model, col, price) => ({
  brand: t("Back 70 streetwear"), manufacturer: t("Back 70"), model_name: t(model),
  country_of_origin: v("CN"),
  material: t("Tessuto e pelle"),
  outer: [{ material: [{ value: "Tessuto", language_tag: "it_IT" }], marketplace_id: M }],
  inner: [{ material: [{ value: "Tessuto", language_tag: "it_IT" }], marketplace_id: M }],
  sole_material: t("Gomma"), lining_description: t("Tessuto"), toe_style: t("Punta tonda"),
  bullet_point: [
    "SNEAKER BACK 70 " + model.toUpperCase() + ": colore " + col + ", design italiano dal carattere deciso, ideale per un look casual e curato",
    "MATERIALI MORBIDI: tomaia con dettagli effetto pelliccia/pelo, comfort e calore nelle giornate fredde",
    "SUOLA IN GOMMA: buon grip e stabilità, ammortizzazione confortevole per l'uso quotidiano",
    "CHIUSURA CON LACCI: calzata regolabile e sicura",
    "TAGLIE EUROPEE: calzata regolare, scegli il tuo numero. Spedizione dall'Italia",
  ].map((value) => ({ value, language_tag: "it_IT", marketplace_id: M })),
  product_description: t("<p>Sneaker donna Back 70 " + model + " nel colore " + col + ". Design italiano con materiali morbidi e dettagli ricercati, suola in gomma e chiusura con lacci.</p><p>Un modello versatile per outfit casual e quotidiani.</p>"),
  generic_keyword: t("sneakers donna back70 scarpe basse invernali pelliccia"),
  target_gender: v("female"), age_range_description: t("Adulto"), style: t("Sneaker casual"), special_size_type: t("Standard"),
  water_resistance_level: v("not_water_resistant"),
  number_of_items: v(1), item_package_quantity: v(1),
  gpsr_safety_attestation: v(true),
  gpsr_manufacturer_reference: [{ gpsr_manufacturer_email_address: EMAIL, marketplace_id: M }],
  dsa_responsible_party_address: v(EMAIL),
  compliance_upper_material: v("textile"), compliance_shoe_type: v("walking_shoe"), compliance_sole_material: v("rubber"),
  compliance_shoes_securing_method: v("lace_up"), compliance_height_map: v("not_covering_the_ankle"),
  compliance_is_handmade: v("false"), compliance_is_disposable: v("false"), compliance_toe_style: v("other"),
  compliance_sole_construction_type: v("sole_affix_upper_by_adhesive"), compliance_inner_sole_material: v("other"),
  compliance_shoe_special_feature: v("other"), compliance_age_range: v("women"),
  batteries_required: v(false), model_number: v(model), leather_type: t("Non specificato"), lifestyle: t("Casual"), strap_type: t("Nessuno"),
  height_map: t("Sotto la caviglia"),
  shaft: [{ height: [{ value: "Alla caviglia", language_tag: "it_IT" }], marketplace_id: M }],
  closure: [{ type: [{ value: "Lacci", language_tag: "it_IT" }], marketplace_id: M }],
  list_price: [{ currency: "EUR", value_with_tax: price, marketplace_id: M }],
});
for (const [sk, model, col, colStd, price, imgs, sizes] of P) {
  const parentSku = sk + "_PARENT";
  const pa = base(model, col, price);
  pa.item_name = t("Back 70 Sneaker Donna " + model + " " + col);
  pa.parentage_level = v("parent"); pa.variation_theme = [{ name: "SIZE" }];
  delete pa.gpsr_safety_attestation; delete pa.compliance_age_range;
  pa.main_product_image_locator = [{ media_location: F + imgs[0], marketplace_id: M }];
  items.push({ sku: parentSku, productType: "SHOES", attributes: pa });
  for (const [sz, [q, ean]] of Object.entries(sizes)) {
    const a = base(model, col, price);
    a.item_name = t("Back 70 Sneaker Donna " + model + " " + col + " - Taglia " + sz);
    a.color = [{ value: col, standardized_values: [colStd], language_tag: "it_IT", marketplace_id: M }];
    a.footwear_size = [{ size_system: "eu_footwear_size_system", size_class: "numeric", size: "numeric_" + sz, age_group: "adult", width: "medium", gender: "women", marketplace_id: M }];
    a.externally_assigned_product_identifier = [{ type: "ean", value: ean, marketplace_id: M }];
    a.parentage_level = v("child");
    a.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: parentSku, marketplace_id: M }];
    a.main_product_image_locator = [{ media_location: F + imgs[0], marketplace_id: M }];
    for (let k = 1; k < imgs.length; k++) a["other_product_image_locator_" + k] = [{ media_location: F + imgs[k], marketplace_id: M }];
    a.condition_type = v("new_new");
    a.purchasable_offer = [{ marketplace_id: M, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: price }] }] }];
    a.fulfillment_availability = [{ fulfillment_channel_code: "DEFAULT", quantity: q, marketplace_id: M }];
    items.push({ sku: sk + "_" + sz + "_EU", productType: "SHOES", attributes: a });
  }
}
module.exports = { items };
