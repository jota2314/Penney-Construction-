import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUser } from "@/lib/auth/get-user";
import { notifyFieldInvoiceCaptured } from "@/lib/notifications/tagged-mentions";
import { ownsBillUpload, loadBillRead } from "@/lib/bills/read-store";
import { resolveSubcontractorId } from "@/lib/subs/resolve-subcontractor";
import { detectQuoteDocument } from "@/lib/finance/quote-detection";
import { isCardReceiptVendor } from "@/lib/finance/spend-category";
import { detectCreditDocument } from "@/lib/finance/credit-detection";
import {
  pushVendorExpenseToQuickBooks,
  pushVendorBillToQuickBooks,
} from "@/lib/quickbooks/expenses";

export const runtime = "nodejs";
// The QuickBooks mirror and the notification email (photo attached) run after
// the row is written. A 30s ceiling let them time the request out AFTER the
// receipt was filed, so the phone said "failed" and the crew filed it again.
export const maxDuration = 60;

const BUCKET = "field-captures";

/**
 * FILE a scanned receipt, after a human confirmed the read. The scan route
 * proposes; this route is the only one that writes money.
 *
 * Three shapes come out of it:
 *   document -> a delivery ticket with no dollar total, filed as a project
 *               document. NEVER an invoices row: a $0 invoice would silently
 *               drag down the job's Spent.
 *   single   -> one invoices row, optionally pinned to one budget line
 *   split    -> one invoices row fanned out across several budget lines via
 *               split_vendor_invoice(), which enforces that the parts equal
 *               the whole and that every line belongs to this project
 *
 * The client posts back the scan it was shown. That is deliberate — the app's
 * RLS posture is already "any signed-in user sees everything", so re-running a
 * 20-second vision call to defend against a Penney employee editing a number
 * would buy nothing. What IS enforced here: the photo must belong to the
 * caller, the budget lines must belong to the job, and the split must add up.
 */

type Allocation = { lineItemId: string; amount: number; note?: string | null };

const round2 = (n: number): number => Math.round(n * 100) / 100;

