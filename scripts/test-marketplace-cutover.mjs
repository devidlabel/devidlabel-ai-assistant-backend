import assert from "node:assert/strict";
import {build} from "esbuild";

// Pure registry tests: no network, no Shopify/Amazon/Spartoo access, no secrets.
const built = await build({
  entryPoints: ["src/marketplace-cutover.ts"],
  bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent",
});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));

let checks = 0;
const equal = (actual, expected, message) => {assert.deepEqual(actual, expected, message); checks++;};
const check = (value, message) => {assert(value, message); checks++;};
const ch = (provider, market, flow) => ({provider, market, flow});
const eff = (env, channel) => m.effectiveMode(m.parseCutoverConfig(env), channel);

// 1. Default: Channable owns every channel, nothing is promoted by default.
const channels = m.allChannels();
equal(channels.length, 4 * 6 + 1 * 6, "4 Amazon markets x 6 flows + Spartoo IT x 6 flows");
for (const c of channels) {
  const e = eff({}, c);
  equal(e.effective_mode, "CHANNABLE", `${e.channel} defaults to CHANNABLE`);
  equal(m.decideWrite({}, c, "X").allowed, false, "no write allowed by default");
}
const base = m.cutoverReport({}, m.readSignals({}, null));
equal(base.provider_writes, 0);
equal(base.read_only, true);
equal(base.summary.channable, 30);
equal(base.config_errors, []);

// 2. Pattern precedence: most specific wins; tie -> the SAFER mode.
const modes = JSON.stringify({
  "amazon:*:*": "SHADOW", "amazon:*:stock": "CANARY", "amazon:ES:stock": "SHADOW",
  "spartoo:*:order_import": "SHADOW", "spartoo:IT:order_import": "CHANNABLE",
});
equal(eff({MARKETPLACE_CUTOVER_MODES: modes}, ch("amazon", "IT", "price")).configured_mode, "SHADOW");
equal(eff({MARKETPLACE_CUTOVER_MODES: modes}, ch("amazon", "DE", "stock")).configured_mode, "CANARY");
equal(eff({MARKETPLACE_CUTOVER_MODES: modes}, ch("amazon", "ES", "stock")).configured_mode, "SHADOW");
equal(eff({MARKETPLACE_CUTOVER_MODES: modes}, ch("spartoo", "IT", "order_import")).configured_mode, "CHANNABLE");
equal(eff({MARKETPLACE_CUTOVER_MODES: JSON.stringify({"amazon:*:stock": "LIVE", "amazon:IT:*": "SHADOW"})},
  ch("amazon", "IT", "stock")).configured_mode, "SHADOW", "equal specificity: safer mode wins");

// 3. Invalid configuration fails closed and is reported, never silently widened.
const bad = m.parseCutoverConfig({
  MARKETPLACE_CUTOVER_MODES: JSON.stringify({"amazon:IT:stock": "YOLO", "nope:IT:stock": "LIVE", "amazon:IT:ghost": "LIVE", "amazon:*:stock": "SHADOW"}),
  MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(["amazon:IT:stock", "amazon:*:price", 7]),
  MARKETPLACE_CANARY_KEYS: JSON.stringify({"amazon:IT:stock": ["OK-1", "bad value;"], "amazon:ES:stock": ["OK-2"]}),
});
equal(bad.modes.length, 1, "only the valid mode entry survives");
check(bad.errors.some(x => x.startsWith("mode_entry_ignored:amazon:IT:stock")));
check(bad.errors.includes("channable_disabled_entry_ignored"));
check(bad.errors.some(x => x.startsWith("canary_entry_ignored:amazon:IT:stock")));
check(bad.canary_keys.has("amazon:ES:stock") && !bad.canary_keys.has("amazon:IT:stock"));
equal([...bad.channable_disabled], ["amazon:IT:stock"]);
for (const broken of ["{", "[]", "null", "\"x\""]) {
  const c = m.parseCutoverConfig({MARKETPLACE_CUTOVER_MODES: broken});
  equal(c.modes.length, 0);
  check(c.errors.length >= 1, `broken config reported: ${broken}`);
  equal(m.effectiveMode(c, ch("amazon", "IT", "stock")).effective_mode, "CHANNABLE");
}

