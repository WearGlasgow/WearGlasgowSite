import { setupReview } from "./statement-review.js?v=1";
import { needsReceipt } from "./bank-review.js?v=1";
import { setupReceipts } from "./receipts.js?v=1";
import { setupBills, balance, payable, matchBill } from "./bills.js?v=3";
import { confirmAction } from "./confirmation.js?v=1";
import { taxYear, totals, parseStatement, identify, suggestion, asCSV } from "./book-data.js?v=3";

const $ = id => document.getElementById(id);
const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const money = n => gbp.format(n / 100);
const day = date => new Date(date).toLocaleDateString("en-GB", { dateStyle:"medium", timeZone:"UTC" });
const node = (tag, text) => Object.assign(document.createElement(tag), {textContent: text});
function line(label, detail, amount) {
  const row = node("div", "");
  row.className = "book-line";
  const left = node("span", label);
  if (detail) left.append(node("small", detail));
  row.append(left, node("strong", amount));
  return row;
}
function button(label, fn) {
  return Object.assign(node("button", label), {className: "plain", onclick: fn});
}
function download(name, rows) {
  const blob = new Blob(["\uFEFF", asCSV(rows)], {type:"text/csv;charset=utf-8"});
  saveFile(name+".csv",blob);
}
function saveFile(name,blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function options(select, choices) {
  select.replaceChildren(...choices.map(([value,label]) => new Option(label, value)));
}
const yearLabel = y => y + "/" + String(y+1).slice(-2);
export function setupBooks({ request, run, say, composing, paid }) {
  const api = (action, fields) => request(action, fields, "studioInvoices");
  const year = $("book-year"), month = $("book-month"), filter = $("book-kind"), search = $("book-search");
  const editor = $("book-editor"), form = $("entry-form"), f = form.elements;
  const upload = $("book-upload"), input = $("book-file");
  let book, period, types, editing, report, limit = 25, serial = 0;

  const bills = setupBills({request,run,say,book:()=>book,update:updateBill,pay:b=>edit(null,b),
    money,day,node,line,button,options,saveFile});
  const review=setupReview({book:()=>book,edit,api,run,paid,composing,populate,line,button,day,node,options,money,download});
  function updateBill(bill) {
    book.bills = [bill,...book.bills.filter(b=>b.id!==bill.id)];
    populate(book);
  }
  function closeEntry() {
    editor.close();
    editing = null;
    form.reset();
    f.invoice.replaceChildren();
    f.existing.replaceChildren();
    f.bill.replaceChildren();
    $("entry-hint").textContent = $("entry-bank").textContent = "";
  }
  function clearImport() {
    serial++;
    upload.close();
    input.value = "";
    review.clear();
    $("upload-progress").textContent=$("statement-month").value=$("upload-error").textContent="";
  }
  function reset() {
    bills.reset();
    receipts.reset();
    $("missing-count").textContent="";
    $("export-panel").close();
    $("export-period").textContent = "";
    clearImport();
    closeEntry();
    book = period = report = types = null;
    search.value = $("reserve-rate").value = $("reserve-total").textContent = "";
    limit = 25;
    for (const id of ["book-year","book-month","book-kind","book-lines","book-breakdown",
      "book-profit","book-range","book-income","book-expenses"]) $(id).replaceChildren();
  }
  function populate(data) {
    book = data;
    book.bills ??= [];
    bills.render();
    $("receipt-add").hidden = !book.bankReview;
    types = Object.entries(book.types).map(([key, value]) => [key, value.label]);
    const y = taxYear(book.today);
    const years = new Set([y, y-1, ...book.entries.map(row => taxYear(row.date)),
      ...book.bills.flatMap(b=>[taxYear(b.issued),...b.credits.map(c=>taxYear(c.date))])]);
    const previous = year.value, previousMonth = month.value;
    options(year, [...years].sort((a,b)=>b-a).map(v => [v, yearLabel(v)]));
    if (years.has(Number(previous))) year.value = previous;
    options(filter, [["","All entries"],["invoice","Invoice receipts"], ...types, ["missing","Missing receipts"], ["void","Voided"]]);
    months(previousMonth);
    review.render();
  }
  function months(previous = "") {
    const y = Number(year.value);
    const periodOptions = [["", "Full tax year"]];
    for (let i=0; i<=12; i++) {
      const date = new Date(Date.UTC(y,3+i,1));
      const key = date.toISOString().slice(0,7);
      const label = date.toLocaleDateString("en-GB", {month:"short",year:"numeric",timeZone:"UTC"});
      periodOptions.push([key, label]);
    }
    options(month, periodOptions);
    if (periodOptions.some(([key]) => key === previous)) month.value = previous;
    render();
  }
  function reserve() {
    const input = $("reserve-rate");
    const {profit,disallowed}=totals(period);
    const value = Math.max(0, profit+disallowed);
    $("reserve-total").textContent = input.validity.valid ? money(Math.round(value * Number(input.value) / 100)) : "Check percentage";
  }
  $("reserve-rate").oninput = reserve;
  function render() {
    const y = Number(year.value);
    const start = y+"-04-06", end = (y+1)+"-04-05";
    const first = month.value && month.value+"-01" > start ? month.value+"-01" : start;
    const monthEnd = month.value && new Date(Date.UTC(+month.value.slice(0,4), +month.value.slice(5), 0)).toISOString().slice(0,10);
    const last = monthEnd && monthEnd < end ? monthEnd : end;
    $("book-range").textContent = day(first) + " – " + day(last);
    period = book.entries.filter(r => r.date >= first && r.date <= last).sort((a,b) => b.date.localeCompare(a.date));
    reserve();
    const { income, expenses, profit, categories } = totals(period);
    $("book-profit").textContent = money(profit);
    $("book-income").textContent = money(income);
    $("book-expenses").textContent = money(expenses);
    report = [["Income after refunds",income],
      ...[...categories].sort((a,b)=>b[1]-a[1]),["Total expenses",expenses],["Cash profit",profit]];
    $("book-breakdown").replaceChildren(...report.map(([name,value]) => line(name,"",money(value))));
    limit = 25;
    renderEntries();
  }
  function kindName(entry) {
    return entry.kind === "invoice" ? "Invoice receipt" : book.types[entry.kind].label;
  }
  function filtered() {
    const q = search.value.trim().toLowerCase();
    return period.filter(r => (filter.value === "missing" ? needsReceipt(r,book.bills) : filter.value === "void" ? !!r.voidedAt : !r.voidedAt && (!filter.value || filter.value === r.kind))
      && [r.category,r.description,kindName(r)].some(value => value.toLowerCase().includes(q)));
  }
  function renderEntries() {
    const rows = filtered();
    const count=period.filter(r=>needsReceipt(r,book.bills)).length;
    $("missing-count").hidden=!count && filter.value!=="missing";
    $("missing-count").textContent=filter.value==="missing"?"Show all entries":count+" missing receipt"+(count===1?"":"s");
    const list = $("book-lines");
    list.replaceChildren();
    for (const r of rows.slice(0,limit)) {
      const sign = r.debit === "Cash & bank" ? 1 : -1;
      const row = line(r.description, [day(r.date),kindName(r),r.category,r.bankKey && "Bank import",r.voidedAt && "Voided"]
        .filter(Boolean).join(" · "), money(sign*r.amount));
      row.classList.toggle("positive", sign > 0 && !r.voidedAt);
      if (!r.voidedAt && r.kind !== "invoice") {
        const actions=node("div","");
        actions.className="cash-actions";
        if (r.receipt) actions.append(button("Receipt",()=>getReceipt(r)));
        else if (book.bankReview && needsReceipt(r,book.bills)) actions.append(button("Add receipt",()=>receipts.open(r)));
        actions.append(button("Void",()=>voidEntry(r)));
        row.append(actions);
      }
      list.append(row);
    }
    if (!rows.length) list.append(node("p",period.length ? "No matching entries." : "No entries in this period."));
    $("book-more").hidden = limit >= rows.length;
  }
  $("missing-count").onclick=()=>{
    search.value="";
    filter.value=filter.value==="missing"?"":"missing";
    filter.onchange();
  };
  const receipts = setupReceipts({request,say,book:()=>book,line,day,money,node,options,
    saved(entry) {
      if (!entry) return renderEntries();
      book.entries.push(entry);
      search.value = month.value = "";
      populate(book);
      year.value = taxYear(entry.date);
      months();
    }
  });
  async function receiptData(id) {
    const result=await request("getReceipt",{id},"studioBills");
    return Uint8Array.from(atob(result.data),c=>c.charCodeAt(0));
  }
  function getReceipt(row) {
    run(async()=>saveFile("Receipt-"+row.date+"-"+row.id.slice(0,8)+"."+row.receipt,new Blob([await receiptData(row.id)])));
  }
  year.onchange = () => months();
  month.onchange = render;
  filter.onchange = search.oninput = () => { limit = 25; renderEntries(); };
  $("book-more").onclick = () => { limit += 25; renderEntries(); };
  $("book-refresh").onclick = () => run(async () => populate(await api("books")), "Finance refreshed.");
  $("book-export").onclick = () => download("WG-cashbook-" + (month.value || year.value), [
    ["Date","Description","Type","Category","Debit account","Credit account","Amount GBP","Status","Source","Entry ID"],
    ...filtered().map(r => [r.date,r.description,kindName(r),r.category,r.debit,r.credit,r.amount,r.voidedAt?"Voided":"Active",
      r.bankKey ? "Bank import" : r.kind === "invoice" ? "Invoice" : "Manual", r.id])
  ]);
  $("book-report").onclick = () => download("WG-profit-" + (month.value || year.value),
    [[$("book-range").textContent,"GBP"], ...report]);

  $("export-format").onchange=()=>{ $("export-copy").hidden=$("export-format").value!=="zip"; };
  $("book-full").onclick = () => {
    const y = Number(year.value);
    const end = (y+1)+"-04-05";
    $("export-period").textContent = "6 April " + y + " – " + day(book.today < end ? book.today : end)
      + (book.today < end ? " · Year to date" : " · Full tax year");
    $("export-format").onchange();
    $("export-panel").showModal();
  };
  $("export-close").onclick = () => $("export-panel").close();
  $("export-go").onclick = () => {
    const y = Number(year.value), format = $("export-format").value;
    const filename = "Wear-Glasgow-" + y + "-" + (y+1);
    $("export-panel").close();
    run(async () => {
      const {buildReports} = await import("./book-reports.js?v=4");
      const {archive,workbook} = await import("./book-files.js?v=2");
      const snapshot = await api("books");
      const invoices = [];
      let before;
      do {
        const page = await api("list", {before});
        invoices.push(...page.rows);
        before = page.more ? page.rows.at(-1).sequence : null;
      } while (before);
      const originals = [];
      const tables = buildReports(snapshot,invoices,y,originals);
      if (format === "mtd") {
        if (tables["MTD cumulative"].length === 1) throw Error("The first quarterly period has not ended yet.");
        download(filename+"-MTD",tables["MTD cumulative"]);
      } else {
        const documents = {};
        if (format==="zip" && $("export-originals").checked) {
          for (const [i,doc] of originals.entries()) {
            say("Downloading supplier document "+(i+1)+" of "+originals.length+"…");
            documents[doc.path]=doc.entryId?await receiptData(doc.entryId):await bills.original(doc.id,doc.creditId);
          }
        }
        const data = format === "zip" ? archive(tables,documents) : workbook(tables);
        const type = format === "zip" ? "application/zip" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        saveFile(filename+"."+format,new Blob([data],{type}));
      }
    }, "Export prepared. No figures were sent to HMRC.");
  };

  async function voidEntry(row) {
    if (!await confirmAction({title:"Void this entry?", danger:true, action:"Void entry",
      summary:{label:row.description,detail:day(row.date),value:money(row.amount)},
      message:"Keep the original in Voided and remove it from totals. Add a new entry to replace it."})) return;
    await run(async () => {
      const {entry,bill} = await api("voidBook",{id:row.id});
      Object.assign(row,entry);
      if (bill) return updateBill(bill);
      render();
      review.render();
    },"Entry voided.");
  }
  function invoiceChoices(bank) {
    return book.open.filter(inv => bank.signed > 0 && inv.balance >= bank.signed);
  }
  function isDuplicate(bank) {
    return book.entries.some(r => !r.voidedAt && r.date === bank.date &&
      (r.debit === "Cash & bank" ? r.amount : -r.amount) === bank.signed);
  }
  function edit(bank,preferred,insight) {
    const choicesDue = payable(book.bills,bank);
    const selected = preferred || (bank && matchBill(book.bills,bank));
    closeEntry();
    const available = bank ? invoiceChoices(bank) : [];
    const suggested = bank && suggestion(bank,available);
    editing = { bank, insight, id: bank?.key || crypto.randomUUID() };
    $("entry-heading").textContent = bank ? "Review transaction" : preferred ? "Record payment" : "New entry";
    $("entry-bank").hidden = !bank;
    $("entry-bank").textContent = bank?.description || "";
    f.date.max = book.today;
    f.date.value = bank?.date || book.today;
    f.amount.value = bank ? (Math.abs(bank.signed)/100).toFixed(2) : "";
    f.date.readOnly = f.amount.readOnly = !!bank;
    const choices = bank ? types.filter(([k])=>book.types[k].sign === Math.sign(bank.signed)) : [...types];
    const manual=book.bankReview && insight?.manual || [];
    if (manual.length) choices.unshift(["existing","Link existing payment"]);
    options(f.existing,[["","Choose payment"],...manual.map(e=>[e.id,e.description+" · "+e.category])]);
    if (manual.length===1) f.existing.value=manual[0].id;
    if (available.length) choices.unshift(["invoice","Invoice payment"]);
    if (choicesDue.length) choices.unshift(["bill","Supplier bill payment"]);
    options(f.bill,[["","Choose bill"],...choicesDue.map(b=>[b.id,b.supplier+" · "+b.reference+" · "+money(balance(b))])]);
    options(f.kind, [["","Choose type"], ...choices]);
    if (!bank) f.kind.value = "expense";
    if (selected) {
      f.kind.value="bill";
      f.bill.value=selected.id;
      if (!bank) f.amount.value=(balance(selected)/100).toFixed(2);
    }
    if (suggested) f.kind.value = "invoice";
    if (insight?.category) f.kind.value="expense";
    if (manual.length) f.kind.value="existing";
    options(f.invoice, [["","Choose invoice"],...available.map(inv =>
      [inv.id, inv.number+" · "+inv.client+" · "+money(inv.balance)])]);
    if (suggested) f.invoice.value = suggested.id;
    f.description.value = (bank?.description || "").slice(0,160);
    showType();
    editor.showModal();
  }
  function showType() {
    const kind = f.kind.value, type = book.types[kind];
    $("entry-bill").hidden=f.bill.disabled=kind!=="bill";
    const b=kind==="bill" && book.bills.find(b=>b.id===f.bill.value);
    f.amount.max=b?(balance(b)/100).toFixed(2):"99999999.99";
    f.date.min=b?b.issued:"1900-01-01";
    $("entry-existing").hidden=f.existing.disabled=kind!=="existing";
    $("entry-invoice").hidden = f.invoice.disabled = kind !== "invoice";
    $("entry-category").hidden = f.category.disabled = !type;
    $("entry-desc").hidden = f.description.disabled = !type;
    const categories = type?.categories || [];
    options(f.category, [...(categories.length > 1 ? [["","Choose category"]] : []),...categories.map(c=>[c,c])]);
    const bank = editing.bank;
    const learned=kind==="expense" && editing.insight?.category;
    if (learned && categories.includes(learned)) f.category.value=learned;
    const duplicate = bank && (bank.repeated || isDuplicate(bank));
    $("entry-hint").classList.toggle("warning", !!duplicate);
    $("entry-hint").textContent = kind==="existing" ? "Link this statement row without posting the payment twice." :
      duplicate ? "Possible duplicate. Skip this row if already recorded." :
      learned ? "Suggested from previous payments. Check the category before saving." :
      kind==="disallowed" ? "Reduces cash profit and stays out of tax deductions." :
      kind === "bill" ? "Record a payment you’ve already made. This adds the expense once." :
      kind === "invoice" ? "This updates the invoice balance and records the payment once." :
      kind === "income" ? "For sales outside invoicing. Use Invoices to record an invoice payment." :
      "Only record business activity. Remove private information from the description.";
  }
  f.kind.onchange = f.bill.onchange = showType;
  $("book-add").onclick = () => edit(null);
  $("entry-close").onclick = closeEntry;
  editor.oncancel = event => { event.preventDefault(); closeEntry(); };
  form.onsubmit = async event => {
    event.preventDefault();
    const draft = editing;
    const { bank, id } = draft;
    const kind = f.kind.value, amount = Math.round(f.amount.valueAsNumber*100), date = f.date.value;
    if (kind==="existing") {
      const existing=draft.insight.manual.find(e=>e.id===f.existing.value);
      if (!existing || !await confirmAction({title:"Link this payment?",action:"Link payment",
        summary:{label:existing.description,detail:day(date),value:money(amount)},
        message:"The existing cashbook entry will be matched to this statement row. Its amount will stay unchanged."}) || editing!==draft) return;
      closeEntry();
      return run(async()=>{
        if (existing.kind==="invoice" && composing(existing.id.split("/")[0])) throw Error("Close the invoice email first.");
        const result=await api("linkBank",{bankKey:id,entryId:existing.id,date,signed:bank.signed});
        if (result.invoice) paid(result.invoice);
        populate(await api("books"));
      },"Payment linked.");
    }
    const entry = { id, kind, amount, date };
    if (bank) entry.bankKey = bank.key;
    const invoice = kind === "invoice" && book.open.find(inv=>inv.id === f.invoice.value);
    const bill=kind==="bill" && book.bills.find(b=>b.id===f.bill.value);
    if (bill) {
      entry.kind="expense";
      entry.billId=bill.id;
      entry.version=bill.version;
    } else if (invoice) {
      entry.invoiceId = invoice.id;
      entry.version = invoice.version;
    } else {
      entry.category = f.category.value;
      entry.description = f.description.value.trim();
    }
    const ok = await confirmAction({
      title: bill ? "Record payment?" : invoice ? "Match payment?" : "Record entry?",
      action: bill ? "Record payment" : invoice ? "Match payment" : "Record entry",
      summary: { label: bill ? bill.supplier+" · "+bill.reference : invoice ? invoice.number + " · " + invoice.client : entry.description,
        detail: day(date) + " · " + (bill ? bill.category : invoice ? "Bank transfer" : book.types[kind].label+" · "+entry.category), value: money(amount) },
      message: (bank && (bank.repeated || isDuplicate(bank)) ? "Check this is a separate transaction. " : "") +
        (bill ? money(balance(bill)-amount)+" will remain due. No money will be sent." : invoice ? money(invoice.balance - amount)+" will remain due." : "Both studio admins will see this business entry.")
    });
    if (!ok || editing !== draft) return;
    closeEntry();
    await run(async () => {
      if (invoice && composing(invoice.id)) throw Error("Close the invoice email before matching this payment.");
      const result = await api("addBook",entry);
      if (invoice) {
        paid(result.invoice);
        book = await api("books").catch(() => { throw Error("Payment recorded. Refresh Finance for updated balances."); });
      } else book.entries.push(result.entry);
      if (bank) {
        if (!book.imported.includes(bank.key)) book.imported.push(bank.key);
      }
      if (result.bill) updateBill(result.bill);
      else populate(book);
      if (taxYear(date) !== Number(year.value) || (month.value && month.value !== date.slice(0,7))) {
        year.value = taxYear(date);
        months();
      }
    },bill ? "Payment recorded for "+bill.reference+"." : invoice ? "Payment matched to "+invoice.number+"." : "Business entry recorded.");
  };

  $("book-clear").onclick = clearImport;
  $("bank-incoming").onchange = () => {
    serial++;
    input.value = "";
    $("upload-error").textContent = $("upload-progress").textContent = "";
    $("bank-scope").textContent = $("bank-incoming").checked
      ? "Only payments in will appear. Full reconciliation needs both directions."
      : "Review money in and out. You choose what to record.";
  };
  $("bank-import").onclick = () => {
    say("");
    $("bank-incoming").checked = false;
    $("bank-incoming").onchange();
    $("upload-error").textContent = "";
    input.value = "";
    $("statement-end").hidden=true;
    $("statement-month").value="";
    upload.showModal();
  };
  function stopReading() {
    serial++;
    input.value=$("statement-month").value=$("upload-progress").textContent="";
    upload.close();
  }
  $("upload-close").onclick = stopReading;
  upload.oncancel = stopReading;
  $("upload-example").onclick = () => download("WG-example",[["Date","Description","Amount"],
    ["05/04/2025","Sample fabric",-1250],["06/04/2025","WG-0001",15000]]);
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    const ticket = ++serial;
    const incomingOnly = $("bank-incoming").checked;
    try {
      $("upload-error").textContent="";
      const pdf=/\.pdf$/i.test(file.name) || file.type==="application/pdf";
      if (file.size > (pdf?10000000:2000000)) throw Error("Choose a PDF up to 10 MB or a CSV up to 2 MB.");
      $("upload-progress").textContent="Reading on this device…";
      const bytes = await file.arrayBuffer();
      if (ticket!==serial) return;
      const summary={incomingOnly};
      let rows;
      if (pdf) {
        const end=$("statement-month").value;
        if (!$("statement-end").hidden && !/^\d{4}-(0[1-9]|1[012])$/.test(end)) throw Error("Choose the statement end month first.");
        const {readPDF}=await import("./statement-pdf.js?v=2");
        if (ticket!==serial) return;
        rows=await readPDF(bytes,end,(page,count)=>{
          if (ticket!==serial) return false;
          $("upload-progress").textContent="Reading page "+page+" of "+count+" on this device…";
          return true;
        },summary);
        if (incomingOnly) rows=rows.filter(r=>r.signed>0);
      } else {
        let text;
        try { text = new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
        catch { text = new TextDecoder("windows-1252").decode(bytes); }
        rows=parseStatement(text, incomingOnly, summary);
      }
      const incoming = await identify(rows);
      if (ticket !== serial) return;
      if (!incoming.length) throw Error("No incoming payments found. Untick Incoming payments only to review expenses.");
      if (incoming.some(row => row.date > book.today)) throw Error("Remove future transactions before importing.");
      clearImport();
      review.start(incoming,summary);
    } catch (error) {
      if (ticket === serial) {
        $("upload-progress").textContent="";
        if (error.message.includes("statement end month")) $("statement-end").hidden=false;
        $("upload-error").textContent = error.message;
        input.value = "";
      }
    }
  };
  return { reset, populate };
}
