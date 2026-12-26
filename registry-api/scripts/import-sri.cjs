const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Pool } = require("pg");
const { from: copyFrom } = require("pg-copy-streams");

const sourceColumns = [
  "numero_ruc",
  "razon_social",
  "codigo_jurisdiccion",
  "estado_contribuyente",
  "clase_contribuyente",
  "fecha_inicio_actividades",
  "fecha_actualizacion",
  "fecha_suspension_definitiva",
  "fecha_reinicio_actividades",
  "obligado",
  "tipo_contribuyente",
  "numero_establecimiento",
  "nombre_fantasia_comercial",
  "estado_establecimiento",
  "descripcion_provincia_est",
  "descripcion_canton_est",
  "descripcion_parroquia_est",
  "codigo_ciiu",
  "actividad_economica",
  "agente_retencion",
  "especial",
];

const expectedHeader = [
  "NUMERO_RUC",
  "RAZON_SOCIAL",
  "CODIGO_JURISDICCION",
  "ESTADO_CONTRIBUYENTE",
  "CLASE_CONTRIBUYENTE",
  "FECHA_INICIO_ACTIVIDADES",
  "FECHA_ACTUALIZACION",
  "FECHA_SUSPENSION_DEFINITIVA",
  "FECHA_REINICIO_ACTIVIDADES",
  "OBLIGADO",
  "TIPO_CONTRIBUYENTE",
  "NUMERO_ESTABLECIMIENTO",
  "NOMBRE_FANTASIA_COMERCIAL",
  "ESTADO_ESTABLECIMIENTO",
  "DESCRIPCION_PROVINCIA_EST",
  "DESCRIPCION_CANTON_EST",
  "DESCRIPCION_PARROQUIA_EST",
  "CODIGO_CIIU",
  "ACTIVIDAD_ECONOMICA",
  "AGENTE_RETENCION",
  "ESPECIAL",
];

function validateCsvHeader(csvPath) {
  const descriptor = fs.openSync(csvPath, "r");
  try {
    const buffer = Buffer.alloc(8192);
    const bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, 0);
    const lineEnd = buffer.subarray(0, bytesRead).indexOf(0x0a);
    if (lineEnd < 0) throw new Error("No se pudo leer la cabecera completa del CSV.");
    const header = buffer.subarray(0, lineEnd).toString("utf8")
      .replace(/^\uFEFF/, "")
      .replace(/\r$/, "");
    if (header !== expectedHeader.join("|")) {
      throw new Error("La cabecera del archivo no coincide con el padrón SRI de Pichincha esperado.");
    }
  } finally {
    fs.closeSync(descriptor);
  }
}

function getArguments(args) {
  const replace = args.includes("--replace");
  const filePaths = args.filter(argument => argument !== "--replace");
  if (filePaths.length !== 1) {
    throw new Error("Uso: npm run import -- /ruta/SRI_RUC_Pichincha.csv [--replace]");
  }
  const csvPath = path.resolve(filePaths[0]);
  if (!fs.statSync(csvPath).isFile()) throw new Error("La ruta CSV no es un archivo.");
  validateCsvHeader(csvPath);
  return { csvPath: csvPath, replace: replace };
}

async function importRegistry(csvPath, replace, pool) {
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    await client.query("SELECT pg_advisory_xact_lock(hashtext('sri_registry_pichincha_import'))");
    const target = await client.query("SELECT COUNT(*)::bigint AS count FROM public.sri_registry_pichincha");
    if (Number(target.rows[0].count) > 0 && !replace) {
      throw new Error("La tabla ya contiene datos. Usa --replace solo si deseas sustituir el conjunto existente.");
    }

    await client.query(`
      CREATE TEMP TABLE sri_registry_pichincha_stage (
        ${sourceColumns.map(column => `${column} text`).join(",\n        ")}
      ) ON COMMIT DROP
    `);
    const columns = sourceColumns.join(", ");
    const stream = client.query(copyFrom(
      `COPY pg_temp.sri_registry_pichincha_stage (${columns}) ` +
      "FROM STDIN WITH (FORMAT CSV, DELIMITER '|', HEADER TRUE, ENCODING 'UTF8')",
    ));
    await pipeline(fs.createReadStream(csvPath), stream);

    const counts = await client.query(`
      SELECT COUNT(*)::bigint AS total,
             COUNT(*) FILTER (
               WHERE btrim(numero_ruc) ~ '^[0-9]{13}$'
                 AND NULLIF(btrim(razon_social), '') IS NOT NULL
             )::bigint AS valid
      FROM pg_temp.sri_registry_pichincha_stage
    `);
    const totalRows = Number(counts.rows[0].total);
    const validRows = Number(counts.rows[0].valid);
    if (validRows < 1) throw new Error("El CSV no contiene registros SRI válidos.");

    if (replace) await client.query("TRUNCATE TABLE public.sri_registry_pichincha RESTART IDENTITY");
    const inserted = await client.query(`
      INSERT INTO public.sri_registry_pichincha (
        ruc, legal_name, commercial_name, taxpayer_status, contributor_class,
        contributor_type, establishment_number, establishment_status,
        province, canton, parish
      )
      SELECT btrim(numero_ruc), btrim(razon_social),
             COALESCE(NULLIF(btrim(nombre_fantasia_comercial), ''), ''),
             COALESCE(NULLIF(btrim(estado_contribuyente), ''), ''),
             COALESCE(NULLIF(btrim(clase_contribuyente), ''), ''),
             COALESCE(NULLIF(btrim(tipo_contribuyente), ''), ''),
             COALESCE(NULLIF(btrim(numero_establecimiento), ''), ''),
             COALESCE(NULLIF(btrim(estado_establecimiento), ''), ''),
             COALESCE(NULLIF(btrim(descripcion_provincia_est), ''), ''),
             COALESCE(NULLIF(btrim(descripcion_canton_est), ''), ''),
             COALESCE(NULLIF(btrim(descripcion_parroquia_est), ''), '')
      FROM pg_temp.sri_registry_pichincha_stage
      WHERE btrim(numero_ruc) ~ '^[0-9]{13}$'
        AND NULLIF(btrim(razon_social), '') IS NOT NULL
    `);
    if (inserted.rowCount !== validRows) throw new Error("La cantidad importada no coincide con la validación del CSV.");
    await client.query("COMMIT");
    transactionStarted = false;
    return { totalRows: totalRows, importedRows: inserted.rowCount, skippedRows: totalRows - inserted.rowCount };
  } catch (error) {
    if (transactionStarted) await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const { csvPath, replace } = getArguments(process.argv.slice(2));
  const databaseUrl = String(process.env.SRI_IMPORT_DATABASE_URL || "").trim();
  if (!databaseUrl) throw new Error("Configura SRI_IMPORT_DATABASE_URL en el entorno privado.");
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const counts = await importRegistry(csvPath, replace, pool);
    console.log(`Importación terminada: ${counts.importedRows} registros; ${counts.skippedRows} filas omitidas.`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error("No se pudo importar el registro SRI:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { getArguments, importRegistry, sourceColumns, validateCsvHeader };
