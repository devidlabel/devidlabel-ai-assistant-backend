/**
 * M.A.R.E. marketplace cutover registry.
 *
 * Single source of truth for WHO writes each provider x market x flow:
 * Channable (today) or this Worker (target). Pure functions, no I/O, no secrets.
 *
 * Safety model (fail closed):
 * - Default owner of every channel is CHANNABLE; nothing is promoted by default.
 * - A configured CANARY/LIVE mode is clamped to SHADOW when the code has no writer
 *   for that flow (WRITER_LEVEL), when the kill switch is on, or (LIVE only) when
 *   nobody attested that Channable is disabled for that channel. This keeps a
 *   single writer per channel and makes a bad config harmless.
 * - Every future writer MUST call decideWrite() immediately before a provider call.
 */
export const CUTOVER_PROVIDERS = ["amazon", "spartoo"] as const;
export const CUTOVER_FLOWS = [
  "catalog", "stock", "price", "order_import", "tracking", "cancellation_return",
] as const;
export const CUTOVER_MODES = ["CHANNABLE", "SHADOW", "CANARY", "LIVE"] as const;
export type CutoverProvider = typeof CUTOVER_PROVIDERS[number];
export type CutoverFlow = typeof CUTOVER_FLOWS[number];
export type CutoverMode = typeof CUTOVER_MODES[number];
/** NONE = no provider writer in code; PILOT = per-SKU/per-order guarded writer; BULK = production writer. */
export type WriterLevel = "NONE" | "PILOT" | "BULK";
export type CutoverChannel = Readonly<{ provider: CutoverProvider; market: string; flow: CutoverFlow }>;

/** Markets per provider. Spartoo products are managed on the home host (IT) for FR/ES/DE/IT. */
export const CUTOVER_MARKETS: Readonly<Record<CutoverProvider, readonly string[]>> = {
  amazon: ["IT", "DE", "FR", "ES"],
  spartoo: ["IT"],
};

/**
 * What exists in code TODAY. Change a value only in the pull request that adds
 * the corresponding writer together with its tests.
 * - amazon catalog: listing queue (ops/amazon/jobs) already writes offers/attributes.
 * - amazon stock and price: marketplace-amazon-offers (all offers of a market, differences only).
 * - spartoo catalog, stock and price: our own feed (marketplace-feed-publisher) plus stock changes in between
 *   (marketplace-spartoo-stock). The feed is live only once Spartoo reads our address.
 * - spartoo orders and tracking: marketplace-spartoo-import.
 * - everything else: read-only observation / preview only.
 */
export const WRITER_LEVEL: Readonly<Record<CutoverProvider, Readonly<Record<CutoverFlow, WriterLevel>>>> = {
  amazon: {
    // cancellation_return: cancellations only (src/marketplace-amazon-import.ts). Returns stay with a person.
    catalog: "BULK", stock: "BULK", price: "BULK",
    order_import: "BULK", tracking: "BULK", cancellation_return: "BULK",
  },
  spartoo: {
    catalog: "BULK", stock: "BULK", price: "BULK",
    order_import: "BULK", tracking: "BULK", cancellation_return: "NONE",
  },
};

export type CutoverEnv = {
  MARKETPLACE_CUTOVER_MODES?: string;
  MARKETPLACE_KILL_SWITCH?: string;
  MARKETPLACE_CHANNABLE_DISABLED?: string;
  MARKETPLACE_CANARY_KEYS?: string;
  MARKETPLACE_AMAZON_ZERO_GUARD?: string;
  [key: string]: unknown;
};

const MODE_RANK: Readonly<Record<CutoverMode, number>> = { CHANNABLE: 0, SHADOW: 1, CANARY: 2, LIVE: 3 };
const KEY_RE = /^[a-z]+:([A-Z]{2}|\*):([a-z_]+|\*)$/;
const CANARY_ITEM_RE = /^[A-Za-z0-9][A-Za-z0-9_. :/-]{0,119}$/;
const MAX_CANARY_ITEMS = 50;

export function channelKey(channel: CutoverChannel): string {
  return `${channel.provider}:${channel.market}:${channel.flow}`;
}

export function allChannels(): CutoverChannel[] {
  const out: CutoverChannel[] = [];
  for (const provider of CUTOVER_PROVIDERS)
    for (const market of CUTOVER_MARKETS[provider])
      for (const flow of CUTOVER_FLOWS) out.push({ provider, market, flow });
  return out;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  try { return JSON.parse(value); } catch { return Symbol.for("invalid"); }
}
const INVALID = Symbol.for("invalid");

