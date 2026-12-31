// 人工・日当計算ツール — 公開デモ版
//
// 実運用版の画面・計算ロジックを、架空データだけで再現したものです。
// バックエンドはありません：データはブラウザ内（localStorage）にのみ
// 保存され、スプレッドシート連携はモック表示です。認証もデモ用の
// 固定アカウントのみで、実運用のハッシュ保存・ロック・サーバー側
// 認可は含まれません。

"use strict";

// ---- 架空のサンプルデータ（一般化した単価） ----
const RATES = { single: 8000, double: 16000, triple: 22000, night: 18000, overtimePer30: 800 };
const CATEGORY_LABEL = { single: "シングル", double: "ダブル", triple: "トリプル", night: "夜勤", hourly: "時給" };
const STATUS_LABEL = { niage: "荷揚げ", cleaning: "清掃" };
const APPROVAL_LABEL = {
  working: "勤務中", on_break: "休憩中", submitted: "申請済み",
  approved: "承認済み", rejected: "差し戻し",
};
const DEMO_ADMIN = { id: "admin", password: "demo1234" };

const seed = () => ({
  staff: [
    { id: 1, name: "佐藤 健", status: "niage", hourlyRate: null, pin: "111111", active: true },
    { id: 2, name: "鈴木 花", status: "cleaning", hourlyRate: 1200, pin: "222222", active: true },
    { id: 3, name: "高橋 凛", status: "cleaning", hourlyRate: 1250, pin: "333333", active: true },
  ],
  records: [
    {
      id: 1, staffId: 1, date: todayStr(-1), category: "double",
      startTime: "08:00", endTime: "17:00", breakMinutes: 60,
      overtimeMinutes: 30, transport: 600, other: 0, otherLabel: "",
      repayment: 0, memo: "サンプル現場A", status: "approved", rejectReason: "",
    },
    {
      id: 2, staffId: 2, date: todayStr(-1), category: "hourly",
      startTime: "09:00", endTime: "15:00", breakMinutes: 30,
      overtimeMinutes: 0, transport: 400, other: 0, otherLabel: "",
      repayment: 0, memo: "サンプル清掃先B", status: "approved", rejectReason: "",
    },
  ],
  advances: [
    { id: 1, staffId: 1, date: todayStr(-7), amount: 30000, daily: 5000, memo: "サンプル前借り", repaid: 10000 },
  ],
  photoReports: [
    {
      id: 1, recordId: 1, staffId: 1, kind: "before", siteName: "サンプル現場A",
      progress: 0, note: "作業前（サンプル）", capturedAt: `${todayStr(-1)} 08:05`,
      reviewed: true, image: "",
    },
    {
      id: 2, recordId: 1, staffId: 1, kind: "after", siteName: "サンプル現場A",
      progress: 100, note: "搬入完了（サンプル）", capturedAt: `${todayStr(-1)} 16:50`,
      reviewed: true, image: "",
    },
    {
      id: 3, recordId: 2, staffId: 2, kind: "after", siteName: "サンプル清掃先B",
      progress: 80, note: "残りは窓のみ（サンプル）", capturedAt: `${todayStr(-1)} 14:40`,
      reviewed: false, image: "",
    },
  ],
  nextRecordId: 3,
  nextStaffId: 4,
  nextAdvanceId: 2,
  nextPhotoId: 4,
});

