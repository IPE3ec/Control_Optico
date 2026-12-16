const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "ControlOptico.gs"), "utf8");
let nextId = 0;
const context = vm.createContext({
  console,
  Date,
  Error,
  JSON,
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Math,
  Number,
  Object,
  RegExp,
  Session: { getScriptTimeZone: () => "UTC" },
  String,
  Utilities: {
    formatDate: (date, timeZone, format) => format === "yyyy-MM-dd"
      ? date.toISOString().slice(0, 10)
      : date.toISOString(),
    getUuid: () => `test-${++nextId}`,
  },
});
vm.runInContext(source, context);

const inventory = [
  { id: "frame-1", name: "Armazón", price: 10, stock: 5 },
  { id: "lens-1", name: "Lente", price: 19.99, stock: 2 },
];

function makeSpreadsheet(initialSheets) {
  class Sheet {
    constructor(rows = []) {
      this.rows = rows.map(row => row.slice());
    }

    getLastColumn() {
      return this.rows.reduce((max, row) => Math.max(max, row.length), 0);
    }

    getLastRow() {
      return this.rows.length;
    }

    getRange(row, column, rowCount = 1, columnCount = 1) {
      const ensure = () => {
        while (this.rows.length < row + rowCount - 1) this.rows.push([]);
        for (const values of this.rows) {
          while (values.length < column + columnCount - 1) values.push("");
        }
      };
      return {
        getValues: () => Array.from({ length: rowCount }, (_, r) =>
          Array.from({ length: columnCount }, (_, c) => this.rows[row + r - 1]?.[column + c - 1] ?? "")
        ),
        getDisplayValues: () => Array.from({ length: rowCount }, (_, r) =>
          Array.from({ length: columnCount }, (_, c) =>
            String(this.rows[row + r - 1]?.[column + c - 1] ?? "").replace(/^'/, "")
          )
        ),
        setValue: value => {
          ensure();
          this.rows[row - 1][column - 1] = value;
        },
        setValues: values => {
          ensure();
          values.forEach((valuesRow, r) => valuesRow.forEach((value, c) => {
            this.rows[row + r - 1][column + c - 1] = value;
          }));
        },
      };
    }

    appendRow(row) {
      this.rows.push(row.slice());
    }

    deleteRow(row) {
      this.rows.splice(row - 1, 1);
    }
  }

  const sheets = new Map(Object.entries(initialSheets).map(([name, rows]) => [name, new Sheet(rows)]));
  return {
    getSheetByName: name => sheets.get(name) || null,
    insertSheet: name => {
      const sheet = new Sheet();
      sheets.set(name, sheet);
      return sheet;
    },
    getSheet: name => sheets.get(name),
  };
}

test("sale totals use 15% tax on subtotal and combine repeated product lines", () => {
  const sale = context.normalizeControlOpticoSale_({
    customer: "Cliente",
    paymentMethod: "Efectivo",
    items: [
      { productId: "frame-1", quantity: 1 },
      { productId: "frame-1", quantity: 2 },
    ],
  }, inventory, 0.15, "seller@example.com");

  assert.equal(sale.subtotal, 30);
  assert.equal(sale.tax, 4.5);
  assert.equal(sale.total, 34.5);
  assert.equal(sale.items.length, 1);
  assert.equal(sale.items[0].quantity, 3);
});

test("sale creation records a single transaction and reduces stock once per product", () => {
  const spreadsheet = makeSpreadsheet({
    "Configuración": [
      ["Clave", "Valor no secreto", "Actualizado por", "Actualizado el"],
      ["tax_rate", "15", "", ""],
    ],
    Inventario: [
      ["ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado"],
      ["frame-1", "Armazón", "Marco", "FR-1", 4, 10, 5, 1, "2026-01-01"],
    ],
  });

  const result = context.createControlOpticoSale_(spreadsheet, {
    paymentMethod: "Efectivo",
    items: [
      { productId: "frame-1", quantity: 1 },
      { productId: "frame-1", quantity: 2 },
    ],
  }, "seller@example.com");

  assert.equal(result.sale.total, 34.5);
  assert.equal(spreadsheet.getSheet("Inventario").rows[1][6], 2);
  assert.equal(spreadsheet.getSheet("Ventas").rows.length, 2);
  assert.equal(spreadsheet.getSheet("Movimientos inventario").rows.length, 2);
  assert.equal(JSON.parse(spreadsheet.getSheet("Ventas").rows[1][9])[0].quantity, 3);
});

test("sale rejects quantities that exceed available stock after combining lines", () => {
  assert.throws(() => context.normalizeControlOpticoSale_({
    paymentMethod: "Efectivo",
    items: [
      { productId: "lens-1", quantity: 2 },
      { productId: "lens-1", quantity: 1 },
    ],
  }, inventory, 0.15, "seller@example.com"), /Existencias insuficientes/);
});

test("inventory adjustment rolls back stock and timestamp when movement logging fails", () => {
  const spreadsheet = makeSpreadsheet({
    Inventario: [
      ["ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado"],
      ["frame-1", "Armazón", "Marco", "FR-1", 4, 10, 5, 1, "2026-01-01"],
    ],
    "Movimientos inventario": [
      ["ID movimiento", "Fecha", "ID producto", "Producto", "Tipo", "Cantidad", "Nota", "Usuario"],
    ],
  });
  spreadsheet.getSheet("Movimientos inventario").appendRow = () => {
    throw new Error("movement log write failed");
  };

  assert.throws(() => context.adjustControlOpticoInventory_(
    spreadsheet,
    { productId: "frame-1", type: "entrada", quantity: 2 },
    "admin@example.com",
  ), /movement log write failed/);
  assert.equal(spreadsheet.getSheet("Inventario").rows[1][6], 5);
  assert.equal(spreadsheet.getSheet("Inventario").rows[1][8], "2026-01-01");
});

test("sales roles cannot use admin-only inventory writes or finance actions", () => {
  const sellerAccess = {
    role: "employee",
    permissions: { sales: true, inventory: true, finance: false, clinic: false },
  };
  assert.doesNotThrow(() => context.requireControlOpticoAction_(sellerAccess, "createSale"));
  assert.throws(() => context.requireControlOpticoAction_(sellerAccess, "adjustInventory"), /Solo el administrador/);
  assert.throws(() => context.requireControlOpticoAction_(sellerAccess, "saveExpense"), /finanzas/);
});

test("finance roles can record expenses but cannot access sales detail", () => {
  const financeAccess = {
    role: "employee",
    permissions: { sales: false, inventory: false, finance: true, clinic: false },
  };
  assert.doesNotThrow(() => context.requireControlOpticoAction_(financeAccess, "saveExpense"));
  assert.throws(() => context.requireControlOpticoAction_(financeAccess, "listSales"), /ventas/);
});

test("configuration stores the VAT rate and validates supported logo data", () => {
  const spreadsheet = makeSpreadsheet({
    "Configuración": [[
      "Clave", "Valor no secreto", "Actualizado por", "Actualizado el",
    ]],
  });
  const logo = "data:image/jpeg;base64,/9j/2Q==";
  context.setControlOpticoConfig_(spreadsheet, { tax_rate: "15", logo_data: logo }, "admin@example.com");
  const result = context.getControlOpticoConfig_(spreadsheet);

  assert.equal(result.config.tax_rate, "15");
  assert.equal(result.config.logo_data, logo);
  assert.throws(() => context.setControlOpticoConfig_(spreadsheet, {
    logo_data: "data:text/html;base64,PGh0bWw+",
  }, "admin@example.com"), /logotipo debe ser una imagen/);
  assert.throws(() => context.setControlOpticoConfig_(spreadsheet, {
    logo_data: `data:image/jpeg;base64,${"A".repeat(43000)}`,
  }, "admin@example.com"), /excede el largo permitido/);
});

test("active employee records authorize verified employee accounts by email", () => {
  const spreadsheet = makeSpreadsheet({
    "Usuarios y Roles": [[
      "ID usuario", "Correo", "Nombre", "Rol", "Sucursal", "Puede ver clínica",
      "Puede vender", "Puede gestionar finanzas", "Puede gestionar inventario", "Estado",
    ], [
      "employee-1", "staff@example.com", "Personal de prueba", "Optometrista", "Centro",
      "Sí", "No", "No", "No", "Activo",
    ]],
  });
  const activeAccess = context.getControlOpticoUserAccess_(
    spreadsheet, "staff@example.com", "admin@example.com",
  );
  const inactiveAccess = context.getControlOpticoUserAccess_(
    spreadsheet, "other@example.com", "admin@example.com",
  );

  assert.equal(activeAccess.authorized, true);
  assert.equal(activeAccess.role, "employee");
  assert.equal(activeAccess.jobRole, "Optometrista");
  assert.equal(activeAccess.permissions.clinic, true);
  assert.equal(inactiveAccess.authorized, false);
});

test("employee invitations open the dedicated password-creation flow", () => {
  const usersPage = fs.readFileSync(path.join(__dirname, "..", "usuarios.html"), "utf8");
  const loginPage = fs.readFileSync(path.join(__dirname, "..", "login.html"), "utf8");
  const employeeHandler = loginPage.match(
    /else if \(currentView === 'employee-register'\) \{([\s\S]*?)\n      \}\n      else if \(currentView === 'register'\)/,
  );

  assert.match(usersPage, /registro:\s*'empleado'/);
  assert.match(loginPage, /currentView = employeeInvite \? 'employee-register' : 'login'/);
  assert.ok(employeeHandler, "employee registration handler should exist");
  assert.match(employeeHandler[1], /signUp\(email, password, name\)/);
  assert.match(employeeHandler[1], /password !== confirmation/);
  assert.doesNotMatch(employeeHandler[1], /registerOpticaProfile/);
});

test("team page reuses its prefetched list and reloads after employee changes", () => {
  const usersPage = fs.readFileSync(path.join(__dirname, "..", "usuarios.html"), "utf8");
  assert.match(usersPage, /await loadUsers\(await usersResultPromise\);/);
  assert.match(usersPage, /await loadUsers\(\);\s*\}\s*catch \(error\)/);
});

