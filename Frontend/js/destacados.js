import { archive } from "./archivo.js";
import { cardsAPI } from "./tarjetas.js";

/* Historias de la portada: los últimos registros cargados que tienen imagen. */
async function renderFeatured() {
  const container = document.getElementById("featuredCards");
  if (!container) return;

  const status = container.querySelector(".destacados-status");

  try {
    const featured = await archive.destacados();

    if (!featured.length) {
      if (status) status.textContent = "Todavía no hay historias destacadas.";
      return;
    }

    container.innerHTML = featured.map(record => cardsAPI.featured(record)).join("");

    if (window.GabIcons) window.GabIcons.scan();
    else if (window.Iconify) window.Iconify.scan(container);
  } catch (error) {
    if (status) status.textContent = "No se pudieron cargar las historias destacadas.";
  }
}

renderFeatured();
