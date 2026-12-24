import type { AmazonMarket } from "./marketplace-amazon-rules.js";

/**
 * Words for Amazon product pages in Italian, German, French and Spanish. Pages abroad are written from facts (what it is,
 * for whom, colour, composition, details found in our own description), never by translating a text word by word: every
 * sentence here was written once and can be checked once.
 */
export type Words = readonly [it: string, de: string, fr: string, es: string];
export const LOCALES: Record<AmazonMarket, string> = { IT: "it_IT", DE: "de_DE", FR: "fr_FR", ES: "es_ES" };
const INDEX: Record<AmazonMarket, 0 | 1 | 2 | 3> = { IT: 0, DE: 1, FR: 2, ES: 3 };
export const say = (words: Words, market: AmazonMarket): string => words[INDEX[market]];

export type Gender = "male" | "female" | "unisex";
export const GENDER: Record<Gender, Words> = { male: ["Uomo", "Herren", "Homme", "Hombre"], female: ["Donna", "Damen", "Femme", "Mujer"], unisex: ["Unisex", "Unisex", "Mixte", "Unisex"] };

/** What the product is: Amazon type, name in the title, and whether it is knitted, woven or neither. */
export type Kind = { type: string; name: Words; weave?: Words; closure?: Words[] };
const KNIT: Words = ["Maglia", "Strick", "Maille", "Punto"], WOVEN: Words = ["Tessuto", "Gewebt", "Tissé", "Tejido"], JERSEY: Words = ["Jersey", "Jersey", "Jersey", "Jersey"];
const SWEAT: Words = ["Felpa", "Sweat", "Molleton", "Felpa"], DENIM: Words = ["Denim", "Denim", "Denim", "Denim"];
export const ZIP: Words = ["Cerniera", "Reißverschluss", "Fermeture éclair", "Cremallera"], BUTTONS: Words = ["Bottoni", "Knöpfe", "Boutons", "Botones"], ELASTIC: Words = ["Elastico", "Elastisch", "Élastique", "Elástico"];
export const PULL_ON: Words = ["Senza chiusura", "Ohne Verschluss", "Sans fermeture", "Sin cierre"], LACES: Words = ["Lacci", "Schnürsenkel", "Lacets", "Cordones"], SLIP_ON: Words = ["Senza chiusura", "Schlupf", "Sans fermeture", "Sin cordones"];
export const MAGNET: Words = ["Magnetica", "Magnetverschluss", "Fermeture magnétique", "Cierre magnético"], WRAP: Words = ["A portafoglio", "Wickelverschluss", "Portefeuille", "Cruzado"], TIES: Words = ["Laccetti", "Zum Binden", "À nouer", "Lazos"];
export const CLASP: Words = ["Moschettone", "Karabinerhaken", "Mousqueton", "Mosquetón"], DRAWSTRING: Words = ["Coulisse", "Tunnelzug", "Cordon de serrage", "Cordón ajustable"], VELCRO: Words = ["Strappo", "Klettverschluss", "Scratch", "Velcro"];
/** Amazon asks for it, our text does not say it, the pictures show it. */
export const SEE_IMAGES: Words = ["Vedi immagini", "Siehe Abbildungen", "Voir les photos", "Ver las fotos"];