export type CutoverConfig = {
  kill_switch: boolean;
  modes: ReadonlyArray<{ pattern: string; mode: CutoverMode; specificity: number }>;
  channable_disabled: ReadonlySet<string>;
  canary_keys: ReadonlyMap<string, ReadonlySet<string>>;
  errors: string[];
};

/** Parses the (non-secret) wrangler vars. Invalid input never widens permissions. */
export function parseCutoverConfig(env: CutoverEnv): CutoverConfig {
  const errors: string[] = [];
  const modes: Array<{ pattern: string; mode: CutoverMode; specificity: number }> = [];
  const rawModes = parseJson(env.MARKETPLACE_CUTOVER_MODES);
  if (rawModes === INVALID) errors.push("modes_json_invalid");
  else if (rawModes !== undefined) {
    if (rawModes === null || typeof rawModes !== "object" || Array.isArray(rawModes)) errors.push("modes_not_object");
    else for (const [pattern, mode] of Object.entries(rawModes as Record<string, unknown>)) {
      const parts = pattern.split(":");
      if (!KEY_RE.test(pattern) || !(CUTOVER_PROVIDERS as readonly string[]).includes(parts[0]) ||
          (parts[2] !== "*" && !(CUTOVER_FLOWS as readonly string[]).includes(parts[2])) ||
          !(CUTOVER_MODES as readonly string[]).includes(mode as string)) {
        errors.push(`mode_entry_ignored:${pattern.slice(0, 60)}`);
        continue;
      }
      modes.push({ pattern, mode: mode as CutoverMode, specificity: parts.filter(p => p !== "*").length });
    }
  }
  const disabled = new Set<string>();
  const rawDisabled = parseJson(env.MARKETPLACE_CHANNABLE_DISABLED);
  if (rawDisabled === INVALID) errors.push("channable_disabled_json_invalid");
  else if (rawDisabled !== undefined) {
    if (!Array.isArray(rawDisabled)) errors.push("channable_disabled_not_array");
    else for (const item of rawDisabled)
      if (typeof item === "string" && KEY_RE.test(item) && !item.includes("*")) disabled.add(item);
      else errors.push("channable_disabled_entry_ignored");
  }
  const canary = new Map<string, Set<string>>();
  const rawCanary = parseJson(env.MARKETPLACE_CANARY_KEYS);
  if (rawCanary === INVALID) errors.push("canary_keys_json_invalid");
  else if (rawCanary !== undefined) {
    if (rawCanary === null || typeof rawCanary !== "object" || Array.isArray(rawCanary)) errors.push("canary_keys_not_object");
    else for (const [key, items] of Object.entries(rawCanary as Record<string, unknown>)) {
      if (!KEY_RE.test(key) || key.includes("*") || !Array.isArray(items) || items.length > MAX_CANARY_ITEMS ||
          items.some(x => typeof x !== "string" || !CANARY_ITEM_RE.test(x))) {
        errors.push(`canary_entry_ignored:${key.slice(0, 60)}`);
        continue;
      }
      canary.set(key, new Set(items as string[]));
    }
  }
  return {
    kill_switch: String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true",
    modes, channable_disabled: disabled, canary_keys: canary, errors,
  };
}

export function configuredMode(config: CutoverConfig, channel: CutoverChannel): CutoverMode {
  let best: { mode: CutoverMode; specificity: number } | null = null;
  const key = channelKey(channel);
  for (const entry of config.modes) {
    const want = entry.pattern.split(":"), have = key.split(":");
    if (!want.every((part, i) => part === "*" || part === have[i])) continue;
    // Most specific rule wins; on a tie the SAFER (lower) mode wins.
    if (!best || entry.specificity > best.specificity ||
        (entry.specificity === best.specificity && MODE_RANK[entry.mode] < MODE_RANK[best.mode]))
      best = { mode: entry.mode, specificity: entry.specificity };
  }
  return best?.mode ?? "CHANNABLE";
}

export type EffectiveMode = {
  channel: string; provider: CutoverProvider; market: string; flow: CutoverFlow;
  configured_mode: CutoverMode; effective_mode: CutoverMode;
  writer_level: WriterLevel; clamp_reason: string | null;
  channable_disabled_attested: boolean; canary_items: number;
};

