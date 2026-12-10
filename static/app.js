const dropState = {
  items: [],
  analyzingIds: new Set(),
};

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  const colors = {
    info: "border-indigo-500/40 bg-slate-900/95 text-slate-100",
    success: "border-emerald-500/40 bg-emerald-950/95 text-emerald-100",
    error: "border-rose-500/40 bg-rose-950/95 text-rose-100",
  };
  el.className = `rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md transition ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, 3000);
}

function scoreBadge(score) {
  let cls = "bg-slate-800 text-slate-300 border-slate-700";
  if (score >= 85) cls = "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  else if (score >= 70) cls = "bg-cyan-500/20 text-cyan-300 border-cyan-500/40";
  else if (score >= 55) cls = "bg-amber-500/20 text-amber-300 border-amber-500/40";
  return `<span class="inline-flex items-center justify-center rounded-lg border px-2.5 py-1 text-xs font-bold ${cls}">${score}/100</span>`;
}

function getBuyInfo(item) {
  const enc = encodeURIComponent(item.name);
  if (item.source === "parkio") {
    return {
      url: `https://park.io/domains/view/${enc}`,
      label: "Park.io Backorder",
      platform: "Park.io",
      hint: "Ücretsiz backorder sırasına girilir, yakalanırsa ödenir",
      cls: "border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25",
    };
  }
  return {
    url: `https://www.dynadot.com/market/auction/${enc}`,
    label: item.bids === 0 || item.bids === null ? "Dynadot Teklif Ver" : "Dynadot Açık Artırma",
    platform: "Dynadot",
    hint: "Dynadot açık artırma sayfasından teklif verilir",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25",
  };
}