test("shared brand styling keeps one font and enforces readable light-theme colors", () => {
  const styles = new Map();
  const browserWindow = {};
  const moduleAccess = fs.readFileSync(path.join(__dirname, "..", "module-access.js"), "utf8");
  const browserContext = vm.createContext({
    window: browserWindow,
    document: {
      documentElement: {
        classList: { contains: () => false },
        style: {
          setProperty: (name, value) => styles.set(name, value),
          removeProperty: name => styles.delete(name),
        },
      },
      querySelectorAll: () => [],
    },
  });
  vm.runInContext(moduleAccess, browserContext);

  browserWindow.applyOpticalBrand({
    primary: "#7b2fbe",
    color_texto: "#ffffff",
    color_fondo: "#424242",
    font_family: "Instrument Sans",
  });
  assert.equal(styles.get("--clinic-primary"), "#7b2fbe");
  assert.equal(styles.get("--clinic-text"), "#171d1b");
  assert.equal(styles.get("--clinic-background"), "#f6faf8");
  assert.equal(styles.get("--clinic-surface"), "#f6faf8");
  assert.equal(styles.get("--clinic-font-family"), '"Instrument Sans", sans-serif');

  const theme = fs.readFileSync(path.join(__dirname, "..", "theme.css"), "utf8");
  const agenda = fs.readFileSync(path.join(__dirname, "..", "agenda-citas.html"), "utf8");
  const themeToggle = fs.readFileSync(path.join(__dirname, "..", "theme.js"), "utf8");
  assert.match(theme, /body :not\(\.material-symbols-outlined\)[\s\S]*font-family: var\(--clinic-font-family\) !important/);
  assert.match(theme, /color-mix\(in srgb, var\(--clinic-primary\)/);
  assert.match(theme, /body aside nav a\[aria-current="page"\]/);
  assert.match(theme, /\[data-page-title\][\s\S]*font-size: clamp/);
  assert.match(themeToggle, /window\.applyOpticalBrand\(window\.opticalBrandConfig\)/);
  assert.doesNotMatch(agenda, /href="\.\/style\.css"/);
});

test("settings expose and persist IVA and logo controls from one configuration load", () => {
  const settings = fs.readFileSync(path.join(__dirname, "..", "config.html"), "utf8");
  const finance = fs.readFileSync(path.join(__dirname, "..", "finanzas.html"), "utf8");

  assert.match(settings, /id="tax_rate" type="number"/);
  assert.match(settings, /id="logoFile" type="file"/);
  assert.match(settings, /"font_family", "tax_rate", "logo_data"/);
  assert.match(settings, /context\.configReady/);
  assert.match(finance, /id="taxRateLabel"/);
  assert.doesNotMatch(finance, /id="taxForm"/);
});

test("dashboard starts independent module data loads without serial waits", () => {
  const dashboard = fs.readFileSync(path.join(__dirname, "..", "dashboard.html"), "utf8");

  assert.match(dashboard, /const dataTasks = \[\]/);
  assert.match(dashboard, /dataTasks\.push\(window\.ControlOpticoAPI\.request\('listSales'/);
  assert.match(dashboard, /dataTasks\.push\(window\.ControlOpticoAPI\.request\('getFinanceSummary'/);
  assert.match(dashboard, /dataTasks\.push\(window\.ControlOpticoAPI\.request\('listInventory'/);
  assert.match(dashboard, /await Promise\.all\(dataTasks\)/);
});

test("module navigation keeps the optical ID while access validation is pending", async () => {
  const links = [{ dataset: { modulePage: "ordenes_laboratorio.html" }, href: "ordenes_laboratorio.html" }];
  let resolveApiReady;
  const apiReady = new Promise(resolve => { resolveApiReady = resolve; });
  let resolveUser;
  const userPromise = new Promise(resolve => { resolveUser = resolve; });
  const browserWindow = {
    ControlOpticoAPIReady: apiReady,
    ControlOpticoAuth: { getReadyUser: () => userPromise },
  };
  const browserContext = vm.createContext({
    window: browserWindow,
    document: { querySelectorAll: selector => selector === "[data-module-page]" ? links : [] },
    location: { search: "?cliente=optica-qa", replace() {} },
    URLSearchParams,
    encodeURIComponent,
  });
  const moduleAccess = fs.readFileSync(path.join(__dirname, "..", "module-access.js"), "utf8");
  vm.runInContext(moduleAccess, browserContext);

  const initialized = browserWindow.initializeOpticalModule("clinic");
  assert.equal(links[0].href, "ordenes_laboratorio.html?cliente=optica-qa");

  resolveApiReady();
  await new Promise(resolve => setImmediate(resolve));
  resolveUser(null);
  assert.equal(await initialized, null);
});

test("lab order submit stores the form reference before awaiting the API", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "ordenes_laboratorio.html"), "utf8");
  const handler = html.match(/document\.getElementById\("orderForm"\)\.addEventListener\("submit", async event => \{([\s\S]*?)\n    \}\);/);

  assert.ok(handler, "lab order submit handler should exist");
  assert.match(handler[1], /const form = event\.currentTarget;/);
  assert.match(handler[1], /form\.reset\(\)/);
  assert.doesNotMatch(handler[1], /event\.currentTarget\.reset\(\)/);
});

test("finance summary returns newest invoices and safely groups unknown payment methods", () => {
  const now = new Date().toISOString();
  const sales = [[
    "ID venta", "Fecha", "Vendedor", "Cliente", "Subtotal", "Impuesto %", "Impuesto", "Total", "Método de pago", "Productos",
  ]];
  for (let id = 1; id <= 21; id += 1) {
    sales.push([
      `sale-${id}`, now, "seller@example.com", `Cliente ${id}`, 10, 15, 1.5, id,
      id === 21 ? "toString" : "Efectivo", "[]",
    ]);
  }
  const spreadsheet = makeSpreadsheet({ Ventas: sales });
  const result = context.getControlOpticoFinanceSummary_(spreadsheet, now.slice(0, 7));

  assert.equal(result.recentInvoices.length, 20);
  assert.equal(result.recentInvoices[0].id, "sale-21");
  assert.equal(result.recentInvoices[19].id, "sale-2");
  assert.equal(result.paymentBreakdown.Otro, 21);
  assert.equal(result.todayPayments.Otro, 21);
});

test("lab order status changes record the acting user and migrate the audit column", () => {
  const spreadsheet = makeSpreadsheet({
    "Órdenes de laboratorio": [[
      "ID orden", "ID paciente", "ID receta", "Laboratorio", "Armazón", "Lente",
      "Tratamiento", "Distancia interpupilar", "Fecha de entrega", "Costo",
      "Estado", "Notas", "Registrada por", "Actualizada",
    ], [
      "order-1", "patient-1", "", "Laboratorio", "Armazón", "Monofocal",
      "", "62", "2026-12-01", 20, "En laboratorio", "", "creator@example.com", "2026-01-01",
    ]],
  });

  const result = context.updateControlOpticoLabOrderStatus_(
    spreadsheet, "order-1", "Control de calidad", "operator@example.com",
  );
  const sheet = spreadsheet.getSheet("Órdenes de laboratorio");
  const auditColumn = sheet.rows[0].indexOf("Actualizada por");
  const auditRows = spreadsheet.getSheet("Historial órdenes laboratorio").rows;

  assert.equal(result.status, "Control de calidad");
  assert.equal(sheet.rows[1][auditColumn], "operator@example.com");
  assert.equal(sheet.rows[1][sheet.rows[0].indexOf("Estado")], "Control de calidad");
  assert.equal(auditRows.length, 2);
  assert.equal(auditRows[1][auditRows[0].indexOf("Estado anterior")], "En laboratorio");
  assert.equal(auditRows[1][auditRows[0].indexOf("Usuario")], "operator@example.com");
});

test("clinic records stay behind the clinic permission", () => {
  const employeeAccess = {
    role: "employee",
    permissions: { sales: true, inventory: false, finance: false, clinic: false },
  };
  assert.throws(() => context.requireControlOpticoAction_(employeeAccess, "getPatient"), /acceso a clínica/);
  employeeAccess.permissions.clinic = true;
  assert.doesNotThrow(() => context.requireControlOpticoAction_(employeeAccess, "getPatient"));
});

test("patient birth dates normalize ISO timestamps and reject impossible dates", () => {
  const dateOnly = context.normalizeControlOpticoPatient_({
    name: "Paciente",
    birthDate: "1990-04-03",
  });
  const timestamp = context.normalizeControlOpticoPatient_({
    name: "Paciente",
    birthDate: "1990-04-03T00:00:00.000Z",
  });

  assert.equal(dateOnly.birthDate, "1990-04-03");
  assert.equal(timestamp.birthDate, "1990-04-03");
  assert.throws(() => context.normalizeControlOpticoPatient_({
    name: "Paciente",
    birthDate: "1990-02-30",
  }), /fecha de nacimiento no es válida/);
  assert.throws(() => context.normalizeControlOpticoPatient_({
    name: "Paciente",
    birthDate: "2099-01-01",
  }), /fecha de nacimiento no puede estar en el futuro/);
});

test("patient phone and optometry measurements are validated by the backend", () => {
  const patient = context.normalizeControlOpticoPatient_({
    name: "Paciente",
    phone: "0984016027",
    consultationDate: "2026-12-15",
    sphereOd: "-1.25",
    axisOd: "180",
    intraocularPressureOi: "17.5",
  });
  assert.equal(patient.phone, "+593984016027");
  assert.equal(patient.sphereOd, "-1.25");
  assert.equal(patient.axisOd, "180");
  assert.throws(() => context.normalizeControlOpticoPatient_({
    name: "Paciente",
    phone: "12345",
  }), /celular de 10 dígitos/);
  assert.throws(() => context.normalizeControlOpticoPatient_({
    name: "Paciente",
    axisOd: "180.5",
  }), /Eje OD no es válido/);
  assert.throws(() => context.normalizeControlOpticoPatient_({
    name: "Paciente",
    createdAt: "forged",
  }), /campos no permitidos/);
});

test("patient save migrates old sheets and only returns minimal fields in list results", () => {
  const spreadsheet = makeSpreadsheet({
    Pacientes: [[
      "ID paciente", "Nombre completo", "Identificación", "Fecha de nacimiento", "Teléfono",
      "Correo", "Dirección", "Notas", "Historia clínica", "Creado", "Actualizado",
    ]],
  });
  const saved = context.saveControlOpticoPatient_(spreadsheet, {
    name: "Paciente",
    birthDate: "1990-04-03",
    phone: "0984016027",
    reasonForVisit: "Control visual",
    sphereOd: "-1.25",
    diagnosis: "Registro de prueba",
  });
  const full = context.getControlOpticoPatient_(spreadsheet, saved.patient.id).patient;
  const listed = context.listControlOpticoPatients_(spreadsheet).patients[0];

  assert.equal(full.reasonForVisit, "Control visual");
  assert.equal(full.sphereOd, "-1.25");
  assert.equal(full.diagnosis, "Registro de prueba");
  assert.equal(full.phone, "+593984016027");
  assert.equal(listed.id, saved.patient.id);
  assert.equal(Object.hasOwn(listed, "diagnosis"), false);
  assert.equal(Object.hasOwn(listed, "clinicalHistory"), false);
});

test("the clinical form exposes every field validated and stored by the backend", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "gestion_paciente.html"), "utf8");
  const fieldList = html.match(/const clinicalFieldKeys = \[([\s\S]*?)\];/);
  assert.ok(fieldList, "patient form field list should exist");
  const formKeys = Array.from(fieldList[1].matchAll(/'([^']+)'/g), match => match[1]);
  const backendKeys = Object.keys(context.controlOpticoPatientClinicalFields_());

  assert.deepEqual(formKeys, backendKeys);
  for (const key of backendKeys) {
    const fieldId = `patient${key[0].toUpperCase()}${key.slice(1)}`;
    assert.match(html, new RegExp(`id="${fieldId}"`), `${fieldId} should be rendered in the form`);
  }
});

test("the clinical history page loads real patient data instead of embedding sample records", () => {
  const history = fs.readFileSync(path.join(__dirname, "..", "historia_clinica.html"), "utf8");
  const patients = fs.readFileSync(path.join(__dirname, "..", "gestion_paciente.html"), "utf8");

  assert.match(history, /ControlOpticoAPI\.request\('getPatient', \{ opticaId, id: patientId \}\)/);
  assert.match(history, /gestion_paciente\.html\?cliente=.*&id=/);
  assert.match(patients, /historia_clinica\.html\?cliente=.*&id=/);
  assert.doesNotMatch(history, /Elena Rodríguez|GM-8829|\+52 55 1234 5678|20\/50/);
});