// 4. Clamping rules.
const live = JSON.stringify({"spartoo:*:*": "LIVE", "amazon:*:*": "LIVE"});
const attested = JSON.stringify(["amazon:IT:catalog", "amazon:IT:stock", "spartoo:IT:order_import"]);
let e = eff({MARKETPLACE_CUTOVER_MODES: live, MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(["spartoo:IT:cancellation_return"])}, ch("spartoo", "IT", "cancellation_return"));
equal([e.configured_mode, e.effective_mode, e.clamp_reason], ["LIVE", "SHADOW", "writer_not_implemented"]);
e = eff({MARKETPLACE_CUTOVER_MODES: live}, ch("amazon", "IT", "cancellation_return"));
equal([e.effective_mode, e.clamp_reason], ["SHADOW", "channable_not_attested_disabled"], "cancellations: only after Channable stops doing them");
e = eff({MARKETPLACE_CUTOVER_MODES: live, MARKETPLACE_CHANNABLE_DISABLED: attested}, ch("amazon", "IT", "stock"));
equal([e.effective_mode, e.clamp_reason], ["LIVE", null]);
e = eff({MARKETPLACE_CUTOVER_MODES: live}, ch("spartoo", "IT", "order_import"));
equal([e.effective_mode, e.clamp_reason], ["SHADOW", "channable_not_attested_disabled"], "orders: never two importers");
e = eff({MARKETPLACE_CUTOVER_MODES: live}, ch("amazon", "DE", "catalog"));
equal([e.effective_mode, e.clamp_reason], ["SHADOW", "channable_not_attested_disabled"], "LIVE needs the Channable-off attestation");
e = eff({MARKETPLACE_CUTOVER_MODES: live, MARKETPLACE_CHANNABLE_DISABLED: attested}, ch("amazon", "IT", "catalog"));
equal([e.effective_mode, e.clamp_reason], ["LIVE", null], "bulk writer + attestation -> LIVE");
e = eff({MARKETPLACE_CUTOVER_MODES: live, MARKETPLACE_CHANNABLE_DISABLED: attested, MARKETPLACE_KILL_SWITCH: "true"}, ch("amazon", "IT", "catalog"));
equal([e.effective_mode, e.clamp_reason], ["SHADOW", "kill_switch"], "kill switch stops our writes");
e = eff({MARKETPLACE_CUTOVER_MODES: JSON.stringify({"amazon:*:stock": "SHADOW"}), MARKETPLACE_KILL_SWITCH: "true"}, ch("amazon", "IT", "stock"));
equal(e.effective_mode, "SHADOW", "kill switch never changes read-only modes");