function renderDroppingDomains() {
  const container = document.getElementById("dropping-container");
  const summary = document.getElementById("drop-summary");
  summary.textContent = `${dropState.items.length} değerli düşen domain listeleniyor`;

  if (dropState.items.length === 0) {
    container.innerHTML = `
      <div class="p-12 text-center text-sm text-slate-400">
        Filtrelere uygun domain bulunamadı. Listeyi tazelemek için <strong>Listeyi Güncelle</strong> butonuna tıklayın.
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="min-w-full divide-y divide-slate-800/80 text-left text-xs">
        <thead class="bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
          <tr>
            <th class="px-4 py-3">Domain &amp; Neden Değerli?</th>
            <th class="px-4 py-3">Fırsat Skoru</th>
            <th class="px-4 py-3">Aranma / Talep Sinyalleri</th>
            <th class="px-4 py-3">Düşüş / Bitiş</th>
            <th class="px-4 py-3 text-right">Analiz &amp; Satın Alma</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800/60 bg-slate-950/30">
          ${dropState.items
            .map((item) => {
              const isAnalyzing = dropState.analyzingIds.has(item.id);
              const reasonsHtml = (item.score_reasons || [])
                .map(
                  (r) =>
                    `<span class="inline-block rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">${escapeHtml(r)}</span>`
                )
                .join(" ");

              const signals = [];
              if (item.bids === 0 || item.bids === null) {
                signals.push(`<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-emerald-300 font-semibold">0 teklif${item.bid_price ? " • " + escapeHtml(item.bid_price) : ""}</span>`);
              } else {
                signals.push(`<span class="text-amber-300">${item.bids} teklif (${escapeHtml(item.bid_price || "")})</span>`);
              }
              if (item.tld_count) signals.push(`<span class="text-cyan-300 font-medium">${item.tld_count} TLD</span>`);
              if (item.appraisal_usd) signals.push(`<span class="text-emerald-300 font-medium">$${item.appraisal_usd.toLocaleString("en-US")}</span>`);
              if (item.age_years) signals.push(`<span class="text-slate-300">${item.age_years} yıl</span>`);
              if (item.backlinks) signals.push(`<span class="text-indigo-300">${item.backlinks} link</span>`);

              const analysisHtml = item.analyzed_at
                ? `<div class="mt-2 rounded-lg border border-indigo-500/25 bg-indigo-950/25 p-2.5 space-y-1.5">
                    <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span class="font-semibold text-indigo-300">Google Önerileri (${item.google_suggest_count || 0}):</span>
                      ${
                        (item.google_suggestions || []).length
                          ? item.google_suggestions
                              .slice(0, 8)
                              .map((s) => `<span class="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-200">${escapeHtml(s)}</span>`)
                              .join("")
                          : `<span class="text-slate-500">Öneri bulunamadı</span>`
                      }
                    </div>
                    <div class="text-[11px] text-slate-400">
                      Wayback Geçmişi:
                      ${
                        item.wayback_available && item.wayback_url
                          ? `<a href="${escapeHtml(item.wayback_url)}" target="_blank" rel="noopener" class="text-emerald-400 underline hover:text-emerald-300">Arşiv Mevcut (Görüntüle)</a>`
                          : `<span class="text-slate-500">Kayıt yok</span>`
                      }
                    </div>
                  </div>`
                : "";

              return `
              <tr class="hover:bg-slate-900/50 transition align-top">
                <td class="px-4 py-3">
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="copyText('${escapeHtml(item.name)}')" title="Kopyala"
                      class="text-sm font-semibold text-white hover:text-amber-300 transition">${escapeHtml(item.name)}</button>
                    <span class="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">${escapeHtml(item.source)}</span>
                    <span class="text-[10px] text-slate-500">${item.length} harf</span>
                  </div>
                  <div class="mt-1.5 flex flex-wrap gap-1">${reasonsHtml}</div>
                  ${analysisHtml}
                </td>
                <td class="px-4 py-3 whitespace-nowrap">
                  ${scoreBadge(item.value_score)}
                </td>
                <td class="px-4 py-3">
                  <div class="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px]">
                    ${signals.length ? signals.join('<span class="text-slate-700">•</span>') : '<span class="text-slate-500">-</span>'}
                  </div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-slate-300">
                  ${escapeHtml(item.drop_date || "-")}
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-right">
                  <div class="inline-flex flex-wrap items-center justify-end gap-1.5">
                    <button onclick="analyzeDropping(${item.id})" ${isAnalyzing ? "disabled" : ""}
                      class="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20 disabled:opacity-50 transition">
                      ${isAnalyzing ? "Analiz..." : "Google & Wayback"}
                    </button>
                    ${(() => {
                      const b = getBuyInfo(item);
                      return `<a href="${b.url}" target="_blank" rel="noopener" title="${escapeHtml(b.hint)}"
                        class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${b.cls}">
                        ${escapeHtml(b.label)}
                        <svg class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                      </a>`;
                    })()}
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
  showToast(`${text} kopyalandı.`, "info");
};

async function fetchDroppingDomains(autoRefreshIfEmpty = false) {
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
  if (sort) params.set("sort", sort);

  try {
    const res = await fetch(`/api/dropping?${params.toString()}`);
    if (!res.ok) return;
    dropState.items = await res.json();

    if (autoRefreshIfEmpty && dropState.items.length === 0 && !q && !tld && minScore === "0" && maxLen === "0") {
      await refreshDroppingFeed();
      return;
    }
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
  document.getElementById("dropping-container").innerHTML = `
    <div class="p-12 text-center text-sm text-slate-300">
      Dynadot ve Park.io kaynaklarından düşen değerli domainler güncelleniyor...
    </div>`;
  try {
    const res = await fetch("/api/dropping/refresh", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      showToast(`${data.count} değerli düşen domain güncellendi!`, "success");
      await fetchDroppingDomains(false);
    } else {
      showToast("Liste güncellenemedi.", "error");
    }
  } catch {
    showToast("Sunucu bağlantı hatası.", "error");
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
    if (res.ok) {
      const updated = await res.json();
      const idx = dropState.items.findIndex((x) => x.id === id);
      if (idx !== -1) dropState.items[idx] = updated;
      showToast(`${updated.name} için Google & Wayback analizi tamamlandı.`, "success");
    } else {
      showToast("Analiz başarısız oldu.", "error");
    }
  } catch {
    showToast("Analiz sırasında hata oluştu.", "error");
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
  box.innerHTML = `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-300">Sorgulanıyor (RDAP + Google Suggest + Wayback)...</div>`;

  try {
    const res = await fetch(`/api/check?domain=${encodeURIComponent(domain)}`);
    const d = await res.json();
    if (!res.ok) {
      box.innerHTML = `<div class="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-xs text-rose-200">${escapeHtml(d.detail || "Sorgulama başarısız.")}</div>`;
      return;
    }

    const statusColors = {
      available: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
      pending_delete: "bg-rose-500/20 text-rose-300 border-rose-500/40",
      expiring_soon: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      active: "bg-slate-800 text-slate-300 border-slate-700",
      unknown: "bg-slate-800 text-slate-400 border-slate-700",
    };

    box.innerHTML = `
      <div class="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2.5">
            <span class="text-base font-bold text-white">${escapeHtml(d.domain)}</span>
            <span class="rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusColors[d.status] || statusColors.unknown}">${escapeHtml(d.status_label)}</span>
          </div>
          <div class="flex items-center gap-2">
            <span class="text-slate-400">Fırsat Skoru:</span>
            ${scoreBadge(d.value_score)}
          </div>
        </div>

        <div class="flex flex-wrap gap-x-5 gap-y-1 text-slate-400">
          ${d.expires_at ? `<span>Bitiş Tarihi: <strong class="text-slate-200">${escapeHtml(d.expires_at)}</strong></span>` : ""}
          ${d.registrar ? `<span>Registrar: <strong class="text-slate-200">${escapeHtml(d.registrar)}</strong></span>` : ""}
          <span>Wayback: ${d.wayback_available && d.wayback_url ? `<a href="${escapeHtml(d.wayback_url)}" target="_blank" class="text-emerald-400 underline">Arşiv Var</a>` : `<span class="text-slate-500">Yok</span>`}</span>
        </div>

        ${
          d.score_reasons && d.score_reasons.length
            ? `<div class="flex flex-wrap gap-1.5">${d.score_reasons.map((r) => `<span class="rounded bg-slate-900 border border-slate-800 px-2 py-0.5 text-[11px] text-slate-300">${escapeHtml(r)}</span>`).join("")}</div>`
            : ""
        }

        <div class="flex flex-wrap items-center gap-1.5">
          <span class="font-semibold text-indigo-300">Google Önerileri (${(d.google_suggestions || []).length}):</span>
          ${
            (d.google_suggestions || []).length
              ? d.google_suggestions.map((s) => `<span class="rounded bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-200">${escapeHtml(s)}</span>`).join("")
              : `<span class="text-slate-500">Öneri bulunamadı</span>`
          }
        </div>

        <div class="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2.5">
          <span class="text-slate-400">Nereden Alınır:</span>
          ${
            d.status === "available"
              ? `<a href="https://www.dynadot.com/domain/search?domain=${encodeURIComponent(d.domain)}" target="_blank" rel="noopener" class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25">Dynadot'ta Kayıt Et ↗</a>
                 <a href="https://www.namecheap.com/domains/registration/results/?domain=${encodeURIComponent(d.domain)}" target="_blank" rel="noopener" class="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25">Namecheap'te Kayıt Et ↗</a>`
              : `<a href="https://www.dynadot.com/market/auction/${encodeURIComponent(d.domain)}" target="_blank" rel="noopener" class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25">Dynadot Açık Artırma / Backorder ↗</a>
                 <a href="https://www.dropcatch.com/domain/${encodeURIComponent(d.domain)}" target="_blank" rel="noopener" class="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25">DropCatch Backorder ↗</a>`
          }
        </div>
      </div>`;
  } catch {
    box.innerHTML = `<div class="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-xs text-rose-200">Sunucu bağlantı hatası.</div>`;
  } finally {
    btn.disabled = false;
  }
});

// Event listeners
document.getElementById("btn-how-to-buy").addEventListener("click", () => {
  document.getElementById("how-to-buy-panel").classList.toggle("hidden");
});
document.getElementById("close-how-to-buy").addEventListener("click", () => {
  document.getElementById("how-to-buy-panel").classList.add("hidden");
});
document.getElementById("btn-refresh-dropping").addEventListener("click", refreshDroppingFeed);

let dropSearchTimer = null;
document.getElementById("drop-search").addEventListener("input", () => {
  clearTimeout(dropSearchTimer);
  dropSearchTimer = setTimeout(() => fetchDroppingDomains(false), 250);
});
document.getElementById("drop-tld").addEventListener("change", () => fetchDroppingDomains(false));
document.getElementById("drop-min-score").addEventListener("change", () => fetchDroppingDomains(false));
document.getElementById("drop-max-len").addEventListener("change", () => fetchDroppingDomains(false));
document.getElementById("drop-sort").addEventListener("change", () => fetchDroppingDomains(false));
document.getElementById("drop-no-bids").addEventListener("change", () => fetchDroppingDomains(false));

// İlk yükleme: varsayılan olarak Sunucular & Toplu SSL sekmesini aç (çevrimdışı modda sıfır dış istek)
const appConfig = { offlineMode: true };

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
    btn.className = "inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition";
    btn.textContent = "Çevrimdışı Koruma: AKTİF (Sıfır Dış Çıkış)";
  } else {
    btn.className = "inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition";
    btn.textContent = "Çevrimiçi Mod (Dış Ağ Açık)";
  }
}

document.getElementById("btn-offline-toggle")?.addEventListener("click", async () => {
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
    showToast(
      appConfig.offlineMode
        ? "Çevrimdışı koruma açıldı: dış internete tüm çıkışlar engellendi."
        : "Çevrimiçi mod açıldı: dış kaynaklara erişime izin verildi.",
      appConfig.offlineMode ? "success" : "info"
    );
  }
});

function syncServerFormFields() {
  const mode = document.getElementById("srv-ssl-mode")?.value;
  const web = document.getElementById("srv-web")?.value;
  const acmeWrap = document.getElementById("srv-acme-wrap");
  const existWrap = document.getElementById("srv-existing-wrap");
  const keyFileWrap = document.getElementById("srv-keyfile-wrap");
  const thumbWrap = document.getElementById("srv-thumb-wrap");

  if (acmeWrap) acmeWrap.classList.toggle("hidden", mode !== "internal_acme");
  if (existWrap) existWrap.classList.toggle("hidden", mode !== "existing_cert");
  if (keyFileWrap) keyFileWrap.classList.toggle("hidden", web === "iis");
  if (thumbWrap) thumbWrap.classList.toggle("hidden", web !== "iis");
}

document.getElementById("srv-ssl-mode")?.addEventListener("change", syncServerFormFields);
document.getElementById("srv-web")?.addEventListener("change", syncServerFormFields);
syncServerFormFields();

loadAppSettings();
fetchDroppingDomains(false);
switchMainTab("servers");

// ============================================================
// SEKMELER & SUNUCULAR + TOPLU SSL KURULUMU
// ============================================================
const srvState = {
  servers: [],
  deployingServerId: null,
};

function switchMainTab(tab) {
  const dropPanel = document.getElementById("tab-panel-dropping");
  const srvPanel = document.getElementById("tab-panel-servers");
  const dropBtn = document.getElementById("tab-btn-dropping");
  const srvBtn = document.getElementById("tab-btn-servers");

  const idleCls = "inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2 text-sm font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white";
  if (tab === "servers") {
    dropPanel.classList.add("hidden");
    srvPanel.classList.remove("hidden");
    dropBtn.className = idleCls;
    srvBtn.className = "inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition";
    fetchServers();
    fetchSslLogs();
  } else {
    srvPanel.classList.add("hidden");
    dropPanel.classList.remove("hidden");
    srvBtn.className = idleCls;
    dropBtn.className = "inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition";
  }
}

document.getElementById("tab-btn-dropping").addEventListener("click", () => switchMainTab("dropping"));
document.getElementById("tab-btn-servers").addEventListener("click", () => switchMainTab("servers"));

async function fetchServers() {
  try {
    const res = await fetch("/api/servers");
    if (!res.ok) return;
    srvState.servers = await res.json();
    renderServers();
  } catch (e) {
    console.error(e);
  }
}

function renderServers() {
  const container = document.getElementById("servers-list");
  if (!srvState.servers.length) {
    container.innerHTML = `<div class="glass-card rounded-2xl p-10 text-center text-xs text-slate-400">Henüz sunucu tanımlanmadı. Soldaki formdan ilk sunucunuzu ekleyin.</div>`;
    return;
  }

  container.innerHTML = srvState.servers
    .map((s) => {
      const isDeploying = srvState.deployingServerId === s.id;
      const doms = s.domains || [];
      return `
      <div class="glass-card rounded-2xl p-5 space-y-4 text-xs">
        <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-semibold text-white">${escapeHtml(s.name)}</span>
              <span class="rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-[10px] uppercase text-emerald-300">${escapeHtml(s.webserver)}</span>
              <span class="rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-[10px] text-cyan-300">${s.ssl_mode === "existing_cert" ? "Mevcut Sertifika" : s.ssl_mode === "offline_ca" ? "Offline CA" : s.ssl_mode === "internal_acme" ? "Kurum İçi ACME" : "Let's Encrypt"}</span>
            </div>
            <div class="mt-1 font-mono text-[11px] text-slate-400">
              ${escapeHtml(s.username)}@${escapeHtml(s.host)}:${s.port} • ${escapeHtml(s.email)}
            </div>
            ${s.ssl_mode === "existing_cert" ? `<div class="mt-0.5 font-mono text-[10px] text-slate-500">Sertifika: ${escapeHtml(s.cert_thumbprint || s.cert_path || "-")}${s.copy_local_cert ? " (scp ile dağıt)" : ""}</div>` : ""}
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" onclick="testServer(${s.id})"
              class="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20">
              SSH Test
            </button>
            <button type="button" onclick="discoverDomains(${s.id})"
              class="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20">
              Domainleri Tara
            </button>
            <button type="button" onclick="deleteServer(${s.id}, '${escapeHtml(s.name)}')"
              class="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:border-rose-500/40 hover:text-rose-400">
              Sil
            </button>
          </div>
        </div>

        <div id="srv-msg-${s.id}" class="hidden rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] whitespace-pre-wrap max-h-44 overflow-y-auto"></div>

        <!-- Toplu Domain Ekle + Opsiyonel Hedef Yönlendirme -->
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input id="srv-add-doms-${s.id}" type="text" placeholder="Domain(ler): erp.local, portal.local"
            class="rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500" />
          <div class="flex gap-2">
            <input id="srv-add-target-${s.id}" type="text" placeholder="Yönlendirme (opsiyonel): http://10.0.1.20:8080"
              class="flex-1 rounded-xl border border-slate-700/80 bg-slate-950 px-3 py-2 text-xs font-mono text-white placeholder-slate-500" />
            <button type="button" onclick="addDomainsToServer(${s.id})"
              class="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-medium text-slate-200 hover:bg-slate-800">
              + Ekle
            </button>
          </div>
        </div>

        <!-- Domain Seçim Listesi -->
        ${
          doms.length === 0
            ? `<div class="rounded-xl border border-dashed border-slate-800 py-5 text-center text-slate-500">
                Henüz domain eklenmedi. <strong>Domainleri Tara</strong> ile sunucudaki Nginx/Apache domainlerini çekebilir veya yukarıdan ekleyebilirsiniz.
              </div>`
            : `
        <div class="space-y-2">
          <div class="flex items-center justify-between text-[11px] text-slate-400">
            <label class="inline-flex items-center gap-2 cursor-pointer text-slate-300">
              <input type="checkbox" checked onchange="toggleAllServerDomains(${s.id}, this.checked)" class="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-emerald-500" />
              Tümünü Seç (${doms.length} domain)
            </label>
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input id="srv-www-${s.id}" type="checkbox" class="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-emerald-500" />
              www. alt domainini de kur
            </label>
          </div>

          <div class="max-h-52 overflow-y-auto divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-950/50">
            ${doms
              .map(
                (d) => `
              <div class="flex items-center justify-between px-3 py-2 hover:bg-slate-900/50">
                <label class="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
                  <input type="checkbox" checked value="${escapeHtml(d.domain)}" class="srv-dom-cb-${s.id} h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-emerald-500" />
                  <span class="font-medium text-slate-100 truncate">${escapeHtml(d.domain)}</span>
                  ${d.target_url ? `<span class="font-mono text-[10px] text-cyan-300 truncate">→ ${escapeHtml(d.target_url)}</span>` : ""}
                  <span class="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-500">${escapeHtml(d.source)}</span>
                </label>
                <div class="flex items-center gap-2">
                  <button type="button" onclick="editDomainTarget(${d.id}, '${escapeHtml(d.domain)}', '${escapeHtml(d.target_url || "")}')" title="Yönlendirme URL Düzenle"
                    class="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300">
                    Yönlendir
                  </button>
                  <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    d.ssl_status === "installed"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : d.ssl_status === "failed"
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-slate-800 text-slate-400"
                  }">
                    ${d.ssl_status === "installed" ? "SSL Kuruldu" : d.ssl_status === "failed" ? "Hata" : "Bekliyor"}
                  </span>
                  <button type="button" onclick="removeServerDomain(${d.id})" class="text-slate-500 hover:text-rose-400">&times;</button>
                </div>
              </div>`
              )
              .join("")}
          </div>

          <button type="button" onclick="deploySelectedSsl(${s.id})" ${isDeploying ? "disabled" : ""}
            class="w-full rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 py-2.5 text-xs font-semibold text-white shadow-md hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 transition">
            ${isDeploying ? "Sunucuya bağlanılıyor ve seçili domainlere SSL kuruluyor..." : "Seçili Domainlere Toplu SSL Kur"}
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
  if (!res.ok) {
    showToast(data.detail || "Sunucu eklenemedi.", "error");
  } else {
    showToast(`${data.name} eklendi.`, "success");
    document.getElementById("srv-name").value = "";
    document.getElementById("srv-host").value = "";
    await fetchServers();
  }
});

window.testServer = async function (serverId) {
  const box = document.getElementById(`srv-msg-${serverId}`);
  box.classList.remove("hidden");
  box.className = "rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-slate-300 whitespace-pre-wrap";
  box.textContent = "SSH bağlantısı test ediliyor...";
  const res = await fetch(`/api/servers/${serverId}/test`, { method: "POST" });
  const data = await res.json();
  box.className = `rounded-xl border p-3 font-mono text-[11px] whitespace-pre-wrap ${data.ok ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200" : "border-rose-500/40 bg-rose-950/30 text-rose-200"}`;
  box.textContent = `${data.message}\n${data.output || data.error || ""}`.trim();
};

window.discoverDomains = async function (serverId) {
  const box = document.getElementById(`srv-msg-${serverId}`);
  box.classList.remove("hidden");
  box.className = "rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-slate-300 whitespace-pre-wrap";
  box.textContent = "Sunucudaki Nginx/Apache configleri taranıyor...";
  const res = await fetch(`/api/servers/${serverId}/discover`, { method: "POST" });
  const data = await res.json();
  box.className = `rounded-xl border p-3 font-mono text-[11px] whitespace-pre-wrap ${data.ok ? "border-cyan-500/40 bg-cyan-950/30 text-cyan-200" : "border-rose-500/40 bg-rose-950/30 text-rose-200"}`;
  box.textContent = data.message || "";
  await fetchServers();
};

window.addDomainsToServer = async function (serverId) {
  const inp = document.getElementById(`srv-add-doms-${serverId}`);
  const tgt = document.getElementById(`srv-add-target-${serverId}`);
  const raw = inp.value.trim();
  const targetUrl = tgt ? tgt.value.trim() : "";
  if (!raw) return;
  const res = await fetch(`/api/servers/${serverId}/domains`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domains: raw, target_url: targetUrl || null }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.detail || "Domain eklenemedi.", "error");
  } else {
    inp.value = "";
    if (tgt) tgt.value = "";
    showToast("Domainler eklendi.", "success");
    await fetchServers();
  }
};

