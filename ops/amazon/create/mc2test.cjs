const M = "APJ6JRA9NG5V4";
const t = (value) => [{ value, language_tag: "it_IT", marketplace_id: M }];
const v = (value) => [{ value, marketplace_id: M }];
const P = [
  ["MC2_PEA0001_00446I_XS", "8057338827368", 179, 1, "MC2 Saint Barth Maglia Peak Ski Lover XS"],
  ["MC2_REGE008_00023I_L", "8057338568681", 149, 2, "MC2 Saint Barth Maglia Regent Merino Cashmere Celeste L"],
  ["MC2_BOND002_00068M_M", "8051689629480", 159, 1, "MC2 Saint Barth Dolcevita Bond Merinocash Nero M"],
];
const items = P.map(([sku, ean, price, q, name]) => ({
  sku, productType: "SWEATER",
  attributes: {
    brand: t("MC2 Saint Barth"),
    item_name: t(name),
    externally_assigned_product_identifier: [{ type: "ean", value: ean, marketplace_id: M }],
    condition_type: v("new_new"),
    purchasable_offer: [{ marketplace_id: M, currency: "EUR", our_price: [{ schedule: [{ value_with_tax: price }] }] }],
    fulfillment_availability: [{ fulfillment_channel_code: "DEFAULT", quantity: q, marketplace_id: M }],
    gpsr_safety_attestation: v(true),
    dsa_responsible_party_address: v("devidlabel@hotmail.it"),
  },
}));
module.exports = { items };
