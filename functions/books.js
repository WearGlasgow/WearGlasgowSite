"use strict";

const { requireValue } = require("./studio");
const { validDate, londonDay } = require("./availability");
const { applyPayment } = require("./studio-overview");

const { costs, bills, applyBillPayment } = require("./bills");
// Each entry posts one side to the studio's pooled cash account and the other
// to the named nominal account. Amounts are always positive integer pence.
const types = {
  income: { label: "Other income", sign: 1, categories: ["Sales", "Other income"] },
  expense: { label: "Expense", sign: -1, categories: costs },
  refund: { label: "Customer refund", sign: -1, categories: ["Sales returns"] },
  rebate: { label: "Supplier refund", sign: 1, categories: costs },
  disallowed: { label: "Non-deductible cost", sign: -1, categories: ["Non-deductible costs"] },
  drawings: { label: "Owner’s drawings", sign: -1, categories: ["Drawings"] },
  capital: { label: "Owner’s contribution", sign: 1, categories: ["Capital introduced"] },
  transferIn: { label: "Transfer in", sign: 1, categories: ["Transfer clearing"] },
  transferOut: { label: "Transfer out", sign: -1, categories: ["Transfer clearing"] }
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const fingerprint = /^[a-f0-9]{64}$/;
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);
const collection = db => db.collection("websiteStudioPrivate").doc("cashbook").collection("entries");

function posting(row) {
  const { id, date, kind, category, amount, description, voidedAt, bankKey } = row;
  const incoming = kind === "invoice" || types[kind].sign === 1;
  return { id, receipt:row.receipt?.ext, billId:row.billId, date, kind, category, amount, description, voidedAt, bankKey,
    debit: incoming ? "Cash & bank" : category, credit: incoming ? category : "Cash & bank" };
}

async function readBooks(db) {
  const [ledger, sent, purchases] = await Promise.all([
    collection(db).get(),
    db.collection("websiteInvoices").where("status", "==", "sent")
      .select("number", "client", "version", "total", "paid", "payments", "issued").get(),
    bills(db).get()
  ]);
  const entries = [], open = [], imported = [];
  for (const doc of ledger.docs) {
    const row = doc.data();
    if (row.bankKey && row.id===row.bankKey) imported.push(row.bankKey);
    if (row.kind==="link") continue;
    // Matched receipts are represented by the invoice payment, never by a second sale.
    if (row.kind !== "invoice") entries.push(posting(row));
  }
  for (const doc of sent.docs) {
    const { number, client, version, total, paid = 0, payments = [], issued } = doc.data();
    if (total > paid) open.push({ id: doc.id, number, client, version, issued, balance: total - paid });
    for (const p of payments) {
      entries.push(posting({ id: doc.id + "/" + p.id, kind: "invoice", category: "Sales",
        description: number + " · " + client, date: p.date, amount: p.amount, bankKey: p.bankKey,
        voidedAt: p.voidedAt }));
    }
  }
  return { bankReview:true, bills:purchases.docs.map(d=>d.data()), types, entries, open, imported, today: londonDay.format(new Date()) };
}

async function writeBook(db, body, uid) {
  const { id } = body;
  const now = Date.now();
  requireValue(matches(uuid, id) || matches(fingerprint, id));
  const ref = collection(db).doc(id);
  if (body.action === "voidBook") {
    return db.runTransaction(async tx => {
      const row = (await tx.get(ref)).data();
      requireValue(row && !row.voidedAt && row.kind !== "invoice",
        "Refresh Finance. Only active, non-invoice entries can be voided here.", 409);
      const corrected = { ...row, voidedAt: now, voidedBy: uid };
      const bill = row.billId ? await applyBillPayment(db,tx,row,body,true) : null;
      tx.set(ref, corrected);
      return { entry: posting(corrected), bill };
    });
  }
  requireValue(body.action === "addBook");
  return db.runTransaction(tx=>stageEntry(db,tx,body,uid,now));
}

