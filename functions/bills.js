"use strict";
const { createHash, randomUUID } = require("node:crypto");
const { requireValue } = require("./studio");
const { validDate, londonDay } = require("./availability");
const costs = ["Fabric & materials", "Tools & equipment", "Repairs", "Studio rent", "Utilities",
  "Postage", "Travel", "Insurance", "Marketing", "Professional fees", "Subcontractors",
  "Software", "Bank charges", "Other costs"];
const bills = db => db.collection("websiteStudioPrivate").doc("cashbook").collection("bills");
const hash = input => createHash("sha256").update(input).digest("hex");
const key = value => value.normalize("NFKC").toLowerCase().replace(/\s+/g," ");
const remaining = bill => bill.total - bill.paid - bill.credited;
const validAmount = n => Number.isSafeInteger(n) && n > 0 && n < 10000000000;
function field(value, size, optional=false) {
  const text = typeof value === "string" ? value.trim() : "";
  requireValue((optional || text) && text.length <= size && !/[\x00-\x1f\x7f]/.test(text), "Check the supplier details and reference.");
  return text;
}
function ref(db,id) {
  requireValue(typeof id==="string" && /^[a-f0-9]{64}$/.test(id));
  return bills(db).doc(id);
}
function check(current, version) {
  requireValue(current && !current.cancelledAt && current.version === version,
    "This bill changed. Refresh Finance and try again.",409);
}
function document(data) {
  requireValue(typeof data === "string" && data.length <= 8388608, "Choose a file up to 6 MB.");
  const bytes=Buffer.from(data,"base64");
  const ext = bytes.subarray(0,5).toString()==="%PDF-" ? "pdf" :
    bytes.subarray(0,8).toString("hex")==="89504e470d0a1a0a" ? "png" :
    bytes.subarray(0,3).toString("hex")==="ffd8ff" ? "jpg" : null;
  requireValue(ext && bytes.length>16,"Use a PDF, PNG or JPEG up to 6 MB.");
  return { bytes, ext };
}
function storage() {
  return require("firebase-admin/storage").getStorage().bucket("wearglasgow-private-bills-698396098493");
}
async function store(data, bucket) {
  if (!data) return null;
  const {bytes,ext}=document(data);
  const name = "originals/"+randomUUID()+"."+ext;
  await bucket.file(name).save(bytes,{resumable:false,preconditionOpts:{ifGenerationMatch:0},
    metadata:{contentType:"application/octet-stream",contentDisposition:"attachment",cacheControl:"private, no-store"}});
  return {name,ext,size:bytes.length};
}
async function billAction(db,body,uid,bucket=storage()) {
  const {action, id, version, date, amount} = body;
  if (action==="recordReceipt") {
    // Only a reviewed, manual cost. Never accept a storage path or bank link from the client.
    const {stageEntry}=require("./books");
    const {kind,category,description}=body;
    requireValue(["expense","disallowed"].includes(kind) && !!body.file);
    const entry={id,kind,category,description,date,amount};
    const createdAt=Date.now();
    const receipt={...await store(body.file,bucket),createdBy:uid,createdAt};
    try {
      return await db.runTransaction(tx=>stageEntry(db,tx,entry,uid,createdAt,receipt));
    } catch (error) {
      // Never delete a file after an ambiguous commit (such as a timeout).
      if ([400,409].includes(error.status)) await bucket.file(receipt.name).delete().catch(()=>{});
      throw error;
    }
  }
  if (action==="addReceipt" || action==="getReceipt") {
    requireValue(typeof id==="string" && /^(?:[a-f0-9]{64}|[a-f0-9-]{36})$/.test(id));
    const target=db.collection("websiteStudioPrivate").doc("cashbook").collection("entries").doc(id);
    const entry=(await target.get()).data();
    requireValue(entry && ["expense","disallowed"].includes(entry.kind),"Expense unavailable.",404);
    if (action==="getReceipt") {
      requireValue(entry.receipt,"Receipt unavailable.",404);
      const [bytes]=await bucket.file(entry.receipt.name).download();
      return {data:bytes.toString("base64"),ext:entry.receipt.ext};
    }
    const checkExpense=row=>requireValue(row && !row.voidedAt && !row.receipt,
      "This expense changed. Refresh Finance.",409);
    checkExpense(entry);
    requireValue(!!body.file);
    const receipt=await store(body.file,bucket);
    try {
      return await db.runTransaction(async tx=>{
        const row=(await tx.get(target)).data();
        checkExpense(row);
        tx.set(target,{...row,receipt:{...receipt,createdBy:uid,createdAt:Date.now()}});
        return {ext:receipt.ext};
      });
    } catch(error) {
      if (error.status===409) await bucket.file(receipt.name).delete().catch(()=>{});
      throw error;
    }
  }
  if (action==="scan") {
    const input = document(body.file);
    try { return await require("./bill-text").extract(input); }
    catch { return {unreadable:true}; }
  }
  if (action==="original") {
    const bill = (await ref(db,id).get()).data();
    const attachment = body.creditId ? bill?.credits.find(c=>c.id===body.creditId)?.file : bill?.file;
    requireValue(attachment,"Document unavailable.",404);
    const [bytes] = await bucket.file(attachment.name).download();
    return {data:bytes.toString("base64"),ext:attachment.ext};
  }
  const now = Date.now(), today = londonDay.format(now);
  let bill, credit;
  if (action==="create") {
    const supplier=field(body.supplier,100), reference=field(body.reference,60);
    const contact=field(body.contact,160,true);
    const {issued,due,total,category}=body;
    requireValue(validDate(issued) && issued>="1900-01-01" && issued<=today && validDate(due) && due>=issued,
      "Check issue and due dates.");
    requireValue(validAmount(total) && costs.includes(category),"Check the total and expense category.");
    bill={id:hash(JSON.stringify([key(supplier),key(reference)])),supplier,reference,contact,issued,due,total,category,
      paid:0,credited:0,credits:[],version:1,createdBy:uid,createdAt:now};
  } else if (action==="credit") {
    requireValue(validDate(date) && date<=today && validAmount(amount),"Check credit date and amount.");
    credit={id:randomUUID(),reference:field(body.reference,60),date,amount,createdBy:uid,createdAt:now};
  } else requireValue(action==="cancel" || action==="voidCredit");
  const target = ref(db,bill?.id || id);
  // Validate before uploading, then check again inside the transaction.
  function change(row,file) {
    if (bill) {
      requireValue(!row || row.cancelledAt, "This supplier reference is already recorded.",409);
      const next = {...bill,file};
      if (row) {
        next.version = row.version+1;
        next.previous = [...(row.previous || []), {...row,previous:[]}];
      }
      return next;
    }
    check(row,version);
    const next = {...row,version:row.version+1};
    if (credit) {
      requireValue(date>=row.issued && amount<=remaining(row),"Credit exceeds the balance or predates the bill.");
      requireValue(!row.credits.some(c=>!c.voidedAt && key(c.reference)===key(credit.reference)),"Credit already recorded.",409);
      next.credited += amount;
      next.credits = [...row.credits,{...credit,file}];
    } else if (action==="voidCredit") {
      const original=row.credits.find(c=>!c.voidedAt && c.id===body.creditId);
      requireValue(original,"Credit not found.",409);
      next.credits=row.credits.map(c=>c===original?{...c,voidedAt:now,voidedBy:uid}:c);
      next.credited-=original.amount;
    } else {
      requireValue(!row.paid && !row.credited,"Void the payments and credits first.",409);
      next.cancelledAt=now;
      next.cancelledBy=uid;
    }
    return next;
  }
  change((await target.get()).data(),null);
  const file=(bill||credit) ? await store(body.file,bucket) : null;
  try {
    return await db.runTransaction(async tx=>{
      const next=change((await tx.get(target)).data(),file);
      tx.set(target,next);
      return next;
    });
  } catch (error) {
    // A timed-out commit may have succeeded. Only clean up a known rejected write.
    if (file && error.status===409) await bucket.file(file.name).delete().catch(()=>{});
    throw error;
  }
}

async function applyBillPayment(db,tx,record,body,undo=false) {
  const target=ref(db,undo ? record.billId : body.billId);
  const bill=(await tx.get(target)).data();
  check(bill,undo ? bill?.version : body.version);
  if (!undo) {
    requireValue(record.kind==="expense" && record.amount<=remaining(bill) && record.date>=bill.issued,
      "Check the payment against the bill date and outstanding balance.");
    record.billId=bill.id;
    record.description=bill.supplier+" · "+bill.reference;
    record.category=bill.category;
  }
  const paid=bill.paid+(undo?-record.amount:record.amount);
  requireValue(paid>=0);
  const updated={...bill,paid,version:bill.version+1};
  tx.set(target,updated);
  return updated;
}
module.exports={costs,bills,billAction,applyBillPayment};
