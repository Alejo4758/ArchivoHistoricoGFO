require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const { construirIndice, buscar: buscarEnIndice, destacados: destacadosDelIndice } = require('./busqueda');
const directorio = require('./personas');   // directorio de personas (agrupa por nombre)
const sitios = require('./lugares');         // directorio de lugares (agrupa por lugar representado)
const voces = require('./testimonios');      // testimonios: registros con audio o video
const coleccion = require('./coleccion');      // fotografías y documentos escaneados (según tipo_registro)
const lineaDeTiempo = require('./cronologia');   // registros agrupados por década
const medios = require('./medios');   // audio y video: formatos, límites y copias para la web
// sharp se carga recién cuando hace falta, así el servidor arranca aunque todavía no esté instalado
let _sharp = null;
function getSharp() {
    if (!_sharp) _sharp = require('sharp');
    return _sharp;
}

const app = express();
const SALT_ROUNDS = 10;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff')
}));

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const dir = './uploads';
        if (!fs.existsSync(dir)) fs.mkdirSync(dir);
        cb(null, dir);
    },
    filename: function (req, file, cb) {
        // Se quitan espacios, tildes y símbolos para que la URL de la imagen no se rompa
        const nombreSeguro = file.originalname.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.\-]/g, '_');
        cb(null, Date.now() + '-' + nombreSeguro);
    }
});
// Límites por tipo de archivo (en MB). Se cambian en el .env: MAX_IMAGEN_MB, MAX_AUDIO_MB, MAX_VIDEO_MB
const LIMITES_MB = medios.limitesMB(process.env);
const MAX_ARCHIVO_MB = Math.max(...Object.values(LIMITES_MB));   // tope general de multer; cada tipo se revisa aparte

const upload = multer({
    storage: storage,
    limits: { fileSize: MAX_ARCHIVO_MB * 1024 * 1024 },
    // Solo se aceptan imágenes, audio y video: así no se puede subir cualquier cosa al servidor
    fileFilter: (req, file, cb) => {
        if (medios.infoFormato(file.originalname)) return cb(null, true);
        const error = new Error(`El formato de "${file.originalname}" no está permitido. Se aceptan imágenes, audio y video.`);
        error.codigoHttp = 415;
        cb(error);
    }
});

function sinExtension(ruta) { return ruta.replace(/\.[^./\\]+$/, ''); }

// Borra del disco lo que se subió (y la copia JPG de un TIFF) cuando el registro no se pudo guardar
function limpiarSubida(req) {
    for (const file of (req.files || [])) {
        for (const ruta of [file.path, sinExtension(file.path) + '-access.jpg']) {
            try { if (ruta && fs.existsSync(ruta)) fs.unlinkSync(ruta); } catch (e) { console.error('No se pudo borrar', ruta, e.message); }
        }
    }
}

// Revisa tamaño y formato de cada archivo según su tipo (imagen, audio o video)
function revisarSubida(req, res, next) {
    const problema = medios.validarArchivos(req.files || [], LIMITES_MB);
    if (!problema) return next();
    limpiarSubida(req);
    res.status(problema.codigo).json({ success: false, error: problema.mensaje });
}
const subida = [upload.any(), revisarSubida];

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

function calcularHashArchivo(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('error', err => reject(err));
        stream.on('data', chunk => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

// ==========================================
// DERIVADOS WEB (los navegadores no pueden mostrar TIFF)
// ==========================================
const esTiff = (file) => /\.tiff?$/i.test(file.originalname) || file.mimetype === 'image/tiff';

async function insertarArchivo(client, registroId, file, tipo, formato) {
    const hash = await calcularHashArchivo(file.path);
    try {
        await client.query(`
            INSERT INTO archivo_digital
            (registro_id, nombre_archivo, formato, tipo_archivo, hash_sha256, ruta_almacenamiento)
            VALUES ($1, $2, $3, $4, $5, $6)
        `, [registroId, file.originalname, formato, tipo, hash, file.path]);
    } catch (error) {
        // 23514 = restricción CHECK, 22001 = texto demasiado largo, 22P02 = valor inválido para un enum
        if (['23514', '22001', '22P02'].includes(error.code)) {
            throw new Error(`La base de datos no acepta el formato "${formato}" en archivo_digital. ` +
                'Hay que ampliar esa restricción (ver "Audio y video" en el README).');
        }
        throw error;
    }
}

// Genera un JPG liviano (máx. 2000 px de lado) a partir de una imagen grande
async function generarDerivadoJpg(origenPath, destinoPath) {
    await getSharp()(origenPath, { limitInputPixels: false, unlimited: true })
        .rotate()
        .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82, progressive: true })
        .toFile(destinoPath);
}

// Qué se hace con cada archivo subido:
//  - TIFF: se guarda como MASTER y se crea la copia ACCESS en JPG (rápido, dentro de la misma operación).
//  - Audio y video: se guarda el original y, si el servidor tiene ffmpeg, DESPUÉS de guardar el registro
//    se crean en segundo plano la copia web (MP4 o M4A) y la portada del video. Convertir un video tarda
//    minutos, por eso no se hace mientras el usuario espera.
//  - Cualquier otra imagen: se guarda tal como la eligió el usuario.
// `pendientesMedios` recibe los archivos de audio/video que quedan para procesar en segundo plano.
async function procesarArchivoSubido(client, registroId, file, tipo, formato, pendientesMedios = []) {
    const info = medios.infoFormato(file.originalname);
    const formatoReal = info ? info.formato : formato;   // el formato sale de la extensión, no de lo que diga el navegador

    if (esTiff(file)) {
        await insertarArchivo(client, registroId, file, 'master', 'tiff');

        const derivadoPath = file.path.replace(/\.tiff?$/i, '') + '-access.jpg';
        await generarDerivadoJpg(file.path, derivadoPath);

        return insertarArchivo(client, registroId, {
            path: derivadoPath,
            originalname: file.originalname.replace(/\.tiff?$/i, '') + '-access.jpg'
        }, 'access', 'jpg');
    }

    if (info && info.clase !== 'imagen') {
        // Un formato que el navegador no reproduce (MOV, AVI, WAV, FLAC…) es siempre el MASTER
        await insertarArchivo(client, registroId, file, info.web ? tipo : 'master', formatoReal);
        pendientesMedios.push(file);
        return;
    }

    return insertarArchivo(client, registroId, file, tipo, formatoReal);
}

