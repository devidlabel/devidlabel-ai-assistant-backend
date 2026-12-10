"""Builds Amazon DE/FR/ES listing specs for the in-stock Sprayground apparel (cap, puffer jacket,
hoodies, pants, padded vest, T-shirt): parent + size children, texts only from the Shopify product
data (model, colour, composition, country of production, details). Price = compare-at + 10%
(the Channable rule for Sprayground on Amazon).
Usage: build-sprayground-apparel.py <variants.json> <out_dir> [size_system per market as DE=as4,FR=as4,ES=as4] [probe]"""
import copy, json, sys

src, out_dir = sys.argv[1], sys.argv[2]
SS = dict(x.split("=") for x in (sys.argv[3] if len(sys.argv) > 3 else "DE=as4,FR=as4,ES=as4").split(","))
PROBE = len(sys.argv) > 4 and sys.argv[4] == "probe"
MK = {"DE": ("A1PA6795UKMFR9", "de_DE"), "FR": ("A13V1IB3VIYZZH", "fr_FR"), "ES": ("A1RKKUPIHCS9HS", "es_ES")}

COTTON = {"DE": "100% Baumwolle", "FR": "100% coton", "ES": "100% algodón"}
POLY = {"DE": "100% Polyester", "FR": "100% polyester", "ES": "100% poliéster"}
COTTON1 = {"DE": "Baumwolle", "FR": "Coton", "ES": "Algodón"}
POLY1 = {"DE": "Polyester", "FR": "Polyester", "ES": "Poliéster"}
BLACK = {"DE": "Schwarz", "FR": "Noir", "ES": "Negro"}
BLACKBROWN = {"DE": "Schwarz/Braun", "FR": "Noir/Marron", "ES": "Negro/Marrón"}
LONG = {"DE": "Langarm", "FR": "Manches longues", "ES": "Manga larga"}
SHORT = {"DE": "Kurzarm", "FR": "Manches courtes", "ES": "Manga corta"}
SLEEVELESS = {"DE": "Ärmellos", "FR": "Sans manches", "ES": "Sin mangas"}

