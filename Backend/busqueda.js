// Búsqueda del Archivo Histórico (en memoria).
//
// El servidor lee una vez todos los registros (con sus palabras clave, personas e imagen
// para mostrar), arma un "índice" y responde las búsquedas sobre él. Son funciones puras:
// no dependen de la base de datos ni de Express, por eso se pueden probar solas.

const CATEGORIAS = new Set(['all', 'fotografias', 'documentos', 'personas', 'lugares']);
const EXTENSIONES_WEB = /\.(jpe?g|png|webp|gif|avif)$/i;
// Años de 4 dígitos entre 1500 y 2099 que no formen parte de un número más largo
const ANIO = /(?<!\d)(1[5-9]\d{2}|20\d{2})(?!\d)/g;

// Minúsculas, sin tildes y sin espacios sobrantes: "Fernández " -> "fernandez"
const normalizar = (valor) => String(valor ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase('es')
    .trim();

// Décadas escritas con palabras: "década del 60", "década de 1970", "años 70", "los 70", "1970s".
// Con dos dígitos se entiende el siglo XX ("los 70" = 1970-1979); para otro siglo hay que escribir los cuatro.
const DECADAS = [
    /d[eé]cada\s+(?:de(?:l)?\s+)?(?:los\s+)?['’]?(\d{4}|\d{2})(?!\d)/i,
    /(?<![\p{L}\d])(?:a[ñn]os|los)\s+['’]?(\d{4}|\d{2})s?(?!\d)/iu,
    /(?<!\d)(\d{4})s(?![\p{L}\d])/iu
];

function decenioEscrito(texto) {
    for (const patron of DECADAS) {
        const encontrado = texto.match(patron);
        if (!encontrado) continue;
        const cifras = encontrado[1];
        const anio = cifras.length === 2 ? 1900 + Number(cifras) : Math.floor(Number(cifras) / 10) * 10;
        if (cifras.length === 2 && Number(cifras) % 10 !== 0) continue;     // "los 75" no es una década
        if (anio >= 1500 && anio <= 2099) return { inicio: anio, fin: anio + 9 };
    }
    return null;
}

// "ca. 1975" -> { inicio: 1975, fin: 1975 } | "1970-1975" -> { inicio: 1970, fin: 1975 }
// "década del 60" -> { inicio: 1960, fin: 1969 } | "sin fecha" -> null
function extraerAnios(texto) {
    const cadena = String(texto ?? '');
    const decenio = decenioEscrito(cadena);
    if (decenio) return decenio;

    const anios = cadena.match(ANIO);
    if (!anios) return null;
    const numeros = anios.map(Number);
    return { inicio: Math.min(...numeros), fin: Math.max(...numeros) };
}

// Solo se muestran imágenes que el navegador pueda dibujar (un TIFF no se ve en una página web)
function rutaImagenWeb(ruta) {
    if (!ruta || !EXTENSIONES_WEB.test(ruta)) return null;
    return String(ruta).replace(/\\/g, '/');
}

// Qué tipo de material tiene el registro (para mostrar "Video" o "Audio" en las tarjetas)
const EXT_VIDEO = new Set(['mp4', 'm4v', 'webm', 'mov', 'avi', 'mkv', 'mpg', 'mpeg', 'ogv', 'wmv']);
const EXT_AUDIO = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'aif', 'aiff']);

function medioDe(extensiones) {
    const lista = Array.isArray(extensiones) ? extensiones : [];
    if (lista.some((e) => EXT_VIDEO.has(e))) return 'video';
    if (lista.some((e) => EXT_AUDIO.has(e))) return 'audio';
    return null;
}

function nombreCompleto(persona) {
    return [persona.nombre, persona.apellido].filter(Boolean).join(' ').trim();
}

// filas: resultado de la consulta SQL (ver server.js)
function construirIndice(filas) {
    return filas.map((fila) => {
        const anios = extraerAnios(fila.fecha);
        const palabras = Array.isArray(fila.palabras_clave) ? fila.palabras_clave : [];
        const personas = (Array.isArray(fila.personas) ? fila.personas : [])
            .map((p) => ({
                nombre: nombreCompleto(p),
                apodo: p.apodo || '',
                confirmada: !!p.confirmada,
                // nombre y apellido por separado: los usa el directorio de personas (personas.js)
                nombre_pila: String(p.nombre ?? '').trim(),
                apellido: String(p.apellido ?? '').trim()
            }))
            .filter((p) => p.nombre || p.apodo);

        return {
            id: String(fila.id),
            codigo: fila.codigo || '',
            titulo: fila.titulo || '',
            descripcion: fila.descripcion || '',
            lugar: fila.lugar || '',
            fecha: fila.fecha || '',
            imagen: rutaImagenWeb(fila.imagen),
            medio: medioDe(fila.extensiones),
            // 'fotografia' o 'documento' (escaneado); lo que no se reconoce cuenta como fotografía
            tipo_registro: fila.tipo_registro === 'documento' ? 'documento' : 'fotografia',
            palabras_clave: palabras,
            personas,
            fecha_inicio: anios ? anios.inicio : null,
            fecha_fin: anios ? anios.fin : null,
            // textos ya normalizados, para no repetir el trabajo en cada búsqueda
            _n: {
                titulo: normalizar(fila.titulo),
                codigo: normalizar(fila.codigo),
                descripcion: normalizar(fila.descripcion),
                lugar: normalizar(fila.lugar),
                palabras: normalizar(palabras.join(' ')),
                personas: personas.map((p) => normalizar(`${p.nombre} ${p.apodo}`))
            }
        };
    });
}

// Forma que recibe la página (la misma que usaba el archivo de demostración)
function aResultado(registro, tipo, extra = {}) {
    return {
        id: registro.id,
        registro_id: registro.id,
        codigo: registro.codigo,
        // un documento escaneado se muestra como "documentos" donde otros registros salen como "fotografías"
        tipo: tipo === 'fotografias' && registro.tipo_registro === 'documento' ? 'documentos' : tipo,
        titulo: registro.titulo,
        descripcion: registro.descripcion,
        palabras_clave: registro.palabras_clave,
        fecha_inicio: registro.fecha_inicio,
        fecha_fin: registro.fecha_fin,
        expresion_fecha: registro.fecha || null,
        imagen: registro.imagen,
        medio: registro.medio,
        ...extra
    };
}

// Puntaje de un texto frente a la búsqueda: coincidencia exacta > contiene > todas las palabras
function puntuar(textoNormalizado, consulta, palabras, { exacto, contiene }) {
    if (!textoNormalizado) return 0;
    if (textoNormalizado === consulta) return exacto;
    if (textoNormalizado.includes(consulta)) return contiene;
    if (palabras.length > 1 && palabras.every((p) => textoNormalizado.includes(p))) return Math.round(contiene * 0.5);
    return 0;
}

function buscar(indice, { q = '', categoria = 'all', desde = null, hasta = null, limite = 200 } = {}) {
    if (!CATEGORIAS.has(categoria)) return [];

    const consulta = normalizar(q);
    if (consulta.length < 2) return [];

    const palabras = consulta.split(/\s+/).filter(Boolean);
    const esAnio = /^\d{4}$/.test(consulta);
    const anio = esAnio ? Number(consulta) : null;
    const hayRango = Number.isFinite(desde) && Number.isFinite(hasta);

    const enRango = (registro) => {
        if (!hayRango) return true;
        if (registro.fecha_inicio === null) return false;      // sin año reconocible: queda afuera del filtro
        return registro.fecha_inicio <= hasta && registro.fecha_fin >= desde;
    };

    const encontrados = [];

    for (const registro of indice) {
        if (!enRango(registro)) continue;
        const n = registro._n;

        // Fotografías y documentos escaneados (según el tipo de cada registro); "todo el archivo" incluye ambos
        const buscaPorTipo = categoria === 'all' ||
            (categoria === 'fotografias' && registro.tipo_registro === 'fotografia') ||
            (categoria === 'documentos' && registro.tipo_registro === 'documento');
        if (buscaPorTipo) {
            let puntaje = 0;
            if (esAnio) {
                if (registro.fecha_inicio !== null && anio >= registro.fecha_inicio && anio <= registro.fecha_fin) {
                    puntaje = registro.fecha_inicio === anio && registro.fecha_fin === anio ? 100 : 80;
                }
            } else {
                puntaje = Math.max(
                    puntuar(n.titulo, consulta, palabras, { exacto: 120, contiene: 100 }),
                    n.codigo.includes(consulta) ? 95 : 0,
                    n.palabras.includes(consulta) ? 75 : 0,
                    puntuar(n.lugar, consulta, palabras, { exacto: 90, contiene: 70 }),
                    n.personas.some((p) => p.includes(consulta)) ? 65 : 0,
                    n.descripcion.includes(consulta) ? 60 : 0
                );
                if (!puntaje && palabras.length > 1) {
                    const conjunto = [n.titulo, n.descripcion, n.lugar, n.palabras, n.personas.join(' ')].join(' ');
                    if (palabras.every((p) => conjunto.includes(p))) puntaje = 50;
                }
            }
            if (puntaje) encontrados.push({ puntaje, item: aResultado(registro, 'fotografias') });
        }

        // Lugares: coinciden por el "lugar representado" del registro
        if (categoria === 'lugares' && !esAnio) {
            const puntaje = puntuar(n.lugar, consulta, palabras, { exacto: 120, contiene: 100 });
            if (puntaje) {
                encontrados.push({
                    puntaje,
                    item: aResultado(registro, 'lugares', { descripcion: registro.descripcion || registro.lugar })
                });
            }
        }

        // Personas: un resultado por cada persona identificada que coincida
        if ((categoria === 'all' || categoria === 'personas') && !esAnio) {
            registro.personas.forEach((persona, i) => {
                const puntaje = puntuar(n.personas[i], consulta, palabras, { exacto: 120, contiene: 100 });
                if (!puntaje) return;
                const nombre = persona.nombre || persona.apodo;
                const apodo = persona.nombre && persona.apodo ? ` «${persona.apodo}»` : '';
                encontrados.push({
                    puntaje,
                    item: aResultado(registro, 'personas', {
                        titulo: `${nombre}${apodo}`,
                        descripcion: `${persona.confirmada ? 'Identificada' : 'Identificación probable'} en «${registro.titulo}»`
                    })
                });
            });
        }
    }

    return encontrados
        .sort((a, b) =>
            b.puntaje - a.puntaje ||
            (b.item.fecha_inicio ?? 0) - (a.item.fecha_inicio ?? 0) ||
            a.item.titulo.localeCompare(b.item.titulo, 'es'))
        .slice(0, limite)
        .map(({ item }) => item);
}

// Portada: los últimos registros cargados que tengan una imagen que se pueda mostrar
function destacados(indice, cantidad = 3) {
    const n = Math.min(Math.max(parseInt(cantidad, 10) || 3, 1), 12);
    return indice
        .filter((registro) => registro.imagen)
        .sort((a, b) => Number(b.id) - Number(a.id))
        .slice(0, n)
        .map((registro) => aResultado(registro, 'fotografias'));
}

module.exports = { construirIndice, buscar, destacados, normalizar, extraerAnios, rutaImagenWeb, aResultado, CATEGORIAS };