// Audio y video del Archivo Histórico.
//
// Qué hace este módulo:
//   1. Clasifica cada archivo subido (imagen, audio, video) y valida su formato y tamaño.
//   2. Si el servidor tiene ffmpeg, genera en segundo plano una copia liviana para la web
//      (MP4 para video, M4A para audio) y una imagen de portada para cada video.
//   3. Si NO hay ffmpeg, todo sigue funcionando: se guarda el original y la página de detalle
//      lo reproduce directamente cuando el navegador puede, o lo ofrece para descargar.
//
// Las funciones de clasificación son puras (no tocan disco ni base de datos), por eso se pueden
// probar solas. Las de ffmpeg arrancan procesos externos y se prueban con archivos reales.

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Formatos
// ---------------------------------------------------------------------------

// extensión -> { clase, formato (como se guarda en la base), web }
//   web: true  = el navegador lo reproduce, el original sirve como copia de consulta
//   web: false = conviene generar una copia web (si no se puede, se ofrece la descarga)
const FORMATOS = {
    // Imágenes
    jpg:  { clase: 'imagen', formato: 'jpg',  web: true },
    jpeg: { clase: 'imagen', formato: 'jpg',  web: true },
    png:  { clase: 'imagen', formato: 'png',  web: true },
    webp: { clase: 'imagen', formato: 'webp', web: true },
    gif:  { clase: 'imagen', formato: 'gif',  web: true },
    tif:  { clase: 'imagen', formato: 'tiff', web: false },
    tiff: { clase: 'imagen', formato: 'tiff', web: false },
    // Audio
    mp3:  { clase: 'audio', formato: 'mp3',  web: true },
    m4a:  { clase: 'audio', formato: 'm4a',  web: true },
    aac:  { clase: 'audio', formato: 'aac',  web: true },
    ogg:  { clase: 'audio', formato: 'ogg',  web: true },
    oga:  { clase: 'audio', formato: 'ogg',  web: true },
    opus: { clase: 'audio', formato: 'opus', web: true },
    wav:  { clase: 'audio', formato: 'wav',  web: false },   // se reproduce, pero pesa muchísimo
    flac: { clase: 'audio', formato: 'flac', web: false },
    aif:  { clase: 'audio', formato: 'aiff', web: false },
    aiff: { clase: 'audio', formato: 'aiff', web: false },
    // Video
    mp4:  { clase: 'video', formato: 'mp4',  web: true },    // si está en H.264; con ffmpeg se verifica
    m4v:  { clase: 'video', formato: 'm4v',  web: true },
    webm: { clase: 'video', formato: 'webm', web: true },
    mov:  { clase: 'video', formato: 'mov',  web: false },
    avi:  { clase: 'video', formato: 'avi',  web: false },
    mkv:  { clase: 'video', formato: 'mkv',  web: false },
    mpg:  { clase: 'video', formato: 'mpg',  web: false },
    mpeg: { clase: 'video', formato: 'mpg',  web: false },
    ogv:  { clase: 'video', formato: 'ogv',  web: false },
    wmv:  { clase: 'video', formato: 'wmv',  web: false }
};

const CLASES = ['imagen', 'audio', 'video'];

// Límites por defecto en MB; se pueden cambiar en el .env (MAX_IMAGEN_MB, MAX_AUDIO_MB, MAX_VIDEO_MB)
const LIMITES_POR_DEFECTO = { imagen: 500, audio: 300, video: 1024 };

function extension(nombre) {
    const m = /\.([a-z0-9]+)$/i.exec(String(nombre ?? ''));
    return m ? m[1].toLowerCase() : '';
}

// null si el formato no está permitido
function infoFormato(nombre) {
    const info = FORMATOS[extension(nombre)];
    return info ? { ...info, extension: extension(nombre) } : null;
}

function claseDeArchivo(nombre) {
    return infoFormato(nombre)?.clase ?? null;
}

// Cuántos MB admite cada clase. `env` es process.env (o un objeto de prueba).
function limitesMB(env = {}) {
    const leer = (valor, porDefecto) => {
        const n = Number(valor);
        return Number.isFinite(n) && n > 0 ? n : porDefecto;
    };
    return {
        imagen: leer(env.MAX_IMAGEN_MB ?? env.MAX_ARCHIVO_MB, LIMITES_POR_DEFECTO.imagen),
        audio: leer(env.MAX_AUDIO_MB, LIMITES_POR_DEFECTO.audio),
        video: leer(env.MAX_VIDEO_MB, LIMITES_POR_DEFECTO.video)
    };
}

