/**
 * Who sees Talk to Order. Jorge tries it alone first (12/28); add emails, or
 * set OPEN_TO_ALL, to roll it out.
 */
const OPEN_TO_ALL = false;
const EARLY_ACCESS = new Set(["jbetancur@penneyconstructioninc.com"]);

/** Where Rick's alert opens. Until he has Rick's Run, that is the order page he already uses. */
export function warehouseAlertUrl(orderId: string): string {
  return OPEN_TO_ALL ? "/warehouse/run" : `/warehouse/orders/${orderId}`;
}

/** Pass the REAL signed-in email, so "View as Dylan" shows Jorge what Dylan will see. */
export function canUseTalkToOrder(realEmail: string | null | undefined): boolean {
  return OPEN_TO_ALL || EARLY_ACCESS.has((realEmail ?? "").trim().toLowerCase());
}
