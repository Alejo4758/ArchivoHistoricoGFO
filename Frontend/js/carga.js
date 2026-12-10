const html = document.documentElement;
const hero = document.getElementById("inicio");
const startup = document.getElementById("ahStartup");

function releaseStartup() {
  if (!html.classList.contains("ah-starting")) return;
  startup?.classList.add("is-leaving");
  const finish = () => html.classList.remove("ah-starting");
  startup?.addEventListener("transitionend", finish, { once: true });
  setTimeout(finish, 300);
}

if (hero) {
  html.classList.add("ah-enhanced");
  const media = matchMedia("(max-width: 480px)");
  let generation = 0;
  function loadHero() {
    const id = ++generation;
    const image = new Image();
    const finish = success => {
      if (id !== generation) return;
      hero.classList.toggle("is-image-fallback", !success);
      hero.classList.toggle("is-image-ready", success);
    };
    image.onload = () => {
      if (image.decode) image.decode().then(() => finish(true), () => finish(true));
      else finish(true);
    };
    image.onerror = () => finish(false);
    image.src = media.matches ? "img/bg-hero-movil.webp" : "img/bg-hero.webp";
  }
  loadHero();
  media.addEventListener("change", loadHero);
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => requestAnimationFrame(releaseStartup), { once: true });
} else {
  requestAnimationFrame(releaseStartup);
}

let pending = 0;
let timer;
export function beginQuery() {
  const id = ++pending;
  clearTimeout(timer);
  const loader = document.getElementById("searchLoader");
  const status = document.getElementById("searchStatus");
  timer = setTimeout(() => {
    if (id !== pending) return;
    loader?.classList.remove("hidden");
    if (status) status.textContent = "Consultando el archivo…";
  }, 150);
  return () => {
    if (id !== pending) return;
    clearTimeout(timer);
    loader?.classList.add("hidden");
    if (status) status.textContent = "";
  };
}
