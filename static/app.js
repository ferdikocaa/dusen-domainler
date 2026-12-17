const dropState = {
  items: [],
  analyzingIds: new Set(),
};

const appConfig = { offlineMode: true };

const srvState = {
  servers: [],
  deployingServerId: null,
};

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(message) {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, 3000);
}

function scoreBadge(score) {
  const cls = score >= 80 ? "score-high" : score >= 60 ? "score-mid" : "score-low";
  return `<span class="score-pill ${cls}">${score}/100</span>`;
}

function renderVolumeBars(item) {
  const trScore = item.tr_volume_score ?? 25;
  const glScore = item.global_volume_score ?? 40;
  const trLabel = item.tr_volume_label || "~500/ay";
  const glLabel = item.global_volume_label || "~2.0K/ay";
  const trLvl = item.tr_volume_level || "Orta";
  const glLvl = item.global_volume_level || "Orta";

  return `
    <div class="vol-box">
      <div class="vol-row">
        <div class="vol-head">
          <span class="vol-tag tr">TR</span>
          <span class="orange-text"><strong>${escapeHtml(trLabel)}</strong> <span class="muted">(${escapeHtml(trLvl)})</span></span>
        </div>
        <div class="vol-track"><div class="vol-fill tr" style="width:${Math.min(100, Math.max(6, trScore))}%"></div></div>
      </div>
      <div class="vol-row">
        <div class="vol-head">
          <span class="vol-tag gl">GL</span>
          <span class="sky-text"><strong>${escapeHtml(glLabel)}</strong> <span class="muted">(${escapeHtml(glLvl)})</span></span>
        </div>
        <div class="vol-track"><div class="vol-fill gl" style="width:${Math.min(100, Math.max(6, glScore))}%"></div></div>
      </div>
    </div>`;
}

function getBuyInfo(item) {
  const enc = encodeURIComponent(item.name);
  if (item.source === "parkio") {
    return {
      url: `https://park.io/domains/view/${enc}`,
      label: "Park.io Backorder",
      cls: "btn-outline-sky",
    };
  }
  return {
    url: `https://www.dynadot.com/market/auction/${enc}`,
    label: item.bids === 0 || item.bids === null ? "Dynadot Teklif Ver" : "Dynadot Artırma",
    cls: "btn-orange",
  };
}

function renderKpis(items) {
  document.getElementById("kpi-total").textContent = String(items.length);
  document.getElementById("kpi-nobid").textContent = String(items.filter((x) => !x.bids || x.bids === 0).length);
  document.getElementById("kpi-tr-high").textContent = String(items.filter((x) => (x.tr_volume_score || 0) >= 65).length);
  document.getElementById("kpi-gl-high").textContent = String(items.filter((x) => (x.global_volume_score || 0) >= 70).length);
}

