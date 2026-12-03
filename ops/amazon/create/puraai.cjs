// Puraai sneakers Amazon IT spec (brand in portfolio; STUDIO S.R.L.)
const M = "APJ6JRA9NG5V4";
const IMG = "https://cdn.shopify.com/s/files/1/1014/1545/3013/files/";
const EMAIL = "info@puraai.it";
const t = (value) => [{ value, language_tag: "it_IT", marketplace_id: M }];
const v = (value) => [{ value, marketplace_id: M }];
const P = [
 ["PUI_602_PANTHER_CARAMEL","Panther 6.02","Caramel","Marrone","men",101.4,"puraai-sneaker-6-02-panther-caramel-pui-602-panther-caramel-foto-",4,{43:[1,"8388780082303"],44:[1,"8388780082310"]}],
 ["PUI_602_PANTHER_FOOTBALL","Panther 6.02","Football","Verde","men",101.4,"puraai-sneaker-6-02-panther-football-pui-602-panther-football-foto-",4,{41:[1,"8388781451153"],43:[1,"8388781451177"],44:[2,"8388781451184"]}],
 ["PUI_602_PANTHER_ANGEL","Panther 6.02","Angel","Blu","women",101.4,"puraai-sneaker-6-02-panther-angel-pui-602-panther-angel-foto-",1,{37:[1,"8388781450897"]}],
 ["PUI_602_PANTHER_PEACH_MILK","Panther 6.02","Peach Milk","Rosa","women",101.4,"puraai-sneaker-6-02-panther-peach-milk-pui-602-panther-peach-milk-foto-",4,{41:[1,"8388781450392"]}],
 ["PUI_602_PANTHER_FIRE","Panther 6.02","Fire","Rosso","women",101.4,"puraai-sneaker-6-02-panther-fire-pui-602-panther-fire-foto-",1,{37:[1,"8388781450217"]}],
 ["PUI_601_XS_DUNE","XS 6.01","Dune","Beige","women",131.4,"puraai-sneaker-6-01-xs-dune-pui-601-xs-dune-foto-",1,{38:[1,"8388781449501"],40:[1,"8388781449525"]}],
 ["PUI_601_XS_EDEN","XS 6.01","Eden","Verde","women",119.4,"puraai-sneaker-6-01-xs-eden-pui-601-xs-eden-foto-",1,{37:[1,"8388781448375"],38:[1,"8388781448382"],39:[1,"8388781448399"]}],
 ["PUI_PU405P-017_SMERALDO","Polly 4.05","Smeraldo","Verde","women",125.4,"puraai-4-05-polly-smeraldo-pui-pu405p-017-smeraldo-foto-",4,{39:[1,"8388780088619"],40:[1,"8388780088626"]}],
 ["PUI_101_101_VINTAGE_OSSO","Vintage 1.01","Osso","Beige","men",179.1,"puraai-sneaker-1-01-vintage-osso-pui-101-101-vintage-osso-foto-",5,{40:[1,"8388780086400"],41:[2,"8388780086417"],43:[2,"8388780086431"],44:[1,"8388780086448"]}],
 ["PUI_101_101_VINTAGE_ECLIPSE","Vintage 1.01","Eclipse","Nero","men",179.1,"puraai-sneaker-1-01-vintage-eclipse-nera-pui-101-101-vintage-eclipse-foto-",5,{40:[1,"8388780085793"],41:[1,"8388780085809"],42:[1,"8388780085816"],44:[1,"8388780085830"],45:[1,"8388780085847"]}],
 ["PUI_101_101_VINTAGE_BAILEYS","Vintage 1.01","Baileys","Marrone","men",179.1,"puraai-sneaker-1-01-vintage-baileys-marrone-pui-101-101-vintage-baileys-foto-",5,{41:[1,"8056631940620"],42:[2,"8056631940637"],44:[1,"8056631940651"]}],
 ["PUI_101_101_VINTAGE_SIDRO","Vintage 1.01","Sidro","Beige","men",188.1,"puraai-sneaker-1-01-vintage-sidro-pui-101-101-vintage-sidro-foto-",5,{40:[1,"8056631941009"],41:[1,"8056631941016"],43:[1,"8056631941030"],44:[1,"8056631941047"],45:[1,"8056631941054"]}],
 ["PUI_601_601_XS_BRONZE","XS 6.01","Bronze","Rosa","women",188.1,"puraai-sneaker-6-01-xs-bronze-rosa-pui-601-601-xs-bronze-foto-",5,{37:[1,"8388781448023"],38:[3,"8388781448030"],39:[3,"8388781448047"],40:[1,"8388781448054"]}],
 ["PUI_601_601_XS_ICE_SKATING","XS 6.01","Ice Skating","Marrone","women",179.1,"puraai-sneaker-6-01-xs-ice-skating-marrone-pui-601-601-xs-ice-skating-foto-",4,{37:[1,"8056631943331"],38:[2,"8056631943348"],39:[3,"8056631943355"],40:[1,"8056631943362"]}],
 ["PUI_601_601_XS_SALTED_CARAMEL","XS 6.01","Salted Caramel","Blu","women",188.1,"puraai-sneaker-6-01-xs-salted-caramel-blu-pui-601-601-xs-salted-caramel-foto-",5,{37:[1,"8056631942211"],38:[2,"8056631942228"],39:[2,"8056631942235"],40:[1,"8056631942242"]}],
 ["PUI_602_602_PANTHER_RADIO","Panther 6.02","Radio","Beige","women",161.1,"puraai-sneaker-6-02-panther-radio-beige-pui-602-602-panther-radio-foto-",5,{37:[1,"8056631944789"],38:[2,"8056631944796"]}],
 ["PUI_602_602_PANTHER_BAMBI","Panther 6.02","Bambi","Marrone","women",161.1,"puraai-sneaker-6-02-panther-bambi-marrone-pui-602-602-panther-bambi-foto-",5,{37:[1,"8056631944857"],38:[2,"8056631944864"],39:[2,"8056631944871"],40:[1,"8056631944888"]}],
 ["PUI_602_602_PANTHER_PHANTOM","Panther 6.02","Phantom","Nero","women",152.1,"puraai-sneaker-6-02-panther-phantom-nero-pui-602-602-panther-phantom-foto-",3,{37:[1,"8388780090599"],38:[2,"8388780090605"]}],
];
const items = [];
const base = (model, col, colStd, gender, price) => {
  const g = gender === "men" ? "Uomo" : "Donna";
  const name = "Puraai " + model + " " + col + " Sneaker " + g + " Vegana";
  return {
    brand: t("Puraai"), manufacturer: t("STUDIO S.R.L."), model_name: t(model),
    country_of_origin: v("CN"),
    material: t("Materiali riciclati, vegano"),
    outer: [{ material: [{ value: "Tessuto riciclato", language_tag: "it_IT" }], marketplace_id: M }],
    inner: [{ material: [{ value: "Tessuto", language_tag: "it_IT" }], marketplace_id: M }],
    sole_material: t("Gomma"), lining_description: t("Tessuto"), toe_style: t("Punta tonda"),
    bullet_point: [
      "VEGANA E CRUELTY FREE: sneaker Puraai " + model + " in colore " + col + ", realizzata con materiali sostenibili e riciclati, senza componenti di origine animale",
      "DESIGN ITALIANO: brand italiano di sneaker sostenibili, linea bassa dal gusto contemporaneo e facile da abbinare",
      "COMFORT QUOTIDIANO: tomaia leggera e traspirante, struttura flessibile per una calzata naturale tutto il giorno",
      "SUOLA IN GOMMA: grip e stabilità su asfalto e superfici urbane, ammortizzazione leggera",
      "TAGLIE ITALIANE/EUROPEE: calzata regolare, scegli il tuo numero. Spedizione dall'Italia",
    ].map((value) => ({ value, language_tag: "it_IT", marketplace_id: M })),
    product_description: t("<p>Sneaker " + g.toLowerCase() + " Puraai " + model + " nel colore " + col + ". Realizzata con materiali sostenibili, riciclati e vegani, ha un profilo basso e una calzata leggera e flessibile, per un look urbano e consapevole.</p><p>Suola in gomma con ottimo grip. Brand italiano di sneaker eco-friendly.</p>"),
// Puraai sneakers Amazon IT spec (brand in portfolio; STUDIO S.R.L.)
const M = "APJ6JRA9NG5V4";
const IMG = "https://cdn.shopify.com/s/files/1/1014/1545/3013/files/";
const EMAIL = "info@puraai.it";
const t = (value) => [{ value, language_tag: "it_IT", marketplace_id: M }];
const v = (value) => [{ value, marketplace_id: M }];
const P = [
 ["PUI_602_PANTHER_CARAMEL","Panther 6.02","Caramel","Marrone","men",169,"puraai-sneaker-6-02-panther-caramel-pui-602-panther-caramel-foto-",4,{43:[1,"8388780082303"],44:[1,"8388780082310"]}],
 ["PUI_602_PANTHER_FOOTBALL","Panther 6.02","Football","Verde","men",169,"puraai-sneaker-6-02-panther-football-pui-602-panther-football-foto-",4,{41:[1,"8388781451153"],43:[1,"8388781451177"],44:[2,"8388781451184"]}],
 ["PUI_602_PANTHER_ANGEL","Panther 6.02","Angel","Blu","women",169,"puraai-sneaker-6-02-panther-angel-pui-602-panther-angel-foto-",1,{37:[1,"8388781450897"]}],
 ["PUI_602_PANTHER_PEACH_MILK","Panther 6.02","Peach Milk","Rosa","women",169,"puraai-sneaker-6-02-panther-peach-milk-pui-602-panther-peach-milk-foto-",4,{41:[1,"8388781450392"]}],
 ["PUI_602_PANTHER_FIRE","Panther 6.02","Fire","Rosso","women",169,"puraai-sneaker-6-02-panther-fire-pui-602-panther-fire-foto-",1,{37:[1,"8388781450217"]}],
 ["PUI_601_XS_DUNE","XS 6.01","Dune","Beige","women",219,"puraai-sneaker-6-01-xs-dune-pui-601-xs-dune-foto-",1,{38:[1,"8388781449501"],40:[1,"8388781449525"]}],
 ["PUI_601_XS_EDEN","XS 6.01","Eden","Verde","women",199,"puraai-sneaker-6-01-xs-eden-pui-601-xs-eden-foto-",1,{37:[1,"8388781448375"],38:[1,"8388781448382"],39:[1,"8388781448399"]}],
 ["PUI_PU405P-017_SMERALDO","Polly 4.05","Smeraldo","Verde","women",209,"puraai-4-05-polly-smeraldo-pui-pu405p-017-smeraldo-foto-",4,{39:[1,"8388780088619"],40:[1,"8388780088626"]}],
 ["PUI_101_101_VINTAGE_OSSO","Vintage 1.01","Osso","Beige","men",199,"puraai-sneaker-1-01-vintage-osso-pui-101-101-vintage-osso-foto-",5,{40:[1,"8388780086400"],41:[2,"8388780086417"],43:[2,"8388780086431"],44:[1,"8388780086448"]}],
 ["PUI_101_101_VINTAGE_ECLIPSE","Vintage 1.01","Eclipse","Nero","men",199,"puraai-sneaker-1-01-vintage-eclipse-nera-pui-101-101-vintage-eclipse-foto-",5,{40:[1,"8388780085793"],41:[1,"8388780085809"],42:[1,"8388780085816"],44:[1,"8388780085830"],45:[1,"8388780085847"]}],
 ["PUI_101_101_VINTAGE_BAILEYS","Vintage 1.01","Baileys","Marrone","men",199,"puraai-sneaker-1-01-vintage-baileys-marrone-pui-101-101-vintage-baileys-foto-",5,{41:[1,"8056631940620"],42:[2,"8056631940637"],44:[1,"8056631940651"]}],
 ["PUI_101_101_VINTAGE_SIDRO","Vintage 1.01","Sidro","Beige","men",209,"puraai-sneaker-1-01-vintage-sidro-pui-101-101-vintage-sidro-foto-",5,{40:[1,"8056631941009"],41:[1,"8056631941016"],43:[1,"8056631941030"],44:[1,"8056631941047"],45:[1,"8056631941054"]}],
 ["PUI_601_601_XS_BRONZE","XS 6.01","Bronze","Rosa","women",209,"puraai-sneaker-6-01-xs-bronze-rosa-pui-601-601-xs-bronze-foto-",5,{37:[1,"8388781448023"],38:[3,"8388781448030"],39:[3,"8388781448047"],40:[1,"8388781448054"]}],
 ["PUI_601_601_XS_ICE_SKATING","XS 6.01","Ice Skating","Marrone","women",199,"puraai-sneaker-6-01-xs-ice-skating-marrone-pui-601-601-xs-ice-skating-foto-",4,{37:[1,"8056631943331"],38:[2,"8056631943348"],39:[3,"8056631943355"],40:[1,"8056631943362"]}],
 ["PUI_601_601_XS_SALTED_CARAMEL","XS 6.01","Salted Caramel","Blu","women",209,"puraai-sneaker-6-01-xs-salted-caramel-blu-pui-601-601-xs-salted-caramel-foto-",5,{37:[1,"8056631942211"],38:[2,"8056631942228"],39:[2,"8056631942235"],40:[1,"8056631942242"]}],
 ["PUI_602_602_PANTHER_RADIO","Panther 6.02","Radio","Beige","women",179,"puraai-sneaker-6-02-panther-radio-beige-pui-602-602-panther-radio-foto-",5,{37:[1,"8056631944789"],38:[2,"8056631944796"]}],
 ["PUI_602_602_PANTHER_BAMBI","Panther 6.02","Bambi","Marrone","women",179,"puraai-sneaker-6-02-panther-bambi-marrone-pui-602-602-panther-bambi-foto-",5,{37:[1,"8056631944857"],38:[2,"8056631944864"],39:[2,"8056631944871"],40:[1,"8056631944888"]}],
 ["PUI_602_602_PANTHER_PHANTOM","Panther 6.02","Phantom","Nero","women",169,"puraai-sneaker-6-02-panther-phantom-nero-pui-602-602-panther-phantom-foto-",3,{37:[1,"8388780090599"],38:[2,"8388780090605"]}],
];
const items = [];
const base = (model, col, colStd, gender, price) => {
  const g = gender === "men" ? "Uomo" : "Donna";
  const name = "Puraai " + model + " " + col + " Sneaker " + g + " Vegana";
  return {
    brand: t("Puraai"), manufacturer: t("STUDIO S.R.L."), model_name: t(model),
    country_of_origin: v("CN"),
    material: t("Materiali riciclati, vegano"),
    outer: [{ material: [{ value: "Tessuto riciclato", language_tag: "it_IT" }], marketplace_id: M }],
    inner: [{ material: [{ value: "Tessuto", language_tag: "it_IT" }], marketplace_id: M }],
    sole_material: t("Gomma"), lining_description: t("Tessuto"), toe_style: t("Punta tonda"),
    bullet_point: [
      "VEGANA E CRUELTY FREE: sneaker Puraai " + model + " in colore " + col + ", realizzata con materiali sostenibili e riciclati, senza componenti di origine animale",
      "DESIGN ITALIANO: brand italiano di sneaker sostenibili, linea bassa dal gusto contemporaneo e facile da abbinare",
      "COMFORT QUOTIDIANO: tomaia leggera e traspirante, struttura flessibile per una calzata naturale tutto il giorno",
      "SUOLA IN GOMMA: grip e stabilità su asfalto e superfici urbane, ammortizzazione leggera",
      "TAGLIE ITALIANE/EUROPEE: calzata regolare, scegli il tuo numero. Spedizione dall'Italia",
    ].map((value) => ({ value, language_tag: "it_IT", marketplace_id: M })),
    product_description: t("<p>Sneaker " + g.toLowerCase() + " Puraai " + model + " nel colore " + col + ". Realizzata con materiali sostenibili, riciclati e vegani, ha un profilo basso e una calzata leggera e flessibile, per un look urbano e consapevole.</p><p>Suola in gomma con ottimo grip. Brand italiano di sneaker eco-friendly.</p>"),
    generic_keyword: t("sneakers vegane sostenibili scarpe eco-friendly puraai basse"),
    target_gender: v(gender === "men" ? "male" : "female"),
    age_range_description: t("Adulto"), style: t("Sneaker casual"), special_size_type: t("Standard"),
    water_resistance_level: v("not_water_resistant"),
    number_of_items: v(1), item_package_quantity: v(1),
    gpsr_safety_attestation: v(true),
    gpsr_manufacturer_reference: [{ gpsr_manufacturer_email_address: EMAIL, marketplace_id: M }],
    dsa_responsible_party_address: v(EMAIL),
    compliance_upper_material: v("textile"), compliance_shoe_type: v("walking_shoe"), compliance_sole_material: v("rubber"),
    compliance_shoes_securing_method: v("lace_up"), compliance_height_map: v("not_covering_the_ankle"),
    compliance_is_handmade: v("false"), compliance_is_disposable: v("false"), compliance_toe_style: v("other"),
    compliance_sole_construction_type: v("sole_affix_upper_by_adhesive"), compliance_inner_sole_material: v("other"),
    compliance_shoe_special_feature: v("other"), compliance_age_range: v(gender === "men" ? "men" : "women"),
    batteries_required: v(false), model_number: v(model), leather_type: t("Non in pelle"), lifestyle: t("Casual"), strap_type: t("Nessuno"),
    height_map: t("Sotto la caviglia"),
    shaft: [{ height: [{ value: "Alla caviglia", language_tag: "it_IT" }], marketplace_id: M }],
    closure: [{ type: [{ value: "Lacci", language_tag: "it_IT" }], marketplace_id: M }],
    list_price: [{ currency: "EUR", value_with_tax: price, marketplace_id: M }],
  };
};
for (const [sk, model, col, colStd, gender, price, stem, n, sizes] of P) {
  const parentSku = sk + "_PARENT";
  const pa = base(model, col, colStd, gender, price);
  pa.item_name = t("Puraai " + model + " " + col + " Sneaker " + (gender === "men" ? "Uomo" : "Donna") + " Vegana");
  pa.parentage_level = v("parent"); pa.variation_theme = [{ name: "SIZE" }];
  delete pa.gpsr_safety_attestation; delete pa.compliance_age_range;
  pa.main_product_image_locator = [{ media_location: IMG + stem + "01.jpg", marketplace_id: M }];
  items.push({ sku: parentSku, productType: "SHOES", attributes: pa });
  for (const [sz, [q, ean]] of Object.entries(sizes)) {
    const a = base(model, col, colStd, gender, price);
    a.item_name = t("Puraai " + model + " " + col + " Sneaker " + (gender === "men" ? "Uomo" : "Donna") + " - Taglia " + sz);
    a.color = [{ value: col, standardized_values: [colStd], language_tag: "it_IT", marketplace_id: M }];
    a.footwear_size = [{ size_system: "eu_footwear_size_system", size_class: "numeric", size: "numeric_" + sz, age_group: "adult", width: "medium", gender, marketplace_id: M }];
    a.externally_assigned_product_identifier = [{ type: "ean", value: ean, marketplace_id: M }];
    a.parentage_level = v("child");
    a.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: parentSku, marketplace_id: M }];
    a.main_product_image_locator = [{ media_location: IMG + stem + "01.jpg", marketplace_id: M }];
    for (let k = 2; k <= n; k++) a["other_product_image_locator_" + (k - 1)] = [{ media_location: IMG + stem + "0" + k + ".jpg", marketplace_id: M }];
    a.condition_type = v("new_new");
    a.purchasable_offer = [{ marketplace_id: M, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: price }] }] }];
    a.fulfillment_availability = [{ fulfillment_channel_code: "DEFAULT", quantity: q, marketplace_id: M }];
    items.push({ sku: sk + "_" + sz + "_EU", productType: "SHOES", attributes: a });
  }
}
module.exports = { items };
    generic_keyword: t("sneakers vegane sostenibili scarpe eco-friendly puraai basse"),
    target_gender: v(gender === "men" ? "male" : "female"),
    age_range_description: t("Adulto"), style: t("Sneaker casual"), special_size_type: t("Standard"),
    water_resistance_level: v("not_water_resistant"),
    number_of_items: v(1), item_package_quantity: v(1),
    gpsr_safety_attestation: v(true),
    gpsr_manufacturer_reference: [{ gpsr_manufacturer_email_address: EMAIL, marketplace_id: M }],
    dsa_responsible_party_address: v(EMAIL),
    compliance_upper_material: v("textile"), compliance_shoe_type: v("walking_shoe"), compliance_sole_material: v("rubber"),
    compliance_shoes_securing_method: v("lace_up"), compliance_height_map: v("not_covering_the_ankle"),
    compliance_is_handmade: v("false"), compliance_is_disposable: v("false"), compliance_toe_style: v("other"),
    compliance_sole_construction_type: v("sole_affix_upper_by_adhesive"), compliance_inner_sole_material: v("other"),
    compliance_shoe_special_feature: v("other"), compliance_age_range: v(gender === "men" ? "men" : "women"),
    batteries_required: v(false), model_number: v(model), leather_type: t("Non in pelle"), lifestyle: t("Casual"), strap_type: t("Nessuno"),
    height_map: t("Sotto la caviglia"),
    shaft: [{ height: [{ value: "Alla caviglia", language_tag: "it_IT" }], marketplace_id: M }],
    closure: [{ type: [{ value: "Lacci", language_tag: "it_IT" }], marketplace_id: M }],
    list_price: [{ currency: "EUR", value_with_tax: price, marketplace_id: M }],
  };
};
for (const [sk, model, col, colStd, gender, price, stem, n, sizes] of P) {
  const parentSku = sk + "_PARENT";
  const pa = base(model, col, colStd, gender, price);
  pa.item_name = t("Puraai " + model + " " + col + " Sneaker " + (gender === "men" ? "Uomo" : "Donna") + " Vegana");
  pa.parentage_level = v("parent"); pa.variation_theme = [{ name: "SIZE" }];
  delete pa.gpsr_safety_attestation; delete pa.compliance_age_range;
  pa.main_product_image_locator = [{ media_location: IMG + stem + "01.jpg", marketplace_id: M }];
  items.push({ sku: parentSku, productType: "SHOES", attributes: pa });
  for (const [sz, [q, ean]] of Object.entries(sizes)) {
    const a = base(model, col, colStd, gender, price);
    a.item_name = t("Puraai " + model + " " + col + " Sneaker " + (gender === "men" ? "Uomo" : "Donna") + " - Taglia " + sz);
    a.color = [{ value: col, standardized_values: [colStd], language_tag: "it_IT", marketplace_id: M }];
    a.footwear_size = [{ size_system: "eu_footwear_size_system", size_class: "numeric", size: "numeric_" + sz, age_group: "adult", width: "medium", gender, marketplace_id: M }];
    a.externally_assigned_product_identifier = [{ type: "ean", value: ean, marketplace_id: M }];
    a.parentage_level = v("child");
    a.child_parent_sku_relationship = [{ child_relationship_type: "variation", parent_sku: parentSku, marketplace_id: M }];
    a.main_product_image_locator = [{ media_location: IMG + stem + "01.jpg", marketplace_id: M }];
    for (let k = 2; k <= n; k++) a["other_product_image_locator_" + (k - 1)] = [{ media_location: IMG + stem + "0" + k + ".jpg", marketplace_id: M }];
    a.condition_type = v("new_new");
    a.purchasable_offer = [{ marketplace_id: M, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: price }] }] }];
    a.fulfillment_availability = [{ fulfillment_channel_code: "DEFAULT", quantity: q, marketplace_id: M }];
    items.push({ sku: sk + "_" + sz + "_EU", productType: "SHOES", attributes: a });
  }
}
module.exports = { items };
