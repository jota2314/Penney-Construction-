import Link from "next/link";
import { getFinanceWorkspace } from "@/lib/finance/workspace-data";
import { getCollectionPace } from "@/lib/finance/collection-pace";
import { getOverheadReport } from "@/lib/finance/overhead";
import { billLedger, getBankYear, getExpenseLedger, getIncomeLedger, getLockedMonths, getSpendingNow, weekStart } from "@/lib/finance/preview-data";
import { TransactionSearch } from "@/components/finances/transaction-search";
import { Ledger } from "./ledger";
import { healthFor, isActionableCollection, isOpenJob, total, underbilledBy, wipFor } from "@/lib/finance/workspace-model";
import { BAD, Chip, Empty, Figure, IN, Meter, Panel, RowLink, Tabs, WARN, day, dayShort, monthName, short, usd, usd0 } from "./kit";

/**
 * The five views of the Finances design preview. Every number comes from the
 * same loaders the current Finances tabs use; nothing here writes a record.
 */

const view = (key: string, tab?: string) => (key === "home" ? "/finances/preview" : `/finances/preview?view=${key}${tab ? `&tab=${tab}` : ""}`);
type Spending = Awaited<ReturnType<typeof getSpendingNow>>;
const change = (now: number, before: number) => (before > 0 ? `${now >= before ? "+" : "−"}${Math.abs(Math.round(((now - before) / before) * 100))}%` : null);
const toCents = (dollars: number) => Math.round(dollars * 100);

/* ------------------------------------------------------------------ Home */