// Revisa una lista de archivos (con originalname y size). Devuelve el primer problema o null.
function validarArchivos(archivos, limites) {
    for (const archivo of archivos) {
        const info = infoFormato(archivo.originalname);
        if (!info) {
            return {
                codigo: 415,
                mensaje: `El formato de "${archivo.originalname}" no está permitido. ` +
                    `Se aceptan imágenes (JPG, PNG, WEBP, GIF, TIFF), audio (MP3, M4A, WAV, FLAC, OGG…) y video (MP4, MOV, WEBM, AVI, MKV…).`
            };
        }
        const maxMB = limites[info.clase];
        if (archivo.size > maxMB * 1024 * 1024) {
            return {
                codigo: 413,
                mensaje: `"${archivo.originalname}" supera el tamaño máximo para ${info.clase === 'imagen' ? 'imágenes' : info.clase} (${maxMB} MB).`
            };
        }
    }
    return null;
}

// Prefijo del código del registro según el material que contiene (video > audio > fotografía)
function prefijoCodigo(archivos, tipoRegistro) {
    const clases = new Set(archivos.map(a => claseDeArchivo(a.originalname)));
    if (clases.has('video')) return 'VID';
    if (clases.has('audio')) return 'AUD';
    return tipoRegistro === 'documento' ? 'DOC' : 'FOT';
}

// Qué tipo de copia web corresponde (si corresponde) a un archivo, sin mirar su contenido.
function derivadoPrevisto(nombre) {
    const info = infoFormato(nombre);
    if (!info || info.web) return null;
    if (info.clase === 'video') return { clase: 'video', salida: 'mp4' };
    if (info.clase === 'audio') return { clase: 'audio', salida: 'm4a' };
    return null;   // las imágenes TIFF las resuelve sharp en server.js
}

// ---------------------------------------------------------------------------
// ffmpeg
// ---------------------------------------------------------------------------

let _ffmpeg; // undefined = todavía no se buscó, null = no hay

// Orden de búsqueda: variable FFMPEG_PATH, paquete npm @ffmpeg-installer/ffmpeg, ffmpeg del sistema
function rutaFfmpeg() {
    if (_ffmpeg !== undefined) return _ffmpeg;

    const candidatos = [];
    if (process.env.FFMPEG_PATH) candidatos.push(process.env.FFMPEG_PATH);
    try { candidatos.push(require('@ffmpeg-installer/ffmpeg').path); } catch (_) { /* no instalado */ }
    candidatos.push('ffmpeg');

    _ffmpeg = null;
    for (const ruta of candidatos) {
        const prueba = spawnSync(ruta, ['-version'], { stdio: 'ignore' });
        if (!prueba.error && prueba.status === 0) { _ffmpeg = ruta; break; }
    }
    return _ffmpeg;
}

const ffmpegDisponible = () => rutaFfmpeg() !== null;

// Para pruebas: vuelve a buscar ffmpeg
function reiniciarDeteccion() { _ffmpeg = undefined; }

// Ejecuta ffmpeg a prioridad baja para no frenar la web. Devuelve { codigo, stderr }.
function ejecutarFfmpeg(args, { tiempoMaxMs = 3 * 60 * 60 * 1000 } = {}) {
    return new Promise((resolve, reject) => {
        const ruta = rutaFfmpeg();
        if (!ruta) return reject(new Error('ffmpeg no está disponible en este servidor'));

        // `nice` baja la prioridad del proceso si existe (Linux); si no, se ejecuta directo
        const conNice = process.platform !== 'win32' && spawnSync('nice', ['-n', '0', 'true'], { stdio: 'ignore' }).status === 0;
        const [cmd, argv] = conNice ? ['nice', ['-n', '15', ruta, ...args]] : [ruta, args];

        const proceso = spawn(cmd, argv, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        proceso.stderr.on('data', (d) => { stderr = (stderr + d).slice(-20000); });   // solo el final
        const reloj = setTimeout(() => proceso.kill('SIGKILL'), tiempoMaxMs);

        proceso.on('error', (err) => { clearTimeout(reloj); reject(err); });
        proceso.on('close', (codigo) => { clearTimeout(reloj); resolve({ codigo, stderr }); });
    });
}

// Lee los códecs del archivo sin necesitar ffprobe: ffmpeg los lista al abrirlo.
// Devuelve { video: 'h264' | null, audio: 'aac' | null, duracionSeg: number | null }
async function analizar(origen) {
    const { stderr } = await ejecutarFfmpeg(['-hide_banner', '-i', origen], { tiempoMaxMs: 60 * 1000 });
    const video = /Stream #\d+:\d+[^:]*: Video: ([a-z0-9_]+)/i.exec(stderr);
    const audio = /Stream #\d+:\d+[^:]*: Audio: ([a-z0-9_]+)/i.exec(stderr);
    const dur = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
    return {
        video: video ? video[1].toLowerCase() : null,
        audio: audio ? audio[1].toLowerCase() : null,
        duracionSeg: dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : null
    };
}

// ¿El navegador reproduce este MP4/WEBM tal cual? (iPhone y otras cámaras graban en H.265)
function reproducibleEnWeb(analisis, extensionOriginal) {
    const videoOk = ['h264', 'vp8', 'vp9', 'av1'];
    const audioOk = [null, 'aac', 'mp3', 'opus', 'vorbis'];
    if (!analisis.video) return false;
    if (extensionOriginal === 'webm') return videoOk.includes(analisis.video);
    return analisis.video === 'h264' && audioOk.includes(analisis.audio);
}

async function generarVideoWeb(origen, destino) {
    const filtros = "yadif=deint=interlaced,scale='min(1280,iw)':-2:flags=lanczos,format=yuv420p";
    const { codigo, stderr } = await ejecutarFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error', '-i', origen,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', filtros,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
        '-movflags', '+faststart', '-threads', '2',
        destino
    ]);
    if (codigo !== 0) throw new Error('ffmpeg no pudo convertir el video: ' + stderr.trim().split('\n').slice(-3).join(' | '));
}

