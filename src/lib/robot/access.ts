/**
 * Who has the new assistant. It starts with Jorge; everyone else keeps the older chat.
 * Add an email here to give it to somebody, or set OPEN_TO_OFFICE to give it to the whole office.
 * Field crew never get it: the connector it works through is for the office.
 */
const OPEN_TO_OFFICE = false;
const TESTERS = new Set(["jbetancur@penneyconstructioninc.com", "jorgebetancurfx@gmail.com"]);
const OFFICE_ROLES = new Set(["owner", "precon_manager", "project_manager", "office_admin"]);

/** Pass the REAL signed-in person. While "View as" is on nobody has it, so nothing is done in the wrong name. */
export function canUseRobot(who: { email?: string | null; role?: string | null; isImpersonating?: boolean }): boolean {
  if (who.isImpersonating || !OFFICE_ROLES.has(who.role ?? "")) return false;
  return OPEN_TO_OFFICE || TESTERS.has((who.email ?? "").trim().toLowerCase());
}