// Si junto con el video llegó su portada (NOMBRE-poster.jpg, la saca el navegador), el servidor no crea otra
function marcarPortadasSubidas(pendientes, subidos) {
    const nombres = new Set(subidos.map(f => f.originalname.toLowerCase()));
    for (const archivo of pendientes) {
        archivo.omitirPortada = nombres.has(sinExtension(archivo.originalname).toLowerCase() + '-poster.jpg');
    }
}

// ¿Queda algo por convertir o por crear? (solo para avisarle al usuario)
function hayTrabajoDeMedios(pendientes) {
    return medios.ffmpegDisponible() &&
        pendientes.some(f => medios.derivadoPrevisto(f.originalname) || !f.omitirPortada);
}

// Después de guardar el registro: genera las copias web y las portadas, de a una por vez
function procesarMediosEnSegundoPlano(registroId, archivos) {
    if (!archivos.length || !medios.ffmpegDisponible()) return;

    for (const file of archivos) {
        medios.encolar(async () => {
            try {
                const nuevos = await medios.prepararDerivados(file);
                for (const nuevo of nuevos) {
                    try {
                        await insertarArchivo(pool, registroId,
                            { path: nuevo.ruta, originalname: nuevo.nombre }, nuevo.tipo, nuevo.formato);
                    } catch (error) {
                        // por ejemplo, el registro se eliminó mientras se convertía
                        try { fs.unlinkSync(nuevo.ruta); } catch (_) { /* ya no está */ }
                        throw error;
                    }
                }
                if (nuevos.length) {
                    invalidarIndice();
                    console.log(`Copias web listas para "${file.originalname}": ${nuevos.map(n => n.nombre).join(', ')}`);
                }
            } catch (error) {
                console.error(`No se pudieron generar las copias web de "${file.originalname}":`, error.message);
            }
        });
    }
}

// ==========================================
// ENDPOINTS DE LA API
// ==========================================

// ==========================================
// BÚSQUEDA Y DESTACADOS (portada del sitio)
// ==========================================

// Una sola consulta trae cada registro con su mejor imagen para mostrar (JPG/PNG/WEBP antes que TIFF),
// sus palabras clave y las personas identificadas.
// ¿Qué es cada registro? 'fotografia' o 'documento' (escaneado). Los audios y videos se reconocen por sus
// archivos, no por esta columna.
const TIPOS_REGISTRO = ['fotografia', 'documento'];
const tipoDeRegistro = (valor) => {
    const tipo = String(valor ?? '').trim().toLowerCase();
    return TIPOS_REGISTRO.includes(tipo) ? tipo : null;
};

// La columna se crea sola la primera vez que arranca el servidor (no hace falta correr SQL a mano).
// Si la base no lo permite, el sitio sigue funcionando: todos los registros se toman como fotografías.
const esquema = { tipoRegistro: false };

async function asegurarEsquema() {
    try {
        const existe = await pool.query(
            `SELECT 1 FROM information_schema.columns
              WHERE table_name = 'registro_documental' AND column_name = 'tipo_registro'`);
        if (!existe.rows.length) {
            await pool.query(`
                ALTER TABLE registro_documental
                  ADD COLUMN IF NOT EXISTS tipo_registro VARCHAR(20) NOT NULL DEFAULT 'fotografia'
                  CHECK (tipo_registro IN ('fotografia', 'documento'))`);
            console.log('Se agregó la columna registro_documental.tipo_registro (todos los registros quedan como fotografía).');
        }
        esquema.tipoRegistro = true;
    } catch (error) {
        console.error('No se pudo preparar la columna tipo_registro. Se sigue sin distinguir documentos:', error.message);
    }
    invalidarIndice();
}

const sqlIndice = () => SQL_INDICE.replace('/*TIPO*/', esquema.tipoRegistro
    ? 'rd.tipo_registro AS tipo_registro,'
    : "'fotografia'::text AS tipo_registro,");

const SQL_INDICE = `
    SELECT rd.id,
           rd.codigo_AHDGFO AS codigo,
           /*TIPO*/
           rd.titulo,
           rd.descripcion,
           rd.lugar_representado AS lugar,
           rd.fecha_aproximada AS fecha,
           (SELECT ad.ruta_almacenamiento
              FROM archivo_digital ad
             WHERE ad.registro_id = rd.id
             ORDER BY CASE WHEN LOWER(ad.ruta_almacenamiento) ~ '\\.(jpe?g|png|webp|gif|avif)$' THEN 1 ELSE 2 END,
                      CASE WHEN LOWER(ad.tipo_archivo) IN ('access', 'acceso') THEN 1 ELSE 2 END,
                      ad.id
             LIMIT 1) AS imagen,
           COALESCE((SELECT ARRAY_AGG(DISTINCT LOWER(SUBSTRING(ad.ruta_almacenamiento FROM '\\.([A-Za-z0-9]+)$')))
                       FROM archivo_digital ad
                      WHERE ad.registro_id = rd.id), ARRAY[]::text[]) AS extensiones,
           COALESCE((SELECT ARRAY_AGG(pc.termino ORDER BY pc.termino)
                       FROM registro_palabra_clave rpc
                       JOIN palabra_clave pc ON pc.id = rpc.palabra_clave_id
                      WHERE rpc.registro_id = rd.id), ARRAY[]::text[]) AS palabras_clave,
           COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT(
                                'nombre', p.nombre, 'apellido', p.apellido,
                                'apodo', p.apodo, 'confirmada', rp.identificacion_confirmada))
                       FROM registro_persona rp
                       JOIN persona p ON p.id = rp.persona_id
                      WHERE rp.registro_id = rd.id), '[]'::json) AS personas
      FROM registro_documental rd
     ORDER BY rd.id DESC
`;

// El índice se guarda 60 segundos y se descarta cuando se crea, edita o elimina un registro.
const INDICE_TTL_MS = 60 * 1000;
const cacheIndice = { datos: null, vence: 0, cargando: null, version: 0 };

function invalidarIndice() {
    cacheIndice.datos = null;
    cacheIndice.vence = 0;
    cacheIndice.version++;
}

