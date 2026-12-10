const state = {
  allItems: [],
  updatedAt: null,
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
  }, 2800);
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
      cls: "border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25",
    };
  }
  return {
    url: `https://www.dynadot.com/market/auction/${enc}`,
    label: item.bids === 0 || item.bids === null ? "Dynadot Teklif Ver" : "Dynadot Açık Artırma",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25",
  };
}

function getFilteredItems() {
  const q = document.getElementById("drop-search").value.trim().toLowerCase();
  const tld = document.getElementById("drop-tld").value;
  const minScore = parseInt(document.getElementById("drop-min-score").value, 10) || 0;
  const maxLen = parseInt(document.getElementById("drop-max-len").value, 10) || 0;
  const noBids = document.getElementById("drop-no-bids").checked;
  const sort = document.getElementById("drop-sort").value;

  let list = state.allItems.filter((it) => {
    if (q && !it.name.toLowerCase().includes(q)) return false;
    if (tld && it.tld !== tld) return false;
    if (minScore > 0 && it.value_score < minScore) return false;
    if (maxLen > 0 && it.length > maxLen) return false;
    if (noBids && it.bids && it.bids > 0) return false;
    return true;
  });

  list.sort((a, b) => {
    if (sort === "appraisal") return (b.appraisal_usd || 0) - (a.appraisal_usd || 0) || b.value_score - a.value_score;
    if (sort === "tld_count") return (b.tld_count || 0) - (a.tld_count || 0) || b.value_score - a.value_score;
    if (sort === "shortest") return a.length - b.length || b.value_score - a.value_score;
    if (sort === "age") return (b.age_years || 0) - (a.age_years || 0) || b.value_score - a.value_score;
    return b.value_score - a.value_score || (b.appraisal_usd || 0) - (a.appraisal_usd || 0);
  });

  return list;
}

