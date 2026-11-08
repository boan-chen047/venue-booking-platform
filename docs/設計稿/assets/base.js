// 場地預約平台 設計稿共用程式：頂端列、後台側欄、捲到才出現、切換畫面狀態（設計稿用）
const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="6" width="28" height="20" rx="4" fill="#2894FF"/><path d="M16 6v20M2 16h6M24 16h6M8 10v12M24 10v12" stroke="#fff" stroke-width="1.8" fill="none"/></svg>`;
const ICON = {
  overview: '<path d="M3 4h18v16H3zM3 9h18M9 9v11"/>', venue: '<path d="M3 6h18v12H3zM12 6v12M3 12h4M17 12h4"/>',
  pay: '<path d="M3 6h18v12H3zM3 10h18M7 15h4"/>', refund: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>',
  member: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>', notice: '<path d="M4 10v4h3l6 5V5L7 10zM17 9a4 4 0 0 1 0 6"/>',
  report: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', log: '<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3"/>'
};

// 顧客端頂端列：<header data-top="guest|member">
document.querySelectorAll("header[data-top]").forEach(h => {
  const member = h.dataset.top === "member";
  h.className = "top";
  h.innerHTML = `<div class="wrap"><a class="brand" href="首頁設計稿.html">${LOGO}場地預約</a>
    ${member ? `<button class="who" type="button">王小明<span class="av">王</span></button>` : `<button class="btn btn-primary" style="--btn-w:88px;--btn-h:44px;border-radius:999px;background:#12253F">登入</button>`}</div>`;
});

// 顧客端頁尾：有頂端列的頁面都加
if (document.querySelector("header[data-top]")) {
  const f = document.createElement("footer");
  f.className = "foot-site";
  f.innerHTML = `<div class="wrap">
    <div><a class="brand" href="首頁設計稿.html">${LOGO}場地預約</a><p>線上查空檔、預約、付款，前一天晚上 LINE 提醒你。</p></div>
    <div><h3>場館資訊</h3><ul><li>開放時間 09:00–21:00</li><li>電話 03-123-4567</li><li>新竹市東區運動路 100 號</li></ul></div>
    <div><h3>說明</h3><ul><li><a href="#">隱私權說明</a></li><li><a href="#">使用規則與取消退款</a></li><li><a href="首頁設計稿.html">回首頁</a></li></ul></div>
  </div><div class="wrap copy">© 2026 場地預約平台</div>`;
  document.body.append(f);
}

// 後台側欄：<aside data-side="overview">
document.querySelectorAll("aside[data-side]").forEach(a => {
  const cur = a.dataset.side;
  const item = (id, href, label) => `<a href="${href}"${id === cur ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[id]}</svg>${label}</a>`;
  a.className = "side";
  a.innerHTML = `<a class="brand" href="後台_預約總覽.html">${LOGO}場地預約後台</a><nav>
    <div class="grp">每天</div>${item("overview", "後台_預約總覽.html", "預約總覽")}
    <div class="grp">設定</div>${item("venue", "後台_場地設定.html", "場地設定")}${item("notice", "後台_公告.html", "公告")}
    <div class="grp">金流</div>${item("pay", "後台_付款記錄.html", "付款記錄")}${item("refund", "後台_退款記錄.html", "退款記錄")}${item("report", "後台_報表.html", "報表")}
    <div class="grp">管理</div>${item("member", "後台_會員管理.html", "會員管理")}${item("log", "後台_操作紀錄.html", "操作紀錄")}</nav>`;
});

// 捲到才出現：同一批照 DOM 順序（左到右、上到下）一個接一個
const io = new IntersectionObserver(entries => {
  entries.filter(e => e.isIntersecting).map(e => e.target)
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1)
    .forEach(el => {
      const t = performance.now(); nextAt = Math.max(nextAt, t);
      el.style.setProperty("--d", Math.round(nextAt - t) + "ms"); nextAt += 140;
      el.classList.add("in"); io.unobserve(el);
    });
}, { threshold: 0.15 });
let nextAt = 0;
document.querySelectorAll(".reveal").forEach(el => io.observe(el));

// 設計稿用：<body data-states="a:狀態A,b:狀態B">，元素加 data-state="a" 只在 a 狀態顯示
const states = (document.body.dataset.states || "").split(",").filter(Boolean).map(s => s.split(":"));
if (states.length) {
  const params = new URLSearchParams(location.search);
  const panel = document.createElement("aside");
  panel.className = "review";
  panel.innerHTML = `<p>切換畫面狀態（設計稿用，正式網站不會有）</p><div class="row">${states.map(([id, n]) => `<button type="button" data-id="${id}">${n}</button>`).join("")}</div>`;
  if (!params.has("clean")) document.body.append(panel);
  const show = id => {
    document.querySelectorAll("[data-state]").forEach(el => { el.hidden = !el.dataset.state.split(" ").includes(id); });
    panel.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.id === id));
    document.querySelectorAll("[data-state]:not([hidden]) .reveal:not(.in)").forEach(el => el.classList.add("in"));
  };
  panel.addEventListener("click", e => { const b = e.target.closest("button"); if (b) show(b.dataset.id); });
  show(params.get("state") || states[0][0]);
}
