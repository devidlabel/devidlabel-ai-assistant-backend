/** Switch for everything that opens something new on Amazon: pages it does not have, and offers on pages it has. */
export type PagesMode = "off" | "plan" | "on";
export function pagesMode(env: { MARKETPLACE_AMAZON_PAGES?: string; MARKETPLACE_KILL_SWITCH?: string }): PagesMode {
  const value = String(env.MARKETPLACE_AMAZON_PAGES ?? "").trim().toLowerCase();
  if (value !== "plan" && value !== "on") return "off";
  return value === "on" && String(env.MARKETPLACE_KILL_SWITCH ?? "").trim().toLowerCase() === "true" ? "plan" : value;
}