function renderList() {
  const items = getFilteredItems();
  const container = document.getElementById("dropping-container");
  document.getElementById("drop-summary").textContent = `${items.length} fırsat domain listeleniyor`;

  if (!items.length) {
    container.innerHTML = `<div class="p-12 text-center text-sm text-slate-400">Seçili filtrelere uygun domain bulunamadı.</div>`;
    return;
  }

  container.innerHTML = `
    <div class="overflow-x-auto">
      <table class="min-w-full divide-y divide-slate-800/80 text-left text-xs">
        <thead class="bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
          <tr>
            <th class="px-4 py-3">Domain &amp; Neden Değerli?</th>
            <th class="px-4 py-3">Fırsat Skoru</th>
            <th class="px-4 py-3">Talep &amp; Fiyat</th>
            <th class="px-4 py-3">Düşüş / Bitiş</th>
            <th class="px-4 py-3 text-right">Kontrol &amp; Teklif</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800/60 bg-slate-950/30">
          ${items
            .map((item) => {
              const reasonsHtml = (item.score_reasons || [])
                .map((r) => `<span class="inline-block rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">${escapeHtml(r)}</span>`)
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

              const buy = getBuyInfo(item);
              const encName = encodeURIComponent(item.name);
              const encKw = encodeURIComponent(item.keyword.replace(/-/g, " "));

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
                </td>
                <td class="px-4 py-3 whitespace-nowrap">${scoreBadge(item.value_score)}</td>
                <td class="px-4 py-3">
                  <div class="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px]">
                    ${signals.join('<span class="text-slate-700">•</span>')}
                  </div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-slate-300">${escapeHtml(item.drop_date || "-")}</td>
                <td class="px-4 py-3 whitespace-nowrap text-right">
                  <div class="inline-flex flex-wrap items-center justify-end gap-1.5">
                    <a href="https://www.google.com/search?q=${encKw}" target="_blank" rel="noopener"
                      class="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-1.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/20">Google</a>
                    <a href="https://web.archive.org/web/*/${encName}" target="_blank" rel="noopener"
                      class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20">Wayback</a>
                    <a href="${buy.url}" target="_blank" rel="noopener"
                      class="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${buy.cls}">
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
  showToast(`${text} kopyalandı.`, "info");
};

async function loadData() {
  try {
    const res = await fetch(`./data/domains.json?v=${Date.now()}`);
    if (!res.ok) throw new Error("Veri yüklenemedi");
    const data = await res.json();
    state.allItems = data.items || [];
    state.updatedAt = data.updated_at;
    if (state.updatedAt) {
      const d = new Date(state.updatedAt);
      document.getElementById("drop-updated-at").textContent =
        `Son güncelleme: ${d.toLocaleString("tr-TR")} • Her 6 saatte bir güncellenir`;
    }
    renderList();
  } catch (e) {
    document.getElementById("dropping-container").innerHTML =
      `<div class="p-12 text-center text-sm text-rose-300">Veri yüklenirken hata oluştu.</div>`;
  }
}

// Tekil Domain RDAP Sorgusu (Doğrudan tarayıcıdan)
document.getElementById("check-domain-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("input-check-domain");
  const btn = document.getElementById("btn-check-domain");
  const box = document.getElementById("check-result");
  let domain = input.value.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
  if (!domain || !domain.includes(".")) {
    showToast("Geçerli bir domain girin (örn: example.com)", "error");
    return;
  }

  btn.disabled = true;
  box.classList.remove("hidden");
  box.innerHTML = `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-300">RDAP üzerinden sorgulanıyor...</div>`;

  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`);
    let status = "unknown";
    let statusLabel = "Durum alınamadı";
    let expiresAt = null;
    let daysLeft = null;
    let registrar = null;

    if (res.status === 404) {
      status = "available";
      statusLabel = "Boşta / Kayıt Edilebilir!";
    } else if (res.ok) {
      const data = await res.json();
      const statuses = (data.status || []).join(" ").toLowerCase();
      const expEv = (data.events || []).find((ev) => (ev.eventAction || "").toLowerCase() === "expiration");
      if (expEv && expEv.eventDate) {
        const dt = new Date(expEv.eventDate);
        expiresAt = dt.toISOString().slice(0, 10);
        daysLeft = Math.floor((dt.getTime() - Date.now()) / 86400000);
      }
      const regEnt = (data.entities || []).find((en) => (en.roles || []).includes("registrar"));
      if (regEnt && Array.isArray(regEnt.vcardArray) && Array.isArray(regEnt.vcardArray[1])) {
        const fn = regEnt.vcardArray[1].find((x) => Array.isArray(x) && x[0] === "fn");
        if (fn && fn[3]) registrar = fn[3];
      }

      if (statuses.includes("pending delete") || statuses.includes("redemption")) {
        status = "pending_delete";
        statusLabel = "Düşmek Üzere (Pending Delete / Redemption)";
      } else if (daysLeft !== null && daysLeft < 0) {
        status = "pending_delete";
        statusLabel = `Süresi Dolmuş (${Math.abs(daysLeft)} gün geçti)`;
      } else if (daysLeft !== null && daysLeft <= 30) {
        status = "expiring_soon";
        statusLabel = `Düşmeye Yakın (${daysLeft} gün kaldı)`;
      } else {
        status = "active";
        statusLabel = daysLeft !== null ? `Kayıtlı (${daysLeft} gün kaldı)` : "Kayıtlı";
      }
    }

    const badgeMap = {
      available: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
      pending_delete: "bg-rose-500/20 text-rose-300 border-rose-500/40",
      expiring_soon: "bg-amber-500/20 text-amber-300 border-amber-500/40",
      active: "bg-slate-800 text-slate-300 border-slate-700",
      unknown: "bg-slate-800 text-slate-400 border-slate-700",
    };

    const enc = encodeURIComponent(domain);
    const kw = encodeURIComponent(domain.split(".")[0]);

    box.innerHTML = `
      <div class="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3 text-xs">
        <div class="flex flex-wrap items-center gap-2.5">
          <span class="text-base font-bold text-white">${escapeHtml(domain)}</span>
          <span class="rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeMap[status]}">${escapeHtml(statusLabel)}</span>
        </div>
        <div class="flex flex-wrap gap-x-5 gap-y-1 text-slate-400">
          ${expiresAt ? `<span>Bitiş: <strong class="text-slate-200">${escapeHtml(expiresAt)}</strong></span>` : ""}
          ${registrar ? `<span>Registrar: <strong class="text-slate-200">${escapeHtml(registrar)}</strong></span>` : ""}
        </div>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <a href="https://www.google.com/search?q=${kw}" target="_blank" rel="noopener" class="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-300">Google'da Ara ↗</a>
          <a href="https://web.archive.org/web/*/${enc}" target="_blank" rel="noopener" class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">Wayback Geçmişi ↗</a>
          ${
            status === "available"
              ? `<a href="https://www.dynadot.com/domain/search?domain=${enc}" target="_blank" rel="noopener" class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">Dynadot'ta Kayıt Et ↗</a>
                 <a href="https://www.namecheap.com/domains/registration/results/?domain=${enc}" target="_blank" rel="noopener" class="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200">Namecheap'te Kayıt Et ↗</a>`
              : `<a href="https://www.dynadot.com/market/auction/${enc}" target="_blank" rel="noopener" class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200">Dynadot Teklif / Backorder ↗</a>
                 <a href="https://www.dropcatch.com/domain/${enc}" target="_blank" rel="noopener" class="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200">DropCatch Backorder ↗</a>`
          }
        </div>
      </div>`;
  } catch {
    box.innerHTML = `<div class="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-xs text-rose-200">RDAP sorgusu başarısız oldu.</div>`;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("btn-how-to-buy").addEventListener("click", () => {
  document.getElementById("how-to-buy-panel").classList.toggle("hidden");
});
document.getElementById("close-how-to-buy").addEventListener("click", () => {
  document.getElementById("how-to-buy-panel").classList.add("hidden");
});

["drop-search", "drop-tld", "drop-min-score", "drop-max-len", "drop-sort", "drop-no-bids"].forEach((id) => {
  const ev = id === "drop-search" ? "input" : "change";
  document.getElementById(id).addEventListener(ev, renderList);
});

loadData();
