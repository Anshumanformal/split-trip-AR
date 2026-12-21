// Renders the combined report (from lib/report.js) as an A4 PDF using jsPDF.
// jsPDF is imported on demand so it never affects normal page loads.
import { dateRange, formatDate } from "./report.js";

const C = {
  primary: [79, 70, 229], primarySoft: [238, 242, 255], text: [17, 24, 39], text2: [55, 65, 81],
  muted: [107, 114, 128], border: [229, 231, 235], surface: [249, 250, 251], head: [243, 244, 246],
  pos: [4, 120, 87], neg: [185, 28, 28], warn: [180, 83, 9], white: [255, 255, 255],
};
const PAGE = { w: 210, h: 297, m: 16 };
const CW = PAGE.w - PAGE.m * 2;

// Built-in PDF fonts only cover Latin-1, so the rupee sign is written as "Rs" and other
// currencies by their code (e.g. "USD 1,234.50").
export function pdfMoney(c, { sign = false, currency = pdfCurrency } = {}) {
  const v = Math.abs(c) / 100;
  const inr = currency === "INR";
  const s = (inr ? "Rs " : `${currency} `) + v.toLocaleString(inr ? "en-IN" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!sign || c === 0) return s;
  return (c > 0 ? "+" : "-") + s;
}

export function pdfText(s) {
  return String(s ?? "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
}

export function reportFileName(date = new Date(), tripName = "") {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const slug = pdfText(tripName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return tripName ? `splittrip-${slug || "trip"}-report-${d}.pdf` : `splittrip-combined-report-${d}.pdf`;
}

let pdfCurrency = "INR"; // the currency of the report being drawn

export async function createReportPdf(report, { owner = "" } = {}) {
  pdfCurrency = report.currency || "INR";
  const { jsPDF } = await import("jspdf");
  const { autoTable } = await import("jspdf-autotable");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const s = report.summary;
  const single = report.kind === "trip";
  const only = report.trips[0];
  const title = single ? "Trip Expense Report" : "Combined Expense Report";
  let y = PAGE.m;

  const color = (fn, c) => doc[fn](c[0], c[1], c[2]);
  const font = (size, style = "normal", c = C.text) => { doc.setFont("helvetica", style); doc.setFontSize(size); color("setTextColor", c); };
  const text = (str, x, yy, opts) => doc.text(pdfText(str), x, yy, opts);
  const fit = (str, w) => {
    const t = pdfText(str);
    if (doc.getTextWidth(t) <= w) return t;
    // Leave room for the ellipsis so the result stays within w.
    let cut = t;
    while (cut && doc.getTextWidth(cut.trimEnd() + "...") > w) cut = cut.slice(0, -1);
    return cut.trimEnd() + "...";
  };
  const newPage = () => { doc.addPage(); y = PAGE.m; };
  const ensure = (h) => { if (y + h > PAGE.h - 20) newPage(); };

  function sectionTitle(title, sub, need = 30) {
    ensure(need);
    y += 4;
    font(13, "bold");
    text(title, PAGE.m, y);
    y += 1.5;
    color("setFillColor", C.primary);
    doc.rect(PAGE.m, y, 10, 0.8, "F");
    y += 5;
    if (sub) { font(8.5, "normal", C.muted); text(sub, PAGE.m, y); y += 5; }
  }

  const tableBase = {
    theme: "plain",
    margin: { left: PAGE.m, right: PAGE.m, bottom: 20, top: PAGE.m },
    styles: { font: "helvetica", fontSize: 8.5, textColor: C.text, cellPadding: { top: 2.2, bottom: 2.2, left: 2.5, right: 2.5 }, lineColor: C.border, lineWidth: { bottom: 0.15 }, overflow: "linebreak" },
    headStyles: { fillColor: C.head, textColor: C.text2, fontStyle: "bold", fontSize: 7.8 },
    alternateRowStyles: { fillColor: C.surface },
    didParseCell: (d) => { if (typeof d.cell.raw === "string") d.cell.text = d.cell.text.map(pdfText); },
  };
  const table = (opts) => {
    // Keep short tables in one piece; long ones may continue on the next page.
    ensure(Math.min(60, 10 + ((opts.body?.length || 0) + (opts.foot ? 1 : 0)) * 7.5));
    autoTable(doc, { ...tableBase, ...opts, startY: y, styles: { ...tableBase.styles, ...opts.styles }, didParseCell: (d) => {
      tableBase.didParseCell(d);
      if (d.section !== "body") d.cell.styles.halign = opts.columnStyles?.[d.column.index]?.halign || "left";
      opts.didParseCell?.(d);
    } });
    y = doc.lastAutoTable.finalY + 4;
  };
  const netCell = (d, col) => {
    if (d.section === "body" && d.column.index === col) {
      const v = d.row.raw._net;
      d.cell.styles.textColor = v > 0 ? C.pos : v < 0 ? C.neg : C.muted;
      d.cell.styles.fontStyle = "bold";
    }
  };
  const netLabel = (c) => (c > 0 ? `gets ${pdfMoney(c)}` : c < 0 ? `owes ${pdfMoney(c)}` : "settled");
  const paidPct = (paid, total) => `${total ? Math.round((paid / total) * 1000) / 10 : 0}%`;
  // Family rows show their members underneath; a person without a family is just their name.
  const groupCell = (b) => (b.isFamily && b.members?.length ? `${b.name}\n${b.members.join(", ")}` : b.name);

  // Balances table; a "People" (headcount) column is added only when the trip uses families.
  function balanceTable(t, withPct) {
    const fam = t.hasFamilies;
    const head = [fam ? "Family / person" : "Person", ...(fam ? ["People"] : []), "Paid", "Share", "Net balance", ...(withPct ? ["% of spend paid"] : [])];
    const right = { halign: "right" };
    const columnStyles = { 0: { fontStyle: "bold", cellWidth: fam ? 52 : "auto" } };
    for (let i = 1; i < head.length; i++) columnStyles[i] = right;
    const netCol = fam ? 4 : 3;
    table({
      head: [head],
      body: t.balances.map((b) => Object.assign([fam ? groupCell(b) : b.name, ...(fam ? [b.size] : []), pdfMoney(b.paid), pdfMoney(b.share), netLabel(b.net), ...(withPct ? [paidPct(b.paid, t.totalC)] : [])], { _net: b.net, _members: b.isFamily ? (b.members || []).join(", ") : "" })),
      columnStyles,
      didParseCell: (d) => netCell(d, netCol),
      willDrawCell: fam ? (d) => {
        // Autotable wrapped "name\nmembers" as one text; draw the member lines ourselves in a muted, regular font.
        if (d.section === "body" && d.column.index === 0 && d.cell.text.length > 1 && d.row.raw._members) {
          // Wrapping only breaks at spaces, so the member lines are the tail that joins back to the list.
          const want = pdfText(d.row.raw._members).replace(/\s+/g, " ").trim();
          const lines = d.cell.text;
          let n = 1;
          while (n < lines.length && lines.slice(n).join(" ").replace(/\s+/g, " ").trim() !== want) n++;
          if (n >= lines.length) return;
          d.cell._members = lines.slice(n);
          d.cell._nameLines = n;
          d.cell.text = d.cell.text.slice(0, n);
        }
      } : undefined,
      didDrawCell: fam ? (d) => {
        const m = d.cell._members;
        if (!m) return;
        const fs = d.cell.styles.fontSize;
        font(fs - 1, "normal", C.muted);
        const lh = (fs * 0.3528) * 1.15;
        const x = d.cell.x + d.cell.padding("left");
        let ly = d.cell.y + d.cell.padding("top") + lh * (d.cell._nameLines + 0.8);
        m.forEach((line) => { doc.text(line, x, ly); ly += lh; });
      } : undefined,
    });
  }

  function settleTable(t, compact = false) {
    if (t.settlements.length) {
      table({
        head: [["Who pays", "To whom", "Amount"]],
        body: t.settlements.map((x) => [x.from, x.to, pdfMoney(x.amt)]),
        columnStyles: { 2: { halign: "right", fontStyle: "bold", cellWidth: 36 } },
      });
    } else if (compact) {
      y += 3; font(8.5, "normal", C.pos); text(t.expenseCount ? "All settled. Nobody owes anything." : "No expenses recorded.", PAGE.m, y); y += 5;
    } else { font(9, "normal", C.pos); text(t.expenseCount ? "All settled. Nobody owes anything." : "No expenses recorded.", PAGE.m, y); y += 6; }
  }

  // Horizontal bars of what each family (or person) paid, with its per-head share marked.
  function contributionChart(t) {
    const rows = t.balances.filter((b) => b.paid > 0 || b.share > 0).slice(0, 15);
    // Only for trips with families, so reports without families look as they did.
    if (!t.hasFamilies || rows.length < 2 || !t.totalC) return;
    sectionTitle("Contribution by family", "Bar = amount paid. Marker = their share of the spending.", 20 + rows.length * 7);
    const labelW = 52, valueW = 44, barW = CW - labelW - valueW - 4;
    const maxC = Math.max(1, ...rows.map((b) => Math.max(b.paid, b.share)));
    rows.forEach((b) => {
      ensure(8);
      const label = b.isFamily ? `${b.name} (${b.size})` : b.name;
      font(8.5, "bold", C.text); text(fit(label, labelW - 3), PAGE.m, y + 3.3);
      color("setFillColor", C.head); doc.roundedRect(PAGE.m + labelW, y, barW, 4.5, 1, 1, "F");
      if (b.paid > 0) { color("setFillColor", C.primary); doc.roundedRect(PAGE.m + labelW, y, Math.max(1.5, (barW * b.paid) / maxC), 4.5, 1, 1, "F"); }
      const mx = PAGE.m + labelW + (barW * b.share) / maxC;
      color("setDrawColor", C.warn); doc.setLineWidth(0.7); doc.line(mx, y - 0.8, mx, y + 5.3);
      font(8, "normal", C.text2); text(fit(`${pdfMoney(b.paid)} / ${pdfMoney(b.share)}`, valueW), PAGE.w - PAGE.m, y + 3.3, { align: "right" });
      y += 7;
    });
    y += 2;
  }

  // Horizontal bars of spending per category, coloured like the app; Uncategorised is muted.
  function categoryChart(rows, sub) {
    sectionTitle("Spending by category", sub, 20 + rows.length * 7);
    const labelW = 48, valueW = 58, barW = CW - labelW - valueW - 4;
    const maxC = Math.max(1, ...rows.map((r) => r.amountC));
    rows.forEach((r) => {
      ensure(8);
      font(8.5, "bold", r.key ? C.text : C.muted); text(fit(r.label, labelW - 3), PAGE.m, y + 3.3);
      color("setFillColor", C.head); doc.roundedRect(PAGE.m + labelW, y, barW, 4.5, 1, 1, "F");
      if (r.amountC > 0) { color("setFillColor", hexRgb(r.color)); doc.roundedRect(PAGE.m + labelW, y, Math.max(1.5, (barW * r.amountC) / maxC), 4.5, 1, 1, "F"); }
      font(8, "normal", C.text2);
      text(fit(`${pdfMoney(r.amountC)}  (${r.pct}%)  |  ${r.count} expense${r.count === 1 ? "" : "s"}`, valueW), PAGE.w - PAGE.m, y + 3.3, { align: "right" });
      y += 7;
    });
    y += 2;
  }

  // ---------- Header ----------
  color("setFillColor", C.primary);
  doc.rect(0, 0, PAGE.w, 40, "F");
  font(9, "bold", [199, 210, 254]);
  text(single ? "SPLITTRIPAR  |  TRIP EXPENSE REPORT" : "SPLITTRIPAR", PAGE.m, 13);
  font(21, "bold", C.white);
  text(single ? fit(only.name, CW) : title, PAGE.m, 24);
  font(9, "normal", [224, 231, 255]);
  const gen = report.generatedAt.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  text(`Generated ${gen}${owner ? `  |  Prepared for ${owner}` : ""}`, PAGE.m, 32);
  y = 50;
  font(10, "normal", C.text2);
  text(`${single ? (only.isLocked ? "Locked trip" : "Open trip") : `${s.trips} trip${s.trips === 1 ? "" : "s"}`}  |  ${s.expenses} expense${s.expenses === 1 ? "" : "s"}  |  ${dateRange(s.from, s.to)}`, PAGE.m, y);
  y += 7;
  if (single && only.description) {
    font(9.5, "italic", C.text2);
    const lines = doc.splitTextToSize(pdfText(only.description.replace(/\s+/g, " ")), CW).slice(0, 4);
    doc.text(lines, PAGE.m, y);
    y += lines.length * 4.6 + 2;
  }

  // ---------- KPI tiles ----------
  const tiles = single ? [
    ["Total spent", pdfMoney(s.totalC), only.days ? `Over ${only.days} day${only.days === 1 ? "" : "s"}` : "No expenses yet"],
    ["Participants", String(only.peopleCount), only.hasFamilies ? `In ${only.familyCount} ${only.familyCount === 1 ? "family" : "families"}` : "People on this trip"],
    ["Expenses", String(s.expenses), `Avg ${pdfMoney(s.avgExpenseC)} each`],
    ["Per head", pdfMoney(only.perHeadC), "Total / headcount"],
    ["Per day", pdfMoney(only.days ? Math.round(s.totalC / only.days) : 0), "Total / trip days"],
    ["Largest expense", s.largest ? pdfMoney(Math.round(s.largest.amount * 100)) : "-", s.largest ? s.largest.description : "No expenses"],
    ["Outstanding", pdfMoney(s.outstandingC), s.outstandingC ? "Still to be settled" : "Nothing owed"],
    ["Status", only.isLocked ? "Locked" : "Open", only.settlements.length ? `${only.settlements.length} payment${only.settlements.length === 1 ? "" : "s"} to settle` : "All settled"],
  ] : [
    ["Total spent", pdfMoney(s.totalC), `Across ${s.trips} trip${s.trips === 1 ? "" : "s"}`],
    ["Trips", String(s.trips), `${s.openTrips} open, ${s.lockedTrips} locked`],
    ["Expenses", String(s.expenses), `Avg ${pdfMoney(s.avgExpenseC)} each`],
    ["People", String(s.people), s.hasFamilies ? `In ${s.families} ${s.families === 1 ? "family" : "families"}, by name` : "Matched by name"],
    ["Average per trip", pdfMoney(s.avgTripC), "Total / trips"],
    ["Largest expense", s.largest ? pdfMoney(Math.round(s.largest.amount * 100)) : "-", s.largest ? s.largest.description : "No expenses"],
    ["Outstanding", pdfMoney(s.outstandingC), s.outstandingC ? "Still to be settled" : "Nothing owed"],
    ["Settled trips", `${s.settledTrips} of ${s.trips}`, s.settledTrips === s.trips ? "All settled" : `${s.trips - s.settledTrips} need settling`],
  ];
  const gap = 4, tw = (CW - gap * 3) / 4, th = 21;
  tiles.forEach(([label, value, sub], i) => {
    const x = PAGE.m + (i % 4) * (tw + gap);
    const ty = y + Math.floor(i / 4) * (th + gap);
    color("setFillColor", C.surface); color("setDrawColor", C.border); doc.setLineWidth(0.2);
    doc.roundedRect(x, ty, tw, th, 2, 2, "FD");
    font(7, "bold", C.muted); text(label.toUpperCase(), x + 3.5, ty + 6);
    const accent = label === "Outstanding" && s.outstandingC ? C.warn : C.text;
    let size = 12;
    font(size, "bold", accent);
    while (size > 8 && doc.getTextWidth(pdfText(value)) > tw - 7) font(--size, "bold", accent);
    text(fit(value, tw - 7), x + 3.5, ty + 12.8);
    font(7, "normal", C.muted); text(fit(sub, tw - 7), x + 3.5, ty + 17.5);
  });
  y += th * 2 + gap + 6;

  // ---------- Insights ----------
  sectionTitle("Key insights");
  report.insights.forEach((line) => {
    const lines = doc.splitTextToSize(pdfText(line), CW - 6);
    ensure(lines.length * 4.6 + 2);
    color("setFillColor", C.primary);
    doc.circle(PAGE.m + 1.2, y - 1.2, 0.9, "F");
    font(9.5, "normal", C.text2);
    doc.text(lines, PAGE.m + 5, y);
    y += lines.length * 4.6 + 1.6;
  });

  // ---------- Spend by trip ----------
  if (!single) {
  const chartTrips = report.trips.slice(0, 12);
  sectionTitle("Spend by trip", "Each trip's total, and its share of all spending.", 20 + chartTrips.length * 7);
  const labelW = 48, valueW = 40, barW = CW - labelW - valueW - 4;
  const maxC = Math.max(1, ...chartTrips.map((t) => t.totalC));
  chartTrips.forEach((t) => {
    ensure(8);
    font(8.5, "bold", C.text); text(fit(t.name, labelW - 3), PAGE.m, y + 3.3);
    color("setFillColor", C.head); doc.roundedRect(PAGE.m + labelW, y, barW, 4.5, 1, 1, "F");
    if (t.totalC > 0) { color("setFillColor", C.primary); doc.roundedRect(PAGE.m + labelW, y, Math.max(1.5, (barW * t.totalC) / maxC), 4.5, 1, 1, "F"); }
    font(8.5, "normal", C.text2); text(`${pdfMoney(t.totalC)}  (${t.sharePct}%)`, PAGE.w - PAGE.m, y + 3.3, { align: "right" });
    y += 7;
  });
  if (report.trips.length > chartTrips.length) { font(8, "normal", C.muted); text(`+${report.trips.length - chartTrips.length} more trips in the table below.`, PAGE.m, y + 1); y += 5; }
  y += 3;

  // ---------- Trip comparison ----------
  sectionTitle("Trip comparison", "Side-by-side figures for every trip in this report.");
  table({
    head: [["Trip", "Status", "Dates", "People", "Expenses", "Total", "Share", "Per head", "To settle"]],
    body: report.trips.map((t) => [t.name, t.isLocked ? "Locked" : "Open", dateRange(t.from, t.to), t.peopleCount, t.expenseCount, pdfMoney(t.totalC), `${t.sharePct}%`, pdfMoney(t.perHeadC), t.outstandingC ? pdfMoney(t.outstandingC) : "Settled"]),
    foot: [["Total", "", dateRange(s.from, s.to), s.people, s.expenses, pdfMoney(s.totalC), report.trips.length ? "100%" : "-", "", s.outstandingC ? pdfMoney(s.outstandingC) : "Settled"]],
    footStyles: { fillColor: C.primarySoft, textColor: C.text, fontStyle: "bold", fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: { top: 2.2, bottom: 2.2, left: 1.8, right: 1.8 } },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 26 }, 1: { cellWidth: 14 }, 2: { cellWidth: 25 }, 3: { halign: "right", cellWidth: 13 }, 4: { halign: "right", cellWidth: 16 }, 5: { halign: "right", cellWidth: 26 }, 6: { halign: "right", cellWidth: 12 }, 7: { halign: "right", cellWidth: 22 }, 8: { halign: "right", cellWidth: 24 } },
    didParseCell: (d) => {
      if (d.section === "body" && d.column.index === 8) d.cell.styles.textColor = d.cell.raw === "Settled" ? C.pos : C.warn;
      if (d.section === "body" && d.column.index === 1) d.cell.styles.textColor = d.cell.raw === "Locked" ? C.warn : C.pos;
    },
  });
  }

  // ---------- Spending over time ----------
  const buckets = report.timeline.buckets;
  if (buckets.length) {
    const unit = report.timeline.unit;
    sectionTitle("Spending over time", `Total spent per ${unit}${single ? "" : " across all trips in this report"}.`, 80);
    const chartH = 52, axisW = 20, x0 = PAGE.m + axisW, w = CW - axisW, top = y + 2;
    const maxB = Math.max(1, ...buckets.map((b) => b.amountC));
    const step = niceStep(maxB / 4);
    const yMax = Math.ceil(maxB / step) * step;
    for (let v = 0; v <= yMax; v += step) {
      const gy = top + chartH - (chartH * v) / yMax;
      color("setDrawColor", C.border); doc.setLineWidth(0.15); doc.line(x0, gy, x0 + w, gy);
      font(6.8, "normal", C.muted); text(shortMoney(v), x0 - 2, gy + 1, { align: "right" });
    }
    const slot = w / buckets.length;
    const bw = Math.min(14, slot * 0.68);
    const every = Math.ceil(buckets.length / 14);
    buckets.forEach((b, i) => {
      const h = (chartH * b.amountC) / yMax;
      const bx = x0 + slot * i + (slot - bw) / 2;
      if (h > 0) { color("setFillColor", C.primary); doc.rect(bx, top + chartH - h, bw, h, "F"); }
      if (i % every === 0) { font(6.8, "normal", C.muted); text(b.label, bx + bw / 2, top + chartH + 4.5, { align: "center" }); }
    });
    y = top + chartH + 10;
    const busiest = [...buckets].sort((a, b) => b.amountC - a.amountC)[0];
    const active = buckets.filter((b) => b.count).length;
    font(8.5, "normal", C.text2);
    text(`Highest ${unit}: ${busiest.long} (${pdfMoney(busiest.amountC)}).  Average per active ${unit}: ${pdfMoney(Math.round(s.totalC / Math.max(1, active)))}.`, PAGE.m, y);
    y += 6;
  }

  // ---------- Spending by category ----------
  // Only once something has a category, so reports for older trips look as they did.
  if (report.hasCategories && report.categories?.length) {
    categoryChart(report.categories, `Amount, share of spending and number of expenses per category${single ? "" : ", across all trips"}. Payments aren't included.`);
  }

  // ---------- Families / people across trips ----------
  const rows = report.families || report.people;
  if (!single && rows.length) {
    const fam = s.hasFamilies;
    sectionTitle(fam ? "Families across trips" : "People across trips", `What each ${fam ? "family" : "person"} paid versus their share, combined over all trips.`);
    table({
      head: [[fam ? "Family / person" : "Person", ...(fam ? ["People"] : []), "Trips", "Paid", "Share", "Net balance", "% of spend paid"]],
      body: rows.map((p) => Object.assign([p.name, ...(fam ? [p.size] : []), p.trips, pdfMoney(p.paid), pdfMoney(p.share), netLabel(p.net), paidPct(p.paid, s.totalC)], { _net: p.net })),
      columnStyles: fam
        ? { 0: { fontStyle: "bold", cellWidth: 48 }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } }
        : { 0: { fontStyle: "bold", cellWidth: 48 }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
      didParseCell: (d) => netCell(d, fam ? 5 : 4),
    });
    font(7.5, "italic", C.muted);
    const note = doc.splitTextToSize(fam
      ? "Families (and people without a family, by their own name) with the same name in different trips are combined. 'People' is the largest headcount in any one trip. Net = paid minus share: 'gets' means they are owed money, 'owes' means they need to pay. Settle-up happens within each trip."
      : "People with the same name in different trips are combined. Net = paid minus share: 'gets' means they are owed money, 'owes' means they need to pay. Settle-up happens within each trip.", CW);
    ensure(note.length * 3.6);
    doc.text(note, PAGE.m, y); y += note.length * 3.6 + 3;
  }

  // ---------- Largest expenses ----------
  if (!single && report.topExpenses.length) {
    sectionTitle("Largest expenses", `The ${report.topExpenses.length === 1 ? "biggest payment" : `${report.topExpenses.length} biggest individual payments`} across all trips.`);
    table({
      head: [["#", "Date", "Trip", "Description", "Paid by", "Split", "Amount"]],
      body: report.topExpenses.map((e, i) => [i + 1, formatDate(e.date), e.trip, e.description, e.paidBy, e.split, pdfMoney(Math.round(e.amount * 100))]),
      columnStyles: { 0: { cellWidth: 8, textColor: C.muted }, 1: { cellWidth: 24 }, 6: { halign: "right", fontStyle: "bold" } },
    });
  }

  // ---------- Per-trip details ----------
  report.trips.forEach((t, idx) => {
    if (single) {
      if (t.balances.length) {
        sectionTitle("Balances", t.hasFamilies
          ? "Each family's total: what its members paid versus their per-head shares. 'gets' = is owed money, 'owes' = needs to pay."
          : "What each person paid versus their share. 'gets' = is owed money, 'owes' = needs to pay.", t.hasFamilies ? 60 : 30);
        balanceTable(t, true);
        contributionChart(t);
      }
      sectionTitle("Settle up", t.hasFamilies ? "The fewest payments between families so everyone is even." : "The fewest payments needed so everyone is even.");
      settleTable(t);
      if (t.paybacks?.length) {
        sectionTitle("Already paid back", `Payments recorded with Mark as paid${t.hasFamilies ? ", shown between families" : ""}.`);
        table({
          head: [["Date", "From", "To", "Amount"]],
          body: t.paybacks.map((x) => [formatDate(x.date), x.from, x.to, pdfMoney(x.amt)]),
          columnStyles: { 0: { cellWidth: 26 }, 3: { halign: "right", fontStyle: "bold", cellWidth: 32 } },
        });
      }
      if (t.transfers?.length) {
        sectionTitle("Money given", "Loans, advances and cash given between people. These change balances but aren't spending.");
        table({
          head: [["Date", "From", "To", "What for", "Amount"]],
          body: t.transfers.map((x) => [formatDate(x.date), x.from, x.to, x.description, pdfMoney(x.amt)]),
          columnStyles: { 0: { cellWidth: 26 }, 4: { halign: "right", fontStyle: "bold", cellWidth: 32 } },
        });
      }
      if (t.expenses.length) {
        sectionTitle(`All expenses (${t.expenses.length})`, "Every expense on this trip, oldest first.");
        const rows = [...t.expenses].sort((a, b) => a.date.localeCompare(b.date));
        const cat = t.hasCategories;
        table({
          head: [["Date", "Description", ...(cat ? ["Category"] : []), "Paid by", "Split", "Amount"]],
          body: rows.map((e) => [formatDate(e.date), e.description, ...(cat ? [e.category] : []), e.paidBy, e.split, pdfMoney(Math.round(e.amount * 100))]),
          foot: [["Total", "", ...(cat ? [""] : []), "", "", pdfMoney(t.totalC)]],
          footStyles: { fillColor: C.primarySoft, textColor: C.text, fontStyle: "bold" },
          columnStyles: cat
            ? { 0: { cellWidth: 22 }, 2: { cellWidth: 30, textColor: C.text2 }, 5: { halign: "right", fontStyle: "bold" } }
            : { 0: { cellWidth: 24 }, 4: { halign: "right", fontStyle: "bold" } },
        });
      }
      return;
    }
    if (idx === 0) {
      newPage();
      font(16, "bold"); text("Trip details", PAGE.m, y + 4); y += 8;
      font(8.5, "normal", C.muted); text("Balances and settle-up for each trip, sorted by total spend.", PAGE.m, y); y += 6;
    }
    ensure(70);
    y += 3;
    color("setFillColor", C.primarySoft); doc.roundedRect(PAGE.m, y, CW, 16, 2, 2, "F");
    font(11.5, "bold"); text(fit(t.name, CW - 50), PAGE.m + 4, y + 6.5);
    const badge = t.isLocked ? "LOCKED" : "OPEN";
    font(7, "bold", t.isLocked ? C.warn : C.pos); text(badge, PAGE.w - PAGE.m - 4, y + 6.5, { align: "right" });
    font(8, "normal", C.text2);
    text(fit(`${dateRange(t.from, t.to)}${t.days ? ` (${t.days} day${t.days === 1 ? "" : "s"})` : ""}  |  ${t.headcount}  |  ${t.expenseCount} expenses  |  Total ${pdfMoney(t.totalC)}  |  ${pdfMoney(t.perHeadC)} per head`, CW - 8), PAGE.m + 4, y + 12.2);
    y += 21;

    if (t.balances.length) {
      font(9, "bold", C.text2); text(t.hasFamilies ? "Balances by family" : "Balances", PAGE.m, y); y += 2;
      balanceTable(t, false);
    }
    ensure(14);
    font(9, "bold", C.text2); text(t.hasFamilies ? "Settle up (between families)" : "Settle up", PAGE.m, y); y += 2;
    settleTable(t, true);
    if (t.topExpenses.length) {
      ensure(20);
      font(9, "bold", C.text2); text(`Largest expenses (${t.topExpenses.length} of ${t.expenseCount})`, PAGE.m, y); y += 2;
      table({
        head: [["Date", "Description", "Paid by", "Split", "Amount"]],
        body: t.topExpenses.map((e) => [formatDate(e.date), e.description, e.paidBy, e.split, pdfMoney(Math.round(e.amount * 100))]),
        columnStyles: { 0: { cellWidth: 24 }, 4: { halign: "right", fontStyle: "bold" } },
      });
    }
  });

  // ---------- Footer ----------
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    color("setDrawColor", C.border); doc.setLineWidth(0.2); doc.line(PAGE.m, PAGE.h - 12, PAGE.w - PAGE.m, PAGE.h - 12);
    font(7.5, "normal", C.muted);
    text(`SplitTripAR  |  ${single ? fit(only.name, 60) : "Combined expense report"}  |  ${gen}`, PAGE.m, PAGE.h - 7.5);
    text(`Page ${i} of ${pages}`, PAGE.w - PAGE.m, PAGE.h - 7.5, { align: "right" });
  }
  doc.setProperties({ title: single ? `${pdfText(only.name)} - ${title}` : title, subject: "SplitTripAR expense analytics", creator: "SplitTripAR" });
  return doc;
}

function hexRgb(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// Axis label for a paise amount. Up to 2 decimals are kept so small steps (e.g. Rs 0.50)
// stay distinct; trailing zeros are dropped.
export function shortMoney(c) {
  const v = c / 100;
  if (v >= 1e7) return `${+(v / 1e7).toFixed(2)}Cr`;
  if (v >= 1e5) return `${+(v / 1e5).toFixed(2)}L`;
  if (v >= 1e3) return `${+(v / 1e3).toFixed(2)}k`;
  return String(+v.toFixed(2));
}

// Builds and downloads the PDF in the browser.
export async function downloadReportPdf(report, { owner = "" } = {}) {
  const doc = await createReportPdf(report, { owner });
  const name = reportFileName(report.generatedAt, report.kind === "trip" ? report.trips[0]?.name : "");
  doc.save(name);
  return name;
}