P = {  # parent code -> data taken from the Shopify product page
    "SP15059": dict(pt="HAT", model="Shaded Cap", gender="unisex", origin="CN", color=BLACKBROWN, mat=COTTON, mat1=COTTON1, sleeve=None,
                    noun={"DE": "Cap", "FR": "Casquette", "ES": "Gorra"},
                    det={"DE": "Karomuster, Logo vorne und verstellbarer Riemen hinten.", "FR": "Motif à damier, logo sur le devant et bride réglable à l'arrière.", "ES": "Estampado de cuadros, logotipo delantero y correa trasera ajustable."}),
    "SP982BLK": dict(pt="COAT", model="Black Puffer Monogram Teddy Jacket", gender="male", origin="CN", color=BLACK, mat=POLY, mat1=POLY1, sleeve=LONG,
                     noun={"DE": "Steppjacke", "FR": "Doudoune", "ES": "Chaqueta acolchada"},
                     det={"DE": "Wattierte Struktur, Einsätze in Teddy-Optik, bedrucktes Innenfutter und Fronttaschen.", "FR": "Structure matelassée, empiècements effet teddy, doublure imprimée et poches avant.", "ES": "Estructura acolchada, paneles efecto teddy, forro interior estampado y bolsillos delanteros."}),
    "SP959G": dict(pt="SWEATSHIRT", model="Sketch Shark Smooth Perfect Hoodie", gender="male", origin="IT", color=BLACK, mat=COTTON, mat1=COTTON1, sleeve=LONG,
                   noun={"DE": "Kapuzenpullover", "FR": "Sweat à capuche", "ES": "Sudadera con capucha"},
                   det={"DE": "Kapuze und Sketch-Shark-Print auf der Vorderseite.", "FR": "Capuche et imprimé Sketch Shark sur le devant.", "ES": "Capucha y estampado Sketch Shark en la parte delantera."}),
    "SP956G": dict(pt="SWEATSHIRT", model="Shaded Comfy Hoodie", gender="male", origin="IT", color=BLACKBROWN, mat=COTTON, mat1=COTTON1, sleeve=LONG,
                   noun={"DE": "Kapuzenpullover", "FR": "Sweat à capuche", "ES": "Sudadera con capucha"},
                   det={"DE": "Kapuze, Farbverlauf Schwarz-Braun und Shark-Print auf der Vorderseite.", "FR": "Capuche, dégradé noir et marron et imprimé Shark sur le devant.", "ES": "Capucha, degradado negro y marrón y estampado Shark en la parte delantera."}),
    "SP960G": dict(pt="PANTS", model="Sketch Shark Over Pants", gender="male", origin="IT", color=BLACK, mat=COTTON, mat1=COTTON1, sleeve=None,
                   noun={"DE": "Hose", "FR": "Pantalon", "ES": "Pantalón"},
                   det={"DE": "Shark-Grafik am Bein und Gesäßtasche.", "FR": "Graphique Shark sur la jambe et poche arrière.", "ES": "Gráfico Shark en la pierna y bolsillo trasero."}),
    "SP994": dict(pt="VEST", model="Special Ops Air Cargo Padded Double Vest", gender="male", origin="CN", color=BLACKBROWN, mat=POLY, mat1=POLY1, sleeve=SLEEVELESS,
                  noun={"DE": "Wendbare Steppweste", "FR": "Gilet matelassé réversible", "ES": "Chaleco acolchado reversible"},
                  det={"DE": "Wendbar: eine Seite schwarz, eine Seite schwarz-braun kariert; wattiert, mit Cargotaschen.", "FR": "Réversible : une face noire, une face à damier noir et marron ; matelassé, avec poches cargo.", "ES": "Reversible: una cara negra y otra de cuadros negros y marrones; acolchado, con bolsillos cargo."}),
    "SP991": dict(pt="SHIRT", model="Shaded New Regular T-Shirt", gender="male", origin="IT", color=BLACKBROWN, mat=COTTON, mat1=COTTON1, sleeve=SHORT, fit="Regular",
                  noun={"DE": "T-Shirt", "FR": "T-shirt", "ES": "Camiseta"},
                  det={"DE": "Regular Fit, Baumwolljersey 230 g/m², handgefärbter Farbverlauf Schwarz-Braun und Shark-Print vorne.", "FR": "Coupe regular, jersey de coton 230 g/m², dégradé noir et marron teint à la main et imprimé Shark sur le devant.", "ES": "Corte regular, punto jersey de algodón de 230 g/m², degradado negro y marrón teñido a mano y estampado Shark delantero."}),
}
# Weave, collar and water resistance: T-shirt = cotton jersey 230 g/m2, regular fit (retailer page for SP991);
# hoodies are sweatshirt knit; the cap is a woven cotton cap. Jacket SP982BLK, pants SP960G and vest SP994
# stay out until closure / fit / rise are checked on the garment (Amazon requires them).
WEAVE = {"SHIRT": {"DE": "Jersey", "FR": "Jersey", "ES": "Punto jersey"},
         "SWEATSHIRT": {"DE": "Strick", "FR": "Maille", "ES": "Punto"},
         "HAT": {"DE": "Gewebe", "FR": "Tissé", "ES": "Tejido"}}
HOLD = {"SP982BLK", "SP960G", "SP994"}
SIZE_ATTR = {"HAT": "headwear_size", "COAT": "apparel_size", "SWEATSHIRT": "apparel_size", "PANTS": "bottoms_size", "VEST": "apparel_size", "SHIRT": "shirt_size"}
DEPT = {"male": {"DE": "Herren", "FR": "Homme", "ES": "Hombre"}, "unisex": {"DE": "Unisex", "FR": "Unisexe", "ES": "Unisex"}}
ORIGIN = {"IT": {"DE": "Hergestellt in Italien.", "FR": "Fabriqué en Italie.", "ES": "Fabricado en Italia."},
          "CN": {"DE": "Hergestellt in China.", "FR": "Fabriqué en Chine.", "ES": "Fabricado en China."}}


