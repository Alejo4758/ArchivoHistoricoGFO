import { config } from "./config.js";
import { notificar } from "./notificaciones.js";

/*
 * Sesión de usuario del archivo.
 * Usa las mismas claves de localStorage que las páginas internas (gestor, administrar,
 * historial, usuarios), así que iniciar sesión acá vale también para ellas.
 */
(() => {
  "use strict";

  const CLAVES = ["usuario_ahgfo", "id_usuario_ahgfo", "rol_ahgfo"];
  const ROLES_ADMIN = ["super_admin", "administrador"];

  const $ = id => document.getElementById(id);
  const boton = document.querySelector(".login-button");
  const etiqueta = boton?.querySelector(".login-label");
  const menu = $("userMenu");
  const nombreMenu = $("userMenuName");
  const modal = $("loginModal");
  const formulario = $("loginForm");
  const campoUsuario = $("loginUser");
  const campoClave = $("loginPass");
  const error = $("loginError");
  const enviar = $("loginSubmit");
  if (!boton || !menu || !modal || !formulario) return;

  let despuesDeIngresar = null;   // a dónde ir luego de iniciar sesión (p. ej. desde "Aportar")
  let foco = null;

  const sesion = () => {
    const nombre = localStorage.getItem("usuario_ahgfo");
    return nombre ? { nombre, rol: localStorage.getItem("rol_ahgfo") || "" } : null;
  };
  const esAdmin = rol => ROLES_ADMIN.includes(rol);

  /* ---------- Menú del usuario ---------- */

  function abrirMenu(abrir) {
    menu.classList.toggle("hidden", !abrir);
    boton.setAttribute("aria-expanded", String(abrir));
  }

  function pintarSesion() {
    const actual = sesion();
    boton.classList.toggle("is-logged", !!actual);
    abrirMenu(false);

    if (actual) {
      etiqueta.textContent = actual.nombre;
      boton.setAttribute("aria-label", `Menú de ${actual.nombre}`);
      boton.setAttribute("aria-haspopup", "menu");
      boton.setAttribute("aria-expanded", "false");
      nombreMenu.textContent = `Hola, ${actual.nombre}`;
    } else {
      etiqueta.textContent = "Iniciar sesión";
      boton.setAttribute("aria-label", "Iniciar sesión");
      boton.removeAttribute("aria-haspopup");
      boton.removeAttribute("aria-expanded");
    }
    menu.querySelectorAll("[data-solo-admin]").forEach(item => {
      item.classList.toggle("hidden", !(actual && esAdmin(actual.rol)));
    });
  }

  boton.addEventListener("click", () => {
    if (sesion()) abrirMenu(menu.classList.contains("hidden"));
    else abrirModal();
  });

  document.addEventListener("click", event => {
    if (!event.target.closest(".user-area")) abrirMenu(false);
  });

  $("userLogout")?.addEventListener("click", () => {
    CLAVES.forEach(clave => localStorage.removeItem(clave));
    pintarSesion();
    notificar({ titulo: "Sesión cerrada", mensaje: "Hasta pronto." });
  });

  // Si se inicia o cierra sesión en otra pestaña, esta se actualiza
  window.addEventListener("storage", event => {
    if (event.key === null || CLAVES.includes(event.key)) pintarSesion();
  });

  /* ---------- Ventana de inicio de sesión ---------- */

  function mostrarError(texto) {
    error.textContent = texto;
    error.classList.remove("hidden");
  }

  function abrirModal(destino = null) {
    despuesDeIngresar = destino;
    foco = document.activeElement;
    error.classList.add("hidden");
    modal.classList.remove("hidden");
    document.body.classList.add("ah-modal-open");
    campoUsuario.focus();
  }

  function cerrarModal() {
    modal.classList.add("hidden");
    document.body.classList.remove("ah-modal-open");
    formulario.reset();
    enviar.disabled = false;
    enviar.textContent = "Ingresar";
    foco?.focus?.();
  }

  modal.addEventListener("click", event => {
    if (event.target === modal || event.target.closest("[data-cerrar-login]")) cerrarModal();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) cerrarModal();
  });

  formulario.addEventListener("submit", async event => {
    event.preventDefault();
    const nombre = campoUsuario.value.trim();
    const clave = campoClave.value;

    if (!nombre || !clave) {
      mostrarError("Completá usuario y contraseña.");
      return;
    }

    error.classList.add("hidden");
    enviar.disabled = true;
    enviar.textContent = "Ingresando…";

    try {
      const respuesta = await fetch(`${config.backendUrl}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre, clave })
      });
      const datos = await respuesta.json();

      if (respuesta.status >= 500) {
        mostrarError("El servidor tiene problemas en este momento. Probá de nuevo más tarde.");
        enviar.disabled = false;
        enviar.textContent = "Ingresar";
        return;
      }

      if (!datos.success) {
        mostrarError(datos.message || "Usuario o contraseña incorrectos.");
        enviar.disabled = false;
        enviar.textContent = "Ingresar";
        return;
      }

      localStorage.setItem("usuario_ahgfo", datos.user.nombre);
      localStorage.setItem("id_usuario_ahgfo", datos.user.id);
      localStorage.setItem("rol_ahgfo", datos.user.rol);

      const destino = despuesDeIngresar;
      cerrarModal();
      pintarSesion();
      if (destino) location.href = destino;
    } catch (fallo) {
      mostrarError("No pudimos conectar con el servidor. Probá de nuevo en unos minutos.");
      enviar.disabled = false;
      enviar.textContent = "Ingresar";
    }
  });

  /* ---------- "Aportar": lleva al gestor, pidiendo sesión si hace falta ---------- */

  document.addEventListener("click", event => {
    const enlace = event.target.closest("[data-aportar]");
    if (!enlace) return;
    event.preventDefault();
    if (sesion()) location.href = config.gestorPage;
    else abrirModal(config.gestorPage);
  });

  pintarSesion();
})();
