import "./sesion.js";

/*
 * Cabecera de las páginas internas públicas (personas.html, persona.html):
 * menú desplegable en pantallas chicas y menú del usuario (sesion.js).
 */
(() => {
  "use strict";

  const toggle = document.querySelector(".menu-toggle");
  const navigation = document.querySelector(".main-navigation");
  if (!toggle || !navigation) return;

  const breakpoint = window.matchMedia("(max-width: 960px)");

  const setMenu = open => {
    navigation.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
  };

  toggle.addEventListener("click", () => setMenu(toggle.getAttribute("aria-expanded") !== "true"));

  navigation.addEventListener("click", event => {
    if (event.target.closest("a")) setMenu(false);
  });

  document.addEventListener("click", event => {
    if (!navigation.contains(event.target) && !toggle.contains(event.target)) setMenu(false);
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && breakpoint.matches) {
      setMenu(false);
      toggle.focus();
    }
  });

  breakpoint.addEventListener("change", () => setMenu(false));
  setMenu(false);
})();
