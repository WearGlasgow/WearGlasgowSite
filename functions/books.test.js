"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { invoiceAction } = require("./invoices");

function setup() {
  const records = new Map();
  const collection = path => ({
    doc: id => {
      const key = path + "/" + id;
      return { collection: name => collection(key + "/" + name), get: () =>
        ({ exists: records.has(key), data: () => records.get(key) }), set: row => records.set(key, row) };
    },
    get: () => ({ docs: [...records.entries()].filter(([key]) => key.startsWith(path + "/"))
      .map(([key, row]) => ({ id: key.split("/").at(-1), data: () => row })) }),
    where: () => ({ select: () => collection(path) })
  });
  const db = { collection, runTransaction: fn => fn({get: ref => ref.get(), set: (ref, row) => ref.set(row)}) };
  const invoiceId = randomUUID();
  const ref = collection("websiteInvoices").doc(invoiceId);
  ref.set({ id: invoiceId, number: "WG-0010", version: 2, status: "sent", total: 6500,
    client: "Taylor", issued: "2025-03-30", email: "private@example.com" });
  return { db, call: data => invoiceAction(db, data, "alice"), invoiceId, ref, records };
}
const purchase = { action: "addBook", date: "2025-04-05", kind: "expense",
  category: "Fabric & materials", amount: 500, description: "Wool" };

test("cash entries balance, retain audit details, reject duplicate and void once", async () => {
  const { call, records } = setup();
  const id = randomUUID();
  const { entry } = await call({ ...purchase, id, statement: "unrelated data" });
  assert.equal(entry.credit, "Cash & bank");
  assert.equal(entry.debit, purchase.category);
  assert.ok(!JSON.stringify([...records.values()]).includes("unrelated data"));
  await assert.rejects(call({ ...purchase, id }), { status: 409 });
  const voidEntry = { action: "voidBook", id };
  await call(voidEntry);
  await assert.rejects(call(voidEntry), { status: 409 });
  const result = await call({action:"books"});
  assert.ok(result.entries[0].voidedAt);
  assert.equal([...records.values()].at(-1).voidedBy,"alice");
  assert.ok(!JSON.stringify(result).includes("private@example.com"));
});

test("validation rejects invalid amounts, labels, dates, document paths and payment types", async () => {
  const {call} = setup();
  for (const changes of [{ amount: 0 }, { amount: -1 }, { amount: 1.1 }, { date: "2025-02-29" },
    { date: "2999-01-01" }, { category: "Sales" }, { kind: "__proto__" }, { id: "bad/path" },
    { description: " " }, { kind: "invoice" }, { bankKey: "a".repeat(64) }]) {
    await assert.rejects(call({ ...purchase, id: randomUUID(), ...changes }), { status: 400 });
  }
});

test("bank match counts once across reports, respects stale edits and survives a payment void", async () => {
  const { call, invoiceId, ref } = setup();
  const key = "a".repeat(64);
  const match = { ...purchase, id:key, bankKey:key, invoiceId, version:2, kind:"invoice" };
  await assert.rejects(call({...match,version:1}), { status:409 });
  await assert.rejects(call({...match,amount:6501}), { status:400 });
  assert.equal(ref.get().data().paid, undefined);
  const {invoice} = await call(match);
  assert.equal(invoice.paid, 500);
  const report = await call({action:"books"});
  assert.deepEqual(report.imported,[key]);
  assert.equal(report.entries.length,1);
  assert.equal(report.open[0].balance,6000);
  assert.equal(report.entries[0].credit,"Sales");
  await assert.rejects(call({...match, version:3}), {status:409});
  await assert.rejects(call({action:"voidBook", id:key}), {status:409});
  await call({action:"voidPayment",id:invoiceId,version:3,paymentId:3});
  const corrected = await call({action:"books"});
  assert.ok(corrected.entries[0].voidedAt);
  assert.equal(corrected.open[0].balance,6500);
  await assert.rejects(call({...match,version:4}), {status:409});
});

const {billAction}=require("./bills");
const baseBill={action:"create",supplier:"Calico Studio",reference:"CS-100",issued:"2025-03-01",
  due:"2025-04-01",category:"Fabric & materials",total:12000};