const kind = (type: string, name: Words, weave?: Words, closure?: Words[]): Kind => ({ type, name, weave, closure });
export const KINDS = {
  down: kind("COAT", ["Piumino", "Daunenjacke", "Doudoune", "Plumífero"], WOVEN, [ZIP]),
  padded: kind("COAT", ["Giacca Imbottita", "Steppjacke", "Veste matelassée", "Chaqueta acolchada"], WOVEN, [ZIP]),
  parka: kind("COAT", ["Parka", "Parka", "Parka", "Parka"], WOVEN, [ZIP]),
  coat: kind("COAT", ["Cappotto", "Mantel", "Manteau", "Abrigo"], WOVEN),
  vest: kind("COAT", ["Gilet", "Weste", "Gilet sans manches", "Chaleco"], WOVEN, [ZIP]),
  bomber: kind("COAT", ["Bomber", "Bomberjacke", "Blouson bomber", "Cazadora bomber"], WOVEN, [ZIP]),
  blazer: kind("COAT", ["Giacca", "Sakko", "Blazer", "Americana"], WOVEN, [BUTTONS]),
  jacket: kind("COAT", ["Giacca", "Jacke", "Veste", "Chaqueta"], WOVEN, [ZIP]),
  hoodie: kind("SWEATSHIRT", ["Felpa con Cappuccio", "Kapuzenpullover", "Sweat à capuche", "Sudadera con capucha"], SWEAT),
  zip_sweat: kind("SWEATSHIRT", ["Felpa con Zip", "Sweatjacke", "Sweat zippé", "Sudadera con cremallera"], SWEAT, [ZIP]),
  sweat: kind("SWEATSHIRT", ["Felpa", "Sweatshirt", "Sweat-shirt", "Sudadera"], SWEAT),
  cardigan: kind("SWEATER", ["Cardigan", "Strickjacke", "Cardigan", "Cárdigan"], KNIT, [BUTTONS]),
  turtleneck: kind("SWEATER", ["Maglione Dolcevita", "Rollkragenpullover", "Pull col roulé", "Jersey de cuello alto"], KNIT),
  zip_knit: kind("SWEATER", ["Maglione con Zip", "Pullover mit Reißverschluss", "Pull zippé", "Jersey con cremallera"], KNIT, [ZIP]),
  knit: kind("SWEATER", ["Maglione", "Pullover", "Pull", "Jersey"], KNIT),
  polo: kind("SHIRT", ["Polo", "Poloshirt", "Polo", "Polo"], JERSEY, [BUTTONS]),
  shirt: kind("SHIRT", ["Camicia", "Hemd", "Chemise", "Camisa"], WOVEN, [BUTTONS]),
  top: kind("SHIRT", ["Top", "Top", "Top", "Top"], JERSEY),
  tee: kind("SHIRT", ["T-shirt", "T-Shirt", "T-shirt", "Camiseta"], JERSEY),
  jeans: kind("PANTS", ["Jeans", "Jeans", "Jean", "Vaqueros"], DENIM, [BUTTONS, ZIP]),
  joggers: kind("PANTS", ["Pantaloni Jogger", "Jogginghose", "Pantalon de jogging", "Pantalón jogger"], SWEAT, [ELASTIC]),
  cargo: kind("PANTS", ["Pantaloni Cargo", "Cargohose", "Pantalon cargo", "Pantalón cargo"], WOVEN, [BUTTONS, ZIP]),
  ski: kind("PANTS", ["Pantaloni da Sci", "Skihose", "Pantalon de ski", "Pantalón de esquí"], WOVEN, [ZIP]),
  trousers: kind("PANTS", ["Pantaloni", "Hose", "Pantalon", "Pantalón"], WOVEN, [BUTTONS, ZIP]),
  shorts: kind("SHORTS", ["Pantaloncini", "Shorts", "Short", "Pantalón corto"], WOVEN, [BUTTONS, ZIP]),
  skirt: kind("SKIRT", ["Gonna", "Rock", "Jupe", "Falda"], WOVEN),
  dress: kind("DRESS", ["Abito", "Kleid", "Robe", "Vestido"], WOVEN),
  bikini_top: kind("SWIMWEAR", ["Top Bikini", "Bikinioberteil", "Haut de bikini", "Parte superior de bikini"], KNIT, [PULL_ON]),
  bikini_bottom: kind("SWIMWEAR", ["Slip Bikini", "Bikinihose", "Bas de bikini", "Braguita de bikini"], KNIT, [ELASTIC]),
  swim_shorts: kind("SWIMWEAR", ["Costume da Bagno", "Badeshorts", "Short de bain", "Bañador"], WOVEN, [ELASTIC]),
  swimsuit: kind("SWIMWEAR", ["Costume Intero", "Badeanzug", "Maillot de bain une pièce", "Bañador"], KNIT, [PULL_ON]),
  boxer: kind("UNDERPANTS", ["Boxer", "Boxershorts", "Boxer", "Bóxer"], JERSEY, [ELASTIC]),
  brief: kind("UNDERPANTS", ["Slip", "Slip", "Slip", "Slip"], JERSEY, [ELASTIC]),
  thong: kind("UNDERPANTS", ["Perizoma", "Tanga", "String", "Tanga"], JERSEY, [ELASTIC]),
  bra: kind("BRA", ["Reggiseno", "BH", "Soutien-gorge", "Sujetador"], JERSEY),
  socks: kind("SOCKS", ["Calze", "Socken", "Chaussettes", "Calcetines"], KNIT),
  beanie: kind("HAT", ["Berretto", "Mütze", "Bonnet", "Gorro"], KNIT),
  cap: kind("HAT", ["Cappellino da Baseball", "Baseballkappe", "Casquette de baseball", "Gorra de béisbol"], WOVEN),
  bucket: kind("HAT", ["Cappello da Pescatore", "Fischerhut", "Bob", "Sombrero de pescador"], WOVEN),
  hat: kind("HAT", ["Cappello", "Hut", "Chapeau", "Sombrero"], WOVEN),
  scarf: kind("SCARF", ["Sciarpa", "Schal", "Écharpe", "Bufanda"], KNIT),
  tote: kind("HANDBAG", ["Borsa Shopper", "Shopper Tasche", "Sac cabas", "Bolso shopper"]),
  crossbody: kind("HANDBAG", ["Borsa a Tracolla", "Umhängetasche", "Sac bandoulière", "Bolso bandolera"]),
  pouch: kind("HANDBAG", ["Pochette", "Clutch", "Pochette", "Bolso clutch"]),
  handbag: kind("HANDBAG", ["Borsa", "Handtasche", "Sac à main", "Bolso"]),
  backpack: kind("BACKPACK", ["Zaino", "Rucksack", "Sac à dos", "Mochila"]),
  duffel: kind("DUFFEL_BAG", ["Borsone da Viaggio", "Reisetasche", "Sac de voyage", "Bolsa de viaje"]),
  wallet: kind("WALLET", ["Portafoglio", "Geldbörse", "Portefeuille", "Cartera"]),
  card_holder: kind("WALLET", ["Portacarte", "Kartenetui", "Porte-cartes", "Tarjetero"]),
  sneakers: kind("SHOES", ["Sneaker", "Sneaker", "Baskets", "Zapatillas"], undefined, [LACES]),
  sandals: kind("SANDAL", ["Sandali", "Sandalen", "Sandales", "Sandalias"], undefined, [SLIP_ON]),
  boots: kind("BOOT", ["Stivali", "Stiefel", "Bottes", "Botas"], undefined, [SLIP_ON]),
  towel: kind("TOWEL", ["Telo Mare", "Strandtuch", "Drap de plage", "Toalla de playa"], WOVEN),
  charm: kind("KEYCHAIN", ["Charm per Borsa", "Taschenanhänger", "Bijou de sac", "Colgante para bolso"]),
} as const satisfies Record<string, Kind>;
export type KindName = keyof typeof KINDS;

/** First match wins. Tested on the shop's category first, then on title and description. */
export const KIND_RULES: ReadonlyArray<readonly [category: RegExp, text: RegExp | null, kind: KindName]> = [
  [/gilet/i, null, "vest"],
  [/giacch|cappott/i, /\bgilet\b|smanicat/i, "vest"], [/giacch|cappott/i, /\bparka\b/i, "parka"], [/giacch|cappott/i, /piumin|in piuma|down jacket/i, "down"],
  [/giacch|cappott/i, /\bbomber\b/i, "bomber"], [/giacch|cappott/i, /cappott|trench|peacoat|montgomery/i, "coat"], [/giacch|cappott/i, /blazer|abbottonatura centrale|doppio petto|monopetto/i, "blazer"],
  [/giacch|cappott/i, /imbottit|trapunt/i, "padded"], [/giacch|cappott/i, null, "jacket"],
  [/felpe/i, /full zip|zip integrale|con zip/i, "zip_sweat"], [/felpe/i, /cappuccio|hood/i, "hoodie"], [/felpe/i, null, "sweat"],
  [/maglieria/i, /cardigan/i, "cardigan"], [/maglieria/i, /mezza zip|half.?zip|con zip|full zip/i, "zip_knit"], [/maglieria/i, /dolcevita|collo alto/i, "turtleneck"], [/maglieria/i, null, "knit"],
  [/camici/i, null, "shirt"], [/t-shirt|polo|top/i, /\bpolo\b(?! ralph)/i, "polo"], [/t-shirt|polo|top/i, /\btop\b|canott/i, "top"], [/t-shirt|polo|top/i, null, "tee"],
  [/jeans/i, null, "jeans"], [/pantaloni/i, /da sci\b/i, "ski"], [/pantaloni/i, /jogger|in felpa/i, "joggers"], [/pantaloni/i, /cargo/i, "cargo"], [/pantaloni/i, null, "trousers"],
  [/shorts|bermuda/i, null, "shorts"], [/gonn/i, null, "skirt"], [/vestit|abiti/i, null, "dress"],
  [/costumi/i, /bikini top|bralette|reggiseno/i, "bikini_top"], [/costumi/i, /\bslip\b|perizoma/i, "bikini_bottom"], [/costumi/i, /uomo|swim short|boxer/i, "swim_shorts"], [/costumi/i, null, "swimsuit"],
  [/intimo/i, /\bbra\b|reggisen/i, "bra"], [/intimo/i, /boxer|trunk/i, "boxer"], [/intimo/i, /thong|perizoma|tanga/i, "thong"], [/intimo/i, /slip|brief/i, "brief"],
  [/calze/i, null, "socks"], [/sciarp|foulard/i, null, "scarf"],
  [/cappell|cuffi|berrett/i, /beanie|cuffia|berretto in maglia/i, "beanie"], [/cappell|cuffi|berrett/i, /baseball|cappellino|visiera/i, "cap"], [/cappell|cuffi|berrett/i, /pescator|bucket/i, "bucket"], [/cappell|cuffi|berrett/i, null, "hat"],
  [/zain/i, null, "backpack"], [/borsoni|valigi/i, null, "duffel"], [/portafogli/i, /portacarte|card holder/i, "card_holder"], [/portafogli/i, null, "wallet"],
  [/pochette/i, null, "pouch"], [/borse/i, /shopper|tote|shop bag/i, "tote"], [/borse/i, /tracolla|crossbody/i, "crossbody"], [/borse/i, null, "handbag"],
  [/sneakers/i, null, "sneakers"], [/sandali/i, null, "sandals"], [/stival/i, null, "boots"], [/teli mare/i, null, "towel"], [/^charm/i, null, "charm"],
];

