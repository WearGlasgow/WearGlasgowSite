const test = require("node:test");
const assert = require("node:assert/strict");
const receipts = import("../admin/receipts.js");
const paid = {date:"2026-04-05",amount:1820,kind:"expense",category:"Postage",description:"Sample Stores"};
const book = {entries:[paid],bills:[],types:{expense:{categories:["Postage","Fabric & materials"]}}};

test("receipt category uses consistent supplier history or text and leaves conflicting evidence for review",async()=>{
  const {suggestCategory}=await receipts;
  const category=(supplier,...categories)=>suggestCategory({supplier,categories},book).category;
  assert.equal(category("SAMPLE STORES"),"Postage");
  assert.equal(category("Sample Stores","Postage"),"Postage");
  assert.equal(category("Sample Stores","Fabric & materials"),"");
  assert.equal(category("New supplier","Fabric & materials"),"Fabric & materials");
  assert.equal(category("New supplier","Fabric & materials","Postage"),"");
  assert.equal(category("New supplier","Unknown"),"");
  assert.equal(category(""),"");
});
test("receipt review flags nearby payments even across tax years and shows existing evidence",async()=>{
  const {nearbyExpenses}=await receipts;
  const attached={...paid,receipt:"jpg",date:"2026-04-10",kind:"disallowed"};
  const entries=[attached,{...paid,kind:"income"},{...paid,voidedAt:10},{...paid,amount:1821},
    {...paid,date:"2026-04-11"},paid];
  assert.deepEqual(nearbyExpenses(entries,paid.date,paid.amount),[paid,attached]);
  assert.deepEqual(nearbyExpenses(entries,"",paid.amount),[]);
});