function renderDroppingDomains() {
  const container = document.getElementById("dropping-container");
  const summary = document.getElementById("drop-summary");
  const sort = document.getElementById("drop-sort").value;

  const list = [...dropState.items];
  if (sort === "tr_vol") {
    list.sort((a, b) => (b.tr_volume_score || 0) - (a.tr_volume_score || 0) || b.value_score - a.value_score);
  } else if (sort === "gl_vol") {
    list.sort((a, b) => (b.global_volume_score || 0) - (a.global_volume_score || 0) || b.value_score - a.value_score);
  }

  renderKpis(list);
  summary.textContent = `${list.length} fırsat domain listeleniyor`;

  if (list.length === 0) {
    container.innerHTML = `<div class="text-center muted" style="padding:3rem;">Filtrelere uygun domain bulunamadı.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="table-wrap">
      <table class="radar-table">
        <thead>
          <tr>
            <th>Domain &amp; Neden Değerli?</th>
            <th>TR &amp; Global Hacim</th>
            <th>Skor</th>
            <th>Talep &amp; Fiyat</th>
            <th>Bitiş</th>
            <th class="text-right">İşlem</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((item) => {
              const isAnalyzing = dropState.analyzingIds.has(item.id);
              const reasonsHtml = (item.score_reasons || [])
                .map((r) => `<span class="chip">${escapeHtml(r)}</span>`)
                .join(" ");

              const signals = [];
              if (item.bids === 0 || item.bids === null) {
                signals.push(`<span class="chip chip-orange">0 teklif${item.bid_price ? " • " + escapeHtml(item.bid_price) : ""}</span>`);
              } else {
                signals.push(`<span class="chip">${item.bids} teklif (${escapeHtml(item.bid_price || "")})</span>`);
              }
              if (item.tld_count) signals.push(`<span class="chip chip-sky">${item.tld_count} TLD</span>`);
              if (item.appraisal_usd) signals.push(`<span class="chip">$${item.appraisal_usd.toLocaleString("en-US")}</span>`);
              if (item.age_years) signals.push(`<span class="chip">${item.age_years} yıl</span>`);

              const buy = getBuyInfo(item);
              const analysisHtml = item.analyzed_at
                ? `<div style="margin-top:0.5rem;padding:0.5rem;border-radius:8px;background:#06132b;border:1px solid var(--border-navy);font-size:0.7rem;">
                    <div class="flex flex-wrap items-center gap-1">
                      <strong class="orange-text">Google Önerileri (${item.google_suggest_count || 0}):</strong>
                      ${(item.google_suggestions || []).slice(0, 6).map((s) => `<span class="chip">${escapeHtml(s)}</span>`).join("") || "<span class='muted'>Yok</span>"}
                    </div>
                    <div class="muted" style="margin-top:0.3rem;">
                      Wayback: ${item.wayback_available && item.wayback_url ? `<a href="${escapeHtml(item.wayback_url)}" target="_blank" class="sky-text" style="text-decoration:underline;">Arşiv Mevcut</a>` : "Kayıt yok"}
                    </div>
                  </div>`
                : "";

              return `
              <tr>
                <td>
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="copyText('${escapeHtml(item.name)}')" style="background:none;border:none;padding:0;font-size:0.9rem;font-weight:800;color:#fff;">${escapeHtml(item.name)}</button>
                    <span class="chip">${escapeHtml(item.source)}</span>
                    <span class="muted text-xs">${item.length} harf</span>
                  </div>
                  <div class="flex flex-wrap gap-1" style="margin-top:0.4rem;">${reasonsHtml}</div>
                  ${analysisHtml}
                </td>
                <td>${renderVolumeBars(item)}</td>
                <td style="white-space:nowrap;">${scoreBadge(item.value_score)}</td>
                <td><div class="flex flex-wrap gap-1">${signals.join("")}</div></td>
                <td style="white-space:nowrap;" class="muted">${escapeHtml(item.drop_date || "-")}</td>
                <td class="text-right" style="white-space:nowrap;">
                  <div class="inline-flex flex-wrap justify-end gap-1">
                    <button onclick="analyzeDropping(${item.id})" ${isAnalyzing ? "disabled" : ""} class="btn btn-navy btn-sm">
                      ${isAnalyzing ? "Analiz..." : "Google & Wayback"}
                    </button>
                    <a href="${buy.url}" target="_blank" rel="noopener" class="btn ${buy.cls} btn-sm">
                      ${escapeHtml(buy.label)} ↗
                    </a>
                  </div>
                </td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
}

window.copyText = function (text) {
  navigator.clipboard?.writeText(text);
  showToast(`${text} kopyalandı.`);
};

async function fetchDroppingDomains() {
  const params = new URLSearchParams();
  const q = document.getElementById("drop-search").value.trim();
  const tld = document.getElementById("drop-tld").value;
  const minScore = document.getElementById("drop-min-score").value;
  const maxLen = document.getElementById("drop-max-len").value;
  const sort = document.getElementById("drop-sort").value;
  const noBids = document.getElementById("drop-no-bids").checked;

  if (q) params.set("q", q);
  if (tld) params.set("tld", tld);
  if (minScore && minScore !== "0") params.set("min_score", minScore);
  if (maxLen && maxLen !== "0") params.set("max_length", maxLen);
  if (noBids) params.set("no_bids", "1");
  if (sort && sort !== "tr_vol" && sort !== "gl_vol") params.set("sort", sort);

  try {
    const res = await fetch(`/api/dropping?${params.toString()}`);
    if (!res.ok) return;
    dropState.items = await res.json();
    renderDroppingDomains();
  } catch (e) {
    console.error(e);
  }
}

async function refreshDroppingFeed() {
  const btn = document.getElementById("btn-refresh-dropping");
  const icon = document.getElementById("icon-refresh-dropping");
  btn.disabled = true;
  icon.classList.add("animate-spin-fast");
  try {
    const res = await fetch("/api/dropping/refresh", { method: "POST" });
    const data = await res.json();
    if (res.ok) {
      showToast(`${data.count} değerli düşen domain güncellendi!`);
      await fetchDroppingDomains();
    } else {
      showToast(data.detail || "Liste güncellenemedi.");
    }
  } catch {
    showToast("Sunucu bağlantı hatası.");
  } finally {
    btn.disabled = false;
    icon.classList.remove("animate-spin-fast");
  }
}

window.analyzeDropping = async function (id) {
  dropState.analyzingIds.add(id);
  renderDroppingDomains();
  try {
    const res = await fetch(`/api/dropping/${id}/analyze`, { method: "POST" });
    const data = await res.json();
    if (res.ok) {
      const idx = dropState.items.findIndex((x) => x.id === id);
      if (idx !== -1) dropState.items[idx] = data;
      showToast(`${data.name} için Google & Wayback analizi tamamlandı.`);
    } else {
      showToast(data.detail || "Analiz başarısız.");
    }
  } catch {
    showToast("Analiz hatası.");
  } finally {
    dropState.analyzingIds.delete(id);
    renderDroppingDomains();
  }
};

// Tekil Domain Sorgula
document.getElementById("check-domain-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("input-check-domain");
  const btn = document.getElementById("btn-check-domain");
  const box = document.getElementById("check-result");
  const domain = input.value.trim();
  if (!domain) return;

  btn.disabled = true;
  box.classList.remove("hidden");
  box.innerHTML = `<div class="terminal-box">Sorgulanıyor...</div>`;

  try {
    const res = await fetch(`/api/check?domain=${encodeURIComponent(domain)}`);
    const d = await res.json();
    if (!res.ok) {
      box.innerHTML = `<div class="terminal-box" style="border-color:rgba(244,63,94,0.5);color:#fda4af;">${escapeHtml(d.detail || "Sorgulama başarısız.")}</div>`;
      return;
    }

    const enc = encodeURIComponent(d.domain);
    box.innerHTML = `
      <div style="background:#06132b;border:1px solid var(--border-orange);border-radius:12px;padding:1rem;" class="stack-sm text-xs">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <strong class="white-text" style="font-size:1rem;">${escapeHtml(d.domain)}</strong>
            <span class="chip chip-orange">${escapeHtml(d.status_label)}</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="muted">Skor:</span> ${scoreBadge(d.value_score)}
          </div>
        </div>
        ${renderVolumeBars(d)}
        <div class="flex flex-wrap gap-3 muted">
          ${d.expires_at ? `<span>Bitiş: <strong class="white-text">${escapeHtml(d.expires_at)}</strong></span>` : ""}
          ${d.registrar ? `<span>Registrar: <strong class="white-text">${escapeHtml(d.registrar)}</strong></span>` : ""}
          <span>Wayback: ${d.wayback_available && d.wayback_url ? `<a href="${escapeHtml(d.wayback_url)}" target="_blank" class="sky-text" style="text-decoration:underline;">Arşiv Var</a>` : "Yok"}</span>
        </div>
        <div class="flex flex-wrap gap-1">
          <strong class="orange-text">Google Önerileri:</strong>
          ${(d.google_suggestions || []).map((s) => `<span class="chip">${escapeHtml(s)}</span>`).join("") || "<span class='muted'>Yok</span>"}
        </div>
        <div class="flex flex-wrap gap-2" style="padding-top:0.4rem;">
          <a href="https://www.dynadot.com/market/auction/${enc}" target="_blank" rel="noopener" class="btn btn-orange btn-sm">Dynadot Teklif / Backorder ↗</a>
          <a href="https://www.dropcatch.com/domain/${enc}" target="_blank" rel="noopener" class="btn btn-navy btn-sm">DropCatch ↗</a>
        </div>
      </div>`;
  } catch {
    box.innerHTML = `<div class="terminal-box">Sunucu bağlantı hatası.</div>`;
  } finally {
    btn.disabled = false;
  }
});

