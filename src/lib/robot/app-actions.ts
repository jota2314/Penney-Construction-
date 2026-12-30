import { POST as sendBidPackage } from "@/app/api/send-bid-package/route";
import { splitSpend } from "@/lib/actions/field-capture";
import { setPhaseConfirmation } from "@/lib/actions/schedule";
import { googleFetch } from "@/lib/google/auth";
import { notifySchedulePhaseAssignees } from "@/lib/notifications/schedule-notify";
import type { App } from "./app-tools";

/** The app's own buttons, pressed for the signed-in person. */
export const appActions = (userId: string): App => ({
  google: googleFetch,
  confirm: (itemId, projectId, confirmedWith) => setPhaseConfirmation(itemId, projectId, true, confirmedWith),
  tell: (phaseId, changes) => notifySchedulePhaseAssignees({ phaseId, kind: "updated", actorId: userId, changes }),
  split: (invoiceId, pieces) => splitSpend({ invoiceId, pieces }),
  sendBids: async (body) => (await sendBidPackage(new Request("http://app/api/send-bid-package", { method: "POST", body: JSON.stringify(body) }))).json(),
});