export async function POST(request: NextRequest) {
  const user = await getUser();
  const profileId = user?.profile?.id ?? user?.id;
  if (!profileId) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const supabase = await createClient();

  try {
    const body = await request.json();
    const storagePath = String(body?.storagePath ?? "").trim();
    const projectId = String(body?.projectId ?? "").trim();
    const documentType = String(body?.documentType ?? "receipt");
    const vendorName = String(body?.vendor ?? "").trim() || "Unknown vendor";
    const rawAmount = body?.amount;
    const amount =
      typeof rawAmount === "number" && Number.isFinite(rawAmount) ? round2(rawAmount) : null;

    if (!storagePath || !projectId) {
      return NextResponse.json({ error: "Missing photo or job" }, { status: 400 });
    }
    // The path is namespaced by profile at upload time, so this is also the
    // check that one person can't file another person's photo.
    if (!storagePath.startsWith(`${profileId}/`)) {
      return NextResponse.json({ error: "Not your capture" }, { status: 403 });
    }

    // One photo is one receipt. If it is already in the books (a double tap,
    // or a retry after a slow connection dropped the first answer), report
    // what was filed instead of filing it twice.
    {
      const { data: existing } = await supabase
        .from("invoices")
        .select("id, vendor_name, amount, review_status, review_reason, project:projects!project_id(name, project_number)")
        .eq("attachment_storage_path", storagePath)
        .eq("source", "field_capture");
      if (existing && existing.length > 0) {
        const first = existing[0] as unknown as {
          id: string; vendor_name: string | null; review_status: string | null; review_reason: string | null;
          project: { name: string; project_number: string | null } | Array<{ name: string; project_number: string | null }> | null;
        };
        const proj = Array.isArray(first.project) ? first.project[0] : first.project;
        const flagged = existing.find((r) => r.review_status === "needs_review");
        return NextResponse.json({
          status: "filed",
          alreadyFiled: true,
          invoiceId: first.id,
          vendor: first.vendor_name ?? vendorName,
          amount: round2(existing.reduce((sum, r) => sum + Number(r.amount ?? 0), 0)),
          project: proj ? (proj.project_number ? `${proj.project_number} ${proj.name}` : proj.name) : "",
          splitCount: existing.length > 1 ? existing.length : 0,
          needsReview: Boolean(flagged),
          reviewReason: flagged?.review_reason ?? null,
        });
      }
      const { data: filedDoc } = await supabase
        .from("project_files")
        .select("id, category, project:projects!project_id(name, project_number)")
        .eq("storage_path", storagePath)
        .limit(1)
        .maybeSingle();
      if (filedDoc) {
        const doc = filedDoc as unknown as {
          category: string | null;
          project: { name: string; project_number: string | null } | Array<{ name: string; project_number: string | null }> | null;
        };
        const proj = Array.isArray(doc.project) ? doc.project[0] : doc.project;
        return NextResponse.json({
          status: "document",
          alreadyFiled: true,
          vendor: vendorName,
          project: proj ? (proj.project_number ? `${proj.project_number} ${proj.name}` : proj.name) : "",
          ...(doc.category === "quotes" ? { kind: "quote" } : {}),
        });
      }
    }

    const { data: project } = await supabase
      .from("projects")
      .select("id, name, project_number")
      .eq("id", projectId)
      .single();
    if (!project) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    const projectLabel = project.project_number
      ? `${project.project_number} ${project.name}`
      : project.name;

    const invoiceDate =
      typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
        ? body.date
        : new Date().toISOString().slice(0, 10);
    // Crew pay at the counter with their company Capital One card unless they
    // say otherwise — the method decides which QBO account the expense draws on.
    // 'on_account' is the house-account pickup: signed for, NOT paid — the
    // supplier bills later, so it files unpaid and stays out of QuickBooks.
    const pickedMethod = ["credit_card", "check", "cash", "on_account"].includes(
      String(body?.paymentMethod),
    )
      ? String(body?.paymentMethod)
      : "credit_card";
    // Building Center never bills us later: it goes on the company card.
    const paymentMethod =
      pickedMethod === "on_account" && isCardReceiptVendor(vendorName) ? "credit_card" : pickedMethod;
    const isOnAccount = paymentMethod === "on_account";
    const summary = typeof body?.summary === "string" ? body.summary : null;
    const extractedText =
      typeof body?.extractedText === "string" ? body.extractedText.slice(0, 50000) : null;
    const filename = typeof body?.filename === "string" ? body.filename : null;

    // --- Quote / quotation / estimate / proposal ---------------------------
    // A price OFFERED is not money spent. NEVER an invoices row — even a
    // flagged one counts toward the job's Spent (the Sobol BC of Essex
    // quotation booked $6,834.48 of phantom cost this way). It files with the
    // job's quotes instead, for the office to act on. Re-derived here from the
    // text, not trusted from the client, same as every other commit check.
    const quoteCheck = detectQuoteDocument({ documentType, filename, extractedText });
    if (quoteCheck.isQuote) {
      const { error: fileError } = await supabase.from("project_files").insert({
        project_id: projectId,
        filename: filename || `${vendorName} quote ${invoiceDate}.jpg`,
        storage_path: storagePath,
        storage_bucket: BUCKET,
        mime_type: "image/jpeg",
        category: "quotes",
        description: `Quote — ${vendorName}${summary ? `: ${summary}` : ""} (not billed: ${quoteCheck.reason})`,
        uploaded_by: profileId,
      });
      if (fileError) {
        return NextResponse.json({ error: fileError.message }, { status: 500 });
      }

      // Also give it a home where quotes actually live, so it shows on the
      // project's Quotes tab with its price. Best-effort: the photo above is
      // already filed, so a hiccup here must not turn into an invoices row.
      // Quote viewers only read the email-attachments bucket, so the photo is
      // copied there for the attachment link.
      try {
        let attachmentPath: string | null = null;
        const { data: blob } = await supabase.storage.from(BUCKET).download(storagePath);
        if (blob) {
          const copyPath = `quote-uploads/${projectId}/${Date.now()}-field-capture.jpg`;
          const { error: copyError } = await supabase.storage
            .from("email-attachments")
            .upload(copyPath, Buffer.from(await blob.arrayBuffer()), {
              contentType: blob.type || "image/jpeg",
            });
          if (!copyError) attachmentPath = copyPath;
        }
        await supabase.from("quote_requests").insert({
          project_id: projectId,
          project_name: project.name,
          subcontractor_name: vendorName,
          subcontractor_id: await resolveSubcontractorId(supabase, vendorName),
          trade: typeof body?.trade === "string" ? body.trade : null,
          amount,
          scope_description: summary,
          extracted_text: extractedText,
          document_type: "quote",
          status: "received",
          received_at: new Date().toISOString(),
          attachment_storage_path: attachmentPath,
          created_by: profileId,
        });
      } catch (err) {
        console.error("[field-capture] quote_requests insert failed", {
          storagePath,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      return NextResponse.json({
        status: "document",
        kind: "quote",
        vendor: vendorName,
        project: projectLabel,
        note: quoteCheck.reason,
      });
    }

    // --- Delivery ticket ---------------------------------------------------
    if (documentType === "delivery_ticket" || amount === null) {
      const { error: fileError } = await supabase.from("project_files").insert({
        project_id: projectId,
        filename: `${vendorName} delivery ${invoiceDate}.jpg`,
        storage_path: storagePath,
        storage_bucket: BUCKET,
        mime_type: "image/jpeg",
        category: "invoices",
        description: `Delivery ticket — ${vendorName}${summary ? `: ${summary}` : ""}`,
        uploaded_by: profileId,
      });
      if (fileError) {
        return NextResponse.json({ error: fileError.message }, { status: 500 });
      }
      return NextResponse.json({
        status: "document",
        vendor: vendorName,
        project: projectLabel,
      });
    }

    // Negative is legal: a return slip is money coming back, and it books as
    // a negative row against the line the material was bought on. Zero is not
    // — a zero read is a read that failed.
    if (amount === 0) {
      return NextResponse.json({ error: "Amount can't be zero" }, { status: 400 });
    }

    // Re-derived from the text, never trusted from the client, same as the
    // quote guard above it.
    const isCredit =
      amount < 0 ||
      detectCreditDocument({ documentType, filename, extractedText, amount }).isCredit;

    // --- Validate the allocations against THIS job's estimate --------------
    const requested: Allocation[] = Array.isArray(body?.allocations)
      ? body.allocations
          .map((a: Record<string, unknown>) => ({
            lineItemId: String(a?.lineItemId ?? ""),
            amount:
              typeof a?.amount === "number" && Number.isFinite(a.amount) ? round2(a.amount) : 0,
            note: typeof a?.note === "string" ? a.note : null,
          }))
          .filter((a: Allocation) => a.lineItemId && a.amount !== 0)
      : [];

    let allocations: Allocation[] = [];
    if (requested.length > 0) {
      const { data: validLines } = await supabase
        .from("estimate_line_items")
        .select("id, description, estimates!inner(project_id)")
        .in(
          "id",
          requested.map((a) => a.lineItemId),
        );

      const ownedByJob = new Set(
        (validLines ?? [])
          .filter((l) => {
            const est = Array.isArray(l.estimates) ? l.estimates[0] : l.estimates;
            return (est as { project_id: string } | null)?.project_id === projectId;
          })
          .map((l) => l.id),
      );
      allocations = requested.filter((a) => ownedByJob.has(a.lineItemId));
    }

    // A split that doesn't equal the receipt is a split we refuse to make —
    // it would either lose or invent cost on the job.
    const allocSum = round2(allocations.reduce((s, a) => s + a.amount, 0));
    const splitIsWhole = allocations.length > 0 && Math.abs(allocSum - amount) < 0.011;
    const useSplit = allocations.length > 1 && splitIsWhole;
    const singleLineId =
      allocations.length === 1 && splitIsWhole ? allocations[0].lineItemId : null;

    const reviewReasons: string[] = [];
    if (body?.lowConfidence) reviewReasons.push("AI was not confident reading the receipt");
    // The crew can fix a misread total on the phone. The office sees when the
    // filed number is not what the scan read, with the photo right beside it.
    // Compared against the SAVED read, not anything the phone sends.
    if (ownsBillUpload(profileId, storagePath)) {
      const saved = await loadBillRead(profileId, storagePath).catch(() => null);
      const readAmount = saved ? saved.scan.amount : undefined;
      if (readAmount === null) {
        reviewReasons.push("no total was readable, so the crew typed it in");
      } else if (typeof readAmount === "number" && Math.abs(readAmount - amount) > 0.009) {
        reviewReasons.push(
          `the crew changed the total from $${Math.abs(readAmount).toFixed(2)} (what the scan read) to $${Math.abs(amount).toFixed(2)}`,
        );
      }
    }
    if (allocations.length === 0) reviewReasons.push("no budget line matched");
    else if (!splitIsWhole) reviewReasons.push("the split did not add up, so it was left unassigned");
    // A credit takes cost OFF a line, so the office confirms the charge it
    // reverses is actually on that line before it nets down.
    if (isCredit) {
      reviewReasons.push(
        "this is a CREDIT — it books negative against this line; confirm the charge it reverses is already in the books",
      );
    }

    // Duplicate guard — same job + same amount + same vendor family, recent.
    // A receipt scanned twice (or already filed from the vendor's email)
    // files flagged so it dies in Needs check instead of doubling Spent.
    {
      const vendorToken = vendorName.split(/\s+/)[0].replace(/[%_,]/g, "");
      if (vendorToken.length >= 3) {
        const { data: dupes } = await supabase
          .from("invoices")
          .select("id, vendor_name, invoice_date")
          .eq("amount", amount)
          .eq("project_id", projectId)
          .ilike("vendor_name", `${vendorToken}%`)
          .gte("created_at", new Date(Date.now() - 45 * 86400_000).toISOString())
          .limit(1);
        if (dupes?.[0]) {
          reviewReasons.unshift(
            `looks like the SAME receipt as ${dupes[0].vendor_name} for the same amount already in the books — confirm or discard`,
          );
        }
      }
    }
    const reviewReason = reviewReasons.length > 0 ? reviewReasons.join("; ") : null;

    const { data: invoice, error: invoiceError } = await supabase
      .from("invoices")
      .insert({
        project_id: projectId,
        vendor_name: vendorName,
        subcontractor_id: await resolveSubcontractorId(supabase, vendorName),
        vendor_type: "supplier",
        trade: typeof body?.trade === "string" ? body.trade : null,
        invoice_number: typeof body?.invoiceNumber === "string" ? body.invoiceNumber : null,
        invoice_date: invoiceDate,
        description: summary || `${vendorName} — ${isCredit ? "credit" : "field capture"}`,
        amount,
        // Paid at the counter = settled; on the house account = cost lands on
        // the job today, but the money is still owed to the supplier.
        paid_amount: isOnAccount ? 0 : amount,
        payment_status: isOnAccount ? "unpaid" : "paid",
        pay_approval_status: isOnAccount ? "pending" : null,
        paid_date: isOnAccount ? null : invoiceDate,
        payment_method: paymentMethod,
        attachment_storage_path: storagePath,
        extracted_text: extractedText,
        estimate_line_item_id: singleLineId,
        created_by: profileId,
        source: "field_capture",
        review_status: reviewReason ? "needs_review" : "ok",
        review_reason: reviewReason,
      })
      .select("id")
      .single();

    if (invoiceError) {
      return NextResponse.json({ error: invoiceError.message }, { status: 500 });
    }

    let invoiceId = invoice.id;
    let splitCount = 0;
    let allInvoiceIds: string[] = [invoice.id];

    if (useSplit) {
      const { data: children, error: splitError } = await supabase.rpc("split_vendor_invoice", {
        p_invoice_id: invoice.id,
        p_splits: allocations.map((a) => ({
          line_item_id: a.lineItemId,
          amount: a.amount,
          note: a.note ?? null,
        })),
      });

      if (splitError) {
        // The parent row is still intact and still correct — the whole receipt
        // just sits on one row instead of several. Flag it rather than fail.
        await supabase
          .from("invoices")
          .update({
            review_status: "needs_review",
            review_reason: `could not split across budget lines: ${splitError.message}`,
          })
          .eq("id", invoice.id);
      } else {
        const rows = (children ?? []) as Array<{ id: string }>;
        splitCount = rows.length;
        if (rows[0]?.id) invoiceId = rows[0].id;
        if (rows.length > 0) allInvoiceIds = rows.map((r) => r.id);
      }
    }

    // Mirror the paid receipt into QuickBooks as an expense (one Purchase,
    // one line per budget-line allocation, drawn on the filer's card).
    // Flagged reads wait — they push when the office confirms them in
    // /spent/review, so a half-read receipt never lands in QBO wrong.
    // A QBO hiccup must never un-file the receipt — the lib records the
    // failure on quickbooks_push_error instead of throwing.
    if (!reviewReason) {
      try {
        // Paid at the counter → Expense. On the house account → the money is
        // owed, so it mirrors as a QBO Bill and gets a BillPayment later.
        if (isOnAccount) await pushVendorBillToQuickBooks(allInvoiceIds);
        else await pushVendorExpenseToQuickBooks(allInvoiceIds);
      } catch (err) {
        console.error("[field-capture] QuickBooks push failed", {
          invoiceId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Notification must never break the capture — the receipt is already filed.
    try {
      const admin = createAdminClient();
      const { data: actor } = await admin
        .from("profiles")
        .select("full_name")
        .eq("id", profileId)
        .maybeSingle();

      // Re-read the stored photo so the email can show it. Server-to-server
      // inside the same region, and only on the confirm step.
      let photo: { base64: string; mimeType: string } | null = null;
      const { data: blob } = await supabase.storage.from(BUCKET).download(storagePath);
      if (blob) {
        photo = {
          base64: Buffer.from(await blob.arrayBuffer()).toString("base64"),
          mimeType: blob.type || "image/jpeg",
        };
      }

      await notifyFieldInvoiceCaptured({
        actorId: profileId,
        actorName: actor?.full_name || "A crew member",
        invoiceId,
        vendorName,
        amount,
        projectLabel,
        reviewReason,
        docKind: isOnAccount ? "invoice" : "receipt",
        url: reviewReason ? "/spent/review" : `/projects/${projectId}?tab=finances`,
        photo,
      });
    } catch (err) {
      console.error("[field-capture] notification failed", {
        invoiceId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    return NextResponse.json({
      status: "filed",
      invoiceId,
      vendor: vendorName,
      amount,
      project: projectLabel,
      splitCount,
      needsReview: Boolean(reviewReason),
      reviewReason,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