// Sekme Değiştirme
function switchMainTab(tab) {
  const dropPanel = document.getElementById("tab-panel-dropping");
  const srvPanel = document.getElementById("tab-panel-servers");
  const dropBtn = document.getElementById("tab-btn-dropping");
  const srvBtn = document.getElementById("tab-btn-servers");

  if (tab === "servers") {
    dropPanel.classList.add("hidden");
    srvPanel.classList.remove("hidden");
    dropBtn.classList.remove("active");
    srvBtn.classList.add("active");
    fetchServers();
    fetchSslLogs();
  } else {
    srvPanel.classList.add("hidden");
    dropPanel.classList.remove("hidden");
    srvBtn.classList.remove("active");
    dropBtn.classList.add("active");
  }
}

document.getElementById("tab-btn-dropping").addEventListener("click", () => switchMainTab("dropping"));
document.getElementById("tab-btn-servers").addEventListener("click", () => switchMainTab("servers"));
document.getElementById("btn-how-to-buy").addEventListener("click", () => document.getElementById("how-to-buy-panel").classList.toggle("hidden"));
document.getElementById("close-how-to-buy").addEventListener("click", () => document.getElementById("how-to-buy-panel").classList.add("hidden"));
document.getElementById("btn-refresh-dropping").addEventListener("click", refreshDroppingFeed);

