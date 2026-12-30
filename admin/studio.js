import { setupJobs } from "./jobs.js?v=2";
import { setupOverview } from "./overview.js?v=1";
import { confirmAction, dismissConfirmation } from "./confirmation.js?v=1";

const $ = id => document.getElementById(id);
const { apiKey, googleClientId } = window.WEAR_STUDIO;
const { dateLabel, calendar } = window.studioDates;
const edit = $("edit"), settings = $("settings");
const receivedDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London" });
let auth, sdk, state, draw, items = [], cursor, session = 0;
const field = (form, name) => form.elements.namedItem(name);
function say(message, error = false) {
  $("feedback").textContent = message;
  $("feedback").dataset.error = error;
}
function clearDashboard() {
  dismissConfirmation();
  session++;
  navigation++;
  pending.clear();
  diaryAt = inboxAt = 0;
  mobileNav.close();
  overview.reset();
  jobs.reset();
  stock?.reset();
  jobInvoice = null;
  quickInvoice = false;
  invoices?.reset();
  books?.reset();
  route = "";
  $("sidebar").hidden = $("page-wait").hidden = true;
  $("login-bar").hidden = false;
  $("dashboard").inert = menu.inert = false;
  $("user-label").textContent = $("sync-info").textContent = "";
  $("inbox-search").value = $("filter").value = "";
  draw = calendar($("diary-calendar"), selectDay, true);
  $("effective").textContent = "";
  showVisibility(false);
  edit.reset();
  settings.reset();
  document.title = "Studio admin | Wear Glasgow";
  $("preview").close();
  $("preview-calendar").replaceChildren();
  $("preview-date").textContent = "";
  $("dashboard").hidden = true;
  $("login").hidden = false;
  $("inbox").replaceChildren();
  items = [];
  cursor = state = null;
  say("");
}
async function request(action, data = {}, endpoint = "studioAdmin") {
  const active = session;
  const token = await auth.currentUser.getIdToken();
  const res = await fetch(new URL(endpoint, window.WEAR_CONTACT.endpoint), {
    method: "POST", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(endpoint === "studioBills" ? 110000 : 60000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ ...data, action })
  });
  if (session !== active) throw new Error("Session changed.");
  if (res.status === 401 || res.status === 403) {
    const message = res.status === 401 ? "Please sign in again." : "This account does not have studio access.";
    await sdk.signOut(auth);
    say(message, true);
    throw new Error(message);
  }
  const result = await res.json();
  if (session !== active) throw new Error("Session changed.");
  if (!res.ok) throw new Error(result.message || "Please try again.");
  return result;
}
async function run(task, message = "") {
  const active = session;
  $("dashboard").inert = menu.inert = true;
  say("Working…");
  try {
    await task();
    if (active === session) say(message);
  } catch (error) {
    if (active === session || !auth?.currentUser)
      say(error instanceof TypeError || error instanceof SyntaxError || error.name === "TimeoutError"
        ? "Could not reach the studio. Refresh to check for changes." : error.message, true);
  } finally { if (session === active) $("dashboard").inert = menu.inert = false; }
}
function selectDay(key) {
  field(edit,"from").value = field(edit,"to").value = key;
  field(edit,"to").min = key;
  field(edit,"status").value = state.overrides[key] || "default";
  $("effective").textContent = state.reserved.includes(key) ? "Reserved by an approved enquiry. Cancel it to reopen this date."
    : dateLabel(key, { day: "numeric", month: "short" }) + " is " + (state.days[key] === "closed" ? "unavailable" : state.days[key]) + " with current settings.";
}
$("preview-button").onclick = () => {
  const preview = calendar($("preview-calendar"), key => {
    $("preview-date").textContent = dateLabel(key) + (state.days[key] === "limited" ? " · Limited" : "");
  });
  $("preview-date").textContent = "Select a preferred date";
  preview(state.days);
  $("preview").showModal();
};
$("preview-close").onclick = () => $("preview").close();
function showVisibility(published) {
  if (state) state.published = published;
  $("publication").setAttribute("aria-checked", String(published));
  $("publication").textContent = published ? "On" : "Off";
  $("visibility-note").textContent = published ? "Visible on the website" : "Hidden from the website";
}
$("publication").onclick = async () => {
  const published = !state.published;
  await run(async () => {
    const saved = await request("visibility", { published });
    showVisibility(saved.published);
  }, published ? "Customers can now request dates." : "Calendar hidden. General enquiries are still open.");
  if (state) $("publication").focus({preventScroll:true});
};
field(edit,"from").oninput = e => {
  if (state.days[e.target.value]) { selectDay(e.target.value); draw(state.days, e.target.value); }
};
for (const [i, day] of ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].entries()) {
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  check.value = (i + 1) % 7;
  label.append(day, check);
  $("weekdays").append(label);
}
for (let i = 0; i <= 24; i++) {
  const text = String(i).padStart(2, "0") + ":00";
  if (i < 24) field(settings,"start").add(new Option(text, i));
  if (i > 0) field(settings,"end").add(new Option(text, i));
}
function render(result, resetSettings = false) {
  state = result;
  diaryAt = Date.now();
  $("today").textContent = new Date().toLocaleDateString("en-GB", {
    timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric"
  });
  const keys = Object.keys(state.days);
  const selected = field(edit,"from").value;
  for (const name of ["from","to"]) {
    field(edit,name).min = keys[0];
    field(edit,name).max = keys.at(-1);
  }
  selectDay(state.days[selected] ? selected : keys.find(k => state.days[k] !== "closed") || keys[0]);
  draw(state.days, field(edit,"from").value);
  if (resetSettings) {
    for (const key of ["start","end","notice"]) field(settings,key).value = state.settings[key];
    $("weekdays").querySelectorAll("input").forEach(c => { c.checked = state.settings.weekdays.includes(+c.value); });
  }
  showVisibility(state.published);
  $("connection").textContent = state.connected ? "Connected" : "Optional";
  $("connection").classList.toggle("active", state.connected);
  $("sync").hidden = $("disconnect").hidden = !state.connected;
  $("connect").hidden = state.connected;
  $("connect").disabled = !googleReady;
  $("sync-info").textContent = state.connected ?
    state.syncError || state.stale ? "Calendar needs attention. Sync now or disconnect and reconnect."
      : "Last checked " + new Date(state.syncedAt).toLocaleString("en-GB", { timeZone: "Europe/London" }) + " · Glasgow"
    : googleClientId ? "Only your studio settings control availability." : "Google Calendar setup is required to enable this option.";
}
edit.onsubmit = e => {
  e.preventDefault();
  run(async () => render(await request("setDays", Object.fromEntries(new FormData(edit)))), "Availability saved.");
};
settings.onsubmit = e => {
  e.preventDefault();
  const data = Object.fromEntries(["start","end","notice"].map(k => [k, +field(settings,k).value]));
  if (data.start >= data.end) return say("Closing time must be after opening time.", true);
  data.weekdays = Array.from($("weekdays").querySelectorAll("input:checked"), c => +c.value);
  run(async () => render(await request("settings", { settings: data }), true), "Studio settings saved.");
};
function node(tag, text, style = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = style;
  return el;
}
const decisionPrompts = {
  approved: ["Approve booking?", "This reserves the date in the studio diary."],
  declined: ["Decline request?", "This closes the request without reserving the date."],
  completed: ["Mark as complete?", "This moves the enquiry to Completed."],
  cancelled: ["Cancel booking?", "This removes the reservation from the studio diary."]
};
function row(item) {
  const { name, email, phone, message, decision, preferredDate, received, id } = item;
  const entry = node("details", "");
  entry.dataset.decision = decision;
  const summary = node("summary", "");
  const headline = node("span", "", "row");
  headline.append(node("strong",name), node("span",decision[0].toUpperCase()+decision.slice(1),"tag"));
  const receivedOn = receivedDate.format(received);
  summary.append(headline, node("small", (item.source || "Website") + " · " +
    (preferredDate ? "Requested " + dateLabel(preferredDate) : receivedOn)));
  entry.append(summary, node("p",message), node("p",[email,phone,item.handle].filter(Boolean).join(" · ")));
  if (preferredDate) entry.append(node("small", "Received " + receivedOn));
  const actions = node("div", "", "row actions");
  const reply = node("a","Reply ↗","plain");
  reply.href = "mailto:" + encodeURIComponent(email).replace("%40","@") + "?subject=Wear%20Glasgow%20enquiry";
  const choices = decision === "approved" ? [["completed","Complete"],["cancelled","Cancel booking"]]
    : decision !== "pending" ? [] : preferredDate ? [["approved","Approve"],["declined","Decline"]] : [["completed","Complete"]];
  for (const [next, label] of choices) {
    const button = node("button",label,"button");
    button.onclick = async () => {
      const [title, effect] = decisionPrompts[next];
      if (!await confirmAction({
        title, action: label, message: effect + " Email the client separately.",
        summary: { label: name, detail: preferredDate ? dateLabel(preferredDate) : "General enquiry" },
        danger: next === "declined" || next === "cancelled",
        cancel: next === "cancelled" ? "Keep booking" : "Cancel"
      })) return;
      run(async () => {
        render(await request("decide", { id, version: item.version, previous: decision, decision: next }), !state);
        overview.invalidate();
        item.decision = next;
        item.version = (item.version || 0) + 1;
        displayInbox();
      }, "Enquiry updated. Contact the client separately.");
    };
    actions.append(button);
  }
  if (email) actions.append(reply);
  const dial = phone?.replace(/[^0-9+]/g, "");
  if (dial) {
    const call = node("a","Call ↗","plain");
    call.href = "tel:" + dial;
    actions.append(call);
  }
  if (!["declined", "cancelled"].includes(decision)) {
    const open = node("button","Open job","plain");
    open.onclick = () => jobs.open(id);
    actions.append(open);
  }
  if (item.materials?.length && ["declined","cancelled"].includes(decision)) {
    const returns = node("button","Return materials","plain");
    returns.onclick = () => jobs.materials(item);
    actions.append(returns);
  }
  entry.append(actions);
  return entry;
}
function displayInbox() {
  const filter = $("filter").value.toLowerCase();
  const search = $("inbox-search").value.trim().toLowerCase();
  const visible = items.filter(i => (!filter || i.decision === filter) &&
    (!search || [i.name, i.email, i.phone, i.handle, i.source, i.message, i.title].some(v => v?.toLowerCase().includes(search))));
  $("inbox").replaceChildren(...visible.map(row));
  if (!visible.length) $("inbox").append(node("p",cursor ? "Load older enquiries to see more." : "No matching enquiries.", "note"));
  $("more").hidden = !cursor;
}
$("filter").onchange = $("inbox-search").oninput = displayInbox;
async function inbox(append = false) {
  const result = await request("inbox", { cursor: append ? cursor : null });
  if (!append) inboxAt = Date.now();
  items = append ? items.concat(result.enquiries) : result.enquiries;
  cursor = result.next;
  displayInbox();
}
$("more").onclick = () => run(() => inbox(true));
const sections = { home: "overview", diary: "diary", jobs: "jobs", stock: "stock", enquiries: "enquiries", invoices: "billing", finance: "books", settings: "preferences" };
const menu = document.querySelector(".workspace");
const links = [...menu.querySelectorAll("a")];
const mobileNav = $("mobile-nav");
for (const link of links) {
  const copy = link.cloneNode(true);
  copy.removeAttribute("id");
  copy.onclick = () => mobileNav.close();
  $("nav-links").append(copy);
}
const compactNav = matchMedia("(max-width: 960px)");
compactNav.onchange = () => mobileNav.close();
$("studio-menu").onclick = () => {
  for (const link of $("nav-links").children) {
    if (link.hash === "#" + route) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  say("");
  mobileNav.showModal();
};
$("close-nav").onclick = () => mobileNav.close();
mobileNav.onclick = e => { if (e.target === mobileNav) mobileNav.close(); };
const pending = new Map();
let route = "", navigation = 0, stock, invoices, books, diaryAt = 0, inboxAt = 0;
const overview = setupOverview({
  request, run,
  composing: id => invoices?.composing(id),
  onPayment: updated => invoices?.paymentUpdated(updated)
});
let quickInvoice = false, jobInvoice = null;
const jobs = setupJobs({
  request, run, say, node,
  changed(item) {
    overview.invalidate();
    if (item.invoiceNumber) invoices?.invalidate(item.invoiceNumber);
    inboxAt = diaryAt = 0;
    if (route === "enquiries") {
      items = [item, ...items.filter(i => i.id !== item.id)];
      $("inbox-search").value = $("filter").value = "";
      displayInbox();
    }
  },
  async invoice(job, link) {
    if (invoices && !await invoices.canLeave()) return;
    jobInvoice = { job, link };
    location.hash = "invoices";
  }
});
$("quick-invoice").onclick = () => {
  quickInvoice = true;
  location.hash = "invoices";
};
const fresh = at => at > 0 && Date.now() - at < 45000;

function sectionName() {
  const name = location.hash.slice(1);
  if (name.startsWith("stock/")) return "stock";
  return Object.hasOwn(sections, name) ? name : "home";
}

// Keep only the current session's panels in memory. Share a pending read when
// switching between diary and settings, which both use the same schedule.
function sectionData(name) {
  const key = name === "settings" ? "diary" : name;
  if (key === "jobs") return jobs.load();
  if (pending.has(key)) return pending.get(key);
  if (key === "home" && overview.ready()) return;
  if (key === "diary" && fresh(diaryAt)) return;
  if (key === "enquiries" && fresh(inboxAt)) return;
  if (key === "invoices" && invoices?.ready()) return;
  const active = session;
  async function read() {
    if (key === "home") return overview.load();
    if (key === "enquiries") return inbox();
    if (key === "stock") {
      const [module, page] = await Promise.all([import("./stock.js?v=2"), request("list", {}, "studioStock")]);
      if (active !== session) return;
      stock ??= module.setupStock({ request, run, say, node });
      await stock.populate(page);
      return;
    }
    if (key === "finance") {
      const [module, data] = await Promise.all([import("./books.js?v=5"), request("books", {}, "studioInvoices")]);
      if (active !== session || route !== "finance") return;
      books ??= module.setupBooks({
        request, run, say,
        composing: id => invoices?.composing(id),
        paid: invoice => { overview.invalidate(); invoices?.paymentUpdated(invoice); }
      });
      books.populate(data);
      return;
    }
    if (key === "invoices") {
      const [module, data] = await Promise.all([
        import("./invoices.js?v=10"), request("list", {}, "studioInvoices")
      ]);
      if (active !== session) return;
      invoices ??= module.setupInvoices({ request, run, say, overview });
      invoices.populate(data);
      return;
    }
    // An enquiry decision can return a newer schedule during this read.
    const previous = state;
    const result = await request("load");
    if (state === previous) render(result, true);
  }
  const task = read().finally(() => {
    if (pending.get(key) === task) pending.delete(key);
  });
  pending.set(key, task);
  return task;
}

async function navigate() {
  mobileNav.close();
  dismissConfirmation();
  overview.closePayments();
  if (!auth?.currentUser) return;
  if ($("dashboard").inert) {
    history.replaceState(null, "", "#" + route);
    return;
  }
  const ticket = ++navigation;
  jobs.leave();
  stock?.leave();
  route = sectionName();
  if (route !== "invoices") jobInvoice = null;
  if (route !== "finance") books?.reset();
  $("studio-menu").classList.toggle("current", ["jobs","enquiries","stock","settings"].includes(route));
  const createInvoice = quickInvoice && route === "invoices";
  quickInvoice = false;
  if (route === "home") $("quick-invoice").textContent = $("invoice-list").hidden ? "Resume invoice" : "+ New invoice";
  const name = route[0].toUpperCase() + route.slice(1);
  document.title = name + " | Wear Glasgow admin";
  say("");
  for (const link of links) {
    if (link.hash === "#" + route) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  $("dashboard").hidden = true;
  $("page-wait").hidden = false;
  $("retry").hidden = true;
  $("load-label").textContent = "Loading " + route + "…";
  for (const [key, id] of Object.entries(sections)) $(id).hidden = key !== route;
  window.scrollTo({top: 0, behavior: "instant"});
  try {
    await sectionData(route);
    if (ticket !== navigation) return;
    $("page-wait").hidden = true;
    $("dashboard").hidden = false;
    if (route === "stock" && location.hash.startsWith("#stock/")) {
      const code = location.hash.slice(7);
      history.replaceState(null,"","#stock");
      stock.open(code);
    }
    if (jobInvoice && route === "invoices") {
      invoices.fromJob(jobInvoice.job, jobInvoice.link);
      jobInvoice = null;
    }
    if (createInvoice && !$("invoice-list").hidden) $("invoice-new").click();
    if (route === "settings" && googleClientId && !state.connected) enableGoogle();
  } catch (error) {
    if (ticket !== navigation) return;
    $("load-label").textContent = "Couldn’t load " + route + ".";
    $("retry").hidden = false;
    say(error.message, true);
  }
}
window.addEventListener("hashchange", navigate);
$("retry").onclick = navigate;
$("refresh").onclick = () => run(async () => render(await request("load"), true), "Diary refreshed.");
$("inbox-refresh").onclick = () => run(async () => { await inbox(); overview.invalidate(); }, "Enquiries refreshed.");

function calendarAction(action, data = {}) {
  run(async () => {
    await request(action, data, "studioCalendar");
    render(await request("load"));
    if (!state.connected && googleClientId) enableGoogle();
  }, action === "disconnect" ? "Disconnected. The saved calendar token was removed." : "Calendar synchronised.");
}
$("disconnect").onclick = async () => {
  if (await confirmAction({
    title: "Disconnect Google Calendar?",
    message: "This stops syncing for the whole studio. Busy times from Google will no longer block dates in the diary.",
    action: "Disconnect", danger: true
  })) calendarAction("disconnect");
};
$("sync").onclick = () => calendarAction("sync");
let googleReady = false, googleLoading = false;
function enableGoogle() {
  if (googleReady || googleLoading) return;
  googleLoading = true;
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.onload = () => {
    googleReady = true;
    googleLoading = false;
    $("connect").disabled = false;
    $("connect").onclick = () => {
      const active = session;
      window.google.accounts.oauth2.initCodeClient({
        client_id: googleClientId, scope: "https://www.googleapis.com/auth/calendar.freebusy",
        ux_mode: "popup", select_account: true, include_granted_scopes: false,
        callback: result => {
          if (active !== session) return;
          if (result.code) calendarAction("connect", { code: result.code });
          else say("Calendar permission was not granted.", true);
        },
        error_callback: () => say("Connection cancelled. Allow pop-ups and try again.", true)
      }).requestCode();
    };
  };
  script.onerror = () => {
    googleLoading = false;
    if (route === "settings") say("Could not load Google Calendar sign-in. Reopen Settings to retry.", true);
  };
  document.head.append(script);
}
async function start() {
  if (!apiKey) return say("Firebase sign-in needs the Wear Glasgow web app configuration.", true);
  const [{ initializeApp }, authModule] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js")
  ]);
  sdk = authModule;
  auth = sdk.getAuth(initializeApp({ apiKey, projectId: "wearglasgow", authDomain: "wearglasgow.firebaseapp.com" }));
  await sdk.setPersistence(auth, sdk.browserSessionPersistence);
  const login = $("login"), button = login.querySelector("button");
  const provider = new sdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  button.disabled = false;
  login.onsubmit = async e => {
    e.preventDefault();
    button.disabled = true;
    try {
      await sdk.signInWithPopup(auth, provider);
    } catch (error) {
      const messages = {
        "auth/popup-blocked": "Allow pop-ups for this site, then try again.",
        "auth/popup-closed-by-user": "Sign-in cancelled.",
        "auth/unauthorized-domain": "Open the studio diary at wearglasgow.co.uk to sign in.",
        "auth/account-exists-with-different-credential": "Your account needs to be linked to Google. Contact the studio administrator."
      };
      say(messages[error.code] || "Unable to sign in with Google. Please try again.", true);
    } finally { button.disabled = false; }
  };
  $("logout").onclick = async () => {
    if (!invoices || await invoices.canLeave()) sdk.signOut(auth);
  };
  sdk.onAuthStateChanged(auth, user => {
    clearDashboard();
    if (!user) return;
    login.hidden = $("login-bar").hidden = true;
    $("sidebar").hidden = false;
    $("user-label").textContent = user.displayName || user.email || "Studio admin";
    navigate();
  });
}
start().catch(() => say("Firebase sign-in could not load. Refresh to retry.", true));