export type ColourName = "black" | "white" | "blue" | "light_blue" | "red" | "burgundy" | "green" | "grey" | "brown" | "beige" | "pink" | "orange" | "yellow" | "purple" | "gold" | "silver" | "turquoise" | "multi";
export const COLOURS: Record<ColourName, { name: Words; group: Words }> = (() => {
  const of = (name: Words, group: Words = name) => ({ name, group });
  const blue: Words = ["Blu", "Blau", "Bleu", "Azul"], red: Words = ["Rosso", "Rot", "Rouge", "Rojo"];
  return {
    black: of(["Nero", "Schwarz", "Noir", "Negro"]), white: of(["Bianco", "Weiß", "Blanc", "Blanco"]), blue: of(blue), light_blue: of(["Azzurro", "Hellblau", "Bleu clair", "Azul claro"], blue),
    red: of(red), burgundy: of(["Bordeaux", "Bordeaux", "Bordeaux", "Burdeos"], red), green: of(["Verde", "Grün", "Vert", "Verde"]), grey: of(["Grigio", "Grau", "Gris", "Gris"]),
    brown: of(["Marrone", "Braun", "Marron", "Marrón"]), beige: of(["Beige", "Beige", "Beige", "Beige"]), pink: of(["Rosa", "Rosa", "Rose", "Rosa"]), orange: of(["Arancione", "Orange", "Orange", "Naranja"]),
    yellow: of(["Giallo", "Gelb", "Jaune", "Amarillo"]), purple: of(["Viola", "Violett", "Violet", "Morado"]), gold: of(["Oro", "Gold", "Or", "Dorado"]), silver: of(["Argento", "Silber", "Argent", "Plateado"]),
    turquoise: of(["Turchese", "Türkis", "Turquoise", "Turquesa"], blue), multi: of(["Multicolore", "Mehrfarbig", "Multicolore", "Multicolor"]),
  };
})();
/** Colour words as they appear in our titles, in Italian and in the brands' English names. Patterns last: a striped blue bag is blue. */
export const COLOUR_WORDS: ReadonlyArray<readonly [RegExp, ColourName]> = [
  [/multicolor|multicolore|\bmulti\b|total mix/i, "multi"],
  [/bordeaux|burgundy|prune|vinaccia/i, "burgundy"], [/celeste|azzurr|light blue|\bsky\b/i, "light_blue"], [/turches|turquoise|ottanio/i, "turquoise"],
  [/\bner[oaie]\b|black|noir/i, "black"], [/navy|\bblue?\b|\bavio\b|petrolio|cobalto/i, "blue"], [/militar|\barmy\b|\bverde\b|\bverdi\b|green|olive|oliva|salvia/i, "green"],
  [/grigi|grey|gray|mink|melange|antracite/i, "grey"], [/marron|brown|coffee|moka|cuoio|tabacc|\bnut\b|taupe|tortora|cioccol|chocolat|brownie/i, "brown"],
  [/beige|sabbia|\bcream\b|panna|\becru\b|butter|camel|cammello|biscotto|latte|tofu|nude|sand\b|avorio|ivory|khaki|kaki|\bcalce\b/i, "beige"],
  [/rosa\b|pink|fuxia|fucsia|cipria/i, "pink"], [/aranci|orange/i, "orange"], [/giall|yellow|lime|senape/i, "yellow"], [/viola|purple|lilla|lilac|ametista|aubergine|melanzana/i, "purple"],
  [/\brosso\b|\brossa\b|\bred\b/i, "red"], [/\bbianc[oaie]\b|white|\bmilk\b/i, "white"], [/\boro\b|gold/i, "gold"], [/argent|silver/i, "silver"],
  [/stripes|\brighe\b|tartan|check|leopard|\bleo\b|maculat|animalier|fantasia/i, "multi"],
];
const PATTERN_AT = COLOUR_WORDS.length - 1;
/** The colour named first in a text. Three or more ("Bianco/Blu/Nero") are a mix; a pattern counts only when no colour is named. */
export function firstColour(text: string): ColourName | null {
  const found = COLOUR_WORDS.slice(0, PATTERN_AT).map(([re, name]) => ({ at: text.search(re), name })).filter(x => x.at >= 0).sort((a, b) => a.at - b.at);
  if (found.length === 0) return COLOUR_WORDS[PATTERN_AT][0].test(text) ? "multi" : null;
  return found.length >= 3 && text.split("/").length >= 3 ? "multi" : found[0].name;
}
export const isColourWord = (word: string): boolean => COLOUR_WORDS.slice(0, PATTERN_AT).some(([re]) => re.test(word));
/**
 * What our own brand calls its colours, as its SKUs write them, and the plain colour each belongs to: more exact than
 * "beige" or "blue" and never "multicolour" for a plain garment. Where another language has no usual name, the plain one.
 * Compared with the photographs of all 302 products on 2026-12-25: some codes mean another colour than they seem to ("VI
 * SCURO" is a dark green, "BEGONIA" a fuchsia, "OTTANIO" a turquoise), and one name can cover two (see the first lines).
 */
