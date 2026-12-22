// Sends the Teenz Nation reminders. Run by GitHub Actions: node notify.mjs <sunday|wednesday|bday-eve|bday-morning>
import nodemailer from "nodemailer";
import webpush from "web-push";

const mode = process.argv[2];
const E = process.env;
const SUPA = E.SUPABASE_URL, KEY = E.SUPABASE_KEY, CODE = E.APP_PASSCODE;
const APP_URL = E.APP_URL || "https://tnzatt.vercel.app";
const FORCE = E.FORCE === "true";
if (!SUPA || !KEY || !CODE) { console.error("Missing SUPABASE_URL, SUPABASE_KEY or APP_PASSCODE"); process.exit(1); }

async function rpc(fn, args) {
  const r = await fetch(SUPA.replace(/\/$/, "") + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: KEY },
    body: JSON.stringify(args),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(fn + " failed: " + t);
  return t ? JSON.parse(t) : null;
}

// Nigeria is UTC+1 all year, so "today" is the UTC clock plus one hour.
const wat = new Date(Date.now() + 3600e3);
const ymd = (d) => d.toISOString().slice(0, 10);
const today = ymd(wat);
const addDays = (s, n) => ymd(new Date(Date.parse(s + "T00:00:00Z") + n * 864e5));

function analyse(teens, follows) {
  const counts = {};
  teens.forEach((t) => Object.keys(t.att || {}).forEach((d) => { if (t.att[d]) counts[d] = (counts[d] || 0) + 1; }));
  const sundays = Object.keys(counts).sort().reverse();
  const lastFu = {};
  follows.forEach((f) => { if (!lastFu[f.teenId] || f.at > lastFu[f.teenId]) lastFu[f.teenId] = f.at; });
  const rows = teens.filter((t) => t.active !== false).map((t) => {
    const joined = t.joined || (t.createdAt ? String(t.createdAt).slice(0, 10) : "");
    const a = t.att || {};
    let streak = 0;
    for (const d of sundays) { if (d < joined) break; if (a[d]) break; streak++; }
    const contacted = !!lastFu[t.id] && String(lastFu[t.id]).slice(0, 10) > (sundays[0] || "");
    return { name: t.name, streak, contacted, birthday: t.birthday };
  });
  return { sundays, rows };
}

const names = (list, max = 25) => {
  const shown = list.slice(0, max).map((t) => `${t.name} (missed ${t.streak})`);
  return shown.join(", ") + (list.length > max ? ` and ${list.length - max} more` : "");
};
const plural = (n, a, b) => (n === 1 ? a : b);