export async function HomeView() {
  const [data, pace, bankYear, spend] = await Promise.all([getFinanceWorkspace(), getCollectionPace(), getBankYear(), getSpendingNow().catch(() => null)]);
  const { statement, tieOut, unmatched } = bankYear;

  const open = data.collections.filter(isActionableCollection);
  const owed = total(open, (r) => r.balance);
  const pastDue = open.filter((r) => r.daysLate > 0);
  const owe = toCents(data.bills.total);
  const net = owed - owe;
  const beam = owed + owe > 0 ? (owed / (owed + owe)) * 100 : 50;

  const months = statement.months.filter((m) => !m.provisional && m.bankCount > 0);
  const peak = Math.max(1, ...months.flatMap((m) => [m.cashIn, m.cashOut]));
  const ties = new Map(tieOut.map((t) => [t.key, t]));
  const offMonths = tieOut.filter((t) => Math.abs(t.diff) >= 100);

  const awaiting = data.bills.bills.filter((b) => !b.approved);
  const openLines = unmatched.reduce((sum, s) => sum + s.open, 0);
  const openLineCents = unmatched.reduce((sum, s) => sum + s.openCents, 0);
  const atRisk = data.jobs.filter(isOpenJob).filter((j) => healthFor(j).tone === "bad");

  const todo = [
    { label: "Invoices past due", count: pastDue.length, amount: total(pastDue, (r) => r.balance), href: view("in"), tone: BAD },
    { label: "Bills waiting for approval", count: awaiting.length, amount: total(awaiting, (b) => toCents(b.amount)), href: view("out", "bills"), tone: "" },
    { label: "Jobs losing money or over budget", count: atRisk.length, amount: null, href: view("jobs"), tone: BAD },
    { label: "Duplicates and wrong-job records", count: data.attention.length, amount: total(data.attention, (a) => a.amount), href: view("close"), tone: WARN },
    { label: "Bank lines with no linked record", count: openLines, amount: openLineCents, href: view("close"), tone: WARN },
  ];

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <div className="grid gap-6 sm:grid-cols-3">
          <Figure size="lg" label="Clients owe us" value={usd(owed)} tone={IN}
            note={<>{open.length} open invoices, {usd0(total(pastDue, (r) => r.balance))} past due</>} />
          <Figure size="lg" label="We owe vendors" value={usd(owe)}
            note={<>{data.bills.bills.length} reviewed bills{data.bills.reviewBalance > 0 && <>, {usd0(toCents(data.bills.reviewBalance))} more in review</>}</>} />
          <Figure size="lg" label={net >= 0 ? "Ahead by" : "Short by"} value={usd(Math.abs(net))} tone={net >= 0 ? "" : BAD}
            note="Open invoices minus open bills. Not the bank balance." />
        </div>
        <div className="mt-6" role="img" aria-label={`Owed to us ${usd0(owed)} against ${usd0(owe)} we owe`}>
          <div className="flex h-3 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-emerald-500" style={{ width: `${beam}%` }} />
            <div className="h-full flex-1 bg-foreground/35" />
          </div>
          <div className="mt-2 flex justify-between text-xs text-muted-foreground">
            <span>Coming in</span><span>Going out</span>
          </div>
        </div>
      </section>

      <TransactionSearch />

      {spend && (
        <Panel title="Spending right now" note="Bills by bill date plus crew wages from the clock" action={{ label: "See it by day and by line", href: view("out") }}>
          <SpendFigures spend={spend} />
        </Panel>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel title={`${statement.year} at the bank`} action={{ label: "Full cash flow", href: "/finances?section=cash" }}
          note={statement.through ? `Eastern checking, loaded through ${day(statement.through)}` : "No bank statements loaded this year"}>
          {months.length ? (
            <>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-wrap gap-x-8 gap-y-3">
                  <Figure label="In" value={usd0(statement.totals.cashIn)} tone={IN} />
                  <Figure label="Out" value={usd0(statement.totals.cashOut)} />
                  <Figure label="Net" value={`${statement.totals.net >= 0 ? "+" : "−"}${usd0(Math.abs(statement.totals.net))}`} tone={statement.totals.net >= 0 ? "" : BAD} />
                </div>
                <div className="flex gap-4 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />In</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-foreground/35" />Out</span>
                </div>
              </div>
              <div className="mt-6 overflow-x-auto">
                <div className="grid min-w-[560px] gap-x-2" style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}>
                  {months.map((m) => {
                    const tie = ties.get(m.key);
                    const tied = tie && Math.abs(tie.diff) < 100;
                    return (
                      <div key={m.key} className="min-w-0 text-center">
                        <div className="flex h-40 items-end justify-center gap-1 border-b" role="img"
                          aria-label={`${monthName(m.key)}: in ${usd0(m.cashIn)}, out ${usd0(m.cashOut)}`}>
                          <div className="w-1/3 max-w-6 rounded-t bg-emerald-500" style={{ height: `${(m.cashIn / peak) * 100}%` }} />
                          <div className="w-1/3 max-w-6 rounded-t bg-foreground/35" style={{ height: `${(m.cashOut / peak) * 100}%` }} />
                        </div>
                        <p className="mt-2 text-xs font-semibold">{monthName(m.key)}</p>
                        <p className={`text-xs tabular-nums ${m.net < 0 ? BAD : "text-muted-foreground"}`}>{m.net < 0 ? "−" : "+"}{short(Math.abs(m.net)).replace("−", "")}</p>
                        <p className={`mt-2 text-[11px] font-semibold tabular-nums ${tied ? IN : WARN}`} title="Recorded receipts compared with bank deposits">
                          {tie ? (tied ? "Ties" : `${tie.diff > 0 ? "+" : "−"}${short(Math.abs(tie.diff)).replace("−", "")}`) : ""}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
              <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
                The bottom row checks our recorded receipts against the bank&rsquo;s deposits for each month.{" "}
                {offMonths.length
                  ? <>{offMonths.length} {offMonths.length === 1 ? "month does" : "months do"} not tie: {offMonths.map((t) => monthName(t.key)).join(", ")}.</>
                  : "Every loaded month ties."}
              </p>
            </>
          ) : <Empty>No bank statements are loaded for this year yet.</Empty>}
        </Panel>

        <Panel title="Needs you" note="Open each one to clear it">
          <ul className="divide-y">
            {todo.map((item) => (
              <li key={item.label}>
                <RowLink href={item.href}>
                  <span className="flex min-w-0 items-center gap-3">
                    <span className={`w-9 shrink-0 text-right text-xl font-bold tabular-nums ${item.count ? item.tone : "text-muted-foreground"}`}>{item.count}</span>
                    <span className="text-sm">{item.label}</span>
                  </span>
                  {item.amount !== null && item.count > 0 && <span className="shrink-0 text-sm font-semibold tabular-nums">{usd0(item.amount)}</span>}
                </RowLink>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title={`${pace.month.label} collections`} action={{ label: "Money in", href: view("in") }}
        note={pace.month.goal ? `Goal ${usd0(pace.month.goal)}` : "No goal published for this month"}>
        <div className="grid gap-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
          <Figure label="Collected so far" value={usd(pace.month.collected)} tone={IN}
            note={<>{usd0(pace.thisWeek.collected)} this week, {usd0(pace.lastWeek.collected)} last week</>} />
          <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${pace.weeks.length}, minmax(0, 1fr))` }}>
            {pace.weeks.map((w) => {
              const top = Math.max(1, ...pace.weeks.map((x) => Math.max(x.collected, x.target ?? 0)));
              return (
                <div key={w.start} className="min-w-0">
                  <div className="flex h-20 items-end">
                    <div className={`w-full rounded-t ${w.future ? "bg-muted" : w.current ? "bg-emerald-500" : "bg-emerald-500/55"}`}
                      style={{ height: `${Math.max(3, (w.collected / top) * 100)}%` }} />
                  </div>
                  <p className="mt-1.5 truncate text-xs text-muted-foreground">{w.label}</p>
                  <p className="text-xs font-semibold tabular-nums">{w.future ? "" : short(w.collected)}</p>
                </div>
              );
            })}
          </div>
        </div>
      </Panel>
    </div>
  );
}

/* -------------------------------------------------------------- Money in */

export async function MoneyInView({ tab }: { tab?: string }) {
  const [data, pace, income] = await Promise.all([getFinanceWorkspace(), getCollectionPace(), getIncomeLedger()]);
  const current = tab === "all" ? "all" : "owed";
  const open = data.collections.filter(isActionableCollection)
    .sort((a, b) => b.daysLate - a.daysLate || b.daysWaiting - a.daysWaiting || b.balance - a.balance);
  const owed = total(open, (r) => r.balance);
  const buckets = [
    { label: "Not due yet", rows: open.filter((r) => r.daysLate === 0), tone: "bg-emerald-500" },
    { label: "1 to 30 days late", rows: open.filter((r) => r.daysLate >= 1 && r.daysLate <= 30), tone: "bg-amber-400" },
    { label: "31 to 60 days late", rows: open.filter((r) => r.daysLate > 30 && r.daysLate <= 60), tone: "bg-orange-500" },
    { label: "Over 60 days late", rows: open.filter((r) => r.daysLate > 60), tone: "bg-red-500" },
  ].map((b) => ({ ...b, cents: total(b.rows, (r) => r.balance) }));
  const late = owed - buckets[0].cents;
  const paidByCheck = data.collections.filter((r) => r.loggedPayment);
  const issues = data.collections.filter((r) => r.issue);
  const monthTop = Math.max(1, ...pace.months.map((m) => Math.max(m.collected, m.goal ?? 0)));

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <Figure size="lg" label="Clients owe us" value={usd(owed)} tone={IN} note={`${open.length} open invoices`} />
          <Figure label="Past due" value={usd(late)} tone={late ? BAD : ""} note={`${open.filter((r) => r.daysLate > 0).length} invoices`} />
          <Figure label="Collected this week" value={usd(pace.thisWeek.collected)} note={pace.thisWeek.label} />
          <Figure label={`Collected in ${pace.month.label}`} value={usd(pace.month.collected)}
            note={pace.month.goal ? `${Math.round((pace.month.collected / pace.month.goal) * 100)}% of the ${usd0(pace.month.goal)} goal` : "No goal published"} />
        </div>
        {owed > 0 && (
          <div className="mt-7">
            <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label="Open invoices by how late they are">
              {buckets.filter((b) => b.cents > 0).map((b) => <div key={b.label} className={`h-full ${b.tone}`} style={{ width: `${(b.cents / owed) * 100}%` }} />)}
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 text-sm lg:grid-cols-4">
              {buckets.map((b) => (
                <div key={b.label} className="flex items-start gap-2">
                  <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm ${b.tone}`} />
                  <div><dt className="text-[13px] text-muted-foreground">{b.label}</dt><dd className="font-semibold tabular-nums">{usd0(b.cents)} <span className="font-normal text-muted-foreground">({b.rows.length})</span></dd></div>
                </div>
              ))}
            </dl>
          </div>
        )}
      </section>

      <Tabs label="Money in" current={current} tabs={[
        { key: "owed", label: "Owed to us", href: view("in"), count: String(open.length) },
        { key: "all", label: "Every payment received", href: view("in", "all"), count: income.rows.length.toLocaleString("en-US") },
      ]} />

      {current === "all" ? (
        <Panel title="Every payment received" note={`${income.today.slice(0, 4)} so far. Type to search; the total follows what is on screen.`}
          action={{ label: "Record a payment", href: "/finances?section=activity" }}>
          <Ledger rows={income.rows} today={income.today} noun="payments" tagLabel="Type" moneyIn
            searchHint="Search by job, payer, check number, amount or date" />
        </Panel>
      ) : (
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel title="Who owes us" note="Latest first by how late, then how long it has waited"
          action={{ label: "Send reminders", href: "/finances?section=collections" }}>
          {open.length ? (
            <ul className="divide-y">
              {open.map((r) => (
                <li key={r.id}>
                  <RowLink href={`/finances?section=collections&collection=${r.projectId}`}>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{r.projectName}</p>
                      <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                        Invoice {r.number}{r.title ? `, ${r.title}` : ""}{r.sent ? `, sent ${dayShort(r.sent)}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-bold tabular-nums">{usd(r.balance)}</p>
                      <p className={`mt-0.5 text-[13px] ${r.daysLate > 0 ? BAD : "text-muted-foreground"}`}>
                        {r.daysLate > 0 ? `${r.daysLate} days late` : r.due ? `Due ${dayShort(r.due)}` : "No due date"}
                      </p>
                    </div>
                  </RowLink>
                </li>
              ))}
            </ul>
          ) : <Empty>No open invoices. Check the two notes below before calling everything collected.</Empty>}
          {(paidByCheck.length > 0 || issues.length > 0) && (
            <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
              {paidByCheck.length > 0 && <>{paidByCheck.length} more {paidByCheck.length === 1 ? "invoice is" : "invoices are"} left off because a matching check is already recorded on the job. </>}
              {issues.length > 0 && <><Link href="/finances?section=collections" className="font-semibold text-foreground underline underline-offset-4">{issues.length} {issues.length === 1 ? "invoice needs" : "invoices need"} reconciling</Link> and {issues.length === 1 ? "is" : "are"} not counted above.</>}
            </p>
          )}
        </Panel>

        <div className="space-y-6">
          <Panel title="Last six months" note="Recorded receipts by received date" action={{ label: "Every payment", href: view("in", "all") }}>
            <ul className="space-y-3">
              {pace.months.map((m) => (
                <li key={m.key}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className={m.current ? "font-semibold" : ""}>{m.label}</span>
                    <span className="font-semibold tabular-nums">{usd0(m.collected)}</span>
                  </div>
                  <div className="mt-1.5"><Meter value={m.collected} max={monthTop} tone={m.current ? "bg-emerald-500" : "bg-emerald-500/55"} label={`${m.label}: ${usd0(m.collected)}`} /></div>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Paid this week" note={pace.thisWeek.label}>
            {pace.thisWeek.payments.length ? (
              <ul className="divide-y">
                {pace.thisWeek.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                    <span className="min-w-0 truncate">{p.project}<span className="text-muted-foreground">, {dayShort(p.day)}</span></span>
                    <span className={`shrink-0 font-semibold tabular-nums ${IN}`}>{usd(p.cents)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty>No payments recorded yet this week.</Empty>}
          </Panel>
        </div>
      </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- Money out */

/** Today, this week and this month, each against the period before it. */
function SpendFigures({ spend }: { spend: Spending }) {
  const weekChange = change(spend.week.total, spend.lastWeek.total);
  const monthChange = change(spend.monthToDate.total, spend.lastMonthToDate.total);
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
      <Figure label="Today" value={usd(spend.day.total)}
        note={<>{usd0(spend.day.bills)} bills, {usd0(spend.day.wages)} crew wages{spend.onClock > 0 && <>. {spend.onClock} still on the clock, counted when they clock out</>}</>} />
      <Figure label="This week so far" value={usd(spend.week.total)}
        note={<>{usd0(spend.week.bills)} bills, {usd0(spend.week.wages)} wages for {spend.week.hours.toLocaleString("en-US")} hours. Last week {usd0(spend.lastWeek.total)}{weekChange ? ` (${weekChange})` : ""}</>} />
      <Figure label={`${monthName(spend.month.key)} so far`} value={usd(spend.monthToDate.total)}
        note={<>Same days last month {usd0(spend.lastMonthToDate.total)}{monthChange ? ` (${monthChange})` : ""}</>} />
      <Figure label={`${monthName(spend.month.key)} bills not paid yet`} value={usd(spend.month.unpaid)} tone={spend.month.unpaid ? WARN : ""}
        note={`${spend.month.billCount} bills dated this month`} />
    </div>
  );
}

function SpendingNow({ spend }: { spend: Spending }) {
  const peak = Math.max(1, ...spend.days.map((d) => d.bills + d.wages));
  const top = Math.max(1, ...spend.lines.map((l) => Math.max(l.cents, l.last)));
  const weekday = (iso: string) => ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][new Date(`${iso}T12:00:00Z`).getUTCDay()];
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <SpendFigures spend={spend} />
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel title="Last 14 days" note="Each bar is one day">
          <div className="flex gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-foreground/70" />Bills</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />Crew wages</span>
          </div>
          <div className="mt-4 overflow-x-auto">
            <div className="grid min-w-[520px] grid-cols-[repeat(14,minmax(0,1fr))] gap-x-1.5">
              {spend.days.map((d) => {
                const sum = d.bills + d.wages;
                return (
                  <div key={d.day} className="min-w-0 text-center">
                    <div className="flex h-36 flex-col justify-end border-b" role="img" aria-label={`${dayShort(d.day)}: ${usd0(sum)}`}>
                      <div className="mx-auto w-3/4 max-w-7 rounded-t bg-amber-500" style={{ height: `${(d.wages / peak) * 100}%` }} />
                      <div className={`mx-auto w-3/4 max-w-7 bg-foreground/70 ${d.wages ? "" : "rounded-t"}`} style={{ height: `${(Math.max(0, d.bills) / peak) * 100}%` }} />
                    </div>
                    <p className={`mt-1.5 text-[11px] ${d.day === spend.today ? "font-bold" : "text-muted-foreground"}`}>{weekday(d.day)} {Number(d.day.slice(8, 10))}</p>
                    <p className="text-[11px] font-semibold tabular-nums">{sum ? short(sum) : ""}</p>
                  </div>
                );
              })}
            </div>
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
            Bills land on their bill date, so a day can grow as more bills are entered. Crew wages are clock hours at each person&rsquo;s rate, before payroll taxes.
          </p>
        </Panel>

        <Panel title={`Where ${monthName(spend.month.key)} is going`} note={`The thin line is all of ${monthName(spend.lastMonth.key)}`}
          action={{ label: "Month-end check", href: "/finances?section=cash" }}>
          {spend.lines.length ? (
            <ul className="space-y-3.5">
              {spend.lines.map((l) => (
                <li key={l.key}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{l.label}</span>
                    <span className="shrink-0 tabular-nums"><span className="font-semibold">{usd0(l.cents)}</span><span className="text-muted-foreground"> / {usd0(l.last)}</span></span>
                  </div>
                  <div className="mt-1.5"><Meter value={l.cents} max={top} label={`${l.label} this month: ${usd0(l.cents)}`} /></div>
                  <div className="mt-1"><Meter value={l.last} max={top} tone="bg-foreground/25" label={`${l.label} last month: ${usd0(l.last)}`} /></div>
                </li>
              ))}
            </ul>
          ) : <Empty>Nothing recorded this month or last month yet.</Empty>}
          <p className="mt-4 text-sm tabular-nums">
            <span className="text-muted-foreground">{monthName(spend.month.key)} total </span><span className="font-bold">{usd(spend.month.total)}</span>
            <span className="text-muted-foreground">, all of {monthName(spend.lastMonth.key)} {usd0(spend.lastMonth.total)}</span>
          </p>
          {spend.month.missingRateHours > 0 && (
            <p className={`mt-2 text-[13px] ${WARN}`}>{spend.month.missingRateHours} crew hours this month have no pay rate, so their wages are missing from these totals.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

export async function MoneyOutView({ tab }: { tab?: string }) {
  const current = tab === "bills" || tab === "all" || tab === "year" ? tab : "now";
  const [data, bankYear, expenses] = await Promise.all([getFinanceWorkspace(), getBankYear(), getExpenseLedger()]);
  const year = Number(bankYear.today.slice(0, 4));
  const { statement } = bankYear;
  const bills = data.bills.bills;
  const awaiting = bills.filter((b) => !b.approved);
  const overdue = bills.filter((b) => (b.overdueDays ?? 0) > 0);
  const billRows = billLedger(bills, data.bills.review);

  return (
    <div className="space-y-6">
      <Tabs label="Money out" current={current} tabs={[
        { key: "now", label: "Spending now", href: view("out") },
        { key: "bills", label: "Bills to pay", href: view("out", "bills"), count: String(billRows.length) },
        { key: "all", label: "Every expense", href: view("out", "all"), count: expenses.rows.length.toLocaleString("en-US") },
        { key: "year", label: "Year and overhead", href: view("out", "year") },
      ]} />

      {current === "now" && <SpendingNow spend={await getSpendingNow()} />}

      {current === "bills" && (
        <>
          <section className="rounded-2xl border bg-card p-5 sm:p-7">
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              <Figure size="lg" label="We owe vendors" value={usd(toCents(data.bills.total))} note={`${bills.length} reviewed open bills`} />
              <Figure label="Waiting for approval" value={usd(total(awaiting, (b) => toCents(b.amount)))} note={`${awaiting.length} bills`} tone={awaiting.length ? WARN : ""} />
              <Figure label="Past their due date" value={usd(total(overdue, (b) => toCents(b.amount)))} note={`${overdue.length} bills`} tone={overdue.length ? BAD : ""} />
              <Figure label="Still in review" value={usd(toCents(data.bills.reviewBalance))} note={`${data.bills.review.length} bills, not counted as owed yet`} />
            </div>
          </section>
          <Panel title="Bills to pay" note="Every open bill, with the ones still in review. Open one to approve it or mark it paid."
            action={{ label: "Add a bill", href: "/finances?section=activity" }}>
            <Ledger rows={billRows} today={bankYear.today} noun="open bills" tagLabel="Approval" periods={false} dateLabel="due"
              searchHint="Search by vendor, job, invoice number or amount" />
          </Panel>
        </>
      )}

      {current === "all" && (
        <Panel title="Every expense" note={`Bills and receipts dated in ${year}. Type to search; the total follows what is on screen.`}
          action={{ label: "Add a bill", href: "/finances?section=activity" }}>
          <Ledger rows={expenses.rows} today={expenses.today} noun="bills" tagLabel="Category"
            searchHint="Search by vendor, job, invoice number, amount or date" />
          {expenses.undated > 0 && (
            <p className="mt-4 text-[13px] text-muted-foreground">
              {expenses.undated} more {expenses.undated === 1 ? "bill has" : "bills have"} no bill date and cannot be placed in a period.{" "}
              <Link href="/finances?section=expenses" className="font-semibold text-foreground underline underline-offset-4">See them on the current Expenses tab</Link>.
            </p>
          )}
        </Panel>
      )}

      {current === "year" && <YearOut year={year} outflows={statement.outflows} />}
    </div>
  );
}

async function YearOut({ year, outflows }: { year: number; outflows: { key: string; label: string; amount: number }[] }) {
  const overhead = await getOverheadReport(year).catch(() => null);
  const topOut = Math.max(1, ...outflows.map((o) => o.amount));
  const topCat = Math.max(1, ...(overhead?.categories ?? []).map((c) => c.total));
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <Panel title={`Where ${year} money went`} note="Paid from Eastern checking" action={{ label: "Full cash flow", href: "/finances?section=cash" }}>
        {outflows.length ? (
          <ul className="space-y-3">
            {outflows.map((o) => (
              <li key={o.key}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{o.label}</span>
                  <span className="shrink-0 font-semibold tabular-nums">{usd0(o.amount)}</span>
                </div>
                <div className="mt-1.5"><Meter value={o.amount} max={topOut} label={`${o.label}: ${usd0(o.amount)}`} /></div>
              </li>
            ))}
          </ul>
        ) : <Empty>No bank withdrawals loaded this year.</Empty>}
      </Panel>

      <Panel title="Overhead" note="Running the company, kept apart from job cost" action={{ label: "Full report", href: "/finances?section=overhead" }}>
        {overhead ? (
          <>
            <div className="grid grid-cols-2 gap-5">
              <Figure label={`${year} so far`} value={usd0(toCents(overhead.totalOverhead))}
                note={overhead.pctOfRevenue !== null ? `${overhead.pctOfRevenue.toFixed(1)}% of revenue` : undefined} />
              <Figure label="Monthly average" value={usd0(toCents(overhead.monthlyAverage))}
                note={overhead.runRate !== null ? `Last full month ${usd0(toCents(overhead.runRate))}` : undefined} />
            </div>
            <ul className="mt-5 space-y-3">
              {overhead.categories.map((c) => (
                <li key={c.label}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{c.label}</span>
                    <span className="shrink-0 font-semibold tabular-nums">{usd0(toCents(c.total))}</span>
                  </div>
                  <div className="mt-1.5"><Meter value={c.total} max={topCat} label={`${c.label}: ${usd0(toCents(c.total))}`} /></div>
                </li>
              ))}
            </ul>
          </>
        ) : <Empty>The overhead report could not load. Open the full report to retry.</Empty>}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ Jobs */

export async function JobsView() {
  const data = await getFinanceWorkspace();
  const rank = { bad: 0, warn: 1, neutral: 2, good: 3 } as const;
  const jobs = data.jobs.filter(isOpenJob)
    .map((job) => ({ job, health: healthFor(job), wip: wipFor(job) }))
    .sort((a, b) => rank[a.health.tone] - rank[b.health.tone] || (b.job.contract ?? 0) - (a.job.contract ?? 0));
  const closed = data.jobs.filter((j) => j.audit?.kind === "final" && !j.finalNeedsReview).length;
  const contract = total(jobs, (j) => j.job.contract ?? 0);
  const cost = total(jobs, (j) => j.job.cost);
  const profit = total(jobs, (j) => j.wip.profit ?? 0);
  const profitKnown = jobs.filter((j) => j.wip.profit !== null).length;
  const underbilled = total(jobs, (j) => underbilledBy(j.job, j.wip));
  const risk = jobs.filter((j) => j.health.tone === "bad").length;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <Figure size="lg" label="Under contract" value={usd0(contract)} note={`${jobs.length} open jobs`} />
          <Figure label="Cost so far" value={usd0(cost)} note="Bills plus crew time" />
          <Figure label="Projected profit" value={usd0(profit)} tone={profit < 0 ? BAD : IN} note={`From ${profitKnown} jobs with a contract and a budget`} />
          <Figure label="Work done, not billed" value={usd0(underbilled)} tone={underbilled ? WARN : ""} note={`${risk} ${risk === 1 ? "job" : "jobs"} losing money or over budget`} />
        </div>
      </section>

      <Panel title="Open jobs" note="Trouble first, then largest contract" action={{ label: "Final P&Ls and audits", href: "/finances?section=projects" }}>
        {jobs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b text-left text-[13px] text-muted-foreground">
                  <th className="pb-2 pr-4 font-normal">Job</th>
                  <th className="pb-2 pr-4 text-right font-normal">Contract</th>
                  <th className="w-[24%] pb-2 pr-4 font-normal">Cost against budget</th>
                  <th className="pb-2 pr-4 text-right font-normal">Billed vs earned</th>
                  <th className="pb-2 text-right font-normal">Projected profit</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {jobs.map(({ job, health, wip }) => {
                  const over = job.budget !== null && job.cost > job.budget;
                  return (
                    <tr key={job.id} className="align-top">
                      <td className="py-3 pr-4">
                        <Link href={`/projects/${job.id}?tab=finances`} className="font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{job.name}</Link>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                          <span>{job.number}</span><Chip tone={health.tone}>{health.label}</Chip>
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-right font-semibold tabular-nums">{job.contract !== null ? usd0(job.contract) : "Not set"}</td>
                      <td className="py-3 pr-4">
                        <div className="flex items-baseline justify-between gap-2 tabular-nums">
                          <span className={over ? BAD : ""}>{usd0(job.cost)}</span>
                          <span className="text-[13px] text-muted-foreground">{job.budget !== null ? `of ${usd0(job.budget)}` : "No budget"}</span>
                        </div>
                        <div className="mt-1.5"><Meter value={job.cost} max={job.budget ?? job.cost} tone={over ? "bg-red-500" : "bg-foreground/70"} label={`Cost ${usd0(job.cost)}`} /></div>
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums">
                        {wip.overUnder === null ? <span className="text-muted-foreground">Unknown</span> : (
                          <>
                            <span className={wip.overUnder < 0 ? WARN : ""}>{wip.overUnder < 0 ? "−" : "+"}{usd0(Math.abs(wip.overUnder))}</span>
                            <p className="text-[13px] text-muted-foreground">{wip.pct !== null ? `${Math.round(wip.pct * 100)}% complete` : ""}</p>
                          </>
                        )}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {wip.profit === null ? <span className="text-muted-foreground">Unknown</span> : (
                          <>
                            <span className={`font-semibold ${wip.profit < 0 ? BAD : ""}`}>{wip.profit < 0 ? "−" : ""}{usd0(Math.abs(wip.profit))}</span>
                            <p className="text-[13px] text-muted-foreground">{wip.margin !== null ? `${(wip.margin * 100).toFixed(1)}% margin` : ""}</p>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No open jobs.</Empty>}
        <p className="mt-4 text-[13px] text-muted-foreground">{closed} jobs are financially closed. Their final P&amp;Ls are on the current Projects tab.</p>
      </Panel>
    </div>
  );
}

/* ----------------------------------------------------------------- Close */

export async function CloseView() {
  const [data, bankYear, locked, spend, income, expenses] = await Promise.all([
    getFinanceWorkspace(), getBankYear(), getLockedMonths().catch(() => null),
    getSpendingNow(), getIncomeLedger(), getExpenseLedger(),
  ]);
  const monday = weekStart(spend.today);
  const inWeek = (from: string, to: string) => income.rows.filter((r) => r.date && r.date >= from && r.date <= to);
  const weekIn = inWeek(monday, spend.today);
  const weekBills = expenses.rows.filter((r) => r.date && r.date >= monday && r.date <= spend.today);
  const ready = data.bills.bills.filter((b) => b.approved);
  const waiting = data.bills.bills.filter((b) => !b.approved);
  const weekRows = spend.weeks.map((w) => {
    const collected = total(inWeek(w.from, w.to), (r) => r.cents ?? 0);
    return { ...w, collected, net: collected - w.total, current: w.from === monday };
  }).reverse();
  const { unmatched, tieOut, statement } = bankYear;
  const duplicates = data.attention.filter((a) => a.kind === "duplicate");
  const wrongJob = data.attention.filter((a) => a.kind === "wrong_job");
  const issues = data.collections.filter((r) => r.issue);
  const openLines = unmatched.reduce((sum, s) => sum + s.open, 0);
  const allLines = unmatched.reduce((sum, s) => sum + s.lines, 0);
  const offMonths = tieOut.filter((t) => Math.abs(t.diff) >= 100);

  const checks = [
    { label: "Duplicate bills, checks and invoices", count: duplicates.length, amount: total(duplicates, (a) => a.amount), href: "/finances?section=weekly" },
    { label: "Records on the wrong job", count: wrongJob.length, amount: total(wrongJob, (a) => a.amount), href: "/finances?section=weekly" },
    { label: "Bills still in review", count: data.bills.review.length, amount: toCents(data.bills.reviewBalance), href: "/finances?section=bills" },
    { label: "Client invoices that need reconciling", count: issues.length, amount: total(issues, (r) => r.balance), href: "/finances?section=collections" },
    { label: "Months where receipts do not match bank deposits", count: offMonths.length, amount: total(offMonths, (t) => Math.abs(t.diff)), href: "/finances?section=cash" },
  ];
  const clear = checks.filter((c) => c.count === 0).length;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <div className="grid gap-6 sm:grid-cols-3">
          <Figure size="lg" label="Checks clear" value={`${clear} of ${checks.length}`} tone={clear === checks.length ? IN : ""} note="Each row below is one check" />
          <Figure label="Bank lines linked to a record" value={allLines ? `${Math.round(((allLines - openLines) / allLines) * 100)}%` : "None loaded"}
            note={`${openLines.toLocaleString("en-US")} of ${allLines.toLocaleString("en-US")} lines are not linked yet`} tone={openLines ? WARN : IN} />
          <Figure label="Months locked" value={locked === null ? "Unavailable" : String(locked.length)}
            note={locked && locked.length === 0 ? "No month has been locked, so past numbers can still change" : statement.through ? `Bank loaded through ${day(statement.through)}` : undefined} />
        </div>
      </section>

      <Panel title="This week so far" note={`${dayShort(monday)} to ${dayShort(spend.today)}`} action={{ label: "Open Weekly Close", href: "/finances?section=weekly" }}>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Money in" value={usd(total(weekIn, (r) => r.cents ?? 0))} tone={IN} note={`${weekIn.length} ${weekIn.length === 1 ? "payment" : "payments"} received`} />
          <Figure label="Money out" value={usd(spend.week.total)} note={<>{usd0(spend.week.bills)} bills, {usd0(spend.week.wages)} crew wages</>} />
          <Figure label="Crew hours" value={spend.week.hours.toLocaleString("en-US")} note={spend.onClock > 0 ? `${spend.onClock} on the clock now` : "Closed shifts only"} />
          <Figure label="Approved, ready to pay" value={usd(total(ready, (b) => toCents(b.amount)))} tone={ready.length ? IN : ""}
            note={<>{ready.length} bills. {waiting.length} more need approval ({usd0(total(waiting, (b) => toCents(b.amount)))})</>} />
        </div>

        <div className="mt-7 overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <caption className="sr-only">The last six weeks: money in, bills, crew wages and net</caption>
            <thead>
              <tr className="border-b text-left text-[13px] text-muted-foreground">
                <th className="pb-2 pr-4 font-normal">Week of</th>
                <th className="pb-2 pr-4 text-right font-normal">Money in</th>
                <th className="pb-2 pr-4 text-right font-normal">Bills</th>
                <th className="pb-2 pr-4 text-right font-normal">Crew wages</th>
                <th className="pb-2 pr-4 text-right font-normal">Hours</th>
                <th className="pb-2 text-right font-normal">In minus out</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {weekRows.map((w) => (
                <tr key={w.from} className={w.current ? "font-semibold" : ""}>
                  <td className="py-2.5 pr-4">{dayShort(w.from)}{w.current && <span className="ml-2 font-normal text-muted-foreground">this week</span>}</td>
                  <td className={`py-2.5 pr-4 text-right ${IN}`}>{usd0(w.collected)}</td>
                  <td className="py-2.5 pr-4 text-right">{usd0(w.bills)}</td>
                  <td className="py-2.5 pr-4 text-right">{usd0(w.wages)}</td>
                  <td className="py-2.5 pr-4 text-right text-muted-foreground">{w.hours.toLocaleString("en-US")}</td>
                  <td className={`py-2.5 text-right ${w.net < 0 ? BAD : ""}`}>{w.net < 0 ? "−" : "+"}{usd0(Math.abs(w.net))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
          Money in is payments by received date. Bills are by bill date, wages are clock hours before payroll taxes. This is the week&rsquo;s activity, not what cleared the bank.
        </p>
      </Panel>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Panel title="Bills dated this week" note={`${weekBills.length} bills, ${usd0(total(weekBills, (r) => r.cents ?? 0))}`} action={{ label: "Every expense", href: view("out", "all") }}>
          {weekBills.length ? (
            <ul className="divide-y">
              {weekBills.slice(0, 12).map((r) => (
                <li key={r.id}>
                  <RowLink href={r.href ?? view("out", "all")}>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{r.name}</p>
                      <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{r.date ? dayShort(r.date) : ""}, {r.detail}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <Chip tone={r.tone}>{r.status}</Chip>
                      <span className="text-sm font-bold tabular-nums">{r.cents === null ? "No amount" : usd(r.cents)}</span>
                    </div>
                  </RowLink>
                </li>
              ))}
            </ul>
          ) : <Empty>No bills dated this week yet.</Empty>}
          {weekBills.length > 12 && <p className="mt-3 text-[13px] text-muted-foreground">{weekBills.length - 12} more in Every expense, filtered to this week.</p>}
        </Panel>

        <Panel title="Paid to us this week" note={`${weekIn.length} payments, ${usd0(total(weekIn, (r) => r.cents ?? 0))}`} action={{ label: "Every payment", href: view("in", "all") }}>
          {weekIn.length ? (
            <ul className="divide-y">
              {weekIn.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{r.name}</p>
                    <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{r.date ? dayShort(r.date) : ""}{r.ref ? `, #${r.ref}` : ""}, {r.tag}</p>
                  </div>
                  <span className={`shrink-0 font-bold tabular-nums ${IN}`}>{r.cents === null ? "No amount" : usd(r.cents)}</span>
                </li>
              ))}
            </ul>
          ) : <Empty>No payments recorded yet this week.</Empty>}
        </Panel>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Panel title="This week's checks" action={{ label: "Open Weekly Close", href: "/finances?section=weekly" }}>
          <ul className="divide-y">
            {checks.map((c) => (
              <li key={c.label}>
                <RowLink href={c.href}>
                  <span className="flex min-w-0 items-center gap-3">
                    <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${c.count ? "bg-amber-500" : "bg-emerald-500"}`} />
                    <span className="text-sm">{c.label}</span>
                  </span>
                  <span className="shrink-0 text-right text-sm tabular-nums">
                    {c.count ? <><span className="font-bold">{c.count}</span><span className="text-muted-foreground">, {usd0(c.amount)}</span></> : <span className={IN}>Clear</span>}
                  </span>
                </RowLink>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Bank lines not linked yet" note={`${statement.year}, by account`} action={{ label: "Cash flow", href: "/finances?section=cash" }}>
          <ul className="space-y-4">
            {unmatched.map((s) => (
              <li key={s.key}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span>{s.label}</span>
                  <span className="tabular-nums"><span className="font-bold">{s.open.toLocaleString("en-US")}</span><span className="text-muted-foreground"> of {s.lines.toLocaleString("en-US")}, {usd0(s.openCents)}</span></span>
                </div>
                <div className="mt-1.5"><Meter value={s.lines - s.open} max={s.lines} tone="bg-emerald-500" label={`${s.label}: ${s.lines - s.open} of ${s.lines} linked`} /></div>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">The green part is linked to a bill or a receipt. The rest is real bank money with nothing in the app pointing at it.</p>
        </Panel>
      </div>

      {data.attention.length > 0 && (
        <Panel title="Duplicates and wrong job" note="Open one to fix it">
          <ul className="divide-y">
            {data.attention.map((a) => (
              <li key={a.key}>
                <RowLink href={a.href}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold [overflow-wrap:anywhere]">{a.title}</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{a.detail}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold tabular-nums">{usd(a.amount)}</p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">{a.kind === "duplicate" ? "Duplicate" : "Wrong job"}{a.date ? `, ${dayShort(a.date)}` : ""}</p>
                  </div>
                </RowLink>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <p className="text-sm text-muted-foreground">
        Crew time, pay approval and the daily log still live on the current page:{" "}
        <Link href="/finances?section=weekly" className="font-semibold text-foreground underline underline-offset-4">Weekly Close</Link> and{" "}
        <Link href="/finances?section=activity" className="font-semibold text-foreground underline underline-offset-4">Daily</Link>.
      </p>
    </div>
  );
}