// 5. decideWrite: canary is item-by-item; unimplemented writers are always refused.
const canaryEnv = {
  MARKETPLACE_CUTOVER_MODES: JSON.stringify({"amazon:ES:stock": "CANARY", "spartoo:IT:order_import": "LIVE"}),
  MARKETPLACE_CANARY_KEYS: JSON.stringify({"amazon:ES:stock": ["SKU-1", "SKU-2"], "spartoo:IT:order_import": ["1234"]}),
  MARKETPLACE_CHANNABLE_DISABLED: JSON.stringify(["spartoo:IT:order_import"]),
};
equal(m.decideWrite(canaryEnv, ch("amazon", "ES", "stock"), "SKU-1"), {allowed: true, mode: "CANARY", reason: "canary_item_listed"});
equal(m.decideWrite(canaryEnv, ch("amazon", "ES", "stock"), "SKU-9").allowed, false);
equal(m.decideWrite(canaryEnv, ch("amazon", "ES", "stock")).allowed, false, "no item -> no canary write");
equal(m.decideWrite(canaryEnv, ch("amazon", "FR", "stock"), "SKU-1").allowed, false, "canary list is per channel");
equal(m.decideWrite(canaryEnv, ch("spartoo", "IT", "order_import"), "1234"), {allowed: true, mode: "LIVE", reason: "live_owner"}, "handed over and Channable attested off");
equal(m.decideWrite({...canaryEnv, MARKETPLACE_CUTOVER_MODES: JSON.stringify({"spartoo:IT:cancellation_return": "CANARY"}), MARKETPLACE_CANARY_KEYS: JSON.stringify({"spartoo:IT:cancellation_return": ["1234"]})}, ch("spartoo", "IT", "cancellation_return"), "1234"),
  {allowed: false, mode: "SHADOW", reason: "writer_not_implemented"}, "Spartoo returns and cancellations stay with a person");

// The configuration in the repository hands over only what a person has approved: every other write to a marketplace is
// refused. Spartoo orders, tracking and stock were handed over on 2026-12-29, with Channable's order connections off.
const {readFileSync} = await import("node:fs");
const shipped = Object.fromEntries([...readFileSync("wrangler.toml", "utf8").matchAll(/^(MARKETPLACE_[A-Z_]+) = (["'])(.*)\2$/gm)].map(x => [x[1], x[3]]));
check(Object.keys(shipped).length >= 5, "the marketplace settings are read from wrangler.toml");
equal(m.allChannels().filter(c => m.decideWrite(shipped, c, "ANY").allowed).map(m.channelKey).sort(), ["spartoo:IT:order_import", "spartoo:IT:stock", "spartoo:IT:tracking"]);

// 6. Steps: machine prerequisites and state.
const noSecrets = m.readSignals({}, null);
equal(noSecrets, {spartoo_partner_id_configured: false, amazon_sp_api_configured: false, shopify_shadow_healthy: null});
const steps = Object.fromEntries(m.evaluateSteps(m.parseCutoverConfig({}), noSecrets).map(s => [s.id, s]));
equal(steps.S0_foundations.state, "REACHED");
equal(steps.S1_spartoo_orders_shadow.state, "BLOCKED");
equal(steps.S1_spartoo_orders_shadow.blockers, ["spartoo_partner_id_configured:missing"]);
check(steps.S2_amazon_orders_shadow.blockers.includes("shopify_shadow_healthy:unknown"));
const ready = m.readSignals({SPARTOO_PARTNER_ID: "x".repeat(16)}, true);
equal(ready.spartoo_partner_id_configured, true);
equal(m.readSignals({SPARTOO_PARTNER_ID: "short"}, true).spartoo_partner_id_configured, false);
const shadowCfg = m.parseCutoverConfig({MARKETPLACE_CUTOVER_MODES: JSON.stringify({"spartoo:IT:order_import": "SHADOW"})});
const s1 = m.evaluateSteps(shadowCfg, ready).find(s => s.id === "S1_spartoo_orders_shadow");
equal([s1.state, s1.channels_at_target, s1.channels_total], ["REACHED", 1, 1]);
const killed = m.evaluateSteps(m.parseCutoverConfig({MARKETPLACE_KILL_SWITCH: "true"}), ready).find(s => s.id === "S1_spartoo_orders_shadow");
equal(killed.blockers, ["kill_switch_on"]);

// 7. The report never contains the secret value.
const secret = "SECRET_PARTNER_VALUE_1234567890";
const report = JSON.stringify(m.cutoverReport({SPARTOO_PARTNER_ID: secret}, m.readSignals({SPARTOO_PARTNER_ID: secret}, true)));
check(!report.includes(secret), "secret must not appear in the report");

console.log(`marketplace cutover registry: ${checks} checks passed`);