def code_of(sku):
    c = sku.replace("SPR_", "")
    return c.split("_")[0]


variants = [v for v in json.load(open(src)) if code_of(v["sku"]) in P and v["inventoryQuantity"] > 0]
rows = {r["sku"]: r for r in json.load(open("ops/amazon/status/snapshot-latest.json"))["rows"]}

for mk, (mid, loc) in MK.items():
    T = lambda val: [{"value": val, "language_tag": loc, "marketplace_id": mid}]
    V = lambda val: [{"value": val, "marketplace_id": mid}]
    items = []
    for code, d in P.items():
        if code in HOLD: continue
        vs = [v for v in variants if code_of(v["sku"]) == code]
        if not vs: continue
        prod = vs[0]["product"]
        imgs = [m["image"]["url"] for m in prod["media"]["nodes"] if m and m.get("image")]
        single = len(vs) == 1 and d["pt"] == "HAT"
        base = {
            "brand": T("Sprayground"), "manufacturer": T("Spray Moret, LLC"), "model_name": T(d["model"]),
            "model_number": V(code), "part_number": V(code),
            "country_of_origin": V(d["origin"]), "supplier_declared_dg_hz_regulation": V("not_applicable"),
            "batteries_required": V(False), "target_gender": V(d["gender"]), "department": T(DEPT[d["gender"]][mk]),
            "age_range_description": T({"DE": "Erwachsener", "FR": "Adulte", "ES": "Adulto"}[mk]),
            "color": T(d["color"][mk]), "material": T(d["mat"][mk]), "fabric_type": T(d["mat"][mk]),
            "outer": [{"material": [{"value": d["mat1"][mk], "language_tag": loc}], "marketplace_id": mid}],
            "care_instructions": T({"DE": "Siehe Pflegeetikett", "FR": "Voir l'étiquette d'entretien", "ES": "Ver la etiqueta de cuidado"}[mk]),
            "special_size_type": T("Standard"), "style": T("Streetwear"), "item_type_name": T(d["noun"][mk]),
            "number_of_items": V(1), "item_package_quantity": V(1),
            "gpsr_manufacturer_reference": [{"gpsr_manufacturer_email_address": "https://www.sprayground.com", "marketplace_id": mid}],
            "dsa_responsible_party_address": V("devidlabel@hotmail.it"), "gpsr_safety_attestation": V(True),
        }
        if d.get("fit"): base["fit_type"] = T(d["fit"])
        if d["pt"] in WEAVE: base["weave_type"] = T(WEAVE[d["pt"]][mk])
        if d["pt"] == "SHIRT":
            base["collar_style"] = T({"DE": "Ohne Kragen", "FR": "Sans col", "ES": "Sin cuello"}[mk])
            base["water_resistance_level"] = V("not_water_resistant")
        if d["sleeve"]: base["sleeve"] = [{"type": [{"value": d["sleeve"][mk], "language_tag": loc}], "marketplace_id": mid}]
        name = f"Sprayground {d['model']} – {d['noun'][mk]} {DEPT[d['gender']][mk]} {d['color'][mk]}"
        bl = {
            "DE": [f"ORIGINAL SPRAYGROUND: {d['noun'][mk]} {d['model']} der New Yorker Streetwear-Marke.", f"DETAILS: {d['det']['DE']}",
                   f"MATERIAL: {d['mat']['DE']}. {ORIGIN[d['origin']]['DE']}", "PFLEGE: Bitte die Hinweise auf dem Pflegeetikett beachten.",
                   "KOLLEKTION: Herbst/Winter 2026–2027."],
            "FR": [f"SPRAYGROUND ORIGINAL : {d['noun'][mk]} {d['model']} de la marque streetwear new-yorkaise.", f"DÉTAILS : {d['det']['FR']}",
                   f"MATIÈRE : {d['mat']['FR']}. {ORIGIN[d['origin']]['FR']}", "ENTRETIEN : suivre les indications de l'étiquette.",
                   "COLLECTION : Automne/Hiver 2026–2027."],
            "ES": [f"SPRAYGROUND ORIGINAL: {d['noun'][mk]} {d['model']} de la marca streetwear de Nueva York.", f"DETALLES: {d['det']['ES']}",
                   f"MATERIAL: {d['mat']['ES']}. {ORIGIN[d['origin']]['ES']}", "CUIDADO: seguir las indicaciones de la etiqueta.",
                   "COLECCIÓN: Otoño/Invierno 2026–2027."],
        }[mk]
        base["bullet_point"] = [{"value": b, "language_tag": loc, "marketplace_id": mid} for b in bl]
        base["product_description"] = T(" ".join(bl))
        if imgs:
            base["main_product_image_locator"] = [{"media_location": imgs[0], "marketplace_id": mid}]
            for i, u in enumerate(imgs[1:7]):
                base[f"other_product_image_locator_{i + 1}"] = [{"media_location": u, "marketplace_id": mid}]
        parent_sku = "SPR_" + code + "_PARENT"
        if not single:
            pa = copy.deepcopy(base)
            pa.update({"item_name": T(name), "parentage_level": V("parent"), "variation_theme": [{"name": "SIZE"}]})
            items.append({"sku": parent_sku, "productType": d["pt"], "attributes": pa})
        for v in vs:
            size = v["selectedOptions"][0]["value"].strip().lower()
            a = copy.deepcopy(base)
            ean = str(rows[v["sku"]]["ean"])
            price = round(float(v["compareAtPrice"] or v["price"]) * 1.10, 2)
            a.update({
                "item_name": T(name + ("" if single else f" {size.upper()}")),
                "externally_assigned_product_identifier": [{"type": "ean", "value": ean, "marketplace_id": mid}],
                "condition_type": V("new_new"),
                "purchasable_offer": [{"marketplace_id": mid, "currency": "EUR", "our_price": [{"schedule": [{"value_with_tax": price}]}]}],
                "list_price": [{"currency": "EUR", "value_with_tax": price, "marketplace_id": mid}],
                "fulfillment_availability": [{"fulfillment_channel_code": "DEFAULT", "quantity": v["inventoryQuantity"], "marketplace_id": mid}],
            })
            sz = "one_size" if size in ("taglia unica", "unica", "tu") else size
            sa = {"size_system": SS[mk], "size_class": "alpha", "size": sz, "marketplace_id": mid}
            if d["pt"] in ("SHIRT", "PANTS", "COAT", "SWEATSHIRT", "VEST"):
                sa.update({"body_type": "regular", "height_type": "regular"})
            a[SIZE_ATTR[d["pt"]]] = [sa]
            if not single:
                a.update({"parentage_level": V("child"), "variation_theme": [{"name": "SIZE"}],
                          "child_parent_sku_relationship": [{"child_relationship_type": "variation", "parent_sku": parent_sku, "marketplace_id": mid}]})
            items.append({"sku": v["sku"], "productType": d["pt"], "attributes": a})
    if PROBE:
        t = next(i for i in items if i["sku"] == "SPR_SP991_S")
        for n in range(1, 8):
            x = copy.deepcopy(t)
            x["sku"] = f"SPR_SP991_S-PZ{n}"
            x["attributes"]["shirt_size"][0]["size_system"] = f"as{n}"
            x["attributes"].pop("child_parent_sku_relationship"); x["attributes"].pop("parentage_level"); x["attributes"].pop("variation_theme")
            items.append(x)
    json.dump({"items": items}, open(f"{out_dir}/sprayground-apparel-{mk.lower()}.json", "w"), ensure_ascii=False)
    print(mk, len(items))
