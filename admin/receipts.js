import { bytes } from "./bills.js?v=3";
import { learnCategories, needsReceipt } from "./bank-review.js?v=1";
import { confirmAction } from "./confirmation.js?v=1";

const $ = id => document.getElementById(id);
const maxFile = 6*1024*1024;

export function suggestCategory(scan,book) {
  const prior = learnCategories(book)(scan.supplier || "");
  const choices = new Set(scan.categories || []);
  if (prior) choices.add(prior);
  if (choices.size > 1) return {category:"", note:"Several categories are possible. Choose the one that fits this purchase."};
  const [category] = choices;
  if (!category || !book.types.expense.categories.includes(category)) return {category:"",note:"Choose a category for this purchase."};
  return {category,note:prior ? "Suggested from previous purchases at this supplier." : "Suggested from the receipt text."};
}

export function nearbyExpenses(entries,date,amount) {
  const distance = e => Math.abs(Date.parse(date)-Date.parse(e.date));
  return entries.filter(e=>!e.voidedAt && ["expense","disallowed"].includes(e.kind) &&
    e.amount===amount && distance(e)<=5*86400000).sort((a,b)=>distance(a)-distance(b));
}

async function prepare(source) {
  if (!source.size) throw Error("Choose a non-empty receipt.");
  if (source.type==="application/pdf" || /\.pdf$/i.test(source.name)) {
    if (source.size>maxFile) throw Error("Choose a PDF up to 6 MB.");
    return {file:source,pdf:true};
  }
  if (source.size>30*1024*1024) throw Error("Choose a photo up to 30 MB.");
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    try { await image.decode(); }
    catch { throw Error("Couldn’t open that photo. Try a JPEG or PNG."); }
    if (/^image\/(jpeg|png)$/.test(source.type) && source.size<=maxFile) return {file:source};
    // Convert large phone photos and formats the browser can decode to a legible JPEG.
    const scale = Math.min(1,3000/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const file = await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",0.9));
    if (!file?.size || file.size>maxFile) throw Error("Try a smaller photo.");
    return {file};
  } finally { URL.revokeObjectURL(url); }
}

