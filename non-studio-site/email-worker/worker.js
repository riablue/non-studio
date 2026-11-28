// NON STUDIO · inquiry emails · Cloudflare Worker version
// Paste this whole file into a separate Cloudflare Worker named "nonstudio-inquiry-email" (DEPLOY.md, step 6).
// It is NOT part of the website deploy.
// A Supabase Database Webhook calls this Worker on every new row in public.inquiries.
// Sends:
//   1. a confirmation letter to the client, from note@fromnonstudio.com (replies go to hello@)
//   2. a heads-up to hello@fromnonstudio.com, with Reply-To set to the client
//
// Worker → Settings → Variables and Secrets:
//   RESEND_API_KEY    Secret, required · from resend.com, domain fromnonstudio.com verified
//   WEBHOOK_SECRET    Secret, required · any long random string, also set on the webhook header
//   SUPABASE_URL      Text, required for the editable letter · same as in config.js
//   SUPABASE_ANON_KEY Text, required for the editable letter · the publishable key in config.js
//   ADMIN_URL         Text, optional · e.g. "https://fromnonstudio.com/admin", linked in the heads-up
//   FROM_EMAIL / NOTIFY_EMAIL / CLIENT_REPLY_TO  optional overrides

let E = {};
const env = (k, d = "") => E[k] ?? d;
let FROM = "", NOTIFY = "", CLIENT_REPLY_TO = "", ADMIN_URL = "";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function fmtDate(r) {
  if (r.shoot_date) {
    const [y, m, d] = r.shoot_date.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return `${DAYS[dt.getUTCDay()]}, ${MONTHS[m - 1]} ${d}, ${y}` + (r.flexible_date ? " (flexible)" : "");
  }
  return r.flexible_date ? "Flexible" : "Not chosen yet";
}
function details(r) {
  return [
    ["Inquiry no.", r.form_no || String(r.id ?? "\u2014")],
    ["Session", r.shoot || "\u2014"],
    ["Preferred date", fmtDate(r)],
    ["Area", r.city || "\u2014"],
    ["Location", r.location || "\u2014"],
    ["Delivery", r.delivery || "Standard"]
  ];
}
const table = (rows) => `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-family:'Courier New',Courier,monospace;font-size:14px;color:#1d1a16">` + rows.map(([k, v]) => `<tr><td style="padding:8px 16px 8px 0;border-bottom:1px solid #d9d1bf;color:#6b665d;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #d9d1bf;vertical-align:top">${esc(v)}</td></tr>`).join("") + `</table>`;
const notesBlock = (r) => r.notes ? `<p style="margin:24px 0 6px;font-family:'Courier New',Courier,monospace;font-size:12px;letter-spacing:.08em;color:#6b665d">NOTES</p><p style="margin:0;font-family:'Courier New',Courier,monospace;font-size:14px;line-height:1.6;white-space:pre-wrap;color:#1d1a16">${esc(r.notes)}</p>` : "";
const shell = (inner) => `<!doctype html><html><body style="margin:0;background:#f3f1ec;padding:32px 16px"><div style="max-width:560px;margin:0 auto;background:#ece4d1;padding:40px 36px;color:#1d1a16"><div style="font-family:'Times New Roman',Times,serif;font-size:14px;letter-spacing:.22em;margin-bottom:32px">NON STUDIO</div>${inner}<div style="margin-top:40px;font-family:'Courier New',Courier,monospace;font-size:12px;color:#6b665d">NON STUDIO \xB7 Los Angeles</div></div></body></html>`;
const LETTER_DEFAULTS = {
  subject: "We received your inquiry \xB7 NON STUDIO No. {form_no}",
  heading: "Thank you, {first_name}.",
  intro: "We\u2019ve received your session inquiry and we\u2019re glad you reached out. Here\u2019s what you sent us:",
  closing: "Your date is a request, not a booking yet. We\u2019ll be in touch by email to confirm availability and talk through the details.\n\nIf you have any questions in the meantime, just reply to this email.",
  signoff: "\u2014 NON STUDIO"
};
async function loadLetter() {
  const out = { ...LETTER_DEFAULTS };
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_ANON_KEY");
  if (!url || !key) return out;
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/rest/v1/site_content?select=key,value&key=like.txt:email.*`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`site_content ${res.status}`);
    for (const row of await res.json()) {
      const k = row.key.replace(/^txt:email\./, "");
      if (k in out && row.value && row.value.trim()) out[k] = row.value;
    }
  } catch (e) {
    console.error("Using default letter:", e);
  }
  return out;
}
function fill(tpl, r) {
  const first = (r.name || "").trim().split(/\s+/)[0] || "there";
  const vals = { first_name: first, name: (r.name || "").trim(), shoot: r.shoot || "your session", date: fmtDate(r), form_no: r.form_no || String(r.id ?? "") };
  return tpl.replace(/\{(\w+)\}/g, (m, k) => k in vals ? vals[k] : m).replace(/ No\. *$/, "").trim();
}
const paras = (s, style) => s.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p style="${style}">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
function clientEmail(r, L) {
  const T = (k) => fill(L[k] ?? LETTER_DEFAULTS[k], r);
  const body = "margin:0 0 16px;font-family:'Times New Roman',Times,serif;font-size:17px;line-height:1.55";
  const html = shell(
    `<h1 style="margin:0 0 20px;font-family:'Times New Roman',Times,serif;font-weight:400;font-size:30px;letter-spacing:-.02em;line-height:1.1">${esc(T("heading"))}</h1>` + paras(T("intro"), body) + table(details(r)) + notesBlock(r) + `<div style="margin-top:28px">${paras(T("closing"), body)}</div><p style="margin:8px 0 0;font-family:'Times New Roman',Times,serif;font-style:italic;font-size:17px;white-space:pre-line">${esc(T("signoff"))}</p>`
  );
  const text = [
    T("heading"),
    "",
    T("intro"),
    "",
    ...details(r).map(([k, v]) => `${k}: ${v}`),
    ...r.notes ? ["", "Notes:", r.notes] : [],
    "",
    T("closing"),
    "",
    T("signoff")
  ].join("\n");
  return { subject: T("subject") || "We received your inquiry \xB7 NON STUDIO", html, text };
}
function notifyEmail(r) {
  const rows = [["Name", r.name], ["Email", r.email], ...details(r)];
  const html = shell(
    `<h1 style="margin:0 0 20px;font-family:'Times New Roman',Times,serif;font-weight:400;font-size:26px;letter-spacing:-.02em;line-height:1.1">New inquiry from ${esc(r.name)}</h1>` + table(rows) + notesBlock(r) + `<p style="margin:28px 0 0;font-family:'Courier New',Courier,monospace;font-size:13px;line-height:1.6">Reply to this email to answer ${esc(r.email)} directly.` + (ADMIN_URL ? ` Or open the <a href="${esc(ADMIN_URL)}" style="color:#a8352a">admin</a>.` : "") + `</p>`
  );
  const text = [
    `New inquiry from ${r.name}`,
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...r.notes ? ["", "Notes:", r.notes] : [],
    "",
    `Reply to this email to answer ${r.email} directly.`,
    ...ADMIN_URL ? [`Admin: ${ADMIN_URL}`] : []
  ].join("\n");
  return { subject: `New inquiry \xB7 ${r.name} \xB7 ${r.shoot || "Session"}${r.form_no ? " \xB7 No. " + r.form_no : ""}`, html, text };
}
async function send(body) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
  return res.json();
}
var worker_default = { async fetch(req, envIn) {
  E = envIn || {};
  FROM = env("FROM_EMAIL", "NON STUDIO <note@fromnonstudio.com>");
  NOTIFY = env("NOTIFY_EMAIL", "hello@fromnonstudio.com");
  CLIENT_REPLY_TO = env("CLIENT_REPLY_TO", "hello@fromnonstudio.com");
  ADMIN_URL = env("ADMIN_URL");
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = env("WEBHOOK_SECRET");
  if (!secret || req.headers.get("x-webhook-secret") !== secret) return new Response("Unauthorized", { status: 401 });
  if (!env("RESEND_API_KEY")) return new Response("RESEND_API_KEY not set", { status: 500 });
  let payload;
  try {
    payload = await req.json();
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  const r = payload.record;
  if (payload.type !== "INSERT" || !r) return new Response("Ignored", { status: 200 });
  const results = {};
  const validClient = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(r.email || "");
  if (validClient) {
    try {
      const c = clientEmail(r, await loadLetter());
      await send({ from: FROM, to: [r.email], reply_to: CLIENT_REPLY_TO, ...c });
      results.client = "sent";
    } catch (e) {
      console.error(e);
      results.client = String(e);
    }
  } else results.client = "skipped (invalid email)";
  try {
    const n = notifyEmail(r);
    await send({ from: FROM, to: [NOTIFY], ...validClient ? { reply_to: r.email } : {}, ...n });
    results.notify = "sent";
  } catch (e) {
    console.error(e);
    results.notify = String(e);
  }
  const ok = results.notify === "sent" && (results.client === "sent" || !validClient);
  return new Response(JSON.stringify(results), { status: ok ? 200 : 502, headers: { "Content-Type": "application/json" } });
} };
export {
  worker_default as default
};