let dropSearchTimer = null;
document.getElementById("drop-search").addEventListener("input", () => {
  clearTimeout(dropSearchTimer);
  dropSearchTimer = setTimeout(fetchDroppingDomains, 220);
});
["drop-tld", "drop-min-score", "drop-max-len", "drop-no-bids"].forEach((id) => {
  document.getElementById(id).addEventListener("change", fetchDroppingDomains);
});
document.getElementById("drop-sort").addEventListener("change", () => {
  const v = document.getElementById("drop-sort").value;
  if (v === "tr_vol" || v === "gl_vol") renderDroppingDomains();
  else fetchDroppingDomains();
});

// Offline Koruma Ayarı
async function loadAppSettings() {
  try {
    const res = await fetch("/api/settings");
    if (!res.ok) return;
    const data = await res.json();
    appConfig.offlineMode = Boolean(data.offline_mode);
    renderOfflineBadge();
  } catch (e) {
    console.error(e);
  }
}

function renderOfflineBadge() {
  const btn = document.getElementById("btn-offline-toggle");
  if (!btn) return;
  if (appConfig.offlineMode) {
    btn.className = "btn btn-outline-sky";
    btn.textContent = "Çevrimdışı Koruma: AKTİF (Sıfır Dış Çıkış)";
  } else {
    btn.className = "btn btn-outline-orange";
    btn.textContent = "Çevrimiçi Mod (Dış Ağ Açık)";
  }
}

document.getElementById("btn-offline-toggle").addEventListener("click", async () => {
  const next = !appConfig.offlineMode;
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ offline_mode: next }),
  });
  if (res.ok) {
    const data = await res.json();
    appConfig.offlineMode = Boolean(data.offline_mode);
    renderOfflineBadge();
    showToast(appConfig.offlineMode ? "Çevrimdışı koruma açıldı." : "Çevrimiçi mod açıldı.");
  }
});

// Sunucular & Toplu SSL
function syncServerFormFields() {
  const mode = document.getElementById("srv-ssl-mode")?.value;
  const web = document.getElementById("srv-web")?.value;
  document.getElementById("srv-acme-wrap")?.classList.toggle("hidden", mode !== "internal_acme");
  document.getElementById("srv-existing-wrap")?.classList.toggle("hidden", mode !== "existing_cert");
  document.getElementById("srv-keyfile-wrap")?.classList.toggle("hidden", web === "iis");
  document.getElementById("srv-thumb-wrap")?.classList.toggle("hidden", web !== "iis");
}
document.getElementById("srv-ssl-mode")?.addEventListener("change", syncServerFormFields);
document.getElementById("srv-web")?.addEventListener("change", syncServerFormFields);
syncServerFormFields();

