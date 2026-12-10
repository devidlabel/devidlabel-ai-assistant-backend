"""Builds Amazon DE/FR/ES listing specs for Sprayground bags and keychains that are in stock
on Shopify, have a valid UPC/EAN and are not yet on Amazon in that market.
Input: Shopify variants dump (sku, price, compareAtPrice, qty, product title/type/description/media)
and ops/amazon/status/snapshot-latest.json. Output: ops/amazon/create/sprayground-<mk>.json
Price follows the existing Channable rule for Sprayground on Amazon: compare-at + 10%."""
import json, re, sys

src, out_dir = sys.argv[1], sys.argv[2]
MK = {"DE": ("A1PA6795UKMFR9", "de_DE"), "FR": ("A13V1IB3VIYZZH", "fr_FR"), "ES": ("A1RKKUPIHCS9HS", "es_ES")}

KIND = {  # kind -> product type, nouns per language, use sentence per language, package weight kg
    "backpack": ("BACKPACK", {"DE": "Rucksack", "FR": "Sac à dos", "ES": "Mochila"},
                 {"DE": "Für Alltag, Stadt, Uni und Reisen.", "FR": "Pour le quotidien, la ville, les études et les voyages.", "ES": "Para el día a día, la ciudad, los estudios y los viajes."}, 1.3),
    "waist": ("HANDBAG", {"DE": "Gürteltasche", "FR": "Sac banane", "ES": "Riñonera"},
              {"DE": "Am Gürtel oder quer über der Brust zu tragen.", "FR": "Se porte à la taille ou en bandoulière.", "ES": "Se lleva en la cintura o cruzada al pecho."}, 0.5),
    "crossbody": ("HANDBAG", {"DE": "Umhängetasche", "FR": "Sacoche", "ES": "Bandolera"},
                  {"DE": "Kompakt für die wichtigsten Dinge des Alltags.", "FR": "Compacte, pour l'essentiel du quotidien.", "ES": "Compacta, para lo esencial del día a día."}, 0.5),
    "clutch": ("HANDBAG", {"DE": "Clutch", "FR": "Pochette", "ES": "Clutch"},
               {"DE": "Kompakt für die wichtigsten Dinge des Alltags.", "FR": "Compacte, pour l'essentiel du quotidien.", "ES": "Compacta, para lo esencial del día a día."}, 0.4),
    "handbag": ("HANDBAG", {"DE": "Handtasche", "FR": "Sac à main", "ES": "Bolso"},
                {"DE": "Ein Statement-Accessoire für jeden Look.", "FR": "Un accessoire fort pour chaque look.", "ES": "Un accesorio con carácter para cada look."}, 0.6),
    "duffle": ("LUGGAGE", {"DE": "Reisetasche", "FR": "Sac de voyage", "ES": "Bolsa de viaje"},
               {"DE": "Ideal für Reisen, Wochenendtrips und Sport.", "FR": "Idéal pour les voyages, les week-ends et le sport.", "ES": "Ideal para viajes, escapadas y deporte."}, 2.0),
    "luggage": ("LUGGAGE", {"DE": "Koffer", "FR": "Valise", "ES": "Maleta"},
                {"DE": "Für Reisen mit unverwechselbarem Stil.", "FR": "Pour voyager avec un style unique.", "ES": "Para viajar con un estilo inconfundible."}, 4.5),
    "wallet": ("WALLET", {"DE": "Geldbörse", "FR": "Portefeuille", "ES": "Cartera"},
               {"DE": "Für Karten, Geldscheine und Münzen.", "FR": "Pour cartes, billets et pièces.", "ES": "Para tarjetas, billetes y monedas."}, 0.2),
    "cosmetic": ("COSMETIC_CASE", {"DE": "Kulturbeutel", "FR": "Trousse de toilette", "ES": "Neceser"},
                 {"DE": "Ordnung für Pflegeprodukte auf Reisen.", "FR": "Pour ranger les produits de toilette en voyage.", "ES": "Para organizar los productos de aseo en los viajes."}, 0.5),
    "pencil": ("COSMETIC_CASE", {"DE": "Etui", "FR": "Trousse", "ES": "Estuche"},
               {"DE": "Für Stifte, Make-up und kleine Dinge des Alltags.", "FR": "Pour stylos, maquillage et petits objets du quotidien.", "ES": "Para bolígrafos, maquillaje y pequeños objetos del día a día."}, 0.2),
    "keychain": ("KEYCHAIN", {"DE": "Schlüsselanhänger", "FR": "Porte-clés", "ES": "Llavero"},
                 {"DE": "Für Schlüssel, Taschen oder Rucksäcke.", "FR": "Pour les clés, les sacs ou les sacs à dos.", "ES": "Para llaves, bolsos o mochilas."}, 0.1),
}
STRIP = r"^(zaino|marsupio|borsello|astuccio|pochette|borsone|baule|valigia|portafoglio|beauty case|borsa|portachiavi|clutch)\s+(sprayground\s+)?"
MAT = [(r"\bpvc\b|cloruro di polivinile", {"DE": "PVC", "FR": "PVC", "ES": "PVC"}),
       (r"vegan leather|eco-?pelle|pelle vegana|similpelle", {"DE": "Veganes Leder", "FR": "Cuir vegan", "ES": "Cuero vegano"}),
       (r"100%\s*pc\b|policarbonato", {"DE": "Polycarbonat", "FR": "Polycarbonate", "ES": "Policarbonato"}),
       (r"poliestere|polyester", {"DE": "Polyester", "FR": "Polyester", "ES": "Poliéster"}),
       (r"nylon", {"DE": "Nylon", "FR": "Nylon", "ES": "Nailon"}),
       (r"cotone", {"DE": "Baumwolle", "FR": "Coton", "ES": "Algodón"})]