export function effectiveMode(config: CutoverConfig, channel: CutoverChannel): EffectiveMode {
  const key = channelKey(channel);
  const configured = configuredMode(config, channel);
  const writer = WRITER_LEVEL[channel.provider][channel.flow];
  const attested = config.channable_disabled.has(key);
  let effective = configured, reason: string | null = null;
  if (MODE_RANK[configured] >= MODE_RANK.CANARY) {
    if (config.kill_switch) { effective = "SHADOW"; reason = "kill_switch"; }
    else if (writer === "NONE") { effective = "SHADOW"; reason = "writer_not_implemented"; }
    else if (configured === "LIVE" && writer !== "BULK") { effective = "CANARY"; reason = "bulk_writer_not_implemented"; }
    else if (configured === "LIVE" && !attested) { effective = "SHADOW"; reason = "channable_not_attested_disabled"; }
  }
  return {
    channel: key, provider: channel.provider, market: channel.market, flow: channel.flow,
    configured_mode: configured, effective_mode: effective, writer_level: writer, clamp_reason: reason,
    channable_disabled_attested: attested, canary_items: config.canary_keys.get(key)?.size ?? 0,
  };
}

/**
 * The one write allowed while Channable still owns a channel: lowering an Amazon quantity to the units Shopify has
 * (src/marketplace-amazon-zero-guard.ts). "plan" only records what it would do. The kill switch stops it too.
 */
export function zeroGuardMode(env: CutoverEnv): "off" | "plan" | "on" {
  const value = String(env.MARKETPLACE_AMAZON_ZERO_GUARD ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "on") return "off";
  return value === "on" && parseCutoverConfig(env).kill_switch ? "plan" : value;
}

export type WriteDecision = { allowed: boolean; mode: CutoverMode; reason: string };

/**
 * Gate for every provider write. `item` is the SKU / order id being written.
 * CANARY writes only items explicitly listed in MARKETPLACE_CANARY_KEYS (those
 * must be excluded in Channable by the operator BEFORE being listed).
 */
export function decideWrite(env: CutoverEnv, channel: CutoverChannel, item?: string): WriteDecision {
  const config = parseCutoverConfig(env);
  const eff = effectiveMode(config, channel);
  if (eff.effective_mode === "LIVE") return { allowed: true, mode: "LIVE", reason: "live_owner" };
  if (eff.effective_mode === "CANARY") {
    const allowed = typeof item === "string" && config.canary_keys.get(eff.channel)?.has(item) === true;
    return { allowed, mode: "CANARY", reason: allowed ? "canary_item_listed" : "canary_item_not_listed" };
  }
  return { allowed: false, mode: eff.effective_mode, reason: eff.clamp_reason ?? (eff.effective_mode === "SHADOW" ? "shadow_only" : "channable_owner") };
}

// ---------------------------------------------------------------------------
// Step plan (what has to be true before each cutover step). Text is Italian
// because it is read by the operator; ids are stable keys.
// ---------------------------------------------------------------------------
export type MachinePrerequisite =
  | "kill_switch_off" | "spartoo_partner_id_configured" | "amazon_sp_api_configured" | "shopify_shadow_healthy";

export type CutoverStep = Readonly<{
  id: string;
  title: string;
  target_mode: CutoverMode;
  /** Channels that must reach target_mode (patterns allowed: "*" market). */
  channels: readonly string[];
  machine_prerequisites: readonly MachinePrerequisite[];
  manual_checks: readonly string[];
  exit_criteria: string;
  rollback: string;
}>;