export const SHADES: ReadonlyArray<readonly [RegExp, Words, ColourName]> = [
  [/SIVIGLIA VI SCURO/, ["Verde scuro", "Dunkelgrün", "Vert foncé", "Verde oscuro"], "green"], [/MOSCA LIGHT BEIGE/, ["Beige chiaro", "Vanille", "Vanille", "Vainilla"], "beige"], [/MOSCA CIPRIA/, ["Rosa cipria", "Altrosa", "Vieux rose", "Rosa viejo"], "pink"],
  [/MOSCA AZZURRO/, ["Azzurro acqua", "Aqua", "Vert d'eau", "Verde agua"], "turquoise"], [/ESS1030 CARTADAZUCCHERO/, ["Carta da zucchero", "Hellblau", "Bleu clair", "Azul claro"], "light_blue"], [/JSE5BR000351 TABACCO/, ["Tabacco", "Camel", "Camel", "Camel"], "brown"],
  [/TESTA DI MORO|\bMORO\b/, ["Moro", "Dunkelbraun", "Marron foncé", "Marrón oscuro"], "brown"], [/MILITAR[EY]|\bARMY\b|VERDEARMY/, ["Verde militare", "Militärgrün", "Vert militaire", "Verde militar"], "green"],
  [/VERDE SCURO/, ["Verde scuro", "Dunkelgrün", "Vert foncé", "Verde oscuro"], "green"], [/VERDE ACQUA/, ["Verde acqua", "Aquagrün", "Vert d'eau", "Verde agua"], "green"], [/VERDEPOLVERE/, ["Verde polvere", "Pastellgrün", "Vert pastel", "Verde pastel"], "green"],
  [/SMERALDO/, ["Verde smeraldo", "Smaragdgrün", "Vert émeraude", "Verde esmeralda"], "green"], [/SALVIA/, ["Salvia", "Salbeigrün", "Vert sauge", "Verde salvia"], "green"], [/OTTANIO/, ["Ottanio", "Türkis", "Turquoise", "Turquesa"], "turquoise"],
  [/TABACCO/, ["Tabacco", "Tabakbraun", "Marron tabac", "Marrón tabaco"], "brown"], [/NOCCIOLA/, ["Nocciola", "Haselnussbraun", "Noisette", "Avellana"], "brown"], [/FANGO/, ["Fango", "Schlammbraun", "Marron taupe", "Marrón topo"], "brown"],
  [/COCCO|RUGGINE/, ["Ruggine", "Rostbraun", "Rouille", "Teja"], "brown"],
  [/CAMEL\b|CAMMELLO|COL108/, ["Cammello", "Camel", "Camel", "Camel"], "beige"], [/CALCE/, ["Beige calce", "Hellbeige", "Beige clair", "Beige claro"], "beige"], [/LIGHT BEIGE/, ["Beige chiaro", "Hellbeige", "Beige clair", "Beige claro"], "beige"],
  [/\bCORDA\b/, ["Beige corda", "Beige", "Beige", "Beige"], "beige"], [/BISCOTTO/, ["Beige biscotto", "Camel", "Camel", "Camel"], "beige"], [/SABBIA|\bSAND\b/, ["Sabbia", "Sand", "Sable", "Arena"], "beige"],
  [/TORTORA/, ["Tortora", "Taupe", "Taupe", "Taupe"], "beige"], [/PANNA/, ["Panna", "Cremeweiß", "Crème", "Crema"], "beige"], [/GESSO/, ["Bianco gesso", "Kreideweiß", "Blanc craie", "Blanco tiza"], "white"], [/GHIACCIO/, ["Bianco ghiaccio", "Weiß", "Blanc", "Blanco"], "white"],
  [/CARTA ?DA ?ZUCCHERO|\bCDZ\b/, ["Carta da zucchero", "Graublau", "Bleu gris", "Azul grisáceo"], "blue"], [/\bAVIO\b/, ["Blu avio", "Taubenblau", "Bleu gris", "Azul grisáceo"], "blue"], [/ACMARINA/, ["Acqua marina", "Eisblau", "Bleu glacier", "Azul hielo"], "light_blue"],
  [/GRIGIO BLU/, ["Grigio blu", "Graublau", "Gris bleu", "Gris azulado"], "blue"], [/NAVY/, ["Blu navy", "Marineblau", "Bleu marine", "Azul marino"], "blue"], [/BLU ROYAL/, ["Blu royal", "Königsblau", "Bleu roi", "Azul royal"], "blue"],
  [/\bNOTTE\b/, ["Blu notte", "Nachtblau", "Bleu nuit", "Azul noche"], "blue"], [/\bDENIM\b/, ["Blu denim", "Jeansblau", "Bleu denim", "Azul denim"], "blue"],
  [/CELESTE/, ["Celeste", "Hellblau", "Bleu clair", "Celeste"], "light_blue"], [/AZZURRO/, ["Azzurro", "Hellblau", "Bleu clair", "Azul claro"], "light_blue"],
  [/ANTRACITE/, ["Antracite", "Anthrazit", "Anthracite", "Antracita"], "grey"], [/GRIGIO ?SC(?:URO)?\b/, ["Grigio scuro", "Dunkelgrau", "Gris foncé", "Gris oscuro"], "grey"], [/PIOMBO/, ["Grigio piombo", "Anthrazit", "Anthracite", "Antracita"], "grey"],
  [/MATTONE/, ["Mattone", "Ziegelrot", "Rouge brique", "Rojo ladrillo"], "red"], [/MARSALA/, ["Marsala", "Weinrot", "Bordeaux", "Burdeos"], "burgundy"],
  [/SENAPE/, ["Senape", "Senfgelb", "Jaune moutarde", "Amarillo mostaza"], "yellow"], [/\bOCRA\b/, ["Ocra", "Ocker", "Ocre", "Ocre"], "yellow"],
  [/ROSA ANTICO/, ["Rosa antico", "Altrosa", "Vieux rose", "Rosa viejo"], "pink"], [/CIPRIA/, ["Rosa cipria", "Puderrosa", "Rose poudré", "Rosa empolvado"], "pink"], [/LIGHTROSE/, ["Rosa chiaro", "Hellrosa", "Rose clair", "Rosa claro"], "pink"], [/BEGONIA/, ["Fucsia begonia", "Fuchsia", "Fuchsia", "Fucsia"], "pink"],
  [/TRAMONTO/, ["Arancio tramonto", "Orange", "Orange", "Naranja"], "orange"], [/CANTALUPO/, ["Arancio cantalupo", "Lachs", "Saumon", "Salmón"], "orange"], [/VIOLA SCURO/, ["Viola scuro", "Dunkelviolett", "Violet foncé", "Morado oscuro"], "purple"],
];
export function shadeOf(sku: string): { name: Words; colour: ColourName } | null {
  const text = sku.toUpperCase().replace(/[_-]+/g, " "), found = SHADES.find(([re]) => re.test(text));
  return found ? { name: found[1], colour: found[2] } : null;
}
/** What our own articles are, as the middle of their titles says it ("Oxford - Pantalone con Pences - Comfort"). First match wins; what is not here keeps the plain name of its kind. */
export const OWN_KINDS: ReadonlyArray<readonly [RegExp, Words]> = [
  [/pantalone chino/i, ["Pantaloni Chino", "Chinohose", "Pantalon chino", "Pantalón chino"]], [/pantalone carpenter/i, ["Pantaloni Carpenter", "Carpenter-Hose", "Pantalon carpenter", "Pantalón carpenter"]],
  [/pantalone con pences/i, ["Pantaloni con Pences", "Bundfaltenhose", "Pantalon à pinces", "Pantalón con pinzas"]], [/pantalone.* velluto rocciatore/i, ["Pantaloni in Velluto", "Cordhose", "Pantalon en velours côtelé", "Pantalón de pana"]],
  [/pantalone cargo in velluto/i, ["Pantaloni Cargo in Velluto", "Cargohose", "Pantalon cargo en velours", "Pantalón cargo"]],
  [/bermuda cargo/i, ["Bermuda Cargo", "Cargo-Bermudashorts", "Bermuda cargo", "Bermudas cargo"]], [/bermuda carpenter/i, ["Bermuda Carpenter", "Carpenter-Bermudashorts", "Bermuda carpenter", "Bermudas carpenter"]],
  [/bermuda con pences/i, ["Bermuda con Pences", "Bundfalten-Bermudashorts", "Bermuda à pinces", "Bermudas con pinzas"]], [/bermuda in corduroy/i, ["Bermuda in Velluto a Coste", "Cord-Bermudashorts", "Bermuda en velours côtelé", "Bermudas de pana"]],
  [/bermuda in denim/i, ["Bermuda di Jeans", "Jeans-Bermudashorts", "Bermuda en jean", "Bermudas vaqueras"]], [/bermuda/i, ["Bermuda", "Bermudashorts", "Bermuda", "Bermudas"]],
  [/camicia a quadri/i, ["Camicia a Quadri", "Kariertes Hemd", "Chemise à carreaux", "Camisa de cuadros"]], [/overshirt a quadri/i, ["Overshirt a Quadri", "Kariertes Overshirt", "Surchemise à carreaux", "Sobrecamisa de cuadros"]], [/overshirt/i, ["Overshirt", "Overshirt", "Surchemise", "Sobrecamisa"]],
  [/giacca in jersey/i, ["Giacca in Jersey", "Jersey-Sakko", "Blazer en jersey", "Americana de punto"]], [/polo in maglia/i, ["Polo in Maglia", "Strickpolo", "Polo en maille", "Polo de punto"]], [/polo in spugna/i, ["Polo in Spugna", "Frottee-Poloshirt", "Polo en éponge", "Polo de rizo"]],
  [/maglia girocollo manica corta/i, ["Maglia a Manica Corta", "Strick-T-Shirt", "T-shirt en maille", "Camiseta de punto"]], [/maglia scollo v/i, ["Maglia con Scollo a V", "Pullover mit V-Ausschnitt", "Pull col V", "Jersey de cuello de pico"]],
  [/maglia traforata/i, ["Maglia Traforata", "Lochstrickpullover", "Pull ajouré", "Jersey calado"]], [/maglia zip con cappuccio/i, ["Maglia con Zip e Cappuccio", "Strickjacke mit Kapuze", "Gilet zippé à capuche", "Chaqueta de punto con capucha"]], [/maglia in spugna/i, ["T-shirt in Spugna", "Frottee-T-Shirt", "T-shirt en éponge", "Camiseta de rizo"]],
  [/serafino in puro lino/i, ["Maglia Serafino in Lino", "Leinen-Henley-Shirt", "T-shirt tunisien en lin", "Camiseta panadera de lino"]], [/serafino/i, ["T-shirt Serafino", "Henley-T-Shirt", "T-shirt tunisien", "Camiseta panadera"]],
  [/t-shirt manica lunga/i, ["T-shirt a Manica Lunga", "Langarmshirt", "T-shirt manches longues", "Camiseta de manga larga"]], [/t-shirt.* scollo (?:a )?v\b/i, ["T-shirt con Scollo a V", "T-Shirt mit V-Ausschnitt", "T-shirt col V", "Camiseta de cuello de pico"]],
  [/t-shirt.* con taschino/i, ["T-shirt con Taschino", "T-Shirt mit Brusttasche", "T-shirt à poche", "Camiseta con bolsillo"]], [/t-shirt in puro lino/i, ["T-shirt in Lino", "Leinen-T-Shirt", "T-shirt en lin", "Camiseta de lino"]],
];
const KNITWEAR_CREW: Words = ["Maglia Girocollo", "Rundhalspullover", "Pull col rond", "Jersey de cuello redondo"];
export const ownKind = (title: string, type: string): Words | null => OWN_KINDS.find(([re]) => re.test(title))?.[1] ?? (type === "SWEATER" && /maglia girocollo/i.test(title) ? KNITWEAR_CREW : null);
/** Words that say a colour belongs to a part, or to what the product is worn with: "con profili panna", "scritta rossa". */
const A_PART = /(?:profil|dettagl|bord|scritt|ricam|stamp|logo|insert|foder|intern|suol|manic|tracoll|cucitur|impuntur|finitur|\bzip|cernier|botton|lacc|pois|patch|accent|contrast|\bfilo\b|fiocc|cintur|collett|polsin|etichett|grafic|frasi?\b|abbina|indoss|\bcon (?:un |i |il |la |le )?(?:jeans|denim|pantalon|gonn|camici|stival|sandal|top|capi))[^.\n]{0,28}$/i;
/** "Colore: panna", "nei toni del marrone", "color bianco panna": what the text states about the product, not about a trim. */
export function colourStated(text: string): ColourName | null {
  const label = firstColour(/\bcolore\s*:\s*([^\n.;]{3,60})/i.exec(text)?.[1] ?? "");
  if (label) return label;
  for (const m of text.matchAll(/\b(?:ne[il] ton[io] del(?:la)?|color)\s+([^\n.;,]{3,30})/gi)) if (!A_PART.test(text.slice(Math.max(0, m.index - 45), m.index))) { const said = firstColour(m[1]); if (said) return said; }
  return null;
}
/** The colour the first lines of the text give the product itself; two joined ("bianco e blu") are a mix. */
export function colourSaid(text: string): ColourName | null {
  const found = COLOUR_WORDS.slice(0, PATTERN_AT).flatMap(([re, name]) => [...text.matchAll(new RegExp(re.source, "gi"))].map(m => ({ at: m.index, end: m.index + m[0].length, name })))
    .filter(x => !A_PART.test(text.slice(Math.max(0, x.at - 45), x.at))).sort((a, b) => a.at - b.at);
  if (found.length === 0) return null;
  const [one] = found, other = found.find(x => x.name !== one.name && x.at >= one.end && /^\s*(?:e|\/)\s*$/.test(text.slice(one.end, x.at)));
  return other ? "multi" : one.name;
}
/** Other words of a colour name ("Black Pure", "Blue Depth", "Dark Brown") that must not end up in the model name. */
export const COLOUR_TAIL = /^(?:pure|depth|dark|light|blackish|brownish|frost|blue|avio|plaza|mirage|melange|natural|ink|shadow|total|desert|emb|sb|new|flock|gd)$/i;
/** The shop's own colour field, used when title and description say nothing. */
export const SHOP_COLOURS: Record<string, ColourName> = {
  nero: "black", bianco: "white", blu: "blue", azzurro: "light_blue", rosso: "red", verde: "green", grigio: "grey", marrone: "brown", beige: "beige", rosa: "pink", arancio: "orange", arancione: "orange",
  giallo: "yellow", viola: "purple", oro: "gold", argento: "silver", multi: "multi", vari: "multi",
};

