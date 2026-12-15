import { config } from "./config.js";
import { utils } from "./utils.js";
import { cardsAPI } from "./tarjetas.js";
import "./cabecera.js";

/*
 * Ficha de un lugar (lugar.html?l=<clave>): sus datos y todos los registros asociados.
 * La clave la arma el servidor a partir del "lugar representado" (ver lugares.js del backend).
 */
(() => {
  "use strict";

  const { escapeHTML, iconHTML, imageUrl, recordDate, detailUrl } = utils;
  const $ = id => document.getElementById(id);
  const TIMEOUT_MS = 15000;

  const clave = new URL(location.href).searchParams.get("l") || "";
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const iconos = () => window.GabIcons?.scan?.();

  const periodo = ficha => !ficha.desde ? "" : ficha.desde === ficha.hasta
    ? String(ficha.desde) : `${ficha.desde}–${ficha.hasta}`;

  /* ---------- Estados ---------- */

  function mostrarEstado(titulo, texto, { reintentar = false } = {}) {
    const caja = $("pEstado");
    $("pContenido").classList.add("p-hide");
    caja.classList.remove("p-hide");
    caja.innerHTML = `
      <span class="p-state-icon">${iconHTML("map-pin")}</span>
      <p class="p-state-title">${escapeHTML(titulo)}</p>
      <p>${escapeHTML(texto)}</p>
      <p class="p-state-actions">
        ${reintentar ? `<button type="button" class="p-btn" data-accion="reintentar">Reintentar</button>` : ""}
        <a class="p-btn" href="lugares.html">Ver los lugares</a>
      </p>`;
    iconos();
  }

  /* ---------- Dibujo ---------- */

  function filaDato(nombre, valor) {
    return `<div class="p-dato"><dt>${escapeHTML(nombre)}</dt><dd>${valor}</dd></div>`;
  }

  function pintarCabecera(ficha) {
    document.title = `${ficha.nombre} · Archivo Histórico Digital`;
    $("pMigaNombre").textContent = ficha.nombre;
    $("pNombre").textContent = ficha.nombre;

    if (ficha.otras_formas.length) {
      $("pApodos").textContent = `También escrito como: ${ficha.otras_formas.map(f => `«${f}»`).join(", ")}`;
      $("pApodos").classList.remove("p-hide");
    }

    const chips = [
      `${iconHTML("images")}${plural(ficha.registros, "registro", "registros")}`,
      periodo(ficha) ? `${iconHTML("calendar-days")}${escapeHTML(periodo(ficha))}` : ""
    ].filter(Boolean);
    $("pChips").innerHTML = chips.map(texto => `<li>${texto}</li>`).join("");
    $("pChips").classList.remove("p-hide");
  }

  function pintarDatos(ficha) {
    const vacio = `<span class="p-dato-vacio">Sin datos</span>`;
    const filas = [
      filaDato("Lugar", escapeHTML(ficha.nombre)),
      filaDato("Otras formas de escribirlo",
        ficha.otras_formas.length ? ficha.otras_formas.map(f => `«${escapeHTML(f)}»`).join(", ") : `<span class="p-dato-vacio">Ninguna</span>`),
      filaDato("Registros asociados", String(ficha.registros)),
      filaDato("Período de los registros", periodo(ficha) ? escapeHTML(periodo(ficha)) : `<span class="p-dato-vacio">Sin fechas reconocibles</span>`)
    ];
    $("pDatos").innerHTML = filas.join("");
  }

  function tarjetaRegistro(registro) {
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

  function pintar(ficha) {
    pintarCabecera(ficha);
    pintarDatos(ficha);
    $("pRegistrosCuenta").textContent = `(${ficha.lista_registros.length})`;
    $("pRegistros").innerHTML = ficha.lista_registros.map(tarjetaRegistro).join("");
    $("pEstado").classList.add("p-hide");
    $("pContenido").classList.remove("p-hide");
    iconos();
  }

  /* ---------- Pedido al servidor ---------- */

  async function cargar() {
    if (!clave) {
      mostrarEstado("No indicaste qué lugar querés ver", "Elegilo desde la lista de lugares.");
      $("pNombre").textContent = "Lugar no encontrado";
      $("pMigaNombre").textContent = "Lugar";
      return;
    }

    const controlador = new AbortController();
    const vence = setTimeout(() => controlador.abort(), TIMEOUT_MS);
    try {
      const respuesta = await fetch(`${config.backendUrl}/api/lugares/${encodeURIComponent(clave)}`, { signal: controlador.signal });
      if (respuesta.status === 404) {
        $("pNombre").textContent = "Lugar no encontrado";
        $("pMigaNombre").textContent = "No encontrado";
        mostrarEstado("No encontramos ese lugar",
          "Puede que se haya cambiado el lugar en el registro. Buscalo en la lista de lugares.");
        return;
      }
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}`);
      pintar(await respuesta.json());
    } catch (error) {
      $("pNombre").textContent = "No pudimos cargar la ficha";
      mostrarEstado("No pudimos cargar la ficha",
        "Revisá tu conexión o probá de nuevo en unos minutos.", { reintentar: true });
    } finally {
      clearTimeout(vence);
    }
  }

  $("pEstado").addEventListener("click", event => {
    if (event.target.closest("[data-accion='reintentar']")) {
      $("pNombre").textContent = "Cargando…";
      cargar();
    }
  });

  // "Volver a los lugares" respeta la búsqueda y la página en la que estaba
  document.addEventListener("click", event => {
    const enlace = event.target.closest("[data-volver]");
    if (!enlace || event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    try {
      const anterior = new URL(document.referrer);
      if (anterior.origin === location.origin && /\/lugares\.html$/.test(anterior.pathname) && history.length > 1) {
        event.preventDefault();
        history.back();
      }
    } catch { /* sin página anterior: sigue el enlace normal */ }
  });

  cargar();
})();