export const CUTOVER_STEPS: readonly CutoverStep[] = [
  {
    id: "S0_foundations", title: "Fondamenta: registro, interruttori, stato, adapter Spartoo in sola lettura",
    target_mode: "SHADOW", channels: [],
    machine_prerequisites: ["kill_switch_off"],
    manual_checks: [],
    exit_criteria: "Endpoint /internal/marketplace/cutover risponde; test in CI verdi; nessuna scrittura verso provider.",
    rollback: "Nessuna: solo lettura.",
  },
  {
    id: "S1_spartoo_orders_shadow", title: "Spartoo: ordini in shadow (export ordini ogni 10-15 min, solo lettura)",
    target_mode: "SHADOW", channels: ["spartoo:IT:order_import"],
    machine_prerequisites: ["kill_switch_off", "spartoo_partner_id_configured"],
    manual_checks: ["Davide ha inserito SPARTOO_PARTNER_ID tra i secret del Worker", "Formato date e riferimenti confermati su ordini reali (probe)"],
    exit_criteria: "14 giorni: 100% degli ordini Spartoo presenti in Shopify (creati da Channable) e mappatura SKU/taglia 100% risolta.",
    rollback: "Disattivare il confronto (mode CHANNABLE). Nessun effetto su Spartoo.",
  },
  {
    id: "S2_amazon_orders_shadow", title: "Amazon: ordini in shadow su IT/DE/FR/ES (Orders API, ledger locale)",
    target_mode: "SHADOW", channels: ["amazon:*:order_import"],
    machine_prerequisites: ["kill_switch_off", "amazon_sp_api_configured", "shopify_shadow_healthy"],
    manual_checks: ["Ruolo SP-API per dati personali (PII/RDT) richiesto e approvato", "Regole di import di Channable esportate (parametri, tag, riga spedizione)"],
    exit_criteria: "14 giorni: 100% degli ordini Amazon FBM presenti in Shopify; nessun duplicato.",
    rollback: "Mode CHANNABLE. Nessun effetto su Amazon.",
  },
  {
    id: "S3_stock_price_shadow", title: "Stock e prezzi in shadow (cosa invieremmo vs cosa c'e' online)",
    target_mode: "SHADOW", channels: ["amazon:*:stock", "amazon:*:price", "spartoo:IT:stock", "spartoo:IT:price"],
    machine_prerequisites: ["kill_switch_off", "amazon_sp_api_configured", "shopify_shadow_healthy"],
    manual_checks: ["Regole prezzo Channable (amazonPrice, min 0.80x / max 1.30x) tradotte in codice", "Stock condiviso EU: guardia anti-sovravendita attiva"],
    exit_criteria: "7 giorni: divergenze stock < 0,5% e prezzi 100% coerenti con le regole Channable.",
    rollback: "Mode CHANNABLE.",
  },
  {
    id: "S4_tracking_shadow", title: "Tracking in shadow (payload che invieremmo vs quanto inviato da Channable)",
    target_mode: "SHADOW", channels: ["amazon:*:tracking", "spartoo:IT:tracking"],
    machine_prerequisites: ["kill_switch_off", "shopify_shadow_healthy"],
    manual_checks: ["Mappatura corriere BRT confermata su spedizioni reali"],
    exit_criteria: "14 giorni: 100% dei tracking coincidono per ordine e corriere.",
    rollback: "Mode CHANNABLE.",
  },
  {
    id: "S5_spartoo_orders_canary", title: "Spartoo: ordini e tracking in canary (pochi ordini, basso rischio: ~6/mese)",
    target_mode: "CANARY", channels: ["spartoo:IT:order_import", "spartoo:IT:tracking"],
    machine_prerequisites: ["kill_switch_off", "spartoo_partner_id_configured", "shopify_shadow_healthy"],
    manual_checks: ["Writer ordini/tracking Spartoo implementato e testato", "Channable escluso per gli ordini canary"],
    exit_criteria: "3 ordini reali gestiti end-to-end senza intervento manuale.",
    rollback: "Kill switch o mode SHADOW; riattivare import ordini Channable.",
  },
  {
    id: "S6_amazon_stock_canary", title: "Amazon: stock/prezzo in canary (ES per primo, 10-20 SKU)",
    target_mode: "CANARY", channels: ["amazon:ES:stock", "amazon:ES:price"],
    machine_prerequisites: ["kill_switch_off", "amazon_sp_api_configured", "shopify_shadow_healthy"],
    manual_checks: ["SKU canary esclusi da Channable prima di inserirli in MARKETPLACE_CANARY_KEYS"],
    exit_criteria: "7 giorni senza anomalie su quantita' e prezzi dei SKU canary.",
    rollback: "Kill switch; reinserire gli SKU nel feed Channable.",
  },
  {
    id: "S7_live_per_market", title: "LIVE per mercato: ES, poi FR/DE, IT per ultimo (stock, prezzi, ordini, tracking)",
    target_mode: "LIVE", channels: ["amazon:ES:*", "amazon:FR:*", "amazon:DE:*", "amazon:IT:*"],
    machine_prerequisites: ["kill_switch_off", "amazon_sp_api_configured", "shopify_shadow_healthy"],
    manual_checks: ["Channable disattivato per il canale e attestato in MARKETPLACE_CHANNABLE_DISABLED", "Writer BULK implementato e testato"],
    exit_criteria: "14 giorni puliti per mercato prima di passare al successivo.",
    rollback: "Kill switch + riattivare il canale in Channable (stesso giorno).",
  },
  {
    id: "S8_spartoo_catalog_feed", title: "Spartoo: catalogo da feed XML nostro (cambio URL flusso) e spegnimento catalogo Channable",
    target_mode: "LIVE", channels: ["spartoo:IT:catalog", "spartoo:IT:stock", "spartoo:IT:price"],
    machine_prerequisites: ["kill_switch_off", "spartoo_partner_id_configured", "shopify_shadow_healthy"],
    manual_checks: ["Feed Channable di riferimento acquisito e confrontato", "Tabelle di provisioning (categorie, colori, composizioni, taglie) mappate", "Modalita' overwrite: un solo scrittore alla volta"],
    exit_criteria: "Prodotti online invariati (±1%) dopo 48 ore e nessun errore nuovo in errors.php.",
    rollback: "Ripristinare l'URL del flusso Channable in Informazioni.",
  },
  {
    id: "S9_channable_off", title: "Channable spento (Amazon e Spartoo) dopo 14 giorni puliti",
    target_mode: "LIVE", channels: ["amazon:*:*", "spartoo:*:*"],
    machine_prerequisites: ["kill_switch_off"],
    manual_checks: ["Disdetta Channable inviata con preavviso contrattuale", "Esportazione storico e regole Channable archiviata"],
    exit_criteria: "Nessun scrittore Channable attivo; contratto chiuso.",
    rollback: "Fino alla scadenza del contratto Channable si puo' riattivare.",
  },
];