export const MATERIALS: ReadonlyArray<readonly [RegExp, Words]> = [
  [/cotone|cotton/i, ["Cotone", "Baumwolle", "Coton", "Algodón"]], [/cashmere|cachemire/i, ["Cashmere", "Kaschmir", "Cachemire", "Cachemira"]], [/lana vergine/i, ["Lana vergine", "Schurwolle", "Laine vierge", "Lana virgen"]],
  [/merino/i, ["Lana merino", "Merinowolle", "Laine mérinos", "Lana merina"]], [/\blana\b|wool/i, ["Lana", "Wolle", "Laine", "Lana"]], [/mohair/i, ["Mohair", "Mohair", "Mohair", "Mohair"]], [/alpaca/i, ["Alpaca", "Alpaka", "Alpaga", "Alpaca"]],
  [/\bseta\b|silk/i, ["Seta", "Seide", "Soie", "Seda"]], [/\blino\b|linen/i, ["Lino", "Leinen", "Lin", "Lino"]], [/viscosa|viscose|rayon/i, ["Viscosa", "Viskose", "Viscose", "Viscosa"]], [/modal/i, ["Modal", "Modal", "Modal", "Modal"]],
  [/lyocell|tencel/i, ["Lyocell", "Lyocell", "Lyocell", "Lyocell"]], [/poliestere|polyester/i, ["Poliestere", "Polyester", "Polyester", "Poliéster"]], [/poliammid|poliamid|polyamid/i, ["Poliammide", "Polyamid", "Polyamide", "Poliamida"]],
  [/nylon/i, ["Nylon", "Nylon", "Nylon", "Nailon"]], [/elastomultiestere/i, ["Elastomultiestere", "Elastomultiester", "Élastomultiester", "Elastomultiéster"]], [/elast|spandex|lycra/i, ["Elastan", "Elasthan", "Élasthanne", "Elastano"]], [/acrilic|acrylic/i, ["Acrilico", "Acryl", "Acrylique", "Acrílico"]],
  [/ecopelle|eco[- ]pelle|simil ?pelle|pelle (?:vegana|sintetica|ecologica)|effetto pelle|vegan leather/i, ["Ecopelle", "Kunstleder", "Similicuir", "Piel sintética"]],
  [/eco[- ]?pellicc|pelliccia (?:sintetica|ecologica|effetto)|(?:faux|eco)[- ]?fur|(?:effetto|eco)[- ](?:shearling|montone)/i, ["Ecopelliccia", "Kunstfell", "Fausse fourrure", "Pelo sintético"]],
  [/paglia sintetica/i, ["Paglia sintetica", "Synthetisches Stroh", "Paille synthétique", "Paja sintética"]], [/\bpaglia\b/i, ["Paglia", "Stroh", "Paille", "Paja"]], [/\bspugna\b/i, ["Spugna", "Frottee", "Éponge", "Rizo"]],
  [/neoprene/i, ["Neoprene", "Neopren", "Néoprène", "Neopreno"]], [/microfibra/i, ["Microfibra", "Mikrofaser", "Microfibre", "Microfibra"]], [/\btela\b|canvas/i, ["Tela", "Canvas", "Toile", "Lona"]], [/camoscio|scamosciat|suede/i, ["Pelle scamosciata", "Wildleder", "Daim", "Ante"]], [/pelle|leather/i, ["Pelle", "Leder", "Cuir", "Piel"]],
  [/poliuretano|polyurethane|\bpu\b/i, ["Poliuretano", "Polyurethan", "Polyuréthane", "Poliuretano"]], [/piuma|down\b|piumino d/i, ["Piuma", "Daunen", "Duvet", "Plumón"]], [/raffia|rafia/i, ["Rafia", "Bast", "Raphia", "Rafia"]],
  [/velluto|corduroy/i, ["Velluto", "Cord", "Velours", "Pana"]], [/denim/i, ["Denim", "Denim", "Denim", "Denim"]], [/pile|fleece/i, ["Pile", "Fleece", "Polaire", "Forro polar"]], [/gomma|rubber/i, ["Gomma", "Gummi", "Caoutchouc", "Goma"]],
  [/metallic|lurex/i, ["Fibra metallizzata", "Metallfaser", "Fibre métallisée", "Fibra metalizada"]], [/canapa/i, ["Canapa", "Hanf", "Chanvre", "Cáñamo"]], [/cupro/i, ["Cupro", "Cupro", "Cupro", "Cupro"]], [/acetato/i, ["Acetato", "Acetat", "Acétate", "Acetato"]],
];
/** When our own text does not say what it is made of, the page says so too. */
export const SEE_LABEL: Words = ["Vedi etichetta", "Siehe Etikett", "Voir l'étiquette", "Ver etiqueta"];
export const NOT_SAID: Words = ["Non specificato", "Nicht angegeben", "Non précisé", "No especificado"];
export const PLAIN_FABRIC: Words = ["Tessuto", "Textil", "Textile", "Textil"], TECHNICAL_FABRIC: Words = ["Tessuto tecnico", "Funktionsstoff", "Tissu technique", "Tejido técnico"];