async function generarAudioWeb(origen, destino) {
    const { codigo, stderr } = await ejecutarFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error', '-i', origen,
        '-vn', '-map', '0:a:0',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart', '-threads', '2',
        destino
    ]);
    if (codigo !== 0) throw new Error('ffmpeg no pudo convertir el audio: ' + stderr.trim().split('\n').slice(-3).join(' | '));
}

// Imagen de portada: un cuadro del video (al segundo 1, o el primero si el video es más corto)
async function generarPortada(origen, destino, duracionSeg = null) {
    const instante = duracionSeg && duracionSeg < 2 ? 0 : 1;
    const { codigo } = await ejecutarFfmpeg([
        '-y', '-hide_banner', '-loglevel', 'error', '-ss', String(instante), '-i', origen,
        '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '3', destino
    ], { tiempoMaxMs: 5 * 60 * 1000 });
    if (codigo !== 0 || !fs.existsSync(destino) || fs.statSync(destino).size === 0) {
        throw new Error('ffmpeg no pudo extraer la portada del video');
    }
}

// ---------------------------------------------------------------------------
// Trabajo en segundo plano
// ---------------------------------------------------------------------------

// Una sola conversión a la vez: varias subidas juntas no deben ahogar al servidor
let cola = Promise.resolve();
function encolar(tarea) {
    const resultado = cola.then(tarea, tarea);
    cola = resultado.catch(() => {});
    return resultado;
}

const sinExtension = (ruta) => ruta.replace(/\.[^./\\]+$/, '');

// Decide y genera lo que haga falta para un archivo de audio o video ya guardado en disco.
// Devuelve la lista de archivos nuevos: [{ ruta, nombre, formato, tipo }]. No toca la base de datos.
async function prepararDerivados(archivo) {
    const info = infoFormato(archivo.originalname);
    if (!info || info.clase === 'imagen' || !ffmpegDisponible()) return [];

    const nuevos = [];
    const base = sinExtension(archivo.path);
    const nombreBase = sinExtension(archivo.originalname);

    if (info.clase === 'video') {
        const analisis = await analizar(archivo.path);
        const sirveTalCual = info.web && reproducibleEnWeb(analisis, info.extension);

        if (!sirveTalCual) {
            const destino = `${base}-access.mp4`;
            await generarVideoWeb(archivo.path, destino);
            nuevos.push({ ruta: destino, nombre: `${nombreBase}-access.mp4`, formato: 'mp4', tipo: 'access' });
        }
        // Si el gestor ya mandó la portada (la saca el navegador), no se crea otra
        if (!archivo.omitirPortada) {
            const portada = `${base}-poster.jpg`;
            await generarPortada(archivo.path, portada, analisis.duracionSeg);
            nuevos.push({ ruta: portada, nombre: `${nombreBase}-poster.jpg`, formato: 'jpg', tipo: 'access' });
        }
    } else if (info.clase === 'audio' && !info.web) {
        const destino = `${base}-access.m4a`;
        await generarAudioWeb(archivo.path, destino);
        nuevos.push({ ruta: destino, nombre: `${nombreBase}-access.m4a`, formato: 'm4a', tipo: 'access' });
    }
    return nuevos;
}

module.exports = {
    FORMATOS, CLASES, LIMITES_POR_DEFECTO,
    extension, infoFormato, claseDeArchivo, limitesMB, validarArchivos, prefijoCodigo, derivadoPrevisto,
    rutaFfmpeg, ffmpegDisponible, reiniciarDeteccion,
    analizar, reproducibleEnWeb, generarVideoWeb, generarAudioWeb, generarPortada,
    encolar, prepararDerivados
};
