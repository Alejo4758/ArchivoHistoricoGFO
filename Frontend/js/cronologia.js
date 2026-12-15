import { config } from "./config.js";
import { utils } from "./utils.js";
import { cardsAPI } from "./tarjetas.js";
import "./cabecera.js";

/*
 * Cronología (cronologia.html): los registros por década.
 * El servidor interpreta la fecha de cada registro (texto libre) y devuelve cuántos hay en cada
 * década y la página de registros de la que se elija (/api/cronologia).
 */
(() => {
  "use strict";

  const { escapeHTML, iconHTML, imageUrl, recordDate, detailUrl } = utils;
  const $ = id => document.getElementById(id);

  const TAMANIO = 24;
  const TIMEOUT_MS = 15000;

  const grilla = $("cGrilla");
  const regla = $("cRegla");
  const cuenta = $("cCuenta");
  const paginasNav = $("cPaginas");
  if (!grilla) return;

  const estado = { decada: "todas", pagina: 1 };
  let pedidoActual = 0;
  let controlador = null;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const iconos = () => window.GabIcons?.scan?.();

  /* ---------- Estado <-> dirección de la página ---------- */

  function leerUrl() {
    const parametros = new URL(location.href).searchParams;
    const decada = (parametros.get("decada") || "").trim().toLowerCase();
    const pagina = parseInt(parametros.get("pagina"), 10);
    estado.decada = decada === "sin-fecha" ? decada : /^\d{4}$/.test(decada) ? decada : "todas";
    estado.pagina = Number.isFinite(pagina) && pagina > 0 ? pagina : 1;
  }

  function escribirUrl() {
    const url = new URL(location.href);
    ["decada", "pagina"].forEach(clave => url.searchParams.delete(clave));
    if (estado.decada !== "todas") url.searchParams.set("decada", estado.decada);
    if (estado.pagina > 1) url.searchParams.set("pagina", String(estado.pagina));
    history.replaceState(null, "", url);
  }

  /* ---------- Dibujo ---------- */

  function botonDecada({ clave, anio, etiqueta, cantidad, maximo, clase = "" }) {
    const activo = estado.decada === clave;
    const barra = maximo ? `<span class="c-dec-bar" aria-hidden="true"><i style="width:${Math.max(6, Math.round(cantidad / maximo * 100))}%"></i></span>` : "";
    return `<button type="button" class="c-dec ${clase}${activo ? " is-active" : ""}" data-decada="${clave}" aria-pressed="${activo}">
      <span class="c-dec-year">${escapeHTML(anio)}</span>
      ${etiqueta ? `<span class="c-dec-label">${escapeHTML(etiqueta)}</span>` : ""}
      <span class="c-dec-count">${plural(cantidad, "registro", "registros")}</span>
      ${barra}
    </button>`;
  }

  function pintarRegla(datos) {
    const maximo = Math.max(1, ...datos.decadas.map(d => d.cantidad));
    const botones = [botonDecada({ clave: "todas", anio: "Todas", cantidad: datos.total, clase: "c-dec-todas" })];

    if (datos.decadas.length) botones.push(`<span class="c-rule-sep" aria-hidden="true"></span>`);
    datos.decadas.forEach(({ decada, cantidad }) => {
      botones.push(botonDecada({ clave: String(decada), anio: String(decada), etiqueta: "década", cantidad, maximo }));
    });

    if (datos.sin_fecha) {
      botones.push(`<span class="c-rule-sep" aria-hidden="true"></span>`);
      botones.push(botonDecada({ clave: "sin-fecha", anio: "Sin fecha", cantidad: datos.sin_fecha, clase: "c-dec-sin" }));
    }
    regla.innerHTML = botones.join("");

    // En pantallas chicas la regla se desplaza: dejar a la vista la opción elegida
    regla.querySelector(".is-active")?.scrollIntoView({ inline: "center", block: "nearest" });
  }

  function textoCuenta(datos) {
    if (!datos.total_seleccion) return "";
    const n = plural(datos.total_seleccion, "registro", "registros");
    if (datos.seleccion === "sin-fecha") return `${n} sin fecha, o con una fecha que no se pudo interpretar`;
    if (datos.seleccion === "todas") return `${n} en total, del más antiguo al más nuevo; al final, los que no tienen fecha`;
    const anio = Number(datos.seleccion);
    return `${n} de la década de ${anio} (${anio}–${anio + 9})`;
  }

  function tarjeta(registro) {
    const { icon, label } = cardsAPI.tipoVisual(registro);
    const imagen = registro.imagen
      ? `<img src="${escapeHTML(imageUrl(registro.imagen))}" alt="${escapeHTML(registro.titulo)}" loading="lazy" decoding="async" onerror="this.remove()">`
      : "";
    return `<a class="p-reg" href="${escapeHTML(detailUrl(registro.id))}">
      <span class="p-reg-media"><span class="p-reg-placeholder">${iconHTML(icon)}</span>${imagen}
        <span class="p-reg-type" title="${escapeHTML(label)}">${iconHTML(icon)}</span></span>
      <span class="p-reg-body">
        <span class="p-reg-title">${escapeHTML(registro.titulo)}</span>
        <span class="p-reg-meta">${iconHTML(icon)}${escapeHTML(label)}</span>
        <span class="p-reg-meta">${iconHTML("calendar-days")}${escapeHTML(recordDate(registro))}</span>
      </span>
    </a>`;
  }

  function pintarCargando() {
    grilla.setAttribute("aria-busy", "true");
    grilla.innerHTML = Array.from({ length: 8 }, () =>
      `<div class="p-reg p-skeleton" aria-hidden="true"><span class="p-reg-media"></span><span class="p-reg-body"><i></i><i></i></span></div>`
    ).join("");
  }

  function pintarEstado(titulo, texto, conReintento) {
    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = `<div class="p-state">
      <span class="p-state-icon">${iconHTML("calendar-days")}</span>
      <p class="p-state-title">${escapeHTML(titulo)}</p>
      <p>${escapeHTML(texto)}</p>
      ${conReintento ? `<button type="button" class="p-btn" data-accion="reintentar">Reintentar</button>` : ""}
    </div>`;
    iconos();
  }

  function pintar(datos) {
    estado.pagina = datos.pagina;
    escribirUrl();

    $("cStats").textContent = datos.total
      ? `${plural(datos.total, "registro", "registros")} en el archivo${datos.sin_fecha ? ` · ${datos.sin_fecha} sin fecha` : ""}`
      : "";
    pintarRegla(datos);
    cuenta.textContent = textoCuenta(datos);

    if (!datos.total_seleccion) {
      paginasNav.classList.add("p-hide");
      pintarEstado(
        datos.total ? "No hay registros en esta selección" : "Todavía no hay registros",
        datos.total ? "Elegí otra década en la regla de arriba." : "Los registros aparecen acá cuando se cargan desde el gestor."
      );
      return;
    }

    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = datos.registros.map(tarjeta).join("");
    paginasNav.classList.toggle("p-hide", datos.paginas <= 1);
    $("cPaginaInfo").textContent = `Página ${datos.pagina} de ${datos.paginas}`;
    $("cAnterior").disabled = datos.pagina <= 1;
    $("cSiguiente").disabled = datos.pagina >= datos.paginas;
    iconos();
  }

  /* ---------- Pedido al servidor ---------- */

  async function cargar() {
    const id = ++pedidoActual;
    controlador?.abort();
    const esteControlador = new AbortController();
    controlador = esteControlador;
    const vence = setTimeout(() => esteControlador.abort(), TIMEOUT_MS);

    pintarCargando();
    cuenta.textContent = "";

    try {
      const url = new URL(`${config.backendUrl}/api/cronologia`);
      url.searchParams.set("decada", estado.decada);
      url.searchParams.set("pagina", String(estado.pagina));
      url.searchParams.set("limite", String(TAMANIO));

      const respuesta = await fetch(url, { signal: esteControlador.signal });
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}`);
      const datos = await respuesta.json();
      if (id !== pedidoActual) return;
      pintar(datos);
    } catch (error) {
      if (id !== pedidoActual) return;
      paginasNav.classList.add("p-hide");
      regla.innerHTML = "";
      pintarEstado("No pudimos cargar la cronología", "Revisá tu conexión o probá de nuevo en unos minutos.", true);
    } finally {
      clearTimeout(vence);
    }
  }

  function cambiar(cambios) {
    Object.assign(estado, cambios);
    escribirUrl();
    cargar();
  }

  /* ---------- Eventos ---------- */

  regla.addEventListener("click", event => {
    const boton = event.target.closest("[data-decada]");
    if (boton && boton.dataset.decada !== estado.decada) cambiar({ decada: boton.dataset.decada, pagina: 1 });
  });

  const irAPagina = numero => {
    cambiar({ pagina: numero });
    regla.scrollIntoView({ block: "start" });
  };
  $("cAnterior").addEventListener("click", () => irAPagina(Math.max(1, estado.pagina - 1)));
  $("cSiguiente").addEventListener("click", () => irAPagina(estado.pagina + 1));

  grilla.addEventListener("click", event => {
    if (event.target.closest("[data-accion='reintentar']")) cargar();
  });

  window.addEventListener("popstate", () => {
    leerUrl();
    cargar();
  });

  leerUrl();
  cargar();
})();