export function setupReceipts({request,say,book,line,day,money,node,options,saved}) {
  const api = (action,data)=>request(action,data,"studioBills");
  const dialog=$("receipt-panel"), form=$("receipt-form"), f=form.elements;
  const preview=$("receipt-preview"), photo=preview.querySelector("img");
  const details=$("receipt-fields"), progress=$("receipt-progress"), matches=$("receipt-matches");
  const submit=$("receipt-save"), skip=$("receipt-skip"), controls=$("receipt-controls");
  let target, draftId, file, scanResult, categoryEdited, ticket=0;
  function message(text,error=false) {
    progress.textContent=text;
    progress.classList.toggle("warning",error);
  }
  function clearFile() {
    ticket++;
    file=scanResult=null;
    categoryEdited=false;
    $("receipt-guide").hidden=false;
    form.reset();
    if (photo.src) URL.revokeObjectURL(photo.src);
    photo.removeAttribute("src");
    preview.setAttribute("aria-expanded","false");
    preview.querySelector("span").textContent="Enlarge photo";
    submit.disabled=preview.hidden=skip.hidden=details.hidden=details.disabled=matches.hidden=true;
    matches.replaceChildren();
    $("receipt-source").textContent=$("receipt-category-note").textContent="";
    message("");
  }
  function reset() {
    dialog.close();
    clearFile();
    target=draftId=null;
    $("receipt-info").replaceChildren();
    $("receipt-close").disabled=controls.disabled=false;
  }
  function open(row) {
    reset();
    target=row;
    draftId=crypto.randomUUID();
    $("receipt-title").textContent=row?"Attach receipt":"Scan receipt";
    submit.textContent=row?"Attach receipt":"Review expense";
    $("receipt-guide").textContent=row
      ? "Add a photo or PDF to this payment. The amount stays the same."
      : "Photograph the whole receipt for a paid purchase. The studio reads the file privately and saves it only when you confirm.";
    if (row) $("receipt-info").append(line(row.description,day(row.date),money(row.amount)));
    f.date.max=book().today;
    options(f.category,[["","Choose category"],...[...book().types.expense.categories,...book().types.disallowed.categories].map(c=>[c,c])]);
    dialog.showModal();
    dialog.scrollTop=0;
  }
  $("receipt-add").onclick=()=>open();
  $("receipt-close").onclick=reset;
  dialog.oncancel=e=>{e.preventDefault();if (!controls.disabled) reset();};
  $("receipt-take").onclick=()=>$("receipt-camera").click();
  $("receipt-choose").onclick=()=>$("receipt-file").click();
  preview.onclick=()=>{
    const enlarge=preview.getAttribute("aria-expanded")!=="true";
    preview.setAttribute("aria-expanded",String(enlarge));
    preview.querySelector("span").textContent=enlarge?"Shrink photo":"Enlarge photo";
  };

  function possibleMatches() {
    return nearbyExpenses(book().entries,f.date.value,Math.round(f.amount.valueAsNumber*100));
  }
  function updateMatches() {
    const rows=possibleMatches();
    matches.replaceChildren();
    matches.hidden=!rows.length;
    if (!rows.length) return;
    matches.append(node("strong","Already in the cashbook?"),node("p","These payments have the same amount within five days."));
    for (const row of rows) {
      matches.append(line(row.description,day(row.date)+" · "+row.category,money(row.amount)));
      if (needsReceipt(row,book().bills)) {
        const button=node("button","Attach to this payment");
        button.type="button";
        button.className="plain";
        button.onclick=()=>save(row);
        matches.append(button);
      } else matches.append(node("small","Receipt already on file"));
    }
  }
  f.amount.oninput=f.date.oninput=updateMatches;
  f.category.onchange=()=>{
    categoryEdited=true;
    $("receipt-category-note").textContent="";
  };
  function updateCategory() {
    if (!scanResult || categoryEdited) return;
    const {category,note}=suggestCategory({...scanResult,supplier:f.description.value},book());
    f.category.value=category;
    $("receipt-category-note").textContent=note;
  }
  f.description.onchange=updateCategory;
  function review(scan={}) {
    skip.hidden=true;
    details.hidden=details.disabled=submit.disabled=false;
    f.description.value=scan.supplier || "";
    f.date.value=scan.issued || "";
    f.amount.value=scan.total?(scan.total/100).toFixed(2):"";
    scanResult=scan;
    updateCategory();
    updateMatches();
    if (scan.isCredit) message("Possible credit note. Check the original bill before recording a cost.",true);
    else if (scan.unreadable) message("Couldn’t read the receipt. Enter the details below or retake the photo.",true);
    else message("Check the date, category and business amount before saving.");
  }
  skip.onclick=()=>{ticket++;review();};
  async function select(e) {
    const source=e.target.files[0];
    if (!source || controls.disabled) return;
    clearFile();
    const active=ticket;
    message("Preparing receipt…");
    try {
      const prepared=await prepare(source);
      if (active!==ticket) return;
      const data=await bytes(prepared.file);
      if (active!==ticket) return;
      file=data;
      $("receipt-guide").hidden=true;
      if (!prepared.pdf) {
        photo.src=URL.createObjectURL(prepared.file);
        preview.hidden=false;
      }
      $("receipt-source").textContent=prepared.pdf?source.name:
        prepared.file!==source?"A resized JPEG copy will be saved. Check that all text is readable.":"";
      if (target) {
        message("Check the receipt before attaching it.");
        submit.disabled=false;
        return;
      }
      message("Reading your receipt…");
      skip.hidden=false;
      const scan=await api("scan",{file});
      if (active===ticket) review(scan);
    } catch (error) {
      if (active!==ticket) return;
      if (file && !target) review({unreadable:true});
      else message(error.message,true);
    }
  }
  $("receipt-camera").onchange=$("receipt-file").onchange=select;

  async function save(row) {
    if (!file || controls.disabled || submit.disabled) return;
    const active=ticket;
    const category=f.category.value;
    const entry=row || {
      id:draftId, date:f.date.value, amount:Math.round(f.amount.valueAsNumber*100),
      description:f.description.value.trim(), category,
      kind:book().types.disallowed.categories.includes(category)?"disallowed":"expense"
    };
    if (!target) {
      const overlap=!row && possibleMatches().length>0;
      const approved=await confirmAction({
        title:row?"Attach to this payment?":overlap?"Record a separate expense?":"Record this expense?",
        action:row?"Attach receipt":overlap?"Record separately":"Save expense",
        summary:{label:entry.description,detail:day(entry.date)+" · "+entry.category,value:money(entry.amount)},
        message:row?"This adds only the receipt. The cashbook total stays the same.":
          overlap?"A similar payment is already recorded. Only continue if this is a different purchase.":
          "This adds a paid expense and its receipt to the studio cashbook."
      });
      if (!approved || active!==ticket) return;
    }
    $("receipt-close").disabled=controls.disabled=true;
    message("Saving receipt…");
    try {
      const result=row?await api("addReceipt",{id:row.id,file}):await api("recordReceipt",{...entry,file});
      if (active!==ticket) return;
      if (row) row.receipt=result.ext;
      reset();
      saved(result.entry);
      say(row?"Receipt attached.":"Expense and receipt saved.");
    } catch (error) {
      if (active!==ticket) return;
      $("receipt-close").disabled=controls.disabled=false;
      message(error instanceof TypeError || error.name==="TimeoutError" ?
        "Connection lost. Refresh Finance and check the cashbook before trying again.":error.message,true);
      progress.scrollIntoView({block:"center"});
    }
  }
  form.onsubmit=e=>{e.preventDefault();save(target);};
  return {open,reset};
}
