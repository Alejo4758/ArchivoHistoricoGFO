import { config } from "./config.js";
import { utils } from "./utils.js";

export const cardsAPI = (() => {
  "use strict";

  const { categoryLabels, categoryIcons } = config;
  const { escapeHTML, iconHTML, recordDate, detailUrl } = utils;
  const FALLBACK = escapeHTML(config.fallbackImage);
  // Los registros con video o audio se muestran como tales (aunque la categoría sea "fotografías")
  const MEDIOS = Object.freeze({ video: { label: "Video", icon: "video" }, audio: { label: "Audio", icon: "music" } });

  function tipoVisual(record) {
    const type = record.tipo || "documentos";
    const medio = MEDIOS[record.medio];
    return {
      icon: medio?.icon || categoryIcons[type] || "archive",
      label: medio?.label || categoryLabels[type] || "Registro"
    };
  }

  function imageHTML(record, placeholder) {
    return record.imagen
      ? `<img src="${escapeHTML(record.imagen)}" alt="${escapeHTML(record.titulo)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK}'">`
      : placeholder();
  }

  function preview(record) {
    const { icon, label } = tipoVisual(record);
    const image = imageHTML(record, () =>
      `<div class="search-preview-placeholder">${iconHTML(icon)}</div>`);
    const date = recordDate(record);
    return `<article class="search-preview-card" data-record-id="${escapeHTML(record.id)}" data-detalle="${escapeHTML(record.registro_id || record.id)}" role="link" tabindex="0" aria-label="${escapeHTML(record.titulo)}">
      <div class="search-preview-card-media">${image}<span class="search-preview-card-type" title="${label}">${iconHTML(icon)}</span></div>
      <div class="search-preview-card-body">
        <h3>${escapeHTML(record.titulo)}</h3>
        <p class="search-preview-card-meta">${iconHTML(icon)}${label}</p>
        <p class="search-preview-card-date">${iconHTML("calendar-days")}${escapeHTML(date)}</p>
      </div>
    </article>`;
  }

  function featured(record) {
    const { icon } = tipoVisual(record);
    const image = imageHTML(record, () =>
      `<span class="featured-card-placeholder">${iconHTML(icon)}</span>`);
    return `<button type="button" class="featured-card" data-record-id="${escapeHTML(record.id)}" data-detalle="${escapeHTML(record.registro_id || record.id)}">
      <span class="featured-card-media">${image}</span>
      <span class="featured-card-body">
        <span class="featured-card-title">${escapeHTML(record.titulo)}</span>
        <span class="featured-card-date">${iconHTML("calendar-days")}${escapeHTML(recordDate(record))}</span>
      </span>
    </button>`;
  }

  // Las tarjetas abren la ficha del registro (detalle.html, diseño anterior)
  const abrir = elemento => { location.href = detailUrl(elemento.dataset.detalle); };
  document.addEventListener("click", event => {
    const tarjeta = event.target.closest("[data-detalle]");
    if (tarjeta) abrir(tarjeta);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const tarjeta = event.target.closest?.("article[data-detalle]");
    if (!tarjeta) return;
    event.preventDefault();
    abrir(tarjeta);
  });

  return Object.freeze({ preview, featured, tipoVisual });
})();