window.editDomainTarget = async function (domId, domainName, currentTarget) {
  const val = prompt(`${domainName} için iç ağ hedef yönlendirme URL'si (boş bırakırsanız yönlendirme kalkar):`, currentTarget || "http://10.0.1.20:8080");
  if (val === null) return;
  const res = await fetch(`/api/server-domains/${domId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target_url: val.trim() || null }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.detail || "Yönlendirme güncellenemedi.", "error");
  } else {
    showToast(`${domainName} yönlendirmesi güncellendi.`, "success");
    await fetchServers();
  }
};

window.removeServerDomain = async function (domId) {
  await fetch(`/api/server-domains/${domId}`, { method: "DELETE" });
  await fetchServers();
};

window.deleteServer = async function (serverId, name) {
  if (!confirm(`'${name}' sunucusu ve domain listesi silinsin mi?`)) return;
  await fetch(`/api/servers/${serverId}`, { method: "DELETE" });
  showToast(`${name} silindi.`, "info");
  await fetchServers();
};

window.toggleAllServerDomains = function (serverId, checked) {
  document.querySelectorAll(`.srv-dom-cb-${serverId}`).forEach((cb) => {
    cb.checked = checked;
  });
};

window.deploySelectedSsl = async function (serverId) {
  const selected = Array.from(document.querySelectorAll(`.srv-dom-cb-${serverId}:checked`)).map((cb) => cb.value);
  if (!selected.length) {
    showToast("Lütfen en az bir domain seçin.", "error");
    return;
  }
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
      const ok = data.status === "success";
      box.className = `rounded-xl border p-3 font-mono text-[11px] whitespace-pre-wrap max-h-56 overflow-y-auto ${ok ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200" : "border-rose-500/40 bg-rose-950/30 text-rose-200"}`;
      box.textContent = `Durum: ${data.status} (Kod: ${data.exit_code})\nBaşarılı: ${(data.succeeded || []).join(", ") || "-"}\nHatalı: ${(data.failed || []).join(", ") || "-"}\n\n${data.stdout || ""}${data.stderr ? "\nSTDERR:\n" + data.stderr : ""}`.trim();
    }
    showToast(data.status === "success" ? "Toplu SSL kurulumu tamamlandı!" : "Kurulumda hata oluştu, çıktıya bakın.", data.status === "success" ? "success" : "error");
  } catch {
    srvState.deployingServerId = null;
    renderServers();
    showToast("Sunucu bağlantı hatası.", "error");
  }
};