# Format specs checked on 10 Dec 2026 against sprayground.com product pages for the same format
# (savvy crossbody, pencil pouch, messenger sling, savage backpack) and Italian retailers listing
# the exact style codes (sportlinegroup.com: backpack sling 910B9903, single fold wallets 910W9939/
# 910W9884/910W9895; castellese.it: Raised Check Handbag 910B9548 zip compartment).
# (title regex, kind, (h, w, d) cm, closure, compartments, pockets, strap)
FORMATS = [
    (r"pencil pouch", "pencil", (10.2, 20.3, 7.0), "zip", 1, 0, None),
    (r"savvy crossbody", "crossbody", (17.8, 38.1, 3.8), "zip", 1, 1, "adjustable"),
    (r"messenger sling", "crossbody", (22.9, 21.6, 5.1), "zip", 1, 1, "adjustable"),
    (r"backpack sling", "crossbody", (20.0, 13.0, 7.0), "zip", 1, 1, "adjustable"),
    (r"single fold", "wallet", (7.6, 11.4, 1.9), "magnet", 1, 0, None),
    (r"savage backpack", "backpack", (29.2, 25.4, 12.7), "zip", 2, 0, "adjustable"),
    (r"toiletry brick", "cosmetic", (20.3, 25.4, 8.3), "zip", 2, 0, None),
]
SKIP_SKUS = {"SPR_910B9504NSZ"}  # our page lists 38 x 17 x 4 cm, official messenger sling is 23 x 22 x 5 cm: fix the page first


def fmt_of(title):
    t = title.lower()
    return next((f for f in FORMATS if re.search(f[0], t)), None)


def kind_of(ptype, title):
    f = fmt_of(title)
    if f: return f[1]
    t = title.lower()
    if ptype == "Zaini": return "backpack"
    if ptype == "Portafogli": return "wallet"
    if ptype == "Beauty Case": return "cosmetic"
    if ptype == "Portachiavi": return "keychain"
    if ptype in ("Valigie",) or "luggage" in t or "valigia" in t or "baule" in t or "chest" in t: return "luggage"
    if ptype == "Borsoni e Valigie": return "duffle"
    if ptype == "Borse": return "handbag"
    if ptype == "Pochette e Borselli":
        if "marsupio" in t or "sling" in t or "strap" in t or "belt" in t: return "waist"
        if "clutch" in t or "pochette" in t: return "clutch"
        return "crossbody"
    return None


def valid_code(e):
    e = str(e or "")
    if len(e) == 12: e = "0" + e
    if len(e) != 13 or not e.isdigit(): return False
    s = sum(int(e[i]) * (3 if i % 2 else 1) for i in range(12))
    return (10 - s % 10) % 10 == int(e[12])


def clean_model(title):
    m = re.sub(STRIP, "", title.strip(), flags=re.I)
    m = re.sub(r"\s+", " ", m).strip(" -_")
    return " ".join(w if w.isupper() and len(w) <= 4 else w.title() if w.isupper() else w for w in m.split())


