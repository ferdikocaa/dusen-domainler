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

function showToast(message) {
  const container = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, 2600);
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
    return { url: `https://park.io/domains/view/${enc}`, label: "Park.io Backorder", cls: "btn-outline-sky" };
  }
  return {
    url: `https://www.dynadot.com/market/auction/${enc}`,
    label: item.bids === 0 || item.bids === null ? "Dynadot Teklif Ver" : "Dynadot Artırma",
    cls: "btn-orange",
  };
}

function getFilteredItems() {
  const q = document.getElementById("drop-search").value.trim().toLowerCase();
  const tld = document.getElementById("drop-tld").value;
  const minScore = parseInt(document.getElementById("drop-min-score").value, 10) || 0;
  const maxLen = parseInt(document.getElementById("drop-max-len").value, 10) || 0;
  const noBids = document.getElementById("drop-no-bids").checked;
  const sort = document.getElementById("drop-sort").value;

  const list = state.allItems.filter((it) => {
    if (q && !it.name.toLowerCase().includes(q)) return false;
    if (tld && it.tld !== tld) return false;
    if (minScore > 0 && it.value_score < minScore) return false;
    if (maxLen > 0 && it.length > maxLen) return false;
    if (noBids && it.bids && it.bids > 0) return false;
    return true;
  });

  list.sort((a, b) => {
    if (sort === "tr_vol") return (b.tr_volume_score || 0) - (a.tr_volume_score || 0) || b.value_score - a.value_score;
    if (sort === "gl_vol") return (b.global_volume_score || 0) - (a.global_volume_score || 0) || b.value_score - a.value_score;
    if (sort === "appraisal") return (b.appraisal_usd || 0) - (a.appraisal_usd || 0) || b.value_score - a.value_score;
    if (sort === "tld_count") return (b.tld_count || 0) - (a.tld_count || 0) || b.value_score - a.value_score;
    if (sort === "shortest") return a.length - b.length || b.value_score - a.value_score;
    return b.value_score - a.value_score || (b.appraisal_usd || 0) - (a.appraisal_usd || 0);
  });

  return list;
}