async function fetchServers() {
  const res = await fetch("/api/servers");
  if (!res.ok) return;
  srvState.servers = await res.json();
  renderServers();
}

function renderServers() {
  const container = document.getElementById("servers-list");
  if (!srvState.servers.length) {
    container.innerHTML = `<div class="panel text-center muted text-xs" style="padding:2.5rem;">Henüz sunucu tanımlanmadı. Soldaki formdan ilk sunucunuzu ekleyin.</div>`;
    return;
  }

  container.innerHTML = srvState.servers
    .map((s) => {
      const isDeploying = srvState.deployingServerId === s.id;
      const doms = s.domains || [];
      const modeLbl = s.ssl_mode === "existing_cert" ? "Mevcut Sertifika" : s.ssl_mode === "offline_ca" ? "Offline CA" : s.ssl_mode === "internal_acme" ? "Kurum İçi ACME" : "Let's Encrypt";
      return `
      <div class="panel panel-accent stack-md text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2" style="border-bottom:1px solid var(--border-navy);padding-bottom:0.75rem;">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <strong class="white-text text-sm">${escapeHtml(s.name)}</strong>
              <span class="chip chip-orange">${escapeHtml(s.webserver)}</span>
              <span class="chip chip-sky">${escapeHtml(modeLbl)}</span>
            </div>
            <div class="font-mono muted" style="margin-top:0.25rem;">${escapeHtml(s.username)}@${escapeHtml(s.host)}:${s.port} • ${escapeHtml(s.email)}</div>
            ${s.ssl_mode === "existing_cert" ? `<div class="font-mono muted" style="font-size:0.68rem;">Sertifika: ${escapeHtml(s.cert_thumbprint || s.cert_path || "-")}${s.copy_local_cert ? " (scp)" : ""}</div>` : ""}
          </div>
          <div class="flex flex-wrap gap-1">
            <button type="button" onclick="testServer(${s.id})" class="btn btn-navy btn-sm">SSH Test</button>
            <button type="button" onclick="discoverDomains(${s.id})" class="btn btn-outline-sky btn-sm">Domainleri Tara</button>
            <button type="button" onclick="deleteServer(${s.id}, '${escapeHtml(s.name)}')" class="btn btn-danger btn-sm">Sil</button>
          </div>
        </div>

        <div id="srv-msg-${s.id}" class="hidden terminal-box"></div>

        <div class="grid-2">
          <input id="srv-add-doms-${s.id}" type="text" class="field" placeholder="Domain(ler): erp.local, portal.local" />
          <div class="flex gap-2">
            <input id="srv-add-target-${s.id}" type="text" class="field font-mono flex-1" placeholder="Yönlendirme: http://10.0.1.20:8080" />
            <button type="button" onclick="addDomainsToServer(${s.id})" class="btn btn-navy">+ Ekle</button>
          </div>
        </div>

        ${
          doms.length === 0
            ? `<div class="text-center muted" style="border:1px dashed var(--border-navy);border-radius:10px;padding:1.25rem;">Domain ekleyin veya <strong>Domainleri Tara</strong> ile sunucudan çekin.</div>`
            : `
        <div class="stack-sm">
          <div class="flex flex-wrap items-center justify-between gap-2 muted">
            <label class="inline-flex items-center gap-2" style="cursor:pointer;">
              <input type="checkbox" checked onchange="toggleAllServerDomains(${s.id}, this.checked)" />
              Tümünü Seç (${doms.length} domain)
            </label>
            <label class="inline-flex items-center gap-2" style="cursor:pointer;">
              <input id="srv-www-${s.id}" type="checkbox" />
              www. alt domainini de kur
            </label>
          </div>
          <div style="border:1px solid var(--border-navy);border-radius:10px;overflow:hidden;max-height:13rem;overflow-y:auto;">
            ${doms
              .map(
                (d) => `
              <div class="flex items-center justify-between gap-2" style="padding:0.5rem 0.75rem;border-bottom:1px solid rgba(96,145,224,0.12);background:#06132b;">
                <label class="flex items-center gap-2 flex-1" style="cursor:pointer;min-width:0;">
                  <input type="checkbox" checked value="${escapeHtml(d.domain)}" class="srv-dom-cb-${s.id}" />
                  <strong class="white-text">${escapeHtml(d.domain)}</strong>
                  ${d.target_url ? `<span class="font-mono sky-text">→ ${escapeHtml(d.target_url)}</span>` : ""}
                </label>
                <div class="flex items-center gap-2">
                  <button type="button" onclick="editDomainTarget(${d.id}, '${escapeHtml(d.domain)}', '${escapeHtml(d.target_url || "")}')" class="btn btn-navy btn-sm">Yönlendir</button>
                  <span class="chip ${d.ssl_status === "installed" ? "chip-ok" : d.ssl_status === "failed" ? "chip-err" : ""}">
                    ${d.ssl_status === "installed" ? "SSL Kuruldu" : d.ssl_status === "failed" ? "Hata" : "Bekliyor"}
                  </span>
                  <button type="button" onclick="removeServerDomain(${d.id})" style="background:none;border:none;color:#fda4af;font-size:1rem;">&times;</button>
                </div>
              </div>`
              )
              .join("")}
          </div>
          <button type="button" onclick="deploySelectedSsl(${s.id})" ${isDeploying ? "disabled" : ""} class="btn btn-orange w-full">
            ${isDeploying ? "SSL kuruluyor ve yönlendiriliyor..." : "Seçili Domainlere Toplu SSL Kur"}
          </button>
        </div>`
        }
      </div>`;
    })
    .join("");
}