function build(teens, follows) {
  const { sundays, rows } = analyse(teens, follows);
  const link = APP_URL;
  if (mode === "sunday") {
    if (sundays[0] !== today) {
      return { key: "sun-" + today, title: "Teenz Nation: check-in not finished",
        body: `Nobody is marked as here for today yet. Please finish today's check-in so we know who to follow up. ${link}` };
    }
    const missed = rows.filter((t) => t.streak >= 1 && t.streak < 8).sort((a, b) => b.streak - a.streak);
    const lapsed = rows.filter((t) => t.streak >= 8).length;
    if (!missed.length) return { key: "sun-" + today, title: "Teenz Nation: everyone was in church", body: "Nobody needs a follow-up today. Well done, team." };
    return { key: "sun-" + today,
      title: `Teenz Nation: ${missed.length} ${plural(missed.length, "teen", "teens")} missed church today`,
      body: `${missed.length} ${plural(missed.length, "teen was", "teens were")} not in church today. Please reach out to them this week.\n\n${names(missed)}\n\n${lapsed ? lapsed + " more have been away 8+ Sundays (not listed).\n\n" : ""}Open the tracker: ${link}` };
  }
  if (mode === "wednesday") {
    if (!sundays[0] || sundays[0] < addDays(today, -6)) return null; // no recent Sunday to chase
    const open = rows.filter((t) => t.streak >= 1 && t.streak < 8 && !t.contacted).sort((a, b) => b.streak - a.streak);
    if (!open.length) return null;
    return { key: "wed-" + today,
      title: `Teenz Nation: ${open.length} ${plural(open.length, "teen is", "teens are")} still waiting to hear from us`,
      body: `It is Wednesday and ${open.length} ${plural(open.length, "teen has", "teens have")} still not been contacted since Sunday.\n\n${names(open)}\n\nPlease call or message them today and log it in the tracker: ${link}` };
  }
  if (mode === "bday-eve" || mode === "bday-morning") {
    const day = mode === "bday-eve" ? addDays(today, 1) : today;
    let md = day.slice(5);
    const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const list = rows.filter((t) => t.birthday === md || (md === "02-28" && !leap(+day.slice(0, 4)) && t.birthday === "02-29"));
    if (!list.length) return null;
    const who = list.map((t) => t.name).join(", ");
    return mode === "bday-eve"
      ? { key: "bdeve-" + today, title: `Teenz Nation: birthday tomorrow (${list.length})`,
          body: `Tomorrow is the birthday of: ${who}.\n\nGet a message or a call ready. ${link}` }
      : { key: "bdam-" + today, title: `Teenz Nation: birthday today! (${list.length})`,
          body: `Today is the birthday of: ${who}.\n\nSend them a message this morning. ${link}` };
  }
  throw new Error("Unknown mode: " + mode);
}

async function main() {
  const data = await rpc("app_list", { p_code: CODE });
  const msg = build(data.teens || [], data.followups || []);
  if (!msg) { console.log("Nothing to send for", mode); return; }
  if (E.DRY_RUN) { console.log(msg.title + "\n" + msg.body); return; }
  if (!FORCE && !(await rpc("app_log_try", { p_code: CODE, p_key: msg.key }))) { console.log("Already sent:", msg.key); return; }

  const subs = await rpc("app_sub_list", { p_code: CODE });
  const emails = [...new Set(subs.map((s) => (s.email || "").trim().toLowerCase()).filter(Boolean))];
  const pushes = subs.filter((s) => s.push && s.push.endpoint);
  console.log(`${msg.key}: ${emails.length} email(s), ${pushes.length} push device(s)`);
  let ok = 0;

  if (emails.length && E.GMAIL_USER && E.GMAIL_APP_PASSWORD) {
    const tx = nodemailer.createTransport({ service: "gmail", auth: { user: E.GMAIL_USER, pass: E.GMAIL_APP_PASSWORD } });
    try {
      await tx.sendMail({ from: `Teenz Nation <${E.GMAIL_USER}>`, to: E.GMAIL_USER, bcc: emails, subject: msg.title, text: msg.body });
      ok += emails.length;
    } catch (e) { console.error("Email failed:", e.message); }
  } else if (emails.length) console.log("Email is not set up (GMAIL_USER / GMAIL_APP_PASSWORD missing).");

  if (pushes.length && E.VAPID_PUBLIC_KEY && E.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails("mailto:" + (E.GMAIL_USER || "admin@example.com"), E.VAPID_PUBLIC_KEY, E.VAPID_PRIVATE_KEY);
    const payload = JSON.stringify({ title: msg.title, body: msg.body.split("\n\n")[0], url: APP_URL });
    for (const s of pushes) {
      try { await webpush.sendNotification(s.push, payload); ok++; }
      catch (e) {
        console.error("Push failed:", e.statusCode || e.message);
        if (e.statusCode === 404 || e.statusCode === 410) await rpc("app_sub_remove", { p_code: CODE, p_id: s.id }).catch(() => {});
      }
    }
  }

  if (!ok && (emails.length || pushes.length)) {
    await rpc("app_log_clear", { p_code: CODE, p_key: msg.key }).catch(() => {});
    throw new Error("Nothing could be delivered; will retry on the next run.");
  }
  console.log("Delivered to", ok, "recipient(s).");
}
main().catch((e) => { console.error(e); process.exit(1); });