test("supplier payments record gross expenses once, apply credits and reopen on void", async()=>{
  const {db,call}=setup();
  const submit=data=>billAction(db,data,"alice",{});
  const bill=await submit(baseBill);
  assert.equal((await call({action:"books"})).entries.length,0);
  await assert.rejects(submit({...baseBill,reference:"cs-100",supplier:"  CALICO    studio "}),{status:409});
  const bankKey="f".repeat(64);
  const match={action:"addBook",billId:bill.id,id:bankKey,bankKey,kind:"expense",version:1,
    date:"2025-03-29",amount:3500,description:"private narrative",category:"Other costs"};
  for (const patch of [{date:"2025-01-01"},{kind:"income"},{amount:13000}]) {
    await assert.rejects(call({...match,...patch}),{status:400});
  }
  const part=await call(match);
  assert.equal(part.entry.category,baseBill.category);
  assert.equal(part.entry.description,"Calico Studio · CS-100");
  assert.equal(part.bill.paid,3500);
  await assert.rejects(call({...match,version:2}),{status:409});
  const credit={action:"credit",id:bill.id,date:"2025-03-31",reference:"CN-1",version:2,amount:1500};
  const adjusted=await submit(credit);
  assert.equal(adjusted.credited,1500);
  await assert.rejects(submit({...credit,version:3}),{status:409});
  const finish={...match,version:3,bankKey:undefined,id:randomUUID(),amount:7000};
  await assert.rejects(call({...finish,version:1}),{status:409});
  await assert.rejects(call({...finish,amount:7001}),{status:400});
  const paid=await call(finish);
  assert.equal(paid.bill.paid+paid.bill.credited,bill.total);
  const books=await call({action:"books"});
  assert.equal(books.entries.reduce((n,e)=>n+e.amount,0),10500);
  assert.deepEqual(books.imported,[bankKey]);
  await assert.rejects(submit({action:"cancel",id:bill.id,version:4}),{status:409});
  const restored=await call({action:"voidBook",id:finish.id});
  assert.equal(restored.bill.paid,3500);
  const noCredit=await submit({action:"voidCredit",id:bill.id,creditId:adjusted.credits[0].id,version:5});
  assert.equal(noCredit.credited,0);
  await call({action:"voidBook",id:bankKey});
  assert.ok((await submit({action:"cancel",id:bill.id,version:7})).cancelledAt);
  assert.equal((await submit(baseBill)).version,9);
});

test("bill originals use private object names and a reviewed upload round-trips unchanged",async()=>{
  const {db}=setup();
  const objects=new Map();
  const bucket={file:name=>({save:async(bytes,opts)=>{
    assert.equal(opts.metadata.cacheControl,"private, no-store");
    objects.set(name,bytes);
  },download:async()=>[objects.get(name)]})};
  const submit=data=>billAction(db,data,"alice",bucket);
  await assert.rejects(submit({...baseBill,file:Buffer.from("html").toString("base64")}),{status:400});
  await assert.rejects(submit({action:"original",id:"../test"}),{status:400});
  const PDF=require("pdfkit");
  const pdf=new PDF(),chunks=[];
  pdf.on("data",c=>chunks.push(c));
  const finished=new Promise(resolve=>pdf.on("end",resolve));
  pdf.text("Calico Studio\nInvoice No: CS-100\nInvoice date: 1 March 2025\nDue date: 01/04/2025\nTotal: £120.00");
  pdf.end();
  await finished;
  const file=Buffer.concat(chunks).toString("base64");
  const fields=await submit({action:"scan",file});
  for (const field of ["supplier","reference","issued","due","total"]) assert.equal(fields[field],baseBill[field]);
  assert.equal(objects.size,0);
  const bill=await submit({...baseBill,file});
  assert.ok(!bill.file.name.includes("Calico"));
  assert.equal((await submit({action:"original",id:bill.id})).data,file);
  const approval=await submit({action:"credit",id:bill.id,reference:"CN-5",version:1,amount:100,date:"2025-03-30",file});
  assert.equal((await submit({action:"original",id:bill.id,creditId:approval.credits[0].id})).data,file);
});

test("batch posts all verified bank matches together and leaves no partial writes on conflict",async()=>{
  const {db,call,invoiceId,ref}=setup();
  const bill=await billAction(db,baseBill,"alice",{});
  const a="1".repeat(64),b="2".repeat(64);
  const receipt={id:a,bankKey:a,kind:"invoice",invoiceId,version:2,date:"2025-04-05",amount:6500};
  const cost={id:b,bankKey:b,kind:"expense",billId:bill.id,version:1,date:"2025-04-05",amount:12000};
  const batch=entries=>call({action:"approveBank",entries});
  await assert.rejects(batch([receipt,{...cost,version:99}]),{status:409});
  await assert.rejects(batch([receipt,receipt]),{status:400});
  await assert.rejects(batch([cost,{...cost,id:a,bankKey:a}]),{status:400});
  await assert.rejects(batch([{...purchase,id:b,bankKey:b}]),{status:400});
  assert.equal(ref.get().data().paid,undefined);
  assert.equal((await call({action:"books"})).entries.length,0);
  assert.equal((await batch([receipt,cost])).count,2);
  const result=await call({action:"books"});
  assert.equal(result.entries.length,2);
  assert.equal(result.bills[0].paid,12000);
  assert.equal(result.open.length,0);
  await assert.rejects(batch([cost,receipt]),{status:409});
});

