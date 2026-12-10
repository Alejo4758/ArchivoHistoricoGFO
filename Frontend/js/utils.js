import { config } from "./config.js";

export const utils = (() => {
  "use strict";

  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  const iconHTML = name => `<span data-icon="lucide:${name}" aria-hidden="true"></span>`;

  function searchCriteria(query, category, filters) {
    return {
      consulta: query,
      categoria: category,
      fecha: filters.dateActive ? { desde: filters.from, hasta: filters.to } : null
    };
  }

  function recordDate(record) {
    return record.expresion_fecha || record.fecha_inicio || "Fecha sin determinar";
  }

  // "uploads/1-foto año.jpg" (como está en la base) -> URL completa del servidor, con cada tramo codificado
  function imageUrl(ruta) {
    if (!ruta) return null;
    let limpia = String(ruta).replace(/\\/g, "/");
    if (/^https?:/i.test(limpia)) return limpia;
    if (!limpia.startsWith("uploads/")) limpia = `uploads/${limpia}`;
    const tramos = limpia.split("/").map(t => encodeURIComponent(t).replace(/'/g, "%27"));
    return `${config.backendUrl}/${tramos.join("/")}`;
  }

  const detailUrl = id => `${config.detailPage}?id=${encodeURIComponent(id)}`;

  return Object.freeze({ escapeHTML, iconHTML, searchCriteria, recordDate, imageUrl, detailUrl });
})();