function renderList() {
  const items = getFilteredItems();
  document.getElementById("kpi-total").textContent = String(items.length);
  document.getElementById("kpi-nobid").textContent = String(items.filter((x) => !x.bids || x.bids === 0).length);
  document.getElementById("kpi-tr-high").textContent = String(items.filter((x) => (x.tr_volume_score || 0) >= 65).length);
  document.getElementById("kpi-gl-high").textContent = String(items.filter((x) => (x.global_volume_score || 0) >= 70).length);
  document.getElementById("drop-summary").textContent = `${items.length} fırsat domain listeleniyor`;

  const container = document.getElementById("dropping-container");
  if (!items.length) {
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
            <th class="text-right">Kontrol &amp; Teklif</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map((item) => {
              const reasonsHtml = (item.score_reasons || []).map((r) => `<span class="chip">${escapeHtml(r)}</span>`).join(" ");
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
              const encName = encodeURIComponent(item.name);
              const encKw = encodeURIComponent(item.keyword.replace(/-/g, " "));

              return `
              <tr>
                <td>
                  <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="copyText('${escapeHtml(item.name)}')" style="background:none;border:none;padding:0;font-size:0.9rem;font-weight:800;color:#fff;">${escapeHtml(item.name)}</button>
                    <span class="chip">${escapeHtml(item.source)}</span>
                    <span class="muted text-xs">${item.length} harf</span>
                  </div>
                  <div class="flex flex-wrap gap-1" style="margin-top:0.4rem;">${reasonsHtml}</div>
                </td>
                <td>${renderVolumeBars(item)}</td>
                <td style="white-space:nowrap;">${scoreBadge(item.value_score)}</td>
                <td><div class="flex flex-wrap gap-1">${signals.join("")}</div></td>
                <td style="white-space:nowrap;" class="muted">${escapeHtml(item.drop_date || "-")}</td>
                <td class="text-right" style="white-space:nowrap;">
                  <div class="inline-flex flex-wrap justify-end gap-1">
                    <a href="https://www.google.com/search?q=${encKw}" target="_blank" rel="noopener" class="btn btn-navy btn-sm">Google</a>
                    <a href="https://web.archive.org/web/*/${encName}" target="_blank" rel="noopener" class="btn btn-navy btn-sm">Wayback</a>
                    <a href="${buy.url}" target="_blank" rel="noopener" class="btn ${buy.cls} btn-sm">${escapeHtml(buy.label)} ↗</a>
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

async function loadData() {
  try {
    const res = await fetch(`./data/domains.json?v=${Date.now()}`);
    if (!res.ok) throw new Error("Veri yüklenemedi");
    const data = await res.json();
    state.allItems = data.items || [];
    state.updatedAt = data.updated_at;
    if (state.updatedAt) {
      document.getElementById("drop-updated-at").textContent =
        `Son güncelleme: ${new Date(state.updatedAt).toLocaleString("tr-TR")} • 6 saatte bir güncellenir`;
    }
    renderList();
  } catch {
    document.getElementById("dropping-container").innerHTML =
      `<div class="text-center" style="padding:3rem;color:#fda4af;">Veri yüklenirken hata oluştu.</div>`;
  }
}

document.getElementById("check-domain-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("input-check-domain");
  const btn = document.getElementById("btn-check-domain");
  const box = document.getElementById("check-result");
  const domain = input.value.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
  if (!domain || !domain.includes(".")) return showToast("Geçerli bir domain girin.");

  btn.disabled = true;
  box.classList.remove("hidden");
  box.innerHTML = `<div class="terminal-box">RDAP üzerinden sorgulanıyor...</div>`;
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`);
    let statusLabel = "Durum alınamadı";
    let expiresAt = null;
    if (res.status === 404) {
      statusLabel = "Boşta / Kayıt Edilebilir!";
    } else if (res.ok) {
      const data = await res.json();
      const expEv = (data.events || []).find((ev) => (ev.eventAction || "").toLowerCase() === "expiration");
      if (expEv && expEv.eventDate) {
        const dt = new Date(expEv.eventDate);
        expiresAt = dt.toISOString().slice(0, 10);
        const daysLeft = Math.floor((dt.getTime() - Date.now()) / 86400000);
        statusLabel = daysLeft < 0 ? `Süresi Dolmuş (${Math.abs(daysLeft)}g geçti)` : `Kayıtlı (${daysLeft} gün kaldı)`;
      } else {
        statusLabel = "Kayıtlı";
      }
    }
    const enc = encodeURIComponent(domain);
    const kw = encodeURIComponent(domain.split(".")[0]);
    box.innerHTML = `
      <div style="background:#06132b;border:1px solid var(--border-orange);border-radius:12px;padding:1rem;" class="stack-sm text-xs">
        <div class="flex flex-wrap items-center gap-2">
          <strong class="white-text" style="font-size:1rem;">${escapeHtml(domain)}</strong>
          <span class="chip chip-orange">${escapeHtml(statusLabel)}</span>
          ${expiresAt ? `<span class="muted">Bitiş: <strong class="white-text">${escapeHtml(expiresAt)}</strong></span>` : ""}
        </div>
        <div class="flex flex-wrap gap-2">
          <a href="https://www.google.com/search?q=${kw}" target="_blank" rel="noopener" class="btn btn-navy btn-sm">Google ↗</a>
          <a href="https://web.archive.org/web/*/${enc}" target="_blank" rel="noopener" class="btn btn-navy btn-sm">Wayback ↗</a>
          <a href="https://www.dynadot.com/market/auction/${enc}" target="_blank" rel="noopener" class="btn btn-orange btn-sm">Dynadot Teklif / Backorder ↗</a>
        </div>
      </div>`;
  } catch {
    box.innerHTML = `<div class="terminal-box">RDAP sorgusu başarısız oldu.</div>`;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("btn-how-to-buy").addEventListener("click", () => document.getElementById("how-to-buy-panel").classList.toggle("hidden"));
document.getElementById("close-how-to-buy").addEventListener("click", () => document.getElementById("how-to-buy-panel").classList.add("hidden"));

["drop-search", "drop-tld", "drop-min-score", "drop-max-len", "drop-sort", "drop-no-bids"].forEach((id) => {
  document.getElementById(id).addEventListener(id === "drop-search" ? "input" : "change", renderList);
});

loadData();
