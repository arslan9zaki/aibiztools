/* Biz Assistant chat widget — self-contained, no dependencies.
   Injects its own CSS. History lives only in this browser (localStorage);
   the API key stays on the server (Cloudflare Worker /chat route). */
(function () {
  "use strict";
  var CONFIG = {
  "prefix": "bizchat",
  "title": "Biz Assistant",
  "buttonLabel": "\ud83d\udcac Biz Assistant",
  "endpoint": "https://aibiztools.arslan9zaki.workers.dev/chat",
  "siteOrigin": "https://arslan9zaki.github.io",
  "storageKey": "aibiztools-chat-v1",
  "greeting": "Hi, I'm **Biz Assistant**. Ask me about marketing, emails, pricing or planning \u2014 or tell me what you need and I'll point you to the right free tool.",
  "placeholder": "Ask about your business\u2026",
  "chips": [
    "Which tool should I use for a resume?",
    "Help me write a customer reply",
    "How do I price my service?",
    "Merge two PDFs \u2014 how?"
  ],
  "accent": "#2563eb",
  "onAccent": "#ffffff",
  "panelBg": "#0b1226",
  "panelText": "#e8eefc",
  "botBg": "#16224a",
  "border": "#2a3a6e",
  "muted": "#9db1dd",
  "link": "#7db4ff",
  "inputBg": "#101a38"
};
  var P = CONFIG.prefix;                 // CSS class prefix, avoids collisions
  var STORE_KEY = CONFIG.storageKey;     // localStorage key for history
  var FEEDBACK_KEY = CONFIG.storageKey + "-feedback";
  var MAX_STORED = 50;                   // messages kept in localStorage
  var SEND_TURNS = 20;                   // last 10 turns (user+assistant) sent
  var TIMEOUT_MS = 60000;

  /* ---------- storage helpers (fail quietly in private mode) ---------- */
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  var history = load(STORE_KEY, []);     // [{role:"user"|"assistant", content, ts}]
  if (!Array.isArray(history)) history = [];
  var feedback = load(FEEDBACK_KEY, {}); // {messageTimestamp: "up"|"down"}
  var busy = false;

  /* ---------- safe mini-markdown ----------
     Escape everything first (model output can never inject HTML), then
     allow **bold**, simple lists, and links ONLY to this site's own pages. */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function safeHref(url) {
    // Relative page links (resume-generator.html, blog/, ../, #tools) or
    // absolute links to this site's own domain. Everything else is dropped.
    if (/^[a-z0-9_\-\.\/#]+$/i.test(url) && url.indexOf("//") === -1) return url;
    if (CONFIG.siteOrigin && url.indexOf(CONFIG.siteOrigin) === 0) return url;
    return null;
  }
  function renderMarkdown(text) {
    var lines = esc(text).split(/\n/);
    var html = "", inList = false;
    lines.forEach(function (line) {
      line = line
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
          var href = safeHref(url.replace(/&amp;/g, "&"));
          return href ? '<a href="' + esc(href) + '">' + label + "</a>" : label;
        });
      var item = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
      if (item) {
        if (!inList) { html += "<ul>"; inList = true; }
        html += "<li>" + item[1] + "</li>";
      } else {
        if (inList) { html += "</ul>"; inList = false; }
        if (line.trim()) html += "<p>" + line + "</p>";
      }
    });
    if (inList) html += "</ul>";
    return html || "<p></p>";
  }

  /* ---------- styles ---------- */
  var css =
    "." + P + "-btn{position:fixed;right:18px;bottom:18px;z-index:99998;border:0;cursor:pointer;" +
    "background:" + CONFIG.accent + ";color:" + CONFIG.onAccent + ";border-radius:999px;padding:13px 20px;" +
    "font:600 15px/1.2 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)}" +
    "." + P + "-btn:hover{filter:brightness(1.1)}" +
    "." + P + "-panel{position:fixed;right:18px;bottom:76px;z-index:99999;width:min(380px,calc(100vw - 24px));" +
    "height:min(560px,calc(100dvh - 100px));display:none;flex-direction:column;overflow:hidden;border-radius:16px;" +
    "background:" + CONFIG.panelBg + ";color:" + CONFIG.panelText + ";border:1px solid " + CONFIG.border + ";" +
    "box-shadow:0 18px 50px rgba(0,0,0,.45);font:400 15px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}" +
    "." + P + "-panel.open{display:flex}" +
    "@media(max-width:560px){." + P + "-panel{right:0;left:0;bottom:0;width:100vw;height:92dvh;border-radius:16px 16px 0 0}" +
    "." + P + "-btn{right:14px;bottom:14px}}" +
    "." + P + "-head{display:flex;align-items:center;gap:8px;padding:13px 16px;background:" + CONFIG.accent + ";color:" + CONFIG.onAccent + "}" +
    "." + P + "-head b{flex:1;font-size:16px}" +
    "." + P + "-head button{background:transparent;border:0;color:inherit;cursor:pointer;font-size:15px;padding:4px 6px;border-radius:8px}" +
    "." + P + "-head button:hover{background:rgba(255,255,255,.18)}" +
    "." + P + "-msgs{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px}" +
    "." + P + "-msg{max-width:88%;padding:10px 13px;border-radius:14px;word-wrap:break-word}" +
    "." + P + "-msg p{margin:0 0 6px}." + P + "-msg p:last-child{margin:0}" +
    "." + P + "-msg ul{margin:4px 0;padding-left:20px}" +
    "." + P + "-msg a{color:" + CONFIG.link + ";font-weight:600}" +
    "." + P + "-user{align-self:flex-end;background:" + CONFIG.accent + ";color:" + CONFIG.onAccent + ";border-bottom-right-radius:4px}" +
    "." + P + "-bot{align-self:flex-start;background:" + CONFIG.botBg + ";color:" + CONFIG.panelText + ";border-bottom-left-radius:4px}" +
    "." + P + "-tools{display:flex;gap:4px;margin-top:6px}" +
    "." + P + "-tools button{background:transparent;border:1px solid " + CONFIG.border + ";color:" + CONFIG.muted + ";" +
    "cursor:pointer;border-radius:8px;padding:2px 8px;font-size:12px}" +
    "." + P + "-tools button.sel{background:" + CONFIG.accent + ";color:" + CONFIG.onAccent + ";border-color:" + CONFIG.accent + "}" +
    "." + P + "-chips{display:flex;flex-wrap:wrap;gap:7px;padding:0 14px 10px}" +
    "." + P + "-chips button{cursor:pointer;border:1px solid " + CONFIG.accent + ";color:" + CONFIG.link + ";" +
    "background:transparent;border-radius:999px;padding:6px 12px;font-size:13px;text-align:left}" +
    "." + P + "-chips button:hover{background:" + CONFIG.botBg + "}" +
    "." + P + "-typing{align-self:flex-start;color:" + CONFIG.muted + ";font-size:14px;padding:4px 6px}" +
    "." + P + "-typing i{display:inline-block;width:7px;height:7px;margin-right:3px;border-radius:50%;" +
    "background:" + CONFIG.muted + ";animation:" + P + "blink 1.2s infinite}" +
    "." + P + "-typing i:nth-child(2){animation-delay:.2s}." + P + "-typing i:nth-child(3){animation-delay:.4s}" +
    "@keyframes " + P + "blink{0%,80%,100%{opacity:.25}40%{opacity:1}}" +
    "." + P + "-form{display:flex;gap:8px;padding:12px;border-top:1px solid " + CONFIG.border + "}" +
    "." + P + "-form textarea{flex:1;resize:none;border:1px solid " + CONFIG.border + ";border-radius:12px;" +
    "padding:10px 12px;font:inherit;background:" + CONFIG.inputBg + ";color:" + CONFIG.panelText + ";max-height:110px}" +
    "." + P + "-form button{border:0;cursor:pointer;background:" + CONFIG.accent + ";color:" + CONFIG.onAccent + ";" +
    "border-radius:12px;padding:0 18px;font:600 15px system-ui,sans-serif}" +
    "." + P + "-form button:disabled{opacity:.55;cursor:wait}" +
    "." + P + "-note{padding:0 14px 10px;font-size:12px;color:" + CONFIG.muted + ";text-align:center}";
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  /* ---------- DOM ---------- */
  var btn = document.createElement("button");
  btn.className = P + "-btn";
  btn.type = "button";
  btn.setAttribute("aria-label", "Open " + CONFIG.title + " chat");
  btn.setAttribute("aria-haspopup", "dialog");
  btn.textContent = CONFIG.buttonLabel;

  var panel = document.createElement("section");
  panel.className = P + "-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", CONFIG.title + " chat");
  panel.innerHTML =
    '<div class="' + P + '-head"><b>' + esc(CONFIG.title) + "</b>" +
    '<button type="button" data-act="clear" aria-label="Delete chat history" title="Delete chat history">🗑</button>' +
    '<button type="button" data-act="close" aria-label="Close chat">✕</button></div>' +
    '<div class="' + P + '-msgs" role="log" aria-live="polite" aria-label="Chat messages"></div>' +
    '<div class="' + P + '-chips"></div>' +
    '<form class="' + P + '-form">' +
    '<textarea rows="1" maxlength="2000" aria-label="Type your message" placeholder="' + esc(CONFIG.placeholder) + '"></textarea>' +
    '<button type="submit" aria-label="Send message">Send</button></form>' +
    '<div class="' + P + '-note">AI can make mistakes — check important details. ' +
    "Chats are saved only in this browser; 🗑 deletes them.</div>";

  document.body.appendChild(btn);
  document.body.appendChild(panel);

  var msgsEl = panel.querySelector("." + P + "-msgs");
  var chipsEl = panel.querySelector("." + P + "-chips");
  var form = panel.querySelector("form");
  var input = panel.querySelector("textarea");
  var sendBtn = panel.querySelector('button[type="submit"]');

  function scrollDown() { msgsEl.scrollTop = msgsEl.scrollHeight; }

  function addMessage(msg, animate) {
    var wrap = document.createElement("div");
    wrap.className = P + "-msg " + (msg.role === "user" ? P + "-user" : P + "-bot");
    if (msg.role === "user") {
      wrap.textContent = msg.content; // user text: never interpreted as HTML
    } else {
      wrap.innerHTML = renderMarkdown(msg.content);
      var tools = document.createElement("div");
      tools.className = P + "-tools";
      tools.innerHTML =
        '<button type="button" data-t="copy" aria-label="Copy answer">Copy</button>' +
        '<button type="button" data-t="up" aria-label="Good answer">👍</button>' +
        '<button type="button" data-t="down" aria-label="Poor answer">👎</button>';
      var chosen = feedback[msg.ts];
      if (chosen) {
        var sel = tools.querySelector('[data-t="' + chosen + '"]');
        if (sel) sel.classList.add("sel");
      }
      tools.addEventListener("click", function (e) {
        var t = e.target.getAttribute("data-t");
        if (!t) return;
        if (t === "copy") {
          if (navigator.clipboard) navigator.clipboard.writeText(msg.content);
          e.target.textContent = "Copied ✓";
          setTimeout(function () { e.target.textContent = "Copy"; }, 1600);
        } else {
          feedback[msg.ts] = t;
          save(FEEDBACK_KEY, feedback);
          tools.querySelectorAll("button").forEach(function (b) { b.classList.remove("sel"); });
          e.target.classList.add("sel");
          if (typeof window.gtag === "function") {
            window.gtag("event", "chat_feedback", { bot: CONFIG.title, rating: t });
          }
        }
      });
      wrap.appendChild(tools);
    }
    msgsEl.appendChild(wrap);
    if (animate !== false) scrollDown();
    return wrap;
  }

  function renderAll() {
    msgsEl.innerHTML = "";
    if (!history.length) {
      addMessage({ role: "assistant", content: CONFIG.greeting, ts: 0 }, false);
    }
    history.forEach(function (m) { addMessage(m, false); });
    scrollDown();
    renderChips();
  }

  function renderChips() {
    chipsEl.innerHTML = "";
    if (history.length) return; // starters only on a fresh chat
    CONFIG.chips.forEach(function (text) {
      var c = document.createElement("button");
      c.type = "button";
      c.textContent = text;
      c.addEventListener("click", function () { send(text); });
      chipsEl.appendChild(c);
    });
  }

  function persist() {
    history = history.slice(-MAX_STORED);
    save(STORE_KEY, history);
  }

  /* ---------- network: POST /chat, 60s timeout, one busy-retry ---------- */
  function postChat(payload, isRetry) {
    var ctrl = ("AbortController" in window) ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS) : null;
    return fetch(CONFIG.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok && data.text) return data.text;
        var busyErr = res.status === 429 || res.status === 503;
        if (busyErr && !isRetry) {
          return new Promise(function (r) { setTimeout(r, 3000); })
            .then(function () { return postChat(payload, true); });
        }
        throw new Error(data.error || "busy");
      });
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      if (err && err.name === "AbortError") throw new Error("timeout");
      throw err;
    });
  }

  function send(text) {
    text = (text || "").trim();
    if (!text || busy) return;
    busy = true;
    sendBtn.disabled = true;
    input.value = "";
    var userMsg = { role: "user", content: text.slice(0, 2000), ts: Date.now() };
    history.push(userMsg);
    persist();
    addMessage(userMsg);
    renderChips();

    var typing = document.createElement("div");
    typing.className = P + "-typing";
    typing.setAttribute("aria-label", CONFIG.title + " is typing");
    typing.innerHTML = "<i></i><i></i><i></i>";
    msgsEl.appendChild(typing);
    scrollDown();

    var payload = {
      messages: history.slice(-SEND_TURNS).map(function (m) {
        return { role: m.role, content: m.content };
      })
    };

    postChat(payload, false).then(function (reply) {
      typing.remove();
      var botMsg = { role: "assistant", content: reply, ts: Date.now() };
      history.push(botMsg);
      persist();
      addMessage(botMsg);
    }).catch(function (err) {
      typing.remove();
      var msg = err && err.message === "timeout"
        ? "That took too long — please try again in a moment."
        : "I'm busy right now — please try again in a few seconds.";
      addMessage({ role: "assistant", content: msg, ts: Date.now() });
    }).then(function () {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    });
  }

  /* ---------- events ---------- */
  btn.addEventListener("click", function () {
    var open = panel.classList.toggle("open");
    btn.setAttribute("aria-label", (open ? "Close " : "Open ") + CONFIG.title + " chat");
    if (open) { renderAll(); input.focus(); }
  });
  panel.querySelector('[data-act="close"]').addEventListener("click", function () {
    panel.classList.remove("open");
  });
  panel.querySelector('[data-act="clear"]').addEventListener("click", function () {
    history = [];
    feedback = {};
    try {
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(FEEDBACK_KEY);
    } catch (e) {}
    renderAll();
  });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    send(input.value);
  });
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send(input.value);
    }
  });

  renderAll();
})();
