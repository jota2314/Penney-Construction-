/**
 * What the assistant may do by itself.
 *   read  looks something up, or only shows what would happen
 *   do    everyday office work, done at once
 *   ask   sends, pays, records money, changes a price that is out, deletes, signs or reaches a client or sub:
 *         stops in code until the person taps the card. The model cannot say yes for them.
 *   out   not offered at all
 * A connector tool that is not listed here is "ask", so a new tool is never loose by accident.
 */
export type Effect = "read" | "do" | "ask" | "out";
type Args = Record<string, unknown>;

const READ = [
  "get_client_billing", "get_job_review", "inspect_job_finding", "preview_job_correction", "list_bills_to_approve", "get_selections",
  "selection_allowance_check", "list_change_orders", "list_website_inquiries", "preview_bill", "get_project", "get_estimate", "get_takeoff",
  "list_hours", "get_work_orders", "get_material_run", "get_order_photo_link", "search_bills", "search_job_emails", "read_daily_reports",
  "price_extra_work", "list_record_types", "find_records", "list_daily_log_photos", "read_email", "read_memory",
  "find_project", "list_project_files", "show_file",
];
const DO = [
  "save_job_review_evidence", "add_selection_item", "update_selection_item", "draft_selection_sheet", "create_change_order",
  "create_project_from_inquiry", "create_project", "update_project", "convert_lead_to_project", "create_estimate", "update_estimate",
  "copy_estimate", "add_estimate_lines", "update_estimate_lines", "reorder_estimate_lines", "add_schedule_items", "update_schedule_item",
  "save_inspection", "warehouse_stock", "update_project_file", "add_takeoff_measurements", "link_takeoff_to_line", "draft_work_order",
  "draft_sub_change_order", "prepare_contract", "save_record", "draft_email", "send_email", "send_proposal_to_client", "extract_email_attachment",
];
/** For routines and other agents, or they need the file itself on this computer. */
const OUT = [
  "list_inbox", "mark_triaged", "start_agent_run", "finish_agent_run", "flag_for_review", "upload_marketing_file", "upload_how_to_guide",
  "prepare_order_photo", "prepare_photo_upload", "attach_to_project",
];
/** Without authorized these only show what would happen, and change nothing. (set_payment_schedule is not here: a first schedule saves at once.) */
export const PREVIEWS = new Set([
  "send_change_order", "approve_estimate_as_contract", "remove_estimate_lines", "delete_schedule_item", "record_client_payment", "award_bid",
  "remove_takeoff_measurements", "add_hours", "update_hours", "delete_hours", "set_pay_rate", "void_work_order", "fill_material_order",
  "receive_material_return", "create_material_order", "send_client_invoice", "delete_record",
]);
/** Known to need a tap every time. */
const ASK = [
  "apply_client_receipt", "revise_client_invoice", "create_client_invoice", "apply_job_correction", "approve_bill_for_pay", "file_bill",
  "update_change_order", "set_payment_schedule", "update_takeoff_measurements", "set_break", "update_work_order", "send_contract",
  "update_material_order", "write_memory", "add_contact", ...PREVIEWS,
];

const BASE = new Map<string, Effect>([
  ...READ.map((n) => [n, "read"] as const), ...DO.map((n) => [n, "do"] as const),
  ...ASK.map((n) => [n, "ask"] as const), ...OUT.map((n) => [n, "out"] as const),
]);
export const isListed = (name: string) => BASE.has(name);

export function effectOf(name: string, args: Args = {}): Effect {
  const base = BASE.get(name) ?? "ask";
  if (PREVIEWS.has(name)) return args.authorized === true ? "ask" : "read";
  if (base !== "do") return base;
  const has = (...keys: string[]) => keys.some((k) => args[k] !== undefined);
  // The first call only writes the email down. The one with draft_id sends it.
  if (name === "send_email") return has("draft_id") ? "ask" : "do";
  // An estimate that already went to the client, or was approved.
  if (has("allow_sent")) return "ask";
  if (name === "update_estimate" && has("status")) return "ask";
  if (name === "update_project" && has("status", "contract_value")) return "ask";
  // Prices we rely on, and what people are owed.
  if (name === "save_record" && /price|cost|bid|quote|payment|invoice|rate|employee|subcontractor/i.test(String(args.type ?? ""))) return "ask";
  return "do";
}

const PLAIN: Record<string, string> = {
  send_email: "Email", send_proposal_to_client: "Write the proposal email", send_contract: "Send the contract", send_change_order: "Send the change order",
  send_client_invoice: "Send the invoice", approve_bill_for_pay: "Approve the bill for pay", file_bill: "File the bill", preview_bill: "Read the bill",
  record_client_payment: "Record the payment", apply_client_receipt: "Put the payment on the invoice", create_client_invoice: "Make the draft invoice",
  revise_client_invoice: "Correct the invoice", approve_estimate_as_contract: "Make this estimate the contract", award_bid: "Award the bid",
  create_material_order: "Send Rick the order", update_material_order: "Move the order along", save_record: "Save the record", find_records: "Look it up",
  add_contact: "Add the contact", write_memory: "Remember this for everyone", search_emails: "Look through the emails", sort_emails: "Sort the emails", read_calendar: "Check your calendar", calendar_event: "Update your calendar", read_schedule: "Check the schedule",
  confirm_schedule_item: "Confirm it and tell them", notify_schedule_item: "Tell them it changed", send_bids: "Send the bids", split_bill: "Split the bill", job_money: "Add up the job", still_open: "Check every job", make_pdf: "Get the PDF",
  add_schedule_items: "Put it on the schedule", update_schedule_item: "Change the schedule", get_material_run: "Check Rick's run",
  save_file_to_job: "Save the file to the job", open_screen: "Open the screen", warehouse_stock: "Change the shop stock", apply_job_correction: "Make the correction",
  add_estimate_lines: "Add estimate lines", update_estimate_lines: "Change estimate lines", draft_email: "Save the email draft",
};
/** The tool in words a person uses. */
export const plain = (name: string) => PLAIN[name] ?? (name[0].toUpperCase() + name.slice(1)).replace(/_/g, " ");
