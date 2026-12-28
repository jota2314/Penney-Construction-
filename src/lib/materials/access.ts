/**
 * Who sees Talk to Order and Rick's Run. Since 12/28 the new design is being
 * tested by these four only, on Jorge's OK; everyone else keeps the older order
 * form. Set OPEN_TO_ALL to true to open it to the whole team.
 */
const OPEN_TO_ALL = false;
const TESTERS = new Set([
  "jbetancur@penneyconstructioninc.com",
  "rpenney@penneyconstructioninc.com",
  "spenney@penneyconstructioninc.com",
  "rdonnelly@penneyconstructioninc.com",
]);

const OWN_PAGES = ["/warehouse/order", "/warehouse/run"];

/** True for the two pages only testers have. */
export function isTalkToOrderPath(pathname: string): boolean {
  return OWN_PAGES.includes(pathname);
}

/** Where an alert opens. Somebody without the new pages gets the plain order page. */
export function materialAlertUrl(url: string, orderId: string, email: string | null | undefined): string {
  return isTalkToOrderPath(url.split("?")[0]) && !canUseTalkToOrder(email) ? `/warehouse/orders/${orderId}` : url;
}

/** Pass the REAL signed-in email, so "View as Dylan" shows Jorge what Dylan will see. */
export function canUseTalkToOrder(realEmail: string | null | undefined): boolean {
  return OPEN_TO_ALL || TESTERS.has((realEmail ?? "").trim().toLowerCase());
}