import os
ONLY = set(filter(None, os.environ.get("KINDS", "").split(",")))
variants = json.load(open(src))
rows = {r["sku"]: r for r in json.load(open("ops/amazon/status/snapshot-latest.json"))["rows"]}
for mk, (mid, loc) in MK.items():
    items, skipped = [], {}
    for v in variants:
        r = rows.get(v["sku"])
        p = v["product"]
        k = kind_of(p["productType"], p["title"])
        why = None
        if not r or r.get(mk) != "NOT_FOUND": why = "already_on_amazon_or_not_eligible"
        elif not k or (ONLY and k not in ONLY): why = "category_not_in_scope"
        elif v["sku"] in SKIP_SKUS: why = "conflicting_specs"
        elif not valid_code(r.get("ean")): why = "no_valid_barcode"
        elif v["inventoryQuantity"] <= 0: why = "no_stock"
        if why:
            skipped[why] = skipped.get(why, 0) + 1
            continue
        pt, noun, use, kg = KIND[k]
        desc = re.sub(r"<[^>]+>", " ", p["descriptionHtml"] or "")
        desc = re.sub(r"\s+", " ", desc)
        model = clean_model(p["title"])
        model = re.sub(r"\s+(backpack sling|backpack|luggage|hard luggage|wallet|keychain|backpack keychain|duffle|duffel|crossbody|crossover clutch|clutch|handbag|sling|toiletry brick|toiletry bag|fashion chest)$", "", model, flags=re.I).strip()
        dims = re.search(r"(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)(?:\s*x\s*(\d+(?:[.,]\d+)?))?\s*cm", desc, re.I)
        fm = fmt_of(p["title"])
        if fm and not dims:
            dim_txt = " x ".join(f"{x:g}" for x in fm[2]) + " cm"
        else:
            dim_txt = " x ".join(x.replace(",", ".") for x in dims.groups() if x) + " cm" if dims else None
        mat = next((names for rx, names in MAT if re.search(rx, desc, re.I)), None)
        code = str(r["ean"])
        if dim_txt: dim_txt = dim_txt.replace(".", ",")  # DE/FR/ES decimal comma
        price = float(v["compareAtPrice"] or v["price"])
        price = round(price * 1.10, 2)
        T = lambda val: [{"value": val, "language_tag": loc, "marketplace_id": mid}]
        V = lambda val: [{"value": val, "marketplace_id": mid}]
        name = f"Sprayground {model} {noun[mk]}"
        bl = {
            "DE": [f"ORIGINAL SPRAYGROUND: {noun['DE']} {model} mit dem ikonischen Design der New Yorker Streetwear-Marke.",
                   f"MASSE: ca. {dim_txt}." if dim_txt else None,
                   f"MATERIAL: {mat['DE']}." if mat else None,
                   f"VIELSEITIG: {use['DE']}", "UNISEX: Statement-Accessoire mit dem typischen Sprayground-Look."],
            "FR": [f"SPRAYGROUND ORIGINAL : {noun['FR']} {model} au design iconique de la marque streetwear new-yorkaise.",
                   f"DIMENSIONS : env. {dim_txt}." if dim_txt else None,
                   f"MATIÈRE : {mat['FR']}." if mat else None,
                   f"POLYVALENT : {use['FR']}", "UNISEXE : accessoire signature au style Sprayground reconnaissable."],
            "ES": [f"SPRAYGROUND ORIGINAL: {noun['ES']} {model} con el diseño icónico de la marca streetwear de Nueva York.",
                   f"MEDIDAS: aprox. {dim_txt}." if dim_txt else None,
                   f"MATERIAL: {mat['ES']}." if mat else None,
                   f"VERSÁTIL: {use['ES']}", "UNISEX: accesorio con el estilo inconfundible de Sprayground."],
        }[mk]
        bl = [b for b in bl if b]
        a = {
            "brand": T("Sprayground"), "manufacturer": T("Spray Moret, LLC"), "item_name": T(name[:200]),
            "model_name": T(model[:100]), "bullet_point": [{"value": b, "language_tag": loc, "marketplace_id": mid} for b in bl],
            "product_description": T(" ".join(bl)),
            "externally_assigned_product_identifier": [{"type": "upc" if len(code) == 12 else "ean", "value": code, "marketplace_id": mid}],
            "country_of_origin": V("CN"), "supplier_declared_dg_hz_regulation": V("not_applicable"),
            "batteries_required": V(False), "condition_type": V("new_new"),
            "target_gender": V("unisex"), "age_range_description": T({"DE": "Erwachsener", "FR": "Adulte", "ES": "Adulto"}[mk]),
            "department": T({"DE": "Unisex", "FR": "Unisexe", "ES": "Unisex"}[mk]),
            "color": T({"DE": "Mehrfarbig", "FR": "Multicolore", "ES": "Multicolor"}[mk]),
            "number_of_items": V(1), "item_package_quantity": V(1),
            "item_package_weight": [{"value": kg, "unit": "kilograms", "marketplace_id": mid}],
            "purchasable_offer": [{"marketplace_id": mid, "currency": "EUR", "our_price": [{"schedule": [{"value_with_tax": price}]}]}],
            "fulfillment_availability": [{"fulfillment_channel_code": "DEFAULT", "quantity": v["inventoryQuantity"], "marketplace_id": mid}],
            "gpsr_manufacturer_reference": [{"gpsr_manufacturer_email_address": "https://www.sprayground.com", "marketplace_id": mid}],
            "dsa_responsible_party_address": V("devidlabel@hotmail.it"),
            "gpsr_safety_attestation": V(True),
        }
        code_model = v["sku"].replace("SPR_", "").split("_")[0]
        a["list_price"] = [{"currency": "EUR", "value_with_tax": price, "marketplace_id": mid}]
        a["model_number"] = V(code_model)
        a["part_number"] = V(code_model)
        a["style"] = T("Streetwear")
        if not mat:
            a["material"] = T({"DE": "Synthetik", "FR": "Synthétique", "ES": "Sintético"}[mk])
        if k in ("pencil", "cosmetic") and fm:
            ph, pw, pd = fm[2]
            a["item_length_width_height"] = [{"length": {"value": pw, "unit": "centimeters"}, "width": {"value": pd, "unit": "centimeters"}, "height": {"value": ph, "unit": "centimeters"}, "marketplace_id": mid}]
        if dims and dims.group(3) and k in ("cosmetic",):
            l, w, h = [float(x.replace(",", ".")) for x in dims.groups()]
            a["item_length_width_height"] = [{"length": {"value": l, "unit": "centimeters"}, "width": {"value": w, "unit": "centimeters"}, "height": {"value": h, "unit": "centimeters"}, "marketplace_id": mid}]
        # --- attributes Amazon requires for bags; only values backed by the product text,
        # by the format's standard size documented across Sprayground products, or by the category itself
        tl = p["title"].lower()
        std = None  # (h, w, d) in cm
        if k == "backpack" and not re.search(r"savage|puffer|top load|fancy pocket|mini|xxxxl|largest|dlxr", tl): std = (46, 29, 15)
        elif "crossover clutch" in tl: std = (18, 25, 1)
        elif re.search(r"\btote\b", tl): std = (29, 48, 17)
        elif "handbag" in tl: std = (11.5, 20, 6)
        elif k == "wallet" and not re.search(r"single fold", tl): std = (7.5, 11.5, 2)
        if fm: std = fm[2]
        if dims and dims.group(3):
            x = [float(g.replace(",", ".")) for g in dims.groups()]
            # our bag pages write width x height x depth (e.g. clutch 25 x 18 x 1, savvy 38 x 17 x 4)
            std = (x[1], x[0], x[2]) if k in ("waist", "crossbody", "clutch", "handbag") else (x[0], x[1], x[2])
        L = {"DE": "Einheitsgröße", "FR": "Taille unique", "ES": "Talla única"}[mk]
        SYN = {"DE": "Synthetik", "FR": "Synthétique", "ES": "Sintético"}[mk]
        ZIP = {"DE": "Reißverschluss", "FR": "Fermeture éclair", "ES": "Cremallera"}[mk]
        has_zip = bool(re.search(r"\bzip|cerniera", desc, re.I)) or k in ("backpack", "wallet") or bool(re.search(r"crossover clutch|pencil pouch|savvy crossbody|backpack sling", tl))
        # Sprayground "Handbag" box-clutch format (20 x 11.5 x 6 cm): zip compartment + slot, shoulder strap
        box_handbag = "handbag" in tl and bool(re.search(r"box clutch", desc, re.I))
        if box_handbag or (fm and fm[3] == "zip"): has_zip = True
        MAG = {"DE": "Magnetverschluss", "FR": "Fermeture magnétique", "ES": "Cierre magnético"}[mk]
        closure_txt = MAG if fm and fm[3] == "magnet" else ZIP
        ADJ = {"DE": "Verstellbarer Riemen", "FR": "Sangle réglable", "ES": "Correa ajustable"}[mk]
        outer = mat[mk] if mat else SYN
        cm = lambda v: {"value": v, "unit": "centimeters"}
        if k == "backpack":
            if not std: skipped["no_dimensions"] = skipped.get("no_dimensions", 0) + 1; continue
            h, w, dpt = std
            a.update({"closure": [{"type": [{"value": ZIP, "language_tag": loc}], "marketplace_id": mid}],
                      "item_depth_width_height": [{"depth": cm(dpt), "width": cm(w), "height": cm(h), "marketplace_id": mid}],
                      "storage_volume": [{"value": round(h * w * dpt / 1000), "unit": "liters", "marketplace_id": mid}],
                      "number_of_compartments": V(fm[4] if fm else 2 if std == (46, 29, 15) else 1),
                      "strap_type": T({"DE": "Verstellbare Schultergurte", "FR": "Bretelles réglables", "ES": "Correas ajustables"}[mk]),
                      "water_resistance_level": V("not_water_resistant"), "lining_description": T(SYN),
                      "outer": [{"material": [{"value": outer, "language_tag": loc}], "marketplace_id": mid}],
                      "size": T(L), "item_type_name": T(noun[mk])})
        elif k in ("waist", "crossbody", "clutch", "handbag"):
            if not std or not has_zip: skipped["no_dimensions_or_closure"] = skipped.get("no_dimensions_or_closure", 0) + 1; continue
            h, w, dpt = std
            if fm: strap = T(ADJ)
            elif box_handbag: strap = T({"DE": "Schulterriemen", "FR": "Bandoulière", "ES": "Correa de hombro"}[mk])
            elif re.search(r"cinturino|tracolla|manic", desc, re.I): strap = T({"DE": "Abnehmbarer Riemen", "FR": "Sangle amovible", "ES": "Correa desmontable"}[mk])
            else: strap = T({"DE": "Ohne Riemen", "FR": "Sans sangle", "ES": "Sin correa"}[mk])
            a.update({"closure": [{"type": [{"value": ZIP, "language_tag": loc}], "marketplace_id": mid}],
                      "item_dimensions": [{"length": cm(w), "width": cm(dpt), "height": cm(h), "marketplace_id": mid}],
                      "capacity": [{"value": max(0.1, round(h * w * dpt / 1000, 1)), "unit": "liters", "marketplace_id": mid}],
                      "number_of_compartments": V(fm[4] if fm else 2 if box_handbag else 1),
                      "number_of_pockets": V(fm[5] if fm else 1 if box_handbag or re.search(r"tasc", desc, re.I) else 0),
                      "strap_type": strap,
                      "inner": [{"material": [{"value": SYN, "language_tag": loc}], "marketplace_id": mid}],
                      "outer": [{"material": [{"value": outer, "language_tag": loc}], "marketplace_id": mid}],
                      "size_info": [{"display_name": [{"value": L, "language_tag": loc}], "marketplace_id": mid}], "item_type_name": T(noun[mk])})
        elif k == "wallet":
            if not std: skipped["no_dimensions"] = skipped.get("no_dimensions", 0) + 1; continue
            h, w, dpt = std
            a.update({"closure": [{"type": [{"value": closure_txt, "language_tag": loc}], "marketplace_id": mid}],
                      "item_depth_width_height": [{"depth": cm(dpt), "width": cm(w), "height": cm(h), "marketplace_id": mid}],
                      "inner": [{"material": [{"value": SYN, "language_tag": loc}], "marketplace_id": mid}],
                      "outer": [{"material": [{"value": outer, "language_tag": loc}], "marketplace_id": mid}],
                      "size": T(L), "wallet_compartment_type": [{"value": "credit_card", "marketplace_id": mid}, {"value": "paper_money", "marketplace_id": mid}]})
        elif k == "keychain":
            a.update({"size": T(L), "item_type_name": T(noun[mk]), "weave_type": T({"DE": "Nicht zutreffend", "FR": "Non applicable", "ES": "No aplicable"}[mk])})
        if mat and k in ("backpack",): a["fabric_type"] = T(mat[mk])
        elif k == "backpack": a["fabric_type"] = T({"DE": "Synthetik", "FR": "Synthétique", "ES": "Sintético"}[mk])
        if mat: a["material"] = T(mat[mk])
        imgs = [m["image"]["url"] for m in p["media"]["nodes"] if m and m.get("image")]
        if not imgs:
            skipped["no_image"] = skipped.get("no_image", 0) + 1
            continue
        a["main_product_image_locator"] = [{"media_location": imgs[0], "marketplace_id": mid}]
        for i, u in enumerate(imgs[1:7]):
            a[f"other_product_image_locator_{i + 1}"] = [{"media_location": u, "marketplace_id": mid}]
        items.append({"sku": v["sku"], "productType": pt, "attributes": a})
    json.dump({"items": items}, open(f"{out_dir}/sprayground-{mk.lower()}.json", "w"), ensure_ascii=False)
    print(mk, len(items), skipped)