/** "Misto lana" and nothing more: a blend of which only this part is known. */
export const BLEND: Words = ["Misto {x}", "Mischgewebe mit {x}", "Mélange de {x}", "Mezcla de {x}"];

/** Details we can state because our own description says so. */
export type Detail = { test: RegExp; not?: RegExp; text: Words; types?: RegExp };
const CLOTHES = /COAT|SWEATSHIRT|SWEATER|SHIRT|PANTS|SHORTS|SKIRT|DRESS/, TOPS = /COAT|SWEATSHIRT|SWEATER|SHIRT|DRESS/, BAGS = /HANDBAG|BACKPACK|DUFFEL_BAG|WALLET/;
export const DETAILS: readonly Detail[] = [
  { test: /cappuccio (?:regolabile|con coulisse)/i, types: TOPS, text: ["cappuccio regolabile", "verstellbare Kapuze", "capuche réglable", "capucha ajustable"] },
  { test: /cappuccio/i, not: /senza cappuccio|cappuccio (?:regolabile|con coulisse)/i, types: TOPS, text: ["cappuccio", "Kapuze", "capuche", "capucha"] },
  { test: /90[-/ ]?10|piuma.{0,30}RDS|RDS/i, types: /COAT/, text: ["imbottitura in piuma certificata RDS", "RDS-zertifizierte Daunenfüllung", "garnissage en duvet certifié RDS", "relleno de plumón con certificado RDS"] },
  { test: /primaloft/i, types: /COAT|PANTS/, text: ["imbottitura PrimaLoft", "PrimaLoft-Füllung", "garnissage PrimaLoft", "relleno PrimaLoft"] },
  { test: /imbottit|imbottitura/i, not: /RDS|primaloft/i, types: /COAT|PANTS/, text: ["imbottitura calda", "wärmende Füllung", "garnissage chaud", "relleno cálido"] },
  { test: /impermeabil/i, types: /COAT|PANTS|BACKPACK|HANDBAG|WALLET/, text: ["tessuto impermeabile", "wasserdichter Stoff", "tissu imperméable", "tejido impermeable"] },
  { test: /idrorepellent|water repellent/i, not: /impermeabil/i, types: /COAT|PANTS|BACKPACK|HANDBAG|WALLET/, text: ["tessuto idrorepellente", "wasserabweisender Stoff", "tissu déperlant", "tejido repelente al agua"] },
  { test: /antivento/i, types: /COAT|PANTS/, text: ["protezione dal vento", "Windschutz", "protection contre le vent", "protección contra el viento"] },
  { test: /traspirant/i, types: /COAT|PANTS|SWEATSHIRT|SHIRT|SWIMWEAR/, text: ["tessuto traspirante", "atmungsaktiver Stoff", "tissu respirant", "tejido transpirable"] },
  { test: /asciugatura rapida/i, types: /SWIMWEAR/, text: ["asciugatura rapida", "schnelltrocknend", "séchage rapide", "secado rápido"] },
  { test: /zip a doppio cursore|doppio cursore/i, types: /COAT/, text: ["zip a doppio cursore", "Zwei-Wege-Reißverschluss", "zip à double curseur", "cremallera de doble cursor"] },
  { test: /tasche (?:laterali|frontali)|due tasche/i, types: /COAT|PANTS|SHORTS|SWEATSHIRT/, text: ["tasche laterali", "Seitentaschen", "poches latérales", "bolsillos laterales"] },
  { test: /tasca interna/i, types: /COAT|HANDBAG|BACKPACK|DUFFEL_BAG/, text: ["tasca interna", "Innentasche", "poche intérieure", "bolsillo interior"] },
  { test: /porta ?laptop|porta ?pc/i, types: BAGS, text: ["scomparto per laptop", "Laptopfach", "compartiment pour ordinateur portable", "compartimento para portátil"] },
  { test: /tracolla (?:regolabile|removibile)|tracolla.{0,25}(?:regolabile|removibile)/i, types: BAGS, text: ["tracolla regolabile", "verstellbarer Schulterriemen", "bandoulière réglable", "correa ajustable"] },
  { test: /chiusura magnetica|patta magnetica/i, types: BAGS, text: ["chiusura magnetica", "Magnetverschluss", "fermeture magnétique", "cierre magnético"] },
  { test: /porta ?tessere|portacarte|porta ?banconote/i, types: /WALLET/, text: ["scomparti per carte e banconote", "Fächer für Karten und Scheine", "compartiments pour cartes et billets", "compartimentos para tarjetas y billetes"] },
  { test: /collo alto|dolcevita/i, types: TOPS, text: ["collo alto", "Stehkragen", "col montant", "cuello alto"] },
  { test: /girocollo/i, types: TOPS, text: ["girocollo", "Rundhalsausschnitt", "col rond", "cuello redondo"] },
  { test: /scollo a v\b/i, types: TOPS, text: ["scollo a V", "V-Ausschnitt", "col en V", "cuello en pico"] },
  { test: /maniche lunghe/i, types: TOPS, text: ["maniche lunghe", "lange Ärmel", "manches longues", "manga larga"] },
  { test: /maniche corte/i, types: TOPS, text: ["maniche corte", "kurze Ärmel", "manches courtes", "manga corta"] },
  { test: /polsini (?:elasticizzati|a coste)|lavorazione a coste/i, types: /COAT|SWEATSHIRT|SWEATER|SCARF|HAT/, text: ["finiture a coste", "gerippte Abschlüsse", "finitions côtelées", "acabados acanalados"] },
  { test: /coulisse/i, not: /cappuccio (?:regolabile )?con coulisse/i, types: /PANTS|SHORTS|SKIRT|DRESS|SWIMWEAR/, text: ["coulisse in vita", "Tunnelzug in der Taille", "taille à cordon", "cintura con cordón"] },
  { test: /slim fit|vestibilità slim/i, types: CLOTHES, text: ["vestibilità slim", "schmale Passform", "coupe ajustée", "corte ajustado"] },
  { test: /oversize|fit (?:leggermente )?over\b/i, types: CLOTHES, text: ["vestibilità ampia", "weite Passform", "coupe ample", "corte holgado"] },
  { test: /logo.{0,25}ricamat|ricamo.{0,20}logo/i, text: ["logo ricamato", "gesticktes Logo", "logo brodé", "logotipo bordado"] },
  { test: /patch logo|logo.{0,25}(?:patch|toppa)/i, text: ["patch con logo", "Logo-Patch", "écusson logo", "parche con logotipo"] },
  { test: /logo.{0,30}(?:metall|dorat)/i, types: BAGS, text: ["logo in metallo", "Logo aus Metall", "logo en métal", "logotipo de metal"] },
  { test: /riciclat/i, text: ["materiali riciclati", "recycelte Materialien", "matières recyclées", "materiales reciclados"] },
  { test: /vegan|cruelty free/i, text: ["materiali vegani", "vegane Materialien", "matières véganes", "materiales veganos"] },
  { test: /fran(?:ge|gia)/i, types: /TOWEL|SCARF|HANDBAG/, text: ["frange decorative", "dekorative Fransen", "franges décoratives", "flecos decorativos"] },
  { test: /tacco basso|tacco texano/i, types: /BOOT|SHOES/, text: ["tacco basso", "niedriger Absatz", "talon bas", "tacón bajo"] },
];