// ---- 言語切替（ワーカー画面：日本語 / やさしい日本語 / English） ----
// 表示の好みとしてブラウザにだけ保存し、スタッフ属性にはしません。
const LANGS = [
  { key: "ja", label: "日本語" },
  { key: "easy", label: "やさしい日本語" },
  { key: "en", label: "English" },
];
let lang = "ja";
try {
  const saved = localStorage.getItem("workforce-demo-lang");
  if (LANGS.some((l) => l.key === saved)) lang = saved;
} catch { /* ignore */ }
const DICT = {
  ja: {
    logout: "ログアウト", tabPunch: "打刻・申請", tabStatement: "自分の明細",
    clockIn: "出勤", breakStart: "休憩開始", breakEnd: "休憩終了", clockOut: "退勤",
    working: "勤務中", onBreak: "休憩中", finished: "本日は退勤済み", notStarted: "未出勤",
    photoReports: "写真報告", before: "ビフォー", after: "アフター",
    yourRecords: "あなたの記録", chooseName: "名前を選んでください", login: "ログイン",
  },
  easy: {
    logout: "おわる（ログアウト）", tabPunch: "しごとの じかん", tabStatement: "わたしの おかね",
    clockIn: "しごと はじめる", breakStart: "やすむ", breakEnd: "しごと つづける",
    clockOut: "しごと おわる", working: "しごとちゅう", onBreak: "やすみちゅう",
    finished: "きょうの しごとは おわりました", notStarted: "まだ はじめていません",
    photoReports: "しゃしん ほうこく", before: "まえ（ビフォー）", after: "あと（アフター）",
    yourRecords: "あなたの きろく", chooseName: "なまえを えらんでください", login: "はいる",
  },
  en: {
    logout: "Log out", tabPunch: "Clock in / Apply", tabStatement: "My statement",
    clockIn: "Clock in", breakStart: "Start break", breakEnd: "End break",
    clockOut: "Clock out", working: "Working", onBreak: "On break",
    finished: "Finished for today", notStarted: "Not clocked in",
    photoReports: "Photo reports", before: "Before", after: "After",
    yourRecords: "Your records", chooseName: "Choose your name", login: "Log in",
  },
};
const t = () => DICT[lang] || DICT.ja;
function langSwitcher() {
  return `<div class="row" role="group" aria-label="Language / 言語">
    ${LANGS.map((l) => `<button class="chip" data-action="lang" data-value="${l.key}"
      aria-pressed="${lang === l.key}">${l.label}</button>`).join("")}
  </div>`;
}
// サンプル写真は外部画像を使わず、SVGプレースホルダーを生成します。
function samplePhoto(report) {
  if (report.image) return report.image;
  const label = report.kind === "before" ? "BEFORE" : "AFTER";
  const color = report.kind === "before" ? "#5b6b7f" : "#177245";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">`
    + `<rect width="640" height="360" fill="${color}"/>`
    + `<text x="320" y="170" font-size="44" font-weight="bold" fill="#ffffff" text-anchor="middle">${label}</text>`
    + `<text x="320" y="220" font-size="24" fill="#ffffff" text-anchor="middle">${esc(report.siteName)} ${report.progress}%</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
const photosOf = (recordId) => (db.photoReports || []).filter((p) => p.recordId === recordId);

function todayStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nowTime() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

let db;
try {
  db = JSON.parse(localStorage.getItem("workforce-demo") || "null") || seed();
} catch {
  db = seed();
}
if (!Array.isArray(db.photoReports)) {
  const fresh = seed();
  db.photoReports = fresh.photoReports;
  db.nextPhotoId = fresh.nextPhotoId;
}
function save() {
  try { localStorage.setItem("workforce-demo", JSON.stringify(db)); } catch { /* ignore */ }
}

let session = null; // { role: "admin" } | { role: "worker", staffId }
let view = { tab: "today", month: todayStr().slice(0, 7), notice: "", error: "" };

const app = document.getElementById("app");
const yen = (n) => `¥${Math.round(n).toLocaleString("ja-JP")}`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));
const staffOf = (id) => db.staff.find((s) => s.id === id);

function laborMinutes(r) {
  if (!r.startTime || !r.endTime) return null;
  const [sh, sm] = r.startTime.split(":").map(Number);
  const [eh, em] = r.endTime.split(":").map(Number);
  let span = eh * 60 + em - (sh * 60 + sm);
  if (span <= 0) span += 24 * 60;
  return span - (r.breakMinutes || 0);
}
function baseAmount(r) {
  const member = staffOf(r.staffId);
  if (r.category === "hourly") {
    const min = laborMinutes(r);
    return min && min > 0 ? Math.round((min / 60) * (member?.hourlyRate || 0)) : 0;
  }
  return RATES[r.category] || 0;
}
function amounts(r) {
  const base = baseAmount(r);
  const overtime = Math.round((r.overtimeMinutes || 0) / 30) * RATES.overtimePer30;
  const gross = base + overtime + (r.transport || 0) + (r.other || 0);
  return { base, overtime, gross, net: gross - (r.repayment || 0) };
}
function minutesLabel(min) {
  if (min == null) return "—";
  const h = Math.floor(min / 60), m = min % 60;
  return h > 0 ? `${h}時間${m ? `${m}分` : ""}` : `${m}分`;
}
function dateLabel(date) {
  const d = new Date(`${date}T00:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${"日月火水木金土"[d.getDay()]}）`;
}

// ---- 共通パーツ ----
function recordCard(r, isAdmin) {
  const member = staffOf(r.staffId);
  const a = amounts(r);
  const labor = laborMinutes(r);
  return `
  <li class="record">
    <div style="display:flex;justify-content:space-between;gap:8px">
      <strong class="num">${dateLabel(r.date)} ${esc(member?.name)}
        <span class="badge">${STATUS_LABEL[member?.status]}・${CATEGORY_LABEL[r.category]}</span>
      </strong>
      <strong class="num" style="font-size:18px">${yen(a.net)}</strong>
    </div>
    <div class="dim num" style="margin-top:4px">
      <span class="badge ${r.status}">${APPROVAL_LABEL[r.status]}</span>
      ${r.startTime ? `開始${r.startTime}` : ""}${r.endTime ? ` 終了${r.endTime}` : ""}
      ${r.breakMinutes ? ` 休憩${minutesLabel(r.breakMinutes)}` : ""}
      ${labor != null ? ` 実労働${minutesLabel(labor)}` : ""}
      <span class="badge">シート同期（モック）済み</span>
    </div>
    <p class="dim num" style="margin:4px 0">
      基本${yen(a.base)}${a.overtime ? `・残業${yen(a.overtime)}` : ""}
      ${r.transport ? `・交通費${yen(r.transport)}` : ""}
      ${r.other ? `・${esc(r.otherLabel || "その他")}${yen(r.other)}` : ""}
      ${r.repayment ? `・前借り返済−${yen(r.repayment)}` : ""}
      ${r.memo ? `　${esc(r.memo)}` : ""}
    </p>
    ${r.status === "rejected" && r.rejectReason
      ? `<p class="error">差し戻し理由：${esc(r.rejectReason)}</p>` : ""}
    <div class="row" style="margin-top:8px">
      ${isAdmin && r.status === "submitted" ? `
        <button class="good" data-action="approve" data-id="${r.id}">承認する</button>
        <button data-action="reject" data-id="${r.id}">差し戻し</button>` : ""}
      ${(isAdmin || r.status !== "approved")
        ? `<button data-action="edit" data-id="${r.id}">修正</button>` : ""}
      <button data-action="toggle-photos" data-id="${r.id}"
        aria-expanded="${view.photoRecordId === r.id}">
        ${t().photoReports}${photosOf(r.id).length ? ` ${photosOf(r.id).length}件` : ""}
        ${isAdmin && photosOf(r.id).some((p) => !p.reviewed) ? " ●" : ""}</button>
      ${(isAdmin || r.status !== "approved")
        ? `<button data-action="delete" data-id="${r.id}">取消</button>` : ""}
    </div>
    ${view.photoRecordId === r.id ? photoPanel(r, isAdmin) : ""}
  </li>`;
}

function photoPanel(r, isAdmin) {
  const rows = photosOf(r.id);
  const canModify = isAdmin || r.status !== "approved";
  return `
  <div style="border-top:1px solid var(--border);margin-top:12px;padding-top:12px">
    ${rows.length === 0 ? `<p class="dim">写真報告はまだありません。</p>` : ""}
    <ul class="plain">
      ${rows.map((p) => `
        <li style="display:flex;gap:12px;margin-bottom:12px">
          <img src="${samplePhoto(p)}" alt="${esc(p.siteName)} ${p.kind === "before" ? t().before : t().after}"
            style="width:96px;height:96px;object-fit:cover;border-radius:10px">
          <div style="flex:1;font-size:14px">
            <strong>${p.kind === "before" ? t().before : t().after}
              ${p.siteName ? esc(p.siteName) : ""}</strong>
            <span class="badge">${p.reviewed ? "確認済み" : "未確認"}</span>
            <div style="display:flex;align-items:center;gap:8px;margin-top:4px">
              <div style="flex:1;height:10px;background:var(--surface-alt,#e3e9f1);border-radius:999px;overflow:hidden">
                <div style="height:100%;width:${p.progress}%;background:var(--good,#177245)"></div>
              </div>
              <strong class="num">${p.progress}%</strong>
            </div>
            ${p.note ? `<p style="margin:4px 0">${esc(p.note)}</p>` : ""}
            <p class="dim num" style="margin:2px 0">撮影 ${esc(p.capturedAt)}</p>
            <div class="row">
              ${isAdmin && !p.reviewed
                ? `<button class="good" data-action="photo-reviewed" data-id="${p.id}">確認済みにする</button>` : ""}
              ${canModify
                ? `<button data-action="photo-delete" data-id="${p.id}">削除</button>` : ""}
            </div>
          </div>
        </li>`).join("")}
    </ul>
    <form data-form="photo" data-record="${r.id}" class="card" style="margin:0">
      <strong>写真を追加する</strong>
      <div class="grid2">
        <div><label>種類</label>
          <select name="kind">
            <option value="before">${t().before}</option>
            <option value="after" selected>${t().after}</option>
          </select></div>
        <div><label>進捗率（%）</label>
          <input type="number" name="progress" min="0" max="100" required placeholder="0〜100"></div>
      </div>
      <label>現場名</label>
      <input type="text" name="siteName" maxlength="80" value="${esc(r.memo)}" placeholder="例：サンプル現場">
      <label>進捗メモ</label>
      <input type="text" name="note" maxlength="500" placeholder="例：2階まで完了">
      <label>写真を選ぶ（任意・デモではブラウザ内にのみ保存）</label>
      <input type="file" name="photo" accept="image/jpeg,image/png,image/webp">
      <p class="dim">位置情報は保存されません。実運用版では縮小・EXIF除去して保存します（JPEG/PNG/WebP、5MB以下）。</p>
      <button type="submit" class="hot" style="width:100%">この写真を報告する</button>
    </form>
  </div>`;
}

function recordForm(member, initial, submitLabel) {
  const r = initial || {
    date: todayStr(), category: member.status === "cleaning" ? "hourly" : "double",
    startTime: "", endTime: "", breakMinutes: "", overtimeMinutes: 0,
    transport: "", other: "", otherLabel: "", repayment: "", memo: "",
  };
  const advance = db.advances.find((a) => a.staffId === member.id && a.amount - a.repaid > 0);
  return `
  <form data-form="record" data-staff="${member.id}" data-id="${initial?.id || ""}">
    <div class="grid2">
      <div><label>稼働日</label><input type="date" name="date" value="${r.date}" required></div>
      <div><label>交通費（円）</label><input type="number" name="transport" min="0" value="${r.transport || ""}" placeholder="0"></div>
    </div>
    ${member.status === "cleaning" ? `
      <div class="grid3">
        <div><label>開始</label><input type="time" name="startTime" value="${r.startTime || ""}" required></div>
        <div><label>終了</label><input type="time" name="endTime" value="${r.endTime || ""}" required></div>
        <div><label>休憩（分）</label><input type="number" name="breakMinutes" min="0" value="${r.breakMinutes ?? ""}" placeholder="30"></div>
      </div>
      <p class="dim">実労働時間 × 時給${yen(member.hourlyRate)} で計算します。</p>
    ` : `
      <label>区分（荷揚げ・日当）</label>
      <div class="grid4">
        ${["single", "double", "triple", "night"].map((c) => `
          <button type="button" class="cat" data-action="category" data-value="${c}"
            aria-pressed="${r.category === c}">${CATEGORY_LABEL[c]}<br>
            <small class="num">${yen(RATES[c])}</small></button>`).join("")}
      </div>
      <input type="hidden" name="category" value="${r.category}">
      <div class="grid3">
        <div><label>開始（任意）</label><input type="time" name="startTime" value="${r.startTime || ""}"></div>
        <div><label>終了（任意）</label><input type="time" name="endTime" value="${r.endTime || ""}"></div>
        <div><label>休憩（分）</label><input type="number" name="breakMinutes" min="0" value="${r.breakMinutes ?? ""}" placeholder="60"></div>
      </div>
    `}
    <div class="grid2">
      <div><label>残業（分）</label>
        <input type="number" name="overtimeMinutes" min="0" step="30" value="${r.overtimeMinutes || 0}"></div>
      <div><label>その他（円）</label>
        <input type="number" name="other" min="0" value="${r.other || ""}" placeholder="0"></div>
    </div>
    ${advance ? `
      <div class="card" style="border-color:var(--hot)">
        <strong>前借り返済</strong>
        <span class="dim num">残高 ${yen(advance.amount - advance.repaid)}</span>
        <label>今回差し引く額（円）</label>
        <input type="number" name="repayment" min="0" max="${advance.amount - advance.repaid}"
          value="${r.repayment || Math.min(advance.amount - advance.repaid, advance.daily || 0) || ""}">
      </div>` : `<input type="hidden" name="repayment" value="0">`}
    <label>現場・メモ</label>
    <input type="text" name="memo" maxlength="200" value="${esc(r.memo)}" placeholder="例：サンプル現場">
    <button type="submit" class="hot" style="width:100%;margin-top:16px;padding:16px;font-size:18px">
      ${submitLabel}</button>
  </form>`;
}

function submitRecord(form, asAdmin) {
  const fd = new FormData(form);
  const staffId = Number(form.dataset.staff);
  const member = staffOf(staffId);
  const id = form.dataset.id ? Number(form.dataset.id) : null;
  const record = {
    id: id || db.nextRecordId++,
    staffId,
    date: fd.get("date"),
    category: member.status === "cleaning" ? "hourly" : fd.get("category"),
    startTime: fd.get("startTime") || "",
    endTime: fd.get("endTime") || "",
    breakMinutes: Number(fd.get("breakMinutes") || 0),
    overtimeMinutes: Number(fd.get("overtimeMinutes") || 0),
    transport: Number(fd.get("transport") || 0),
    other: Number(fd.get("other") || 0),
    otherLabel: "",
    repayment: Number(fd.get("repayment") || 0),
    memo: String(fd.get("memo") || "").trim(),
    status: asAdmin ? "approved" : "submitted",
    rejectReason: "",
  };
  if (record.category === "hourly" && (laborMinutes(record) ?? 0) <= 0) {
    view.error = "実労働時間が0以下です。開始・終了・休憩を確認してください。";
    return false;
  }
  const advance = db.advances.find((a) => a.staffId === staffId && a.amount - a.repaid > 0);
  if (advance && record.repayment > 0) advance.repaid += record.repayment;
  if (id) {
    const i = db.records.findIndex((r) => r.id === id);
    db.records[i] = record;
  } else {
    db.records.push(record);
  }
  save();
  view.notice = `${member.name} ${dateLabel(record.date)} を${asAdmin ? "記録" : "申請"}しました。差引見込み ${yen(amounts(record).net)}（シート同期はモック）`;
  view.error = "";
  return true;
}

// ---- 画面 ----
function render() {
  if (!session) return renderLogin();
  if (session.role === "admin") return renderAdmin();
  return renderWorker();
}

function shell(title, tabs, body) {
  app.innerHTML = `
    <header class="bar">
      <strong>${esc(title)}</strong>
      <button data-action="logout">${session?.role === "worker" ? t().logout : "ログアウト"}</button>
    </header>
    ${session?.role === "worker"
      ? `<div style="display:flex;justify-content:flex-end;padding:8px 16px 0">${langSwitcher()}</div>`
      : ""}
    <main>
      <nav class="tabs" aria-label="画面切り替え">
        ${tabs.map((t) => `
          <button data-action="tab" data-value="${t.key}"
            aria-pressed="${view.tab === t.key}">${t.label}</button>`).join("")}
      </nav>
      ${view.notice ? `<p class="notice" role="status">${esc(view.notice)}</p>` : ""}
      ${view.error ? `<p class="error" role="alert">${esc(view.error)}</p>` : ""}
      ${body}
    </main>`;
}

function renderLogin() {
  const mode = view.loginMode || "worker";
  app.innerHTML = `
  <main class="narrow">
    <div style="display:flex;justify-content:flex-end">${langSwitcher()}</div>
    <h1>人工・日当計算ツール（デモ）</h1>
    <p class="dim">架空データによる公開デモです。管理者もワーカーも、
      この同じアプリでログインして使う想定です。</p>
    <section class="card">
      <div class="row" role="tablist" aria-label="ログイン種別">
        <button data-action="login-mode" data-value="worker"
          class="${mode === "worker" ? "primary" : ""}">ワーカー</button>
        <button data-action="login-mode" data-value="admin"
          class="${mode === "admin" ? "primary" : ""}">管理者</button>
      </div>
      ${view.error ? `<p class="error" role="alert">${esc(view.error)}</p>` : ""}
      ${mode === "worker" ? `
        <form data-form="login-worker">
          <label>${t().chooseName}</label>
          <div class="row">
            ${db.staff.filter((s) => s.active).map((s) => `
              <button type="button" class="chip" data-action="pick-worker"
                data-id="${s.id}" aria-pressed="${view.pickId === s.id}">
                ${esc(s.name)} <small>${STATUS_LABEL[s.status]}</small></button>`).join("")}
          </div>
          <label>6桁PIN（デモ：111111 / 222222 / 333333）</label>
          <input name="pin" inputmode="numeric" maxlength="6" required
            style="text-align:center;font-size:24px;letter-spacing:.5em" placeholder="••••••">
          <button type="submit" class="hot" style="width:100%;margin-top:16px;padding:16px">
            ${t().login}</button>
        </form>` : `
        <form data-form="login-admin">
          <label>管理者ID（デモ：admin）</label>
          <input name="adminId" autocomplete="username" required>
          <label>パスワード（デモ：demo1234）</label>
          <input name="password" type="password" autocomplete="current-password" required>
          <button type="submit" class="hot" style="width:100%;margin-top:16px;padding:16px">
            管理者ログイン</button>
        </form>`}
    </section>
  </main>`;
}

function monthNav() {
  return `
  <div style="display:flex;justify-content:space-between;align-items:center;margin-top:16px">
    <button data-action="month" data-value="-1">← 前月</button>
    <strong class="num">${view.month.replace("-", "年")}月</strong>
    <button data-action="month" data-value="1">翌月 →</button>
  </div>`;
}

function statementBody(rows, isAdmin) {
  const totalNet = rows.reduce((s, r) => s + amounts(r).net, 0);
  const groups = [...new Set(rows.map((r) => r.staffId))].map((id) => ({
    member: staffOf(id),
    rows: rows.filter((r) => r.staffId === id),
  }));
  return `
    ${monthNav()}
    <div class="hero">
      <div style="opacity:.8">${isAdmin ? "全ワーカー合計" : "あなたの合計"}</div>
      <div class="big num">差引 ${yen(totalNet)}</div>
      <div class="num" style="opacity:.8">${rows.length}件</div>
    </div>
    ${groups.length === 0 ? `<p class="dim" style="text-align:center;padding:32px">この月の記録はまだありません。</p>` : ""}
    ${groups.map((g) => `
      <article class="card">
        <div style="display:flex;justify-content:space-between">
          <strong>${esc(g.member?.name)} <span class="dim">稼働${g.rows.length}日</span></strong>
          <strong class="num" style="color:var(--good);font-size:22px">
            ${yen(g.rows.reduce((s, r) => s + amounts(r).net, 0))}</strong>
        </div>
        <ul class="plain">
          ${g.rows.map((r) => `
            <li class="num" style="display:flex;justify-content:space-between;padding:8px 0;border-top:1px solid var(--border)">
              <span>${dateLabel(r.date)} ${CATEGORY_LABEL[r.category]}
                <span class="badge ${r.status}">${APPROVAL_LABEL[r.status]}</span>
                <span class="dim">${r.memo ? esc(r.memo) : ""}</span></span>
              <strong>${yen(amounts(r).net)}</strong>
            </li>`).join("")}
        </ul>
      </article>`).join("")}
    <p class="dim">※源泉所得税・社会保険料などの法定控除は含みません。</p>`;
}

function renderAdmin() {
  const unreviewedPhotos = (db.photoReports || []).filter((p) => !p.reviewed).length;
  const tabs = [
    { key: "today", label: "本日" }, { key: "entry", label: "稼働入力" },
    { key: "photos", label: unreviewedPhotos ? `写真報告 (${unreviewedPhotos})` : "写真報告" },
    { key: "statement", label: "明細・集計" }, { key: "advances", label: "前借り" },
    { key: "settings", label: "設定" },
  ];
  let body = "";
  if (view.tab === "today") {
    const today = db.records.filter((r) => r.date === todayStr());
    const submitted = today.filter((r) => r.status === "submitted");
    body = `
      <div class="hero">
        <div style="opacity:.8">本日 ${dateLabel(todayStr())} の稼働</div>
        <div class="big num">支給見込み ${yen(today.reduce((s, r) => s + amounts(r).net, 0))}</div>
        <div class="num" style="opacity:.8">${today.length}件${submitted.length ? `／承認待ち ${submitted.length}件` : ""}</div>
      </div>
      <div class="grid3" style="margin-top:12px;text-align:center">
        <div class="card" style="margin:0"><div class="big num">${db.records.filter((r) => r.status === "submitted").length}</div>
          <div class="dim"><strong>承認待ち</strong></div></div>
        <div class="card" style="margin:0"><div class="big num">0</div>
          <div class="dim"><strong>シート未同期（モック）</strong></div></div>
        <div class="card" style="margin:0"><div class="big num">${unreviewedPhotos}</div>
          <div class="dim"><strong>写真未確認</strong></div></div>
      </div>
      ${(() => {
        const noPin = db.staff.filter((x) => x.active && !x.pin);
        const items = [];
        if (noPin.length) items.push(`PIN未発行：${noPin.map((x) => esc(x.name)).join("、")}にPINを発行する（設定タブ）`);
        if (unreviewedPhotos) items.push(`写真報告の未確認 ${unreviewedPhotos}件を見る（写真報告タブ）`);
        return items.length ? `<section class="card" style="border-color:var(--hot)">
          <strong>次にやること</strong>
          <ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul></section>` : "";
      })()}
      <section class="card">
        <strong>スプレッドシート連携（モック）</strong>
        <p class="dim">実運用版では稼働記録が1件1行で連携専用シートへ自動反映されます。
          デモでは外部送信しません。</p>
        <button data-action="mock-sync">未同期を再送する（モック）</button>
      </section>
      <h2>ワーカーの状態</h2>
      <ul class="plain">
        ${db.staff.filter((s) => s.active).map((s) => {
          const own = today.filter((r) => r.staffId === s.id);
          const cur = own[own.length - 1];
          const state = !cur ? "未出勤"
            : cur.status === "working" ? "勤務中"
            : cur.status === "on_break" ? "休憩中"
            : cur.status === "submitted" ? "退勤済み・承認待ち"
            : cur.status === "approved" ? "退勤済み・承認済み" : "差し戻し";
          return `<li class="record" style="display:flex;justify-content:space-between">
            <strong>${esc(s.name)} <span class="dim">${STATUS_LABEL[s.status]}</span></strong>
            <span class="num"><strong>${state}</strong>
            ${cur ? `<span class="dim">実労働${minutesLabel(laborMinutes(cur))}／休憩${minutesLabel(cur.breakMinutes)}／${yen(amounts(cur).net)}</span>` : ""}
            </span></li>`;
        }).join("")}
      </ul>
      <h2>本日の記録（${today.length}件）</h2>
      <ul class="plain">${[...today].reverse().map((r) => recordCard(r, true)).join("")}</ul>`;
  } else if (view.tab === "entry") {
    const member = staffOf(view.entryStaffId) || db.staff.find((s) => s.active);
    const editing = view.editingId ? db.records.find((r) => r.id === view.editingId) : null;
    const monthRows = db.records.filter((r) => r.date.startsWith(view.month));
    body = `
      <section class="card">
        <h2>${editing ? "記録を修正" : "管理者として稼働を入力（承認済みになります）"}</h2>
        <label>ワーカー</label>
        <div class="row">
          ${db.staff.filter((s) => s.active).map((s) => `
            <button class="chip" data-action="entry-staff" data-id="${s.id}"
              aria-pressed="${member?.id === s.id}">${esc(s.name)}
              <small>${STATUS_LABEL[s.status]}</small></button>`).join("")}
        </div>
        ${member ? recordForm(member, editing, editing ? "修正を保存する" : "この内容で記録する") : ""}
      </section>
      ${monthNav()}
      <h3>この月の記録（${monthRows.length}件）</h3>
      <ul class="plain">${[...monthRows].reverse().map((r) => recordCard(r, true)).join("")}</ul>`;
  } else if (view.tab === "photos") {
    const staffFilter = view.photoStaffId || null;
    const siteQuery = (view.photoSite || "").trim();
    const rows = (db.photoReports || [])
      .filter((p) => (!staffFilter || p.staffId === staffFilter)
        && (!siteQuery || p.siteName.includes(siteQuery)))
      .slice().reverse();
    body = `
      <h2>写真報告・進捗管理</h2>
      <p class="dim">撮影日時と現場名を保持しているので、SNS素材への転用にも使えます（位置情報は保存していません）。</p>
      <form data-form="photo-filter">
        <div class="grid2">
          <div><label>ワーカー</label>
            <select name="staffId">
              <option value="">全員</option>
              ${db.staff.map((x) => `<option value="${x.id}"
                ${staffFilter === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}
            </select></div>
          <div><label>現場名で検索</label>
            <input type="text" name="site" value="${esc(siteQuery)}" placeholder="例：サンプル現場"></div>
        </div>
        <button type="submit" style="margin-top:8px">絞り込む</button>
      </form>
      <p><strong class="num">${rows.length}件</strong>
        ${rows.some((p) => !p.reviewed) ? `<span class="dim">（未確認 ${rows.filter((p) => !p.reviewed).length}件）</span>` : ""}</p>
      ${rows.length === 0 ? `<p class="dim" style="text-align:center;padding:32px">条件に合う写真報告はまだありません。</p>` : ""}
      <ul class="plain">
        ${rows.map((p) => {
          const record = db.records.find((r) => r.id === p.recordId);
          return `<li class="record">
            <img src="${samplePhoto(p)}" alt="${esc(p.siteName)} ${p.kind === "before" ? "ビフォー" : "アフター"}写真"
              style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:10px">
            <p style="margin:8px 0 2px"><strong>${p.kind === "before" ? "ビフォー" : "アフター"}
              ${p.siteName ? esc(p.siteName) : ""}</strong>
              <span class="badge">${p.reviewed ? "確認済み" : "未確認"}</span></p>
            <p class="dim num" style="margin:2px 0">${record ? dateLabel(record.date) : ""}
              ${esc(staffOf(p.staffId)?.name)}・撮影 ${esc(p.capturedAt)}</p>
            <div style="display:flex;align-items:center;gap:8px;margin-top:4px">
              <div style="flex:1;height:10px;background:var(--surface-alt,#e3e9f1);border-radius:999px;overflow:hidden">
                <div style="height:100%;width:${p.progress}%;background:var(--good,#177245)"></div>
              </div>
              <strong class="num">${p.progress}%</strong>
            </div>
            ${p.note ? `<p style="margin:4px 0">${esc(p.note)}</p>` : ""}
            ${!p.reviewed
              ? `<button class="good" data-action="photo-reviewed" data-id="${p.id}">確認済みにする</button>` : ""}
          </li>`;
        }).join("")}
      </ul>`;
  } else if (view.tab === "statement") {
    body = statementBody(db.records.filter((r) => r.date.startsWith(view.month)), true);
  } else if (view.tab === "advances") {
    body = `
      <div class="hero"><div style="opacity:.8">前借り残高 合計</div>
        <div class="big num">${yen(db.advances.reduce((s, a) => s + a.amount - a.repaid, 0))}</div></div>
      <section class="card">
        <h2>前借り（前払い）を登録</h2>
        <form data-form="advance">
          <label>ワーカー</label>
          <select name="staffId">${db.staff.filter((s) => s.active)
            .map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select>
          <div class="grid2">
            <div><label>金額（円）</label><input type="number" name="amount" min="1" required placeholder="30000"></div>
            <div><label>1日あたり返済予定（円）</label><input type="number" name="daily" min="0" placeholder="5000"></div>
          </div>
          <button type="submit" class="hot" style="width:100%;margin-top:16px">前借りを登録する</button>
        </form>
      </section>
      <ul class="plain">
        ${db.advances.map((a) => `
          <li class="record">
            <div style="display:flex;justify-content:space-between">
              <strong class="num">${esc(staffOf(a.staffId)?.name)}　${dateLabel(a.date)} ${yen(a.amount)}</strong>
              <strong class="num">残高 ${yen(a.amount - a.repaid)}</strong>
            </div>
            <p class="dim num">返済済み ${yen(a.repaid)}${a.daily ? `・1日${yen(a.daily)}ずつ` : ""}　${esc(a.memo)}</p>
          </li>`).join("")}
      </ul>`;
  } else {
    body = `
      <section class="card">
        <h2>区分単価（サンプル）</h2>
        <p class="dim num">シングル${yen(RATES.single)}／ダブル${yen(RATES.double)}／
          トリプル${yen(RATES.triple)}／夜勤${yen(RATES.night)}／残業${yen(RATES.overtimePer30)}（30分）</p>
      </section>
      <section class="card">
        <h2>ワーカーを追加</h2>
        <form data-form="staff">
          <label>名前</label><input name="name" required maxlength="40" placeholder="例：山田 太郎">
          <label>ステータス</label>
          <select name="status">
            <option value="niage">荷揚げ（日当制）</option>
            <option value="cleaning">清掃（時給制）</option>
          </select>
          <label>時給（清掃の場合・円）</label>
          <input type="number" name="hourlyRate" min="0" placeholder="1200">
          <button type="submit" class="hot" style="width:100%;margin-top:16px">ワーカーを追加</button>
        </form>
      </section>
      <h3>ワーカー一覧（${db.staff.length}名）</h3>
      <ul class="plain">
        ${db.staff.map((s) => `
          <li class="record">
            <strong class="${s.active ? "" : "dim"}">${esc(s.name)}</strong>
            <span class="dim">${STATUS_LABEL[s.status]}
              ${s.status === "cleaning" ? `時給${yen(s.hourlyRate)}` : ""}
              ・PIN ${s.pin ? "発行済み" : "未発行"}${s.active ? "" : "・退職"}</span>
            <div class="row" style="margin-top:8px">
              <button data-action="issue-pin" data-id="${s.id}">${s.pin ? "PIN再発行" : "PIN発行"}</button>
              <button data-action="toggle-active" data-id="${s.id}">${s.active ? "退職にする" : "在籍に戻す"}</button>
            </div>
          </li>`).join("")}
      </ul>
      <p class="dim">デモのためPINは画面表示のみです。実運用版ではハッシュ保存され、
        再発行で旧PINは無効化されます。</p>`;
  }
  shell("管理者", tabs, body);
}

function renderWorker() {
  const member = staffOf(session.staffId);
  const tabs = [
    { key: "punch", label: t().tabPunch },
    { key: "statement", label: t().tabStatement },
  ];
  if (!tabs.some((t) => t.key === view.tab)) view.tab = "punch";
  let body = "";
  if (view.tab === "statement") {
    body = statementBody(
      db.records.filter((r) => r.staffId === member.id && r.date.startsWith(view.month)),
      false,
    );
  } else {
    const today = db.records.filter((r) => r.staffId === member.id && r.date === todayStr());
    const current = today.find((r) => r.status === "working" || r.status === "on_break");
    const editing = view.editingId ? db.records.find((r) => r.id === view.editingId) : null;
    const monthRows = db.records.filter(
      (r) => r.staffId === member.id && r.date.startsWith(view.month),
    );
    body = `
      <div class="hero">
        <div style="opacity:.8">${esc(member.name)}（${STATUS_LABEL[member.status]}${
          member.status === "cleaning" ? `・時給${yen(member.hourlyRate)}` : "・日当制"}）</div>
        <div class="big">${current
          ? (current.status === "on_break" ? t().onBreak : t().working)
          : today.length ? t().finished : t().notStarted}</div>
        ${current ? `<div class="num" style="opacity:.9">開始 ${current.startTime}／
          休憩 ${minutesLabel(current.breakMinutes)}</div>` : ""}
      </div>
      <div class="row" style="margin-top:16px">
        ${!current ? `<button class="hot punch" data-action="punch" data-value="clock_in">${t().clockIn}</button>` : ""}
        ${current?.status === "working" ? `
          <button class="punch" data-action="punch" data-value="break_start">${t().breakStart}</button>
          <button class="hot punch" data-action="punch" data-value="clock_out">${t().clockOut}</button>` : ""}
        ${current?.status === "on_break" ? `
          <button class="primary punch" data-action="punch" data-value="break_end">${t().breakEnd}</button>
          <button class="hot punch" data-action="punch" data-value="clock_out">${t().clockOut}</button>` : ""}
      </div>
      <p class="dim">退勤を押すと申請済みになり、管理者が承認します。</p>
      <button data-action="toggle-manual" style="width:100%">
        ${view.showManual ? "手入力申請を閉じる" : "押し忘れた日を手入力で申請する"}</button>
      ${view.showManual ? `
        <section class="card"><h2>手入力申請（${STATUS_LABEL[member.status]}）</h2>
          ${recordForm(member, null, "この内容で申請する")}</section>` : ""}
      ${editing ? `
        <section class="card"><h2>${dateLabel(editing.date)} の記録を修正して再申請</h2>
          ${recordForm(member, editing, "修正して再申請する")}</section>` : ""}
      ${monthNav()}
      <h3>${t().yourRecords}（${monthRows.length}件）</h3>
      <ul class="plain">${[...monthRows].reverse().map((r) => recordCard(r, false)).join("")}</ul>`;
  }
  shell(`${member.name}（${STATUS_LABEL[member.status]}）`, tabs, body);
}

// ---- イベント ----
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const { action, value, id } = btn.dataset;
  view.error = "";
  if (action === "login-mode") { view.loginMode = value; }
  if (action === "lang") {
    lang = value;
    try { localStorage.setItem("workforce-demo-lang", lang); } catch { /* ignore */ }
  }
  if (action === "toggle-photos") {
    view.photoRecordId = view.photoRecordId === Number(id) ? null : Number(id);
  }
  if (action === "photo-reviewed") {
    const p = (db.photoReports || []).find((x) => x.id === Number(id));
    if (p) { p.reviewed = true; save(); view.notice = "写真報告を確認済みにしました。"; }
  }
  if (action === "photo-delete") {
    db.photoReports = (db.photoReports || []).filter((x) => x.id !== Number(id));
    save();
    view.notice = "写真報告を削除しました。";
  }
  if (action === "pick-worker") { view.pickId = Number(id); }
  if (action === "logout") { session = null; view = { tab: "today", month: todayStr().slice(0, 7), notice: "", error: "" }; }
  if (action === "tab") { view.tab = value; view.notice = ""; view.editingId = null; }
  if (action === "month") {
    const [y, m] = view.month.split("-").map(Number);
    const d = new Date(y, m - 1 + Number(value), 1);
    view.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  if (action === "category") {
    const form = btn.closest("form");
    form.querySelector("[name=category]").value = value;
    form.querySelectorAll(".cat").forEach((c) =>
      c.setAttribute("aria-pressed", String(c.dataset.value === value)));
    return; // 再描画しない
  }
  if (action === "entry-staff") { view.entryStaffId = Number(id); view.editingId = null; }
  if (action === "toggle-manual") { view.showManual = !view.showManual; }
  if (action === "mock-sync") { view.notice = "シート同期（モック）が完了しました。実送信はしていません。"; }
  if (action === "approve" || action === "reject" || action === "delete" || action === "edit") {
    const r = db.records.find((x) => x.id === Number(id));
    if (r && action === "approve") {
      r.status = "approved";
      photosOf(r.id).forEach((p) => { p.reviewed = true; });
      view.notice = "承認しました（シート同期はモック）。";
    }
    if (r && action === "reject") {
      r.status = "rejected";
      photosOf(r.id).forEach((p) => { p.reviewed = true; });
      r.rejectReason = "時刻を確認してください（デモ）";
      view.notice = "差し戻しました。";
    }
    if (r && action === "delete") {
      db.records = db.records.filter((x) => x.id !== r.id);
      view.notice = "記録を取り消しました（実運用版ではシートに取消として残ります）。";
    }
    if (r && action === "edit") {
      view.editingId = r.id;
      view.entryStaffId = r.staffId;
      if (session.role === "admin") view.tab = "entry";
      window.scrollTo({ top: 0 });
    }
    save();
  }
  if (action === "punch") {
    const member = staffOf(session.staffId);
    const today = db.records.filter((r) => r.staffId === member.id && r.date === todayStr());
    const current = today.find((r) => r.status === "working" || r.status === "on_break");
    if (value === "clock_in" && !current) {
      db.records.push({
        id: db.nextRecordId++, staffId: member.id, date: todayStr(),
        category: member.status === "cleaning" ? "hourly" : "double",
        startTime: nowTime(), endTime: "", breakMinutes: 0, breakStartedAt: "",
        overtimeMinutes: 0, transport: 0, other: 0, otherLabel: "",
        repayment: 0, memo: "", status: "working", rejectReason: "",
      });
      view.notice = "出勤を記録しました。";
    } else if (current && value === "break_start") {
      current.status = "on_break";
      current.breakStartedAt = nowTime();
      view.notice = "休憩開始を記録しました。";
    } else if (current && value === "break_end") {
      current.breakMinutes += diffMinutes(current.breakStartedAt, nowTime());
      current.breakStartedAt = "";
      current.status = "working";
      view.notice = "休憩終了を記録しました。";
    } else if (current && value === "clock_out") {
      if (current.breakStartedAt) {
        current.breakMinutes += diffMinutes(current.breakStartedAt, nowTime());
        current.breakStartedAt = "";
      }
      current.endTime = nowTime();
      current.status = "submitted";
      view.notice = `退勤を記録し、申請しました。差引見込み ${yen(amounts(current).net)}（管理者の承認待ち）`;
    }
    save();
  }
  if (action === "issue-pin") {
    const s = staffOf(Number(id));
    s.pin = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
    view.notice = `${s.name} さんのPIN（デモ表示）：${s.pin}`;
    save();
  }
  if (action === "toggle-active") {
    const s = staffOf(Number(id));
    s.active = !s.active;
    save();
  }
  render();
});

