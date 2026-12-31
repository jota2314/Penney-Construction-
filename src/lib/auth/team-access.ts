/** Assignments identify job responsibility; they do not grant a business role. */
export function canAssignProjectManager(role: string | null | undefined): boolean {
  return !!role && ["owner", "precon_manager", "project_manager", "office_admin"].includes(role);
}

export function canBeProjectManager(role: string | null | undefined): boolean {
  return !!role && ["owner", "precon_manager", "project_manager"].includes(role);
}

/** Jorge's old personal login. It stays for old records but nobody should be able to pick it. */
export function isExtraLogin(email: string | null | undefined): boolean {
  return (email ?? "").trim().toLowerCase() === "jorgebetancurfx@gmail.com";
}

/** People who can be picked as project manager. Whoever already holds the job always stays listed. */
export function projectManagerChoices<T extends { id: string; email: string | null; role: string | null }>(
  members: T[],
  assignedPm?: string | null,
): T[] {
  return members.filter((m) => m.id === assignedPm || (canBeProjectManager(m.role) && !isExtraLogin(m.email)));
}