/** Generic words of an Italian model name that mean nothing abroad (names such as "Hunter" or "Bonneval" stay). */
export const ITALIAN_WORDS = /^(?:a|ad|al|alla|allo|ai|con|senza|da|dal|di|del|della|e|ed|in|per|su|un|una|uno|il|lo|la|le|i|gli|donna|uomo|unisex|giacca|giaccone|giubbotto|piumino|gilet|cappotto|pellicc\w*|eco|maglia|maglione|felpa|pantalon[ei]|pantaloncini|jeans|camicia|gonna|abito|vestito|costume|borsa|borsetta|borsone|pochette|zaino|portafoglio|portacarte|cappell\w*|cuffia|berretto|sciarpa|calz[ae]|sneakers?|sandal[oi]|stival\w*|telo|mare|sci|viaggio|tracolla|portafoglio|lung[oa]|cort[oa]|lucid[oa]|legger[oa]|ultra|imbottit[oa]|imbottitura|cappuccio|collo|cintura|trapezio|piedi|ampio|lavorazione|trecce|righe|mezza|doppia|elastico|logato|logo|curvo|classic[oa]|lana|cotone|lino|taglio|vivo|fiammata|mist[oa]|pelle|ecopelle|orsetto|flanella|stampa|cocco|tasche|palazzo|ibrida|taglia|collezione|maculat[oa]|animalier|nera?|nero|bianc[oa]|blu|rosso|verde|grigi[oa]|marrone|rosa|viola)$/i;