async function fetchSslLogs() {
  try {
    const res = await fetch("/api/ssl-logs");
    if (!res.ok) return;
    const logs = await res.json();
    const el = document.getElementById("ssl-logs-list");
    if (!logs.length) {
      el.innerHTML = `<div class="py-4 text-center text-slate-500">Henüz kurulum yapılmadı.</div>`;
      return;
    }
    el.innerHTML = logs
      .map(
        (l) => `
      <details class="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <summary class="flex cursor-pointer items-center justify-between gap-2 list-none">
          <div>
            <span class="font-semibold text-white">${escapeHtml(l.server_name)}</span>
            <span class="ml-2 text-slate-400">${escapeHtml((l.domains || []).join(", "))}</span>
          </div>
          <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold ${l.status === "success" ? "bg-emerald-500/20 text-emerald-300" : l.status === "partial" ? "bg-amber-500/20 text-amber-300" : "bg-rose-500/20 text-rose-300"}">
            ${escapeHtml(l.status)}
          </span>
        </summary>
        <div class="mt-2 border-t border-slate-800 pt-2 space-y-1.5">
          ${l.stdout ? `<pre class="rounded bg-slate-900 p-2 font-mono text-[10px] text-slate-200 overflow-x-auto">${escapeHtml(l.stdout)}</pre>` : ""}
          ${l.stderr ? `<pre class="rounded bg-rose-950/40 p-2 font-mono text-[10px] text-rose-200 overflow-x-auto">${escapeHtml(l.stderr)}</pre>` : ""}
        </div>
      </details>`
      )
      .join("");
  } catch (e) {
    console.error(e);
  }
}

document.getElementById("btn-refresh-ssl-logs").addEventListener("click", fetchSslLogs);

