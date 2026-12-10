let toast;
let temporizador;

function crearNotificacion() {

    toast = document.createElement("div");
    toast.className = "ah-toast";

    toast.innerHTML = `
        <div class="ah-toast-icon" aria-hidden="true">
            <svg width="20" height="20"
                 viewBox="0 0 24 24"
                 fill="none"
                 stroke="currentColor"
                 stroke-width="1.8"
                 stroke-linecap="round"
                 stroke-linejoin="round">

                <circle cx="12" cy="12" r="10"/>
                <path d="M12 16v-4"/>
                <path d="M12 8h.01"/>

            </svg>
        </div>

        <div class="ah-toast-content"
             role="status"
             aria-live="polite"
             aria-atomic="true">

            <p class="ah-toast-title"></p>
            <p class="ah-toast-message"></p>

        </div>

        <button type="button"
                class="ah-toast-close"
                aria-label="Cerrar notificación">

            <svg width="16" height="16"
                 viewBox="0 0 24 24"
                 fill="none"
                 stroke="currentColor"
                 stroke-width="1.8"
                 stroke-linecap="round">

                <path d="m18 6-12 12"/>
                <path d="m6 6 12 12"/>

            </svg>

        </button>
    `;

    document.body.appendChild(toast);

    toast.querySelector(".ah-toast-close")
        .addEventListener("click", cerrarNotificacion);

}

function cerrarNotificacion() {

    clearTimeout(temporizador);
    toast?.classList.remove("is-visible");

}

export function notificar({
    titulo = "Información",
    mensaje = "",
    duracion = 4000
} = {}) {

    if (!toast) crearNotificacion();

    clearTimeout(temporizador);

    toast.classList.add("is-visible");

    toast.querySelector(".ah-toast-title")
        .textContent = titulo;

    toast.querySelector(".ah-toast-message")
        .textContent = mensaje;

    temporizador = setTimeout(
        cerrarNotificacion,
        duracion
    );

}

/* SECCIONES EN CONSTRUCCIÓN */

document.addEventListener("click", (event) => {

    const elemento = event.target.closest(
        "[data-construccion]"
    );

    if (!elemento) return;

    event.preventDefault();

    notificar({
        titulo: "Sección en construcción",
        mensaje: "Próximamente estará disponible."
    });

});