/**
 * Who sees Talk to Order. Open to everyone since 12/28 on Jorge's OK. Set
 * OPEN_TO_ALL back to false to pull it back to Jorge.
 */
const OPEN_TO_ALL = true;
const EARLY_ACCESS = new Set(["jbetancur@penneyconstructioninc.com"]);

/** Where Rick's alert opens. Without Rick's Run, that is the plain order page. */
export function warehouseAlertUrl(orderId: string): string {
  return OPEN_TO_ALL ? "/warehouse/run" : `/warehouse/orders/${orderId}`;
}

/** Pass the REAL signed-in email, so "View as Dylan" shows Jorge what Dylan will see. */
export function canUseTalkToOrder(realEmail: string | null | undefined): boolean {
  return OPEN_TO_ALL || EARLY_ACCESS.has((realEmail ?? "").trim().toLowerCase());
}