const esquemaListo = asegurarEsquema();   // antes de armar el índice y de guardar registros

async function obtenerIndice() {
    if (cacheIndice.datos && Date.now() < cacheIndice.vence) return cacheIndice.datos;
    if (cacheIndice.cargando) return cacheIndice.cargando;

    const version = cacheIndice.version;
    cacheIndice.cargando = esquemaListo.then(() => pool.query(sqlIndice()))
        .then(({ rows }) => {
            const datos = construirIndice(rows);
            if (version === cacheIndice.version) {            // si hubo cambios mientras cargaba, no se guarda
                cacheIndice.datos = datos;
                cacheIndice.vence = Date.now() + INDICE_TTL_MS;
            }
            return datos;
        })
        .finally(() => { cacheIndice.cargando = null; });

    return cacheIndice.cargando;
}

const aNumeroONull = (valor) => {
    if (valor === undefined || valor === '') return null;
    const numero = Number(valor);
    return Number.isFinite(numero) ? numero : null;
};

// Buscador de la portada: /api/buscar?q=texto&categoria=all|fotografias|documentos|personas|lugares&desde=1950&hasta=1990
app.get('/api/buscar', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        res.json(buscarEnIndice(indice, {
            q: String(req.query.q ?? ''),
            categoria: String(req.query.categoria ?? 'all'),
            desde: aNumeroONull(req.query.desde),
            hasta: aNumeroONull(req.query.hasta)
        }));
    } catch (error) {
        console.error('Error en la búsqueda:', error);
        res.status(500).json({ error: error.message });
    }
});

// Historias destacadas de la portada: los últimos registros cargados que tengan imagen web
app.get('/api/destacados', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        res.json(destacadosDelIndice(indice, req.query.limite));
    } catch (error) {
        console.error('Error al obtener destacados:', error);
        res.status(500).json({ error: error.message });
    }
});

// Cronología: /api/cronologia?decada=1970|sin-fecha|todas&pagina=1&limite=24
app.get('/api/cronologia', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        res.json(lineaDeTiempo.cronologia(indice, {
            decada: String(req.query.decada ?? ''),
            pagina: req.query.pagina,
            limite: req.query.limite
        }));
    } catch (error) {
        console.error('Error al armar la cronología:', error);
        res.status(500).json({ error: error.message });
    }
});

// Directorio de personas: /api/personas?q=perez&letra=P&orden=apellido|registros&pagina=1&limite=24
app.get('/api/personas', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        res.json(directorio.listarPersonas(indice, {
            q: String(req.query.q ?? ''),
            letra: String(req.query.letra ?? ''),
            orden: String(req.query.orden ?? 'apellido'),
            pagina: req.query.pagina,
            limite: req.query.limite
        }));
    } catch (error) {
        console.error('Error al listar personas:', error);
        res.status(500).json({ error: error.message });
    }
});

// Ficha de una persona: sus datos y los registros donde aparece
app.get('/api/personas/:clave', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        const ficha = directorio.fichaPersona(indice, req.params.clave);
        if (!ficha) return res.status(404).json({ error: 'No encontramos a esa persona.' });
        res.json(ficha);
    } catch (error) {
        console.error('Error al obtener la persona:', error);
        res.status(500).json({ error: error.message });
    }
});

// Directorio de lugares: /api/lugares?q=plaza&orden=nombre|registros&pagina=1&limite=24
app.get('/api/lugares', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        res.json(sitios.listarLugares(indice, {
            q: String(req.query.q ?? ''),
            orden: String(req.query.orden ?? 'nombre'),
            pagina: req.query.pagina,
            limite: req.query.limite
        }));
    } catch (error) {
        console.error('Error al listar lugares:', error);
        res.status(500).json({ error: error.message });
    }
});

// Ficha de un lugar: sus datos y todos los registros asociados
app.get('/api/lugares/:clave', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        const ficha = sitios.fichaLugar(indice, req.params.clave);
        if (!ficha) return res.status(404).json({ error: 'No encontramos ese lugar.' });
        res.json(ficha);
    } catch (error) {
        console.error('Error al obtener el lugar:', error);
        res.status(500).json({ error: error.message });
    }
});

// Testimonios (audios y videos): /api/testimonios?q=&medio=todos|audio|video&orden=recientes|antiguos|titulo&pagina=1&limite=24
app.get('/api/testimonios', async (req, res) => {
    try {
        const indice = await obtenerIndice();
        res.json(voces.listarTestimonios(indice, {
            q: String(req.query.q ?? ''),
            medio: String(req.query.medio ?? 'todos'),
            orden: String(req.query.orden ?? 'recientes'),
            pagina: req.query.pagina,
            limite: req.query.limite
        }));
    } catch (error) {
        console.error('Error al listar testimonios:', error);
        res.status(500).json({ error: error.message });
    }
});

// Fotografías y documentos escaneados:
//   /api/fotografias | /api/documentos ?q=&decada=1970|sin-fecha&orden=recientes|antiguos|titulo&pagina=1&limite=24
for (const [ruta, tipo] of [['fotografias', 'fotografia'], ['documentos', 'documento']]) {
    app.get(`/api/${ruta}`, async (req, res) => {
        try {
            const indice = await obtenerIndice();
            res.json(coleccion.listarColeccion(indice, {
                tipo,
                q: String(req.query.q ?? ''),
                decada: String(req.query.decada ?? ''),
                orden: String(req.query.orden ?? 'recientes'),
                pagina: req.query.pagina,
                limite: req.query.limite
            }));
        } catch (error) {
            console.error(`Error al listar ${ruta}:`, error);
            res.status(500).json({ error: error.message });
        }
    });
}

// Datos que necesita el gestor de carga: tamaños máximos, formatos aceptados y si hay ffmpeg
app.get('/api/config-carga', (req, res) => {
    res.json({
        limites_mb: LIMITES_MB,
        formatos: medios.FORMATOS,
        conversion_video_audio: medios.ffmpegDisponible()
    });
});