document.getElementById("server-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    name: document.getElementById("srv-name").value.trim(),
    host: document.getElementById("srv-host").value.trim(),
    port: parseInt(document.getElementById("srv-port").value, 10) || 22,
    username: document.getElementById("srv-user").value.trim(),
    webserver: document.getElementById("srv-web").value,
    ssl_mode: document.getElementById("srv-ssl-mode").value,
    acme_url: document.getElementById("srv-acme-url").value.trim() || null,
    cert_path: document.getElementById("srv-cert-path").value.trim() || null,
    cert_key_path: document.getElementById("srv-cert-key-path").value.trim() || null,
    cert_thumbprint: document.getElementById("srv-cert-thumb").value.trim() || null,
    copy_local_cert: document.getElementById("srv-copy-local").checked,
    key_path: document.getElementById("srv-key").value.trim() || null,
    email: document.getElementById("srv-email").value.trim(),
  };
  const res = await fetch("/api/servers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) showToast(data.detail || "Sunucu eklenemedi.");
  else {
    showToast(`${data.name} eklendi.`);
    document.getElementById("srv-name").value = "";
    document.getElementById("srv-host").value = "";
    await fetchServers();
  }
});

window.testServer = async function (serverId) {
  const box = document.getElementById(`srv-msg-${serverId}`);
  box.classList.remove("hidden");
  box.textContent = "SSH bağlantısı test ediliyor...";
  const res = await fetch(`/api/servers/${serverId}/test`, { method: "POST" });
  const data = await res.json();
  box.textContent = `${data.message}\n${data.output || data.error || ""}`.trim();
};

window.discoverDomains = async function (serverId) {
  const box = document.getElementById(`srv-msg-${serverId}`);
  box.classList.remove("hidden");
  box.textContent = "Sunucu configleri taranıyor...";
  const res = await fetch(`/api/servers/${serverId}/discover`, { method: "POST" });
  const data = await res.json();
  box.textContent = data.message || "";
  await fetchServers();
};

window.addDomainsToServer = async function (serverId) {
  const inp = document.getElementById(`srv-add-doms-${serverId}`);
  const tgt = document.getElementById(`srv-add-target-${serverId}`);
  const raw = inp.value.trim();
  if (!raw) return;
  const res = await fetch(`/api/servers/${serverId}/domains`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domains: raw, target_url: tgt?.value.trim() || null }),
  });
  const data = await res.json();
  if (!res.ok) showToast(data.detail || "Eklenemedi.");
  else {
    inp.value = "";
    if (tgt) tgt.value = "";
    showToast("Domainler eklendi.");
    await fetchServers();
  }
};