export type CutoverSignals = {
  spartoo_partner_id_configured: boolean;
  amazon_sp_api_configured: boolean;
  /** null = unknown (status could not be read): never counted as healthy. */
  shopify_shadow_healthy: boolean | null;
};

export function readSignals(env: Record<string, unknown>, shadowHealthy: boolean | null): CutoverSignals {
  const present = (name: string) => typeof env[name] === "string" && (env[name] as string).trim().length >= 8;
  return {
    spartoo_partner_id_configured: present("SPARTOO_PARTNER_ID"),
    amazon_sp_api_configured: present("AMAZON_SP_API_CLIENT_ID") && present("AMAZON_SP_API_CLIENT_SECRET") &&
      present("AMAZON_SP_API_REFRESH_TOKEN"),
    shopify_shadow_healthy: shadowHealthy,
  };
}

function matches(pattern: string, key: string): boolean {
  const want = pattern.split(":"), have = key.split(":");
  return want.length === 3 && want.every((p, i) => p === "*" || p === have[i]);
}

export type StepStatus = {
  id: string; title: string; target_mode: CutoverMode;
  /** REACHED = target mode reached; the exit criteria still have to be verified by a person. */
  state: "REACHED" | "READY" | "BLOCKED";
  channels_total: number; channels_at_target: number;
  blockers: string[]; manual_checks: readonly string[];
  exit_criteria: string; rollback: string;
};

export function evaluateSteps(config: CutoverConfig, signals: CutoverSignals): StepStatus[] {
  const effective = allChannels().map(c => effectiveMode(config, c));
  return CUTOVER_STEPS.map(step => {
    const scope = effective.filter(e => step.channels.some(p => matches(p, e.channel)));
    const atTarget = scope.filter(e => MODE_RANK[e.effective_mode] >= MODE_RANK[step.target_mode]).length;
    const blockers: string[] = [];
    for (const need of step.machine_prerequisites) {
      if (need === "kill_switch_off") { if (config.kill_switch) blockers.push("kill_switch_on"); }
      else if (signals[need] !== true) blockers.push(signals[need] === null ? `${need}:unknown` : `${need}:missing`);
    }
    // A step without channels (foundations) is reached as soon as its prerequisites hold.
    const reached = scope.length === 0 ? blockers.length === 0 : atTarget === scope.length;
    const state: StepStatus["state"] = reached ? "REACHED" : blockers.length === 0 ? "READY" : "BLOCKED";
    return {
      id: step.id, title: step.title, target_mode: step.target_mode, state,
      channels_total: scope.length, channels_at_target: atTarget, blockers,
      manual_checks: step.manual_checks, exit_criteria: step.exit_criteria, rollback: step.rollback,
    };
  });
}

export function cutoverReport(env: CutoverEnv, signals: CutoverSignals): Record<string, unknown> {
  const config = parseCutoverConfig(env);
  const channels = allChannels().map(c => effectiveMode(config, c));
  const count = (mode: CutoverMode) => channels.filter(c => c.effective_mode === mode).length;
  return {
    ok: true, read_only: true, provider_writes: 0,
    kill_switch: config.kill_switch, amazon_zero_guard: zeroGuardMode(env), config_errors: config.errors,
    summary: {
      channels: channels.length, channable: count("CHANNABLE"), shadow: count("SHADOW"),
      canary: count("CANARY"), live: count("LIVE"),
      clamped: channels.filter(c => c.clamp_reason !== null).length,
    },
    signals: signals, channels, steps: evaluateSteps(config, signals),
  };
}