test("linking a manual payment verifies direction, date and unique bank key and posts no second payment",async()=>{
  const {call,invoiceId}=setup();
  const id=randomUUID();
  await call({...purchase,id});
  const link={action:"linkBank",entryId:id,bankKey:"c".repeat(64),date:purchase.date,signed:-500};
  await assert.rejects(call({...link,signed:500}),{status:409});
  await assert.rejects(call({...link,date:"2025-04-04"}),{status:409});
  await call(link);
  await assert.rejects(call({...link,bankKey:"a".repeat(64)}),{status:409});
  await call({action:"recordPayment",id:invoiceId,version:2,amount:500,date:purchase.date,method:"Bank transfer"});
  const existing={...link,entryId:invoiceId+"/3",signed:500};
  await assert.rejects(call(existing),{status:409});
  await call({...existing,bankKey:"b".repeat(64)});
  const books=await call({action:"books"});
  assert.equal(books.entries.length,2);
  assert.equal(books.imported.length,2);
  assert.ok(books.entries.every(r=>r.bankKey));
  assert.equal(books.open[0].balance,6000);
});

test("non-deductible postings accept one authenticated receipt and expose no storage path",async()=>{
  const {call,db}=setup();
  const id=randomUUID();
  await call({...purchase,id,kind:"disallowed",category:"Non-deductible costs"});
  let data;
  const bucket={file:()=>({save:async b=>{data=b;},download:async()=>[data]})};
  const file=Buffer.from("%PDF-1.4 receipt test data").toString("base64");
  const add=()=>billAction(db,{id,action:"addReceipt",file},"alice",bucket);
  assert.deepEqual(await add(),{ext:"pdf"});
  await assert.rejects(add(),{status:409});
  assert.equal((await billAction(db,{action:"getReceipt",id},"alice",bucket)).data,file);
  assert.equal((await call({action:"books"})).entries[0].receipt,"pdf");
});

test("UK receipt clues, dates and totals are suggestions without raw OCR text",()=>{
  const {suggest}=require("./bill-text");
  const info=suggest("Sample Stores\n12/03/25 13:40\nCotton fabric  8.20\nSubtotal 8.20\nTotal paid £8.20\nCard ending 1234");
  assert.equal(info.issued,"2025-03-12");
  assert.equal(info.total,820);
  assert.deepEqual(info.categories,["Fabric & materials"]);
  assert(!JSON.stringify(info).includes("1234"));
  assert.deepEqual(suggest("Royal Mail\nPostage").categories,["Postage"]);
  assert.equal(suggest("Thread\nScissors").categories.length,2);
  assert.deepEqual(suggest("General store\nCredit card").categories,[]);
  assert.equal(suggest("TOTAL 19.00\nEUR").total,0);
});
test("a reviewed receipt creates one private cash expense, with safe retries",async()=>{
  const {db,call}=setup();
  const files=new Map();
  const bucket={file:key=>({save:async data=>files.set(key,data),download:async()=>[files.get(key)],delete:async()=>files.delete(key)})};
  const submit=data=>billAction(db,data,"alice",bucket);
  const file=Buffer.from("%PDF-1.4 sample receipt data").toString("base64");
  const id=randomUUID();
  const body={...purchase,id,action:"recordReceipt",file,bankKey:"ignore",receipt:{name:"untrusted"}};
  for(const invalid of [{kind:"invoice"},{category:"Sales"},{amount:0},{file:"invalid"},{id:"other/path"}])
    await assert.rejects(submit({...body,...invalid}),{status:400});
  assert.equal(files.size,0);
  const {entry}=await submit(body);
  assert.equal(entry.receipt,"pdf");
  assert.equal(entry.bankKey,undefined);
  assert.equal(entry.debit,purchase.category);
  await assert.rejects(submit(body),{status:409});
  assert.equal(files.size,1);
  assert.equal((await call({action:"books"})).entries.filter(e=>e.kind==="expense").length,1);
  assert.equal((await submit({action:"getReceipt",id})).data,file);
});