window.editDomainTarget = async function (domId, domainName, currentTarget) {
  const val = prompt(`${domainName} için iç ağ yönlendirme URL'si:`, currentTarget || "http://10.0.1.20:8080");
  if (val === null) return;
  const res = await fetch(`/api/server-domains/${domId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target_url: val.trim() || null }),
  });
  const data = await res.json();
  if (!res.ok) showToast(data.detail || "Güncellenemedi.");
  else {
    showToast(`${domainName} yönlendirmesi güncellendi.`);
    await fetchServers();
  }
};

window.removeServerDomain = async function (domId) {
  await fetch(`/api/server-domains/${domId}`, { method: "DELETE" });
  await fetchServers();
};

window.deleteServer = async function (serverId, name) {
  if (!confirm(`'${name}' sunucusu silinsin mi?`)) return;
  await fetch(`/api/servers/${serverId}`, { method: "DELETE" });
  showToast(`${name} silindi.`);
  await fetchServers();
};

window.toggleAllServerDomains = function (serverId, checked) {
  document.querySelectorAll(`.srv-dom-cb-${serverId}`).forEach((cb) => (cb.checked = checked));
};

window.deploySelectedSsl = async function (serverId) {
  const selected = Array.from(document.querySelectorAll(`.srv-dom-cb-${serverId}:checked`)).map((cb) => cb.value);
  if (!selected.length) return showToast("Lütfen en az bir domain seçin.");
  const includeWww = document.getElementById(`srv-www-${serverId}`)?.checked || false;
  srvState.deployingServerId = serverId;
  renderServers();
  try {
    const res = await fetch(`/api/servers/${serverId}/deploy-ssl`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domains: selected, include_www: includeWww }),
    });
    const data = await res.json();
    srvState.deployingServerId = null;
    await fetchServers();
    await fetchSslLogs();
    const box = document.getElementById(`srv-msg-${serverId}`);
    if (box) {
      box.classList.remove("hidden");
      box.textContent = res.ok
        ? `Durum: ${data.status} (Kod: ${data.exit_code})\nBaşarılı: ${(data.succeeded || []).join(", ") || "-"}\nHatalı: ${(data.failed || []).join(", ") || "-"}\n\n${data.stdout || ""}${data.stderr ? "\nSTDERR:\n" + data.stderr : ""}`.trim()
        : data.detail || "Kurulum başarısız.";
    }
    showToast(res.ok && data.status === "success" ? "Toplu SSL kurulumu tamamlandı!" : data.detail || "Kurulumda hata oluştu.");
  } catch {
    srvState.deployingServerId = null;
    renderServers();
    showToast("Sunucu bağlantı hatası.");
  }
};

async function fetchSslLogs() {
  const res = await fetch("/api/ssl-logs");
  if (!res.ok) return;
  const logs = await res.json();
  const el = document.getElementById("ssl-logs-list");
  if (!logs.length) {
    el.innerHTML = `<div class="text-center muted" style="padding:1rem;">Henüz kurulum yapılmadı.</div>`;
    return;
  }
  el.innerHTML = logs
    .map(
      (l) => `
    <details style="background:#06132b;border:1px solid var(--border-navy);border-radius:10px;padding:0.65rem;">
      <summary class="flex items-center justify-between gap-2" style="cursor:pointer;list-style:none;">
        <span><strong class="white-text">${escapeHtml(l.server_name)}</strong> <span class="muted">${escapeHtml((l.domains || []).join(", "))}</span></span>
        <span class="chip ${l.status === "success" ? "chip-ok" : "chip-err"}">${escapeHtml(l.status)}</span>
      </summary>
      <div style="margin-top:0.5rem;" class="stack-sm">
        ${l.stdout ? `<pre class="terminal-box">${escapeHtml(l.stdout)}</pre>` : ""}
        ${l.stderr ? `<pre class="terminal-box" style="color:#fda4af;">${escapeHtml(l.stderr)}</pre>` : ""}
      </div>
    </details>`
    )
    .join("");
}

document.getElementById("btn-refresh-ssl-logs").addEventListener("click", fetchSslLogs);

// İlk yükleme: Düşen Domainler & TR/Global Hacim sekmesi açık gelir (yerel DB'den okur, dış ağa çıkmaz)
loadAppSettings();
fetchDroppingDomains();