function diffMinutes(from, to) {
  if (!from || !to) return 0;
  const [fh, fm] = from.split(":").map(Number);
  const [th, tm] = to.split(":").map(Number);
  return Math.max(0, th * 60 + tm - (fh * 60 + fm));
}

document.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target;
  const kind = form.dataset.form;
  const fd = new FormData(form);
  view.error = "";
  if (kind === "login-admin") {
    if (fd.get("adminId") === DEMO_ADMIN.id && fd.get("password") === DEMO_ADMIN.password) {
      session = { role: "admin" };
      view.tab = "today";
    } else {
      view.error = "管理者IDまたはパスワードが違います（デモ：admin / demo1234）";
    }
  }
  if (kind === "login-worker") {
    const member = staffOf(view.pickId);
    if (!member) view.error = "名前を選んでください";
    else if (!member.pin) view.error = "PINがまだ発行されていません。管理者に発行してもらってください";
    else if (fd.get("pin") !== member.pin) view.error = "PINが違います";
    else { session = { role: "worker", staffId: member.id }; view.tab = "punch"; }
  }
  if (kind === "record") {
    if (submitRecord(form, session.role === "admin")) {
      view.editingId = null;
      view.showManual = false;
    }
  }
  if (kind === "photo-filter") {
    view.photoStaffId = fd.get("staffId") ? Number(fd.get("staffId")) : null;
    view.photoSite = String(fd.get("site") || "");
  }
  if (kind === "photo") {
    const record = db.records.find((r) => r.id === Number(form.dataset.record));
    const progress = Number(fd.get("progress"));
    if (!record) view.error = "記録が見つかりません";
    else if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
      view.error = "進捗率は0〜100で入力してください";
    } else if (photosOf(record.id).length >= 12) {
      view.error = "写真は1つの記録に12枚までです";
    } else {
      const file = form.querySelector("[name=photo]")?.files?.[0];
      const addReport = (image) => {
        db.photoReports.push({
          id: db.nextPhotoId++, recordId: record.id, staffId: record.staffId,
          kind: fd.get("kind"), siteName: String(fd.get("siteName") || "").trim(),
          progress, note: String(fd.get("note") || "").trim(),
          capturedAt: `${todayStr()} ${nowTime()}`,
          reviewed: session.role === "admin", image,
        });
        save();
        view.notice = "写真報告を追加しました（デモ：ブラウザ内にのみ保存）。";
        render();
      };
      if (file && file.size > 0) {
        if (file.size > 5 * 1024 * 1024) {
          view.error = "写真は5MB以下にしてください";
        } else {
          const reader = new FileReader();
          reader.onload = () => addReport(String(reader.result || ""));
          reader.onerror = () => { view.error = "写真を読み込めませんでした"; render(); };
          reader.readAsDataURL(file);
          return; // 非同期で再描画する
        }
      } else {
        addReport("");
        return;
      }
    }
  }
  if (kind === "advance") {
    db.advances.push({
      id: db.nextAdvanceId++, staffId: Number(fd.get("staffId")),
      date: todayStr(), amount: Number(fd.get("amount")),
      daily: Number(fd.get("daily") || 0), memo: "", repaid: 0,
    });
    save();
    view.notice = "前借りを登録しました。";
  }
  if (kind === "staff") {
    const status = fd.get("status");
    db.staff.push({
      id: db.nextStaffId++, name: String(fd.get("name")).trim(), status,
      hourlyRate: status === "cleaning" ? Number(fd.get("hourlyRate") || 1200) : null,
      pin: "", active: true,
    });
    save();
    view.notice = "ワーカーを追加しました。一覧からPINを発行してください。";
  }
  render();
});

render();