// 1. Login con verificación de hash bcrypt
app.post('/api/login', async (req, res) => {
    const { nombre, clave } = req.body;
    try {
        const result = await pool.query(
            'SELECT id, nombre, clave, rol FROM usuario WHERE nombre = $1',
            [nombre]
        );
        if (result.rows.length > 0) {
            const usuario = result.rows[0];
            const esValida = await bcrypt.compare(clave, usuario.clave);

            if (esValida) {
                res.json({ 
                    success: true, 
                    user: { id: usuario.id, nombre: usuario.nombre, rol: usuario.rol } 
                });
            } else {
                res.status(401).json({ success: false, message: 'Credenciales inválidas' });
            }
        } else {
            res.status(401).json({ success: false, message: 'Credenciales inválidas' });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 2. Crear usuario con validación de jerarquía y hasheo de contraseña
app.post('/api/usuarios', async (req, res) => {
    const { creador_id, nombre, email, clave, nuevo_rol } = req.body;

    try {
        // A. Verificar el rol del usuario que realiza la petición
        const creadorRes = await pool.query('SELECT rol FROM usuario WHERE id = $1', [creador_id]);
        if (creadorRes.rows.length === 0) {
            return res.status(403).json({ success: false, error: 'Acción no autorizada.' });
        }
        const rolCreador = creadorRes.rows[0].rol;

        // B. Validar reglas de jerarquía
        if (rolCreador === 'usuario') {
            return res.status(403).json({ success: false, error: 'Los usuarios normales no tienen permisos para crear cuentas.' });
        }

        if (rolCreador === 'administrador' && nuevo_rol === 'super_admin') {
            return res.status(403).json({ success: false, error: 'Un Administrador no puede crear un Super Administrador.' });
        }

        // C. Hashear la contraseña antes de guardarla
        const claveHasheada = await bcrypt.hash(clave, SALT_ROUNDS);

        // D. Insertar el nuevo usuario
        await pool.query(
            'INSERT INTO usuario (nombre, email, clave, rol) VALUES ($1, $2, $3, $4)',
            [nombre, email, claveHasheada, nuevo_rol]
        );

        res.json({ success: true, message: 'Usuario creado exitosamente.' });

    } catch (error) {
        console.error("Error al crear usuario:", error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// 3. Obtener un registro individual por su ID para editarlo
app.get('/api/registros/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const result = await pool.query('SELECT * FROM registro_documental WHERE id = $1', [id]);
        if (result.rows.length > 0) {
            res.json(result.rows[0]);
        } else {
            res.status(404).json({ error: 'Registro no encontrado' });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Obtener el detalle completo de un registro (metadatos + archivos + personas + palabras clave)
app.get('/api/registros/:id/detalle', async (req, res) => {
    const { id } = req.params;
    try {
        // 1. Datos principales del registro y usuario responsable
        const regRes = await pool.query(`
            SELECT rd.*, u.nombre AS responsable_carga
            FROM registro_documental rd
            LEFT JOIN usuario u ON rd.id_usuario = u.id
            WHERE rd.id = $1
        `, [id]);

        if (regRes.rows.length === 0) {
            return res.status(404).json({ error: 'Registro no encontrado' });
        }

        // 2. Archivos digitales asociados (priorizando ACCESS para visualización)
        const archivosRes = await pool.query(`
            SELECT id, nombre_archivo, formato, tipo_archivo, hash_sha256, ruta_almacenamiento
            FROM archivo_digital
            WHERE registro_id = $1
            ORDER BY CASE WHEN LOWER(ruta_almacenamiento) ~ '\\.(jpe?g|png|webp|gif)$' THEN 1 ELSE 2 END,
                     CASE WHEN LOWER(tipo_archivo) IN ('access', 'acceso') THEN 1 ELSE 2 END,
                     id
        `, [id]);

        // 3. Personas identificadas
        const personasRes = await pool.query(`
            SELECT p.nombre, p.apellido, p.apodo, rp.identificacion_confirmada
            FROM persona p
            JOIN registro_persona rp ON p.id = rp.persona_id
            WHERE rp.registro_id = $1
        `, [id]);

        // 4. Palabras clave / Etiquetas
        const palabrasRes = await pool.query(`
            SELECT pc.id, pc.termino
            FROM palabra_clave pc
            JOIN registro_palabra_clave rpc ON pc.id = rpc.palabra_clave_id
            WHERE rpc.registro_id = $1
            ORDER BY pc.termino ASC
        `, [id]);

        res.json({
            registro: regRes.rows[0],
            archivos: archivosRes.rows,
            personas: personasRes.rows,
            palabras_clave: palabrasRes.rows
        });

    } catch (error) {
        console.error("Error al obtener detalle del registro:", error);
        res.status(500).json({ error: error.message });
    }
});

// 4. Obtener palabras clave
app.get('/api/palabras-clave', async (req, res) => {
    try {
        const result = await pool.query('SELECT id, termino FROM palabra_clave ORDER BY termino ASC');
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 5. Obtener auditoría para el Historial (restringido a administradores si se envía usuario_id)
app.get('/api/auditoria', async (req, res) => {
    const { usuario_id } = req.query;
    try {
        if (usuario_id) {
            const uRes = await pool.query('SELECT rol FROM usuario WHERE id = $1', [usuario_id]);
            if (uRes.rows.length === 0 || !['super_admin', 'administrador'].includes(uRes.rows[0].rol)) {
                return res.status(403).json({ error: 'Acceso no autorizado al historial de auditoría.' });
            }
        }

        const query = `
            SELECT h.id, h.registro_id, h.fecha_cambio, u.nombre AS usuario, h.accion, 
                   r.codigo_AHDGFO AS codigo_ahdgfo, 
                   h.detalle_cambio 
            FROM auditoria h
            JOIN usuario u ON h.usuario_id = u.id
            LEFT JOIN registro_documental r ON h.registro_id = r.id
            ORDER BY h.fecha_cambio DESC
        `;
        const result = await pool.query(query);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 6. Obtener todos los registros para la pantalla de gestión
app.get('/api/registros-gestion', async (req, res) => {
    try {
        const query = `
            SELECT rd.id, rd.codigo_AHDGFO, rd.titulo, rd.lugar_representado, rd.fecha_aproximada, u.nombre as aportante_usuario
            FROM registro_documental rd
            LEFT JOIN usuario u ON rd.id_usuario = u.id
            ORDER BY rd.id DESC
        `;
        const result = await pool.query(query);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 7. EDITAR un registro existente de forma completa (solo administradores)
app.put('/api/registros/:id', subida, async (req, res) => {
    const { id } = req.params;
    const { 
        titulo, descripcion, lugar_representado, fecha_aproximada, 
        nombreAportante, contacto, autor_fotografia, informacion_reverso, usuario_id,
        palabras_clave_nuevas, palabras_clave_ids
    } = req.body;
    
    const pendientesMedios = [];
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Validar permisos del usuario
        const userRolRes = await client.query('SELECT rol FROM usuario WHERE id = $1', [usuario_id]);
        if (userRolRes.rows.length === 0 || !['super_admin', 'administrador'].includes(userRolRes.rows[0].rol)) {
            await client.query('ROLLBACK');
            limpiarSubida(req);
            return res.status(403).json({ success: false, error: 'No tienes permisos para editar registros.' });
        }

        // A. Obtener el registro, archivos, etiquetas y personas anteriores para la auditoría
        const anteriorRes = await client.query('SELECT * FROM registro_documental WHERE id = $1', [id]);
        if (anteriorRes.rows.length === 0) {
            await client.query('ROLLBACK');
            limpiarSubida(req);
            return res.status(404).json({ success: false, error: 'Registro no encontrado' });
        }
        const anterior = anteriorRes.rows[0];

        const archivosAntRes = await client.query(
            'SELECT id, nombre_archivo, ruta_almacenamiento FROM archivo_digital WHERE registro_id = $1',
            [id]
        );
        const archivosAnteriores = archivosAntRes.rows;

        const etiquetasAntRes = await client.query(`
            SELECT pc.termino FROM palabra_clave pc
            JOIN registro_palabra_clave rpc ON pc.id = rpc.palabra_clave_id
            WHERE rpc.registro_id = $1 ORDER BY pc.termino ASC
        `, [id]);
        const etiquetasAnteriores = etiquetasAntRes.rows.map(r => r.termino);

        const personasAntRes = await client.query(`
            SELECT p.nombre, p.apellido, p.apodo, rp.identificacion_confirmada
            FROM persona p JOIN registro_persona rp ON p.id = rp.persona_id
            WHERE rp.registro_id = $1
        `, [id]);
        const personasAnteriores = personasAntRes.rows.map(p => 
            `${[p.nombre, p.apellido].filter(Boolean).join(' ')}${p.apodo ? ` ("${p.apodo}")` : ''} [${p.identificacion_confirmada ? 'Confirmada' : 'Probable'}]`
        );

        // B. Actualizar los campos principales del registro documental
        await client.query(`
            UPDATE registro_documental 
            SET titulo = $1, descripcion = $2, lugar_representado = $3, fecha_aproximada = $4,
                nombreAportante = $5, contacto = $6, autor_fotografia = $7, informacion_reverso = $8
            WHERE id = $9
        `, [titulo, descripcion, lugar_representado, fecha_aproximada, nombreAportante, contacto, autor_fotografia, informacion_reverso, id]);

        // Fotografía o documento: solo cambia si la edición lo envía (una edición vieja no lo toca)
        await esquemaListo;
        const tipoNuevo = esquema.tipoRegistro ? tipoDeRegistro(req.body.tipo_registro) : null;
        if (tipoNuevo) {
            await client.query('UPDATE registro_documental SET tipo_registro = $1 WHERE id = $2', [tipoNuevo, id]);
        }

        // C. Procesar archivos digitales (eliminar marcados y agregar nuevos)
        let archivosEliminadosNombres = [];
        const idsEliminarRaw = req.body.archivos_eliminar;
        if (idsEliminarRaw) {
            const idsEliminar = (Array.isArray(idsEliminarRaw) ? idsEliminarRaw : [idsEliminarRaw]).map(Number);
            for (const archId of idsEliminar) {
                const archObj = archivosAnteriores.find(a => a.id === archId);
                if (archObj) {
                    archivosEliminadosNombres.push(archObj.nombre_archivo);
                    await client.query('DELETE FROM archivo_digital WHERE id = $1 AND registro_id = $2', [archId, id]);
                    if (archObj.ruta_almacenamiento && fs.existsSync(archObj.ruta_almacenamiento)) {
                        try { fs.unlinkSync(archObj.ruta_almacenamiento); } catch (e) { console.error("No se pudo borrar archivo físico:", e); }
                    }
                }
            }
        }

        if (req.files && req.files.length > 0) {
            const bodyTipo = req.body['tipo[]'] || req.body.tipo || 'access';
            const bodyFormato = req.body['formato[]'] || req.body.formato || 'jpg';

            for (let i = 0; i < req.files.length; i++) {
                const file = req.files[i];
                const tipoArchivo = Array.isArray(bodyTipo) ? bodyTipo[i] : bodyTipo;
                const formatoArchivo = Array.isArray(bodyFormato) ? bodyFormato[i] : bodyFormato;

                await procesarArchivoSubido(client, id, file, tipoArchivo, formatoArchivo, pendientesMedios);
            }
        }

        // D. Actualizar Palabras Clave
        await client.query('DELETE FROM registro_palabra_clave WHERE registro_id = $1', [id]);
        
        let idsPalabrasAsignar = [];
        if (palabras_clave_ids) {
            const ids = Array.isArray(palabras_clave_ids) ? palabras_clave_ids : [palabras_clave_ids];
            idsPalabrasAsignar.push(...ids);
        }
        if (palabras_clave_nuevas) {
            const nuevas = Array.isArray(palabras_clave_nuevas) ? palabras_clave_nuevas : [palabras_clave_nuevas];
            for (const termino of nuevas) {
                if (termino.trim() !== '') {
                    const resNuevaPalabra = await client.query(
                        'INSERT INTO palabra_clave (termino) VALUES ($1) ON CONFLICT (termino) DO UPDATE SET termino=EXCLUDED.termino RETURNING id',
                        [termino.trim()]
                    );
                    idsPalabrasAsignar.push(resNuevaPalabra.rows[0].id);
                }
            }
        }
        for (const pid of idsPalabrasAsignar) {
            await client.query(
                'INSERT INTO registro_palabra_clave (registro_id, palabra_clave_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [id, pid]
            );
        }

        // E. Actualizar Personas Identificadas
        await client.query('DELETE FROM registro_persona WHERE registro_id = $1', [id]);
        
        const bodyNombre = req.body['nombre[]'] || req.body.nombre;
        const bodyApellido = req.body['apellido[]'] || req.body.apellido;
        const bodyApodo = req.body['apodo[]'] || req.body.apodo;
        const bodyIdentificacion = req.body['identificacion[]'] || req.body.identificacion;

        if (bodyNombre || bodyApellido) {
            const nombres = Array.isArray(bodyNombre) ? bodyNombre : [bodyNombre];
            const apellidos = Array.isArray(bodyApellido) ? bodyApellido : [bodyApellido];
            const apodos = Array.isArray(bodyApodo) ? bodyApodo : [bodyApodo];
            const identificaciones = Array.isArray(bodyIdentificacion) ? bodyIdentificacion : [bodyIdentificacion];

            for (let i = 0; i < nombres.length; i++) {
                const nom = nombres[i] ? nombres[i].trim() : '';
                const ape = apellidos[i] ? apellidos[i].trim() : '';
                const apo = apodos[i] ? apodos[i].trim() : '';
                const ident = identificaciones[i] || 'probable';

                if (nom !== '' || ape !== '') {
                    const resPersona = await client.query(`
                        INSERT INTO persona (nombre, apellido, apodo) 
                        VALUES ($1, $2, $3) RETURNING id
                    `, [nom, ape, apo]);
                    
                    const personaId = resPersona.rows[0].id;
                    const esConfirmada = (ident === 'confirmada');

                    await client.query(`
                        INSERT INTO registro_persona (registro_id, persona_id, identificacion_confirmada) 
                        VALUES ($1, $2, $3)
                    `, [id, personaId, esConfirmada]);
                }
            }
        }

        // F. Auditoría detallada de TODOS los cambios
        let modificaciones = {};

        const compararCampo = (clave, valViejo, valNuevo) => {
            const v = (valViejo ?? '').toString().trim();
            const n = (valNuevo ?? '').toString().trim();
            if (v !== n) {
                modificaciones[clave] = { viejo: v || 'Vacío', nuevo: n || 'Vacío' };
            }
        };

        compararCampo('titulo', anterior.titulo, titulo);
        compararCampo('descripcion', anterior.descripcion, descripcion);
        compararCampo('lugar_representado', anterior.lugar_representado, lugar_representado);
        compararCampo('fecha_aproximada', anterior.fecha_aproximada, fecha_aproximada);
        compararCampo('nombreAportante', anterior.nombreaportante, nombreAportante);
        compararCampo('contacto', anterior.contacto, contacto);
        compararCampo('autor_fotografia', anterior.autor_fotografia, autor_fotografia);
        compararCampo('informacion_reverso', anterior.informacion_reverso, informacion_reverso);
        if (tipoNuevo) compararCampo('tipo_registro', anterior.tipo_registro, tipoNuevo);

        // Comparar etiquetas actualizadas
        const etiquetasNuevasRes = await client.query(`
            SELECT pc.termino FROM palabra_clave pc
            JOIN registro_palabra_clave rpc ON pc.id = rpc.palabra_clave_id
            WHERE rpc.registro_id = $1 ORDER BY pc.termino ASC
        `, [id]);
        const etiquetasNuevas = etiquetasNuevasRes.rows.map(r => r.termino);
        if (etiquetasAnteriores.join(', ') !== etiquetasNuevas.join(', ')) {
            modificaciones.palabras_clave = {
                viejo: etiquetasAnteriores.length ? etiquetasAnteriores.join(', ') : 'Ninguna',
                nuevo: etiquetasNuevas.length ? etiquetasNuevas.join(', ') : 'Ninguna'
            };
        }

        // Comparar personas identificadas actualizadas
        const personasNuevasRes = await client.query(`
            SELECT p.nombre, p.apellido, p.apodo, rp.identificacion_confirmada
            FROM persona p JOIN registro_persona rp ON p.id = rp.persona_id
            WHERE rp.registro_id = $1
        `, [id]);
        const personasNuevas = personasNuevasRes.rows.map(p => 
            `${[p.nombre, p.apellido].filter(Boolean).join(' ')}${p.apodo ? ` ("${p.apodo}")` : ''} [${p.identificacion_confirmada ? 'Confirmada' : 'Probable'}]`
        );
        if (personasAnteriores.join(' | ') !== personasNuevas.join(' | ')) {
            modificaciones.personas_identificadas = {
                viejo: personasAnteriores.length ? personasAnteriores.join(', ') : 'Ninguna',
                nuevo: personasNuevas.length ? personasNuevas.join(', ') : 'Ninguna'
            };
        }

        const archivosAgregados = (req.files && req.files.length > 0)
            ? req.files.map(f => f.originalname)
            : [];

        const totalCambios = Object.keys(modificaciones).length + archivosAgregados.length + archivosEliminadosNombres.length;
        const mensajeEdicion = totalCambios > 0
            ? `Se modificó el registro "${titulo}".`
            : `Se guardó el registro "${titulo}" sin cambios en sus valores.`;

        const detalleJSON = JSON.stringify({
            mensaje: mensajeEdicion,
            titulo: titulo,
            modificaciones: modificaciones,
            archivos_agregados: archivosAgregados,
            archivos_eliminados: archivosEliminadosNombres
        });

        await client.query(`
            INSERT INTO auditoria (registro_id, usuario_id, accion, detalle_cambio) 
            VALUES ($1, $2, $3, $4)
        `, [id, usuario_id, 'EDICIÓN', detalleJSON]);

        await client.query('COMMIT');
        invalidarIndice();
        marcarPortadasSubidas(pendientesMedios, req.files || []);
        procesarMediosEnSegundoPlano(id, pendientesMedios);
        res.json({ success: true, message: 'Registro actualizado de forma completa con éxito' });

    } catch (error) {
        await client.query('ROLLBACK');
        limpiarSubida(req);
        console.error("Error al actualizar:", error);
        res.status(500).json({ success: false, error: error.message });
    } finally {
        client.release();
    }
});

// 8. ELIMINAR un registro de forma segura para la auditoría (solo administradores)
app.delete('/api/registros/:id', async (req, res) => {
    const { id } = req.params;
    const { usuario_id } = req.body;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Validar permisos del usuario
        const userRolRes = await client.query('SELECT rol FROM usuario WHERE id = $1', [usuario_id]);
        if (userRolRes.rows.length === 0 || !['super_admin', 'administrador'].includes(userRolRes.rows[0].rol)) {
            await client.query('ROLLBACK');
            return res.status(403).json({ success: false, error: 'No tienes permisos para eliminar registros.' });
        }

        // A. Obtener los datos del registro antes de borrarlo
        const regRes = await client.query(
            'SELECT codigo_AHDGFO, titulo, lugar_representado, fecha_aproximada, nombreAportante FROM registro_documental WHERE id = $1', 
            [id]
        );
        if (regRes.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Registro no encontrado' });
        }
        const registro = regRes.rows[0];

        // B. Insertar la auditoría PRIMERO (dejando registro_id en NULL para que sobreviva al borrado)
        const detalleJSON = JSON.stringify({
            mensaje: `Se eliminó permanentemente el registro "${registro.titulo}".`,
            codigo: registro.codigo_ahdgfo,
            resumen: {
                titulo: registro.titulo,
                lugar: registro.lugar_representado || 'No especificado',
                fecha: registro.fecha_aproximada || 'Sin fecha',
                aportante: registro.nombreaportante || 'Anónimo'
            }
        });

        await client.query(`
            INSERT INTO auditoria (registro_id, usuario_id, accion, detalle_cambio) 
            VALUES (NULL, $1, $2, $3)
        `, [usuario_id, 'ELIMINACIÓN', detalleJSON]);

        // C. Eliminar el registro documental
        await client.query('DELETE FROM registro_documental WHERE id = $1', [id]);

        await client.query('COMMIT');
        invalidarIndice();
        res.json({ success: true, message: 'Registro eliminado correctamente y registrado en auditoría' });

    } catch (error) {
        await client.query('ROLLBACK');
        console.error("Error al eliminar:", error);
        res.status(500).json({ success: false, error: error.message });
    } finally {
        client.release();
    }
});

// 9. Obtener colecciones activas para el inicio
app.get('/api/colecciones-activas', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 
                pc.id, 
                pc.termino, 
                COUNT(DISTINCT rpc.registro_id) AS cantidad,
                (
                    SELECT ad.ruta_almacenamiento
                    FROM registro_palabra_clave rpc2
                    JOIN archivo_digital ad ON rpc2.registro_id = ad.registro_id
                    WHERE rpc2.palabra_clave_id = pc.id
                    ORDER BY 
                        CASE WHEN LOWER(ad.ruta_almacenamiento) ~ '\\.(jpe?g|png|webp|gif)$' THEN 1 ELSE 2 END,
                        CASE WHEN LOWER(ad.tipo_archivo) IN ('access', 'acceso') THEN 1 ELSE 2 END,
                        ad.id DESC
                    LIMIT 1
                ) AS imagen_portada
            FROM palabra_clave pc
            JOIN registro_palabra_clave rpc ON pc.id = rpc.palabra_clave_id
            GROUP BY pc.id, pc.termino
            HAVING COUNT(DISTINCT rpc.registro_id) > 0
            ORDER BY pc.termino ASC
        `);
        res.json(result.rows);
    } catch (error) {
        console.error("Error al obtener colecciones activas:", error);
        res.status(500).json({ error: error.message });
    }
});

// 10. Obtener registros de una colección específica
app.get('/api/coleccion/:id/registros', async (req, res) => {
    const { id } = req.params;
    try {
        const query = `
            SELECT DISTINCT ON (rd.id) rd.id, rd.codigo_AHDGFO, rd.titulo, rd.fecha_aproximada, ad.ruta_almacenamiento 
            FROM registro_documental rd
            JOIN registro_palabra_clave rpc ON rd.id = rpc.registro_id
            LEFT JOIN archivo_digital ad ON rd.id = ad.registro_id
            WHERE rpc.palabra_clave_id = $1
            ORDER BY rd.id,
                     CASE WHEN LOWER(ad.ruta_almacenamiento) ~ '\\.(jpe?g|png|webp|gif)$' THEN 1 ELSE 2 END,
                     CASE WHEN LOWER(ad.tipo_archivo) IN ('access', 'acceso') THEN 1 ELSE 2 END,
                     ad.id
        `;
        const result = await pool.query(query, [id]);
        res.json(result.rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 11. CREAR REGISTRO DOCUMENTAL (Gestor de Carga - accesible para cualquier usuario logueado)
app.post('/api/registros', subida, async (req, res) => {
    const pendientesMedios = [];
    const client = await pool.connect();
    
    try {
        await client.query('BEGIN');

        const { 
            titulo, descripcion, lugar, fecha, informacion_reverso, id_usuario,
            nombreAportante, contacto, autor_fotografia,
            palabras_clave_nuevas, palabras_clave_ids
        } = req.body;

        await esquemaListo;
        const tipoRegistro = tipoDeRegistro(req.body.tipo_registro) || 'fotografia';

        const insertRegistroTemp = `
            INSERT INTO registro_documental 
            (codigo_AHDGFO, nombreAportante, contacto, titulo, descripcion, lugar_representado, fecha_aproximada, informacion_reverso, autor_fotografia, id_usuario${esquema.tipoRegistro ? ', tipo_registro' : ''}) 
            VALUES ('TEMP', $1, $2, $3, $4, $5, $6, $7, $8, $9${esquema.tipoRegistro ? ', $10' : ''}) RETURNING id
        `;
        const valoresRegistro = [
            nombreAportante, contacto, titulo, descripcion, lugar, fecha, informacion_reverso, autor_fotografia, id_usuario
        ];
        if (esquema.tipoRegistro) valoresRegistro.push(tipoRegistro);
        const resRegistro = await client.query(insertRegistroTemp, valoresRegistro);
        const registroId = resRegistro.rows[0].id;

        // FOT = fotografía, DOC = documento escaneado, AUD = audio, VID = video (según el material que se sube)
        const codigo_AHDGFO = `AHDGFO-${medios.prefijoCodigo(req.files || [], tipoRegistro)}-` + String(registroId).padStart(6, '0');

        await client.query(
            'UPDATE registro_documental SET codigo_AHDGFO = $1 WHERE id = $2',
            [codigo_AHDGFO, registroId]
        );

        if (req.files && req.files.length > 0) {
            const bodyTipo = req.body['tipo[]'] || req.body.tipo || 'access';
            const bodyFormato = req.body['formato[]'] || req.body.formato || 'jpg';

            for (let i = 0; i < req.files.length; i++) {
                const file = req.files[i];
                const tipoArchivo = Array.isArray(bodyTipo) ? bodyTipo[i] : bodyTipo;
                const formatoArchivo = Array.isArray(bodyFormato) ? bodyFormato[i] : bodyFormato;

                await procesarArchivoSubido(client, registroId, file, tipoArchivo, formatoArchivo, pendientesMedios);
            }
        }

        let idsPalabrasAsignar = [];
        if (palabras_clave_ids) {
            const ids = Array.isArray(palabras_clave_ids) ? palabras_clave_ids : [palabras_clave_ids];
            idsPalabrasAsignar.push(...ids);
        }
        if (palabras_clave_nuevas) {
            const nuevas = Array.isArray(palabras_clave_nuevas) ? palabras_clave_nuevas : [palabras_clave_nuevas];
            for (const termino of nuevas) {
                if (termino.trim() !== '') {
                    const resNuevaPalabra = await client.query(
                        'INSERT INTO palabra_clave (termino) VALUES ($1) ON CONFLICT (termino) DO UPDATE SET termino=EXCLUDED.termino RETURNING id',
                        [termino.trim()]
                    );
                    idsPalabrasAsignar.push(resNuevaPalabra.rows[0].id);
                }
            }
        }
        for (const pid of idsPalabrasAsignar) {
            await client.query(
                'INSERT INTO registro_palabra_clave (registro_id, palabra_clave_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [registroId, pid]
            );
        }

        const bodyNombre = req.body['nombre[]'] || req.body.nombre;
        const bodyApellido = req.body['apellido[]'] || req.body.apellido;
        const bodyApodo = req.body['apodo[]'] || req.body.apodo;
        const bodyIdentificacion = req.body['identificacion[]'] || req.body.identificacion;

        if (bodyNombre || bodyApellido) {
            const nombres = Array.isArray(bodyNombre) ? bodyNombre : [bodyNombre];
            const apellidos = Array.isArray(bodyApellido) ? bodyApellido : [bodyApellido];
            const apodos = Array.isArray(bodyApodo) ? bodyApodo : [bodyApodo];
            const identificaciones = Array.isArray(bodyIdentificacion) ? bodyIdentificacion : [bodyIdentificacion];

            for (let i = 0; i < nombres.length; i++) {
                const nom = nombres[i] ? nombres[i].trim() : '';
                const ape = apellidos[i] ? apellidos[i].trim() : '';
                const apo = apodos[i] ? apodos[i].trim() : '';
                const ident = identificaciones[i] || 'probable';

                if (nom !== '' || ape !== '') {
                    const resPersona = await client.query(`
                        INSERT INTO persona (nombre, apellido, apodo) 
                        VALUES ($1, $2, $3) RETURNING id
                    `, [nom, ape, apo]);
                    
                    const personaId = resPersona.rows[0].id;
                    const esConfirmada = (ident === 'confirmada');

                    await client.query(`
                        INSERT INTO registro_persona (registro_id, persona_id, identificacion_confirmada) 
                        VALUES ($1, $2, $3)
                    `, [registroId, personaId, esConfirmada]);
                }
            }
        }

        // Consultar etiquetas asignadas para dejarlas asentadas en auditoría
        const etiqCreadasRes = await client.query(`
            SELECT pc.termino FROM palabra_clave pc
            JOIN registro_palabra_clave rpc ON pc.id = rpc.palabra_clave_id
            WHERE rpc.registro_id = $1 ORDER BY pc.termino ASC
        `, [registroId]);
        const listaEtiquetas = etiqCreadasRes.rows.map(r => r.termino);

        const listaArchivos = (req.files || []).map(f => f.originalname);

        const detallesJSON = JSON.stringify({
            mensaje: `Se incorporó el nuevo registro "${titulo}" al archivo histórico.`,
            codigo: codigo_AHDGFO,
            resumen: {
                titulo: titulo,
                lugar: lugar || 'No especificado',
                fecha: fecha || 'Sin fecha',
                aportante: nombreAportante || 'No especificado',
                autor: autor_fotografia || 'Desconocido',
                etiquetas: listaEtiquetas.length ? listaEtiquetas.join(', ') : 'Sin etiquetas',
                archivos: listaArchivos.length ? listaArchivos.join(', ') : 'Sin archivos adjuntos'
            }
        });

        await client.query(`
            INSERT INTO auditoria (registro_id, usuario_id, accion, detalle_cambio) 
            VALUES ($1, $2, $3, $4)
        `, [registroId, id_usuario, 'CREACIÓN', detallesJSON]);

        await client.query('COMMIT');
        invalidarIndice();
        marcarPortadasSubidas(pendientesMedios, req.files || []);
        procesarMediosEnSegundoPlano(registroId, pendientesMedios);
        res.json({ success: true, codigo: codigo_AHDGFO, id: registroId, procesando_medios: hayTrabajoDeMedios(pendientesMedios) });

    } catch (error) {
        await client.query('ROLLBACK');
        limpiarSubida(req);
        console.error("Error en la inserción:", error);
        res.status(500).json({ success: false, error: error.message });
    } finally {
        client.release();
    }
});

// Errores de subida (por ejemplo, archivo demasiado grande) en formato JSON
app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        const mensaje = err.code === 'LIMIT_FILE_SIZE'
            ? `El archivo supera el tamaño máximo permitido (${MAX_ARCHIVO_MB} MB).`
            : err.message;
        return res.status(413).json({ success: false, error: mensaje });
    }
    if (err && err.codigoHttp) {   // formato no permitido, etc.
        return res.status(err.codigoHttp).json({ success: false, error: err.message });
    }
    next(err);
});

const PORT = process.env.PORT || 6002;
const server = app.listen(PORT, '0.0.0.0', () => console.log(`Servidor corriendo en el puerto ${PORT}`));

// Subidas de archivos grandes: por defecto Node corta cualquier pedido que dure más de 5 minutos
server.requestTimeout = 60 * 60 * 1000;   // 60 min (videos en conexiones lentas)
server.headersTimeout = 60 * 1000;
server.timeout = 0;