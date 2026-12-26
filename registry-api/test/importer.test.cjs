const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { sourceColumns, validateCsvHeader } = require("../scripts/import-sri.cjs");

test("importer checks the exact 21-column SRI header before streaming the file", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sri-header-test-"));
  const csvPath = path.join(directory, "header.csv");
  const header = [
    "NUMERO_RUC", "RAZON_SOCIAL", "CODIGO_JURISDICCION", "ESTADO_CONTRIBUYENTE",
    "CLASE_CONTRIBUYENTE", "FECHA_INICIO_ACTIVIDADES", "FECHA_ACTUALIZACION",
    "FECHA_SUSPENSION_DEFINITIVA", "FECHA_REINICIO_ACTIVIDADES", "OBLIGADO",
    "TIPO_CONTRIBUYENTE", "NUMERO_ESTABLECIMIENTO", "NOMBRE_FANTASIA_COMERCIAL",
    "ESTADO_ESTABLECIMIENTO", "DESCRIPCION_PROVINCIA_EST", "DESCRIPCION_CANTON_EST",
    "DESCRIPCION_PARROQUIA_EST", "CODIGO_CIIU", "ACTIVIDAD_ECONOMICA",
    "AGENTE_RETENCION", "ESPECIAL",
  ].join("|");
  try {
    fs.writeFileSync(csvPath, `${header}\n`);
    assert.doesNotThrow(() => validateCsvHeader(csvPath));
    assert.equal(sourceColumns.length, 21);
    fs.writeFileSync(csvPath, "RUC|NOMBRE\n");
    assert.throws(() => validateCsvHeader(csvPath), /cabecera del archivo/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