async function stageEntry(db,tx,body,uid,now,receipt) {
  const { id, date, amount, kind, bankKey, category } = body;
  requireValue(bankKey === undefined ? matches(uuid, id) : matches(fingerprint, bankKey) && id === bankKey);
  const ref = collection(db).doc(id);
  requireValue(validDate(date) && date >= "1900-01-01" && date <= londonDay.format(now), "Check the payment date.");
  requireValue(Number.isSafeInteger(amount) && amount > 0 && amount < 10000000000, "Check the amount.");
  const record = { id, kind, amount, date, createdAt: now, createdBy: uid };
  if (receipt) record.receipt = receipt;
  if (bankKey) record.bankKey = bankKey;
  if (body.billId !== undefined) {
    requireValue(kind === "expense" && typeof body.billId === "string" && body.billId.length === 64);
  } else if (kind === "invoice") {
    requireValue(bankKey && matches(uuid, body.invoiceId));
  } else {
    requireValue(Object.hasOwn(types, kind) && types[kind].categories.includes(category), "Choose a category.");
    requireValue(typeof body.description === "string" && body.description.trim() &&
      body.description.length <= 160 && !/[\x00-\x1f\x7f]/.test(body.description), "Enter a short business description.");
    record.description = body.description.trim();
    record.category = category;
  }
  requireValue(!(await tx.get(ref)).exists, "Already recorded. Refresh Finance before continuing.", 409);
  if (kind === "invoice") {
    const invoiceRef = db.collection("websiteInvoices").doc(body.invoiceId);
    const invoice = (await tx.get(invoiceRef)).data();
    requireValue(invoice && invoice.version === body.version, "Invoice changed. Refresh Finance.", 409);
    const updated = applyPayment(invoice, { action: "recordPayment", amount, date, method: "Bank transfer" }, uid, now);
    const payment = updated.payments.at(-1);
    payment.bankKey = bankKey;
    tx.set(invoiceRef, updated);
    tx.set(ref, { ...record, invoiceId: invoice.id, paymentId: payment.id });
    return { invoice: updated };
  }
  const bill = body.billId ? await applyBillPayment(db,tx,record,body) : null;
  tx.set(ref, record);
  return { entry: posting(record), bill };
}
// Defer writes until the last read (a Firestore transaction requirement).
// A batch may settle each document once. A stale match rejects the whole batch.
async function approveBank(db,{entries},uid) {
  requireValue(Array.isArray(entries) && entries.length>0 && entries.length<=25);
  const keys=new Set(), targets=new Set(), now=Date.now();
  for (const row of entries) {
    requireValue(row && matches(fingerprint,row.id) && row.id===row.bankKey && !keys.has(row.id));
    keys.add(row.id);
    const target=row.kind==="invoice"?row.invoiceId:row.billId;
    requireValue(row.kind==="invoice" || row.kind==="expense" && !!target);
    requireValue(typeof target==="string" && !targets.has(target),"Review multiple payments to one document individually.");
    targets.add(target);
  }
  return db.runTransaction(async tx=>{
    const writes=[];
    const stage={get:ref=>tx.get(ref),set:(ref,data)=>writes.push([ref,data])};
    const invoices=[];
    for (const row of entries) {
      const result=await stageEntry(db,stage,row,uid,now);
      if (result.invoice) invoices.push(result.invoice);
    }
    for (const [ref,data] of writes) tx.set(ref,data);
    return {invoices,count:entries.length};
  });
}

// Associate a bank row with an existing manual posting without adding cash.
async function linkBank(db,{bankKey,entryId,date,signed},uid) {
  requireValue(matches(fingerprint,bankKey) && typeof entryId==="string" && Number.isSafeInteger(signed) && signed);
  const [id,part,...rest]=entryId.split("/");
  requireValue(matches(uuid,id) && !rest.length && (part===undefined || /^[1-9]\d{0,9}$/.test(part)));
  const marker=collection(db).doc(bankKey);
  const ref=part?db.collection("websiteInvoices").doc(id):collection(db).doc(id);
  const now=Date.now(), conflict="Payment changed or already linked. Refresh Finance.";
  return db.runTransaction(async tx=>{
    requireValue(!(await tx.get(marker)).exists,conflict,409);
    const row=(await tx.get(ref)).data();
    const payment=part?row?.payments?.find(p=>p.id===Number(part)):row;
    requireValue(payment && !payment.voidedAt && !payment.bankKey && date===payment.date &&
      (part?row.status==="sent":!!types[row.kind]) &&
      payment.amount*(part?1:types[row.kind].sign)===signed,conflict,409);
    if (part) {
      const payments=row.payments.map(p=>p===payment?{...p,bankKey}:p);
      const invoice={...row,payments,version:row.version+1,updatedAt:now,updatedBy:uid};
      tx.set(ref,invoice);
      tx.set(marker,{kind:"link",id:bankKey,bankKey,entryId,createdAt:now,createdBy:uid});
      return {invoice};
    }
    tx.set(ref,{...row,bankKey});
    tx.set(marker,{kind:"link",id:bankKey,bankKey,entryId,createdAt:now,createdBy:uid});
    return {linked:true};
  });
}
module.exports = { readBooks, writeBook, approveBank, linkBank, stageEntry };