export const TEXTS = {
  intro: ["{brand} {kind} {gender}{model}: prodotto originale nel colore {colour}.", "{brand} {kind} für {gender}{model}: Originalprodukt in der Farbe {colour}.", "{brand} {kind} {gender}{model} : produit d'origine, coloris {colour}.", "{brand} {kind} {gender}{model}: producto original en color {colour}."],
  made_of: ["COMPOSIZIONE: {value}.", "ZUSAMMENSETZUNG: {value}.", "COMPOSITION : {value}.", "COMPOSICIÓN: {value}."],
  material: ["MATERIALE: {value}.", "MATERIAL: {value}.", "MATIÈRE : {value}.", "MATERIAL: {value}."],
  details: ["DETTAGLI: {value}.", "DETAILS: {value}.", "DÉTAILS : {value}.", "DETALLES: {value}."],
  measures: ["DIMENSIONI: {value}.", "MASSE: {value}.", "DIMENSIONS : {value}.", "MEDIDAS: {value}."],
  size: ["TAGLIA: scegli la tua misura abituale e confrontala con la tabella taglie prima dell'acquisto.", "GRÖSSE: Wählen Sie Ihre übliche Größe und vergleichen Sie sie vor dem Kauf mit der Größentabelle.", "TAILLE : choisissez votre taille habituelle et comparez-la au guide des tailles avant l'achat.", "TALLA: elige tu talla habitual y compárala con la guía de tallas antes de comprar."],
  /** One size at a time: what the label says and what it is here. */
  italian_to_local: ["TAGLIA: {it} italiana.", "GRÖSSE: italienische Größe {it}, entspricht etwa der deutschen Größe {local}. Bitte vergleichen Sie Ihre Maße vor dem Kauf mit der Größentabelle.", "TAILLE : taille italienne {it}, soit environ une taille française {local}. Comparez vos mesures au guide des tailles avant l'achat.", "TALLA: talla italiana {it}, equivale aproximadamente a la talla española {local}. Compara tus medidas con la guía de tallas antes de comprar."],
  /** When our own text says that it fits larger than usual. */
  fits_large: [" Questo modello veste circa una taglia in più.", " Dieses Modell fällt etwa eine Größe größer aus.", " Ce modèle taille environ une taille au-dessus.", " Este modelo talla aproximadamente una talla más."],
  one_size: ["TAGLIA UNICA.", "EINHEITSGRÖSSE.", "TAILLE UNIQUE.", "TALLA ÚNICA."],
  original: ["ORIGINALE {brand}: articolo nuovo, con cartellino ed etichette del marchio.", "ORIGINAL {brand}: neue Ware mit Etiketten der Marke.", "ORIGINAL {brand} : article neuf, avec les étiquettes de la marque.", "ORIGINAL {brand}: artículo nuevo, con las etiquetas de la marca."],
  care: ["Seguire le istruzioni riportate sull'etichetta", "Pflegehinweise auf dem Etikett beachten", "Suivre les instructions de l'étiquette", "Seguir las instrucciones de la etiqueta"],
  adult: ["Adulto", "Erwachsener", "Adulte", "Adulto"], standard: ["Standard", "Standard", "Standard", "Estándar"], regular: ["Regular", "Regular", "Regular", "Regular"],
  one: ["Taglia unica", "Einheitsgröße", "Taille unique", "Talla única"], casual: ["Casual", "Casual", "Décontracté", "Casual"],
} as const satisfies Record<string, Words>;
