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
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: () => null,
    }),
  },
  RegExp,
  Session: { getScriptTimeZone: () => "UTC" },
  String,
  Utilities: {
    Charset: { UTF_8: "UTF-8" },
    base64EncodeWebSafe: value => Buffer.from(value).toString("base64url"),
    formatDate: (date, timeZone, format) => {
      const shifted = timeZone === "America/Guayaquil"
        ? new Date(date.getTime() - 5 * 60 * 60 * 1000)
        : date;
      if (format === "yyyy-MM") return shifted.toISOString().slice(0, 7);
      if (format === "yyyy-MM-dd") return shifted.toISOString().slice(0, 10);
      return shifted.toISOString();
    },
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
    customerIdentification: "1712345678",
    customerAddress: "Quito, Pichincha",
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
  assert.equal(sale.customerIdentification, "1712345678");
  assert.equal(sale.customerAddress, "Quito, Pichincha");
  assert.throws(() => context.normalizeControlOpticoSale_({
    customerIdentification: "x".repeat(41),
    paymentMethod: "Efectivo",
    items: [{ productId: "frame-1", quantity: 1 }],
  }, inventory, 0.15, "seller@example.com"), /identificación del cliente/);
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
    Ventas: [[
      "ID venta", "Fecha", "Vendedor", "Cliente", "Subtotal", "Impuesto %",
      "Impuesto", "Total", "Método de pago", "Productos", "Sucursal",
    ]],
  });

  const result = context.createControlOpticoSale_(spreadsheet, {
    customer: "Cliente de prueba",
    customerIdentification: "1712345678",
    customerAddress: "Quito, Pichincha",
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
  const salesSheet = spreadsheet.getSheet("Ventas");
  assert.equal(JSON.parse(salesSheet.rows[1][salesSheet.rows[0].indexOf("Productos")])[0].quantity, 3);
  assert.equal(salesSheet.rows[1][salesSheet.rows[0].indexOf("Identificación cliente")], "1712345678");
  assert.equal(salesSheet.rows[1][salesSheet.rows[0].indexOf("Dirección cliente")], "Quito, Pichincha");
  const listedSale = context.listControlOpticoSales_(spreadsheet, result.sale.date.slice(0, 7)).sales[0];
  assert.equal(listedSale.customerIdentification, undefined);
  assert.equal(listedSale.customerAddress, undefined);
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

test("audit history is admin-only and records outcomes without clinical values", () => {
  const spreadsheet = makeSpreadsheet({});
  const identity = { email: "doctor@example.com", uid: "firebase-uid" };
  const access = { role: "employee", branch: "Centro" };
  const input = {
    opticaId: "optica-1",
    id: "patient-1",
    patient: { id: "patient-1", diagnosis: "sensitive diagnosis" },
  };
  const result = context.runControlOpticoAuditedAction_(
    spreadsheet, identity, access, "savePatient", input,
    () => ({ success: true, patient: { id: "patient-1" } }),
  );
  assert.equal(result.success, true);
  const auditRows = spreadsheet.getSheet("Auditoría").rows;
  assert.equal(auditRows[1][6], "Centro");
  assert.equal(auditRows[1][7], "savePatient");
  assert.equal(auditRows[1][9], "patient-1");
  assert.equal(auditRows[1][10], "Completada");
  assert.doesNotMatch(JSON.stringify(auditRows), /sensitive diagnosis/);

  assert.throws(() => context.runControlOpticoAuditedAction_(
    spreadsheet, identity, access, "deletePatient", { id: "patient-2" },
    () => { throw new Error("operation failed"); },
  ), /operation failed/);
  assert.equal(spreadsheet.getSheet("Auditoría").rows[2][10], "Fallida");
  assert.throws(() => context.requireControlOpticoAction_(access, "listAuditLog"), /Solo el administrador/);
});

test("employees receive only operational configuration fields", () => {
  const spreadsheet = makeSpreadsheet({
    "Configuración": [
      ["Clave", "Valor no secreto"],
      ["nombre_optica", "Óptica QA"],
      ["tax_rate", "15"],
      ["ruc", "1799999999001"],
      ["correo_notificaciones", "admin@example.com"],
    ],
  });
  const result = JSON.parse(JSON.stringify(context.getControlOpticoConfigForAccess_(
    spreadsheet, { role: "employee" },
  )));

  assert.deepEqual(result.config, { nombre_optica: "Óptica QA", tax_rate: "15" });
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
  assert.match(usersPage, /await Promise\.all\(\[loadUsers\(await usersResultPromise\), loadAuditLog\(\)\]\);/);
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
  assert.match(dashboard, /finishInitialLoading = window\.ControlOpticoAPI\.beginLoading\(\)/);
  assert.match(dashboard, /await Promise\.all\(dataTasks\)/);
  assert.match(dashboard, /finally \{\s*finishInitialLoading\?\.\(\)/);
});

test("module navigation renders when the primary nav is nested in a sidebar wrapper", () => {
  function makeElement(tagName) {
    const element = {
      tagName,
      children: [],
      dataset: {},
      attributes: {},
      className: "",
      removed: false,
      classList: { add() {} },
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...nodes) { nodes.forEach(node => { node.parentElement = this; }); this.children.push(...nodes); },
      replaceChildren(...nodes) {
        this.children.forEach(node => { node.parentElement = null; });
        this.children = nodes;
        nodes.forEach(node => { node.parentElement = this; });
      },
      insertBefore(node, reference) {
        const index = this.children.indexOf(reference);
        if (index === -1) throw new Error("Reference node is not a direct child");
        node.parentElement = this;
        this.children.splice(index, 0, node);
      },
      addEventListener() {},
      remove() { this.removed = true; },
      closest(selector) { return selector === "aside" ? sidebar : null; },
    };
    Object.defineProperty(element, "firstChild", { get() { return this.children[0] || null; } });
    return element;
  }

  const sidebar = makeElement("aside");
  const brand = makeElement("div");
  const navWrapper = makeElement("div");
  const nav = makeElement("nav");
  const mobileNav = makeElement("nav");
  const header = makeElement("header");
  const headerBrand = makeElement("div");
  const body = makeElement("body");
  sidebar.append(brand, navWrapper);
  navWrapper.append(nav);
  header.append(headerBrand);
  nav.closest = selector => selector === "aside" ? sidebar : null;

  const browserWindow = {};
  const browserContext = vm.createContext({
    window: browserWindow,
    document: {
      body,
      createElement: tagName => makeElement(tagName),
      querySelectorAll: selector => {
        if (selector === 'nav[aria-label="Navegación principal"]') return [nav];
        if (selector === 'nav[aria-label="Navegación móvil"]') return [mobileNav];
        return [];
      },
      querySelector: selector => selector === "header" ? header : null,
      addEventListener() {},
    },
    location: { pathname: "/config.html", search: "?cliente=optica-qa" },
    URLSearchParams,
    encodeURIComponent,
  });
  body.classList.toggle = () => {};
  body.append = (...nodes) => nodes.forEach(node => { node.parentElement = body; });
  body.insertBefore = () => {};

  const moduleAccess = fs.readFileSync(path.join(__dirname, "..", "module-access.js"), "utf8");
  vm.runInContext(moduleAccess, browserContext);

  assert.equal(typeof browserWindow.initializeOpticalModule, "function");
  assert.equal(mobileNav.removed, true);
  assert.equal(nav.children.length, 9);
  assert.ok(sidebar.children.some(element => element.className === "optical-mobile-menu-close"));
  assert.ok(header.children.some(element => element.className === "optical-mobile-menu-toggle"));
});

test("module navigation keeps the optical ID while access validation is pending", async () => {
  const links = [{ dataset: { modulePage: "ordenes_laboratorio.html" }, href: "ordenes_laboratorio.html" }];
  let resolveApiReady;
  const apiReady = new Promise(resolve => { resolveApiReady = resolve; });
  let resolveUser;
  const userPromise = new Promise(resolve => { resolveUser = resolve; });
  let loadingReleases = 0;
  const browserWindow = {
    ControlOpticoAPIReady: apiReady,
    ControlOpticoAPI: { beginLoading: () => () => { loadingReleases += 1; } },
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
  assert.equal(loadingReleases, 1);
});

test("optical module keeps its loading state until branding configuration is ready", async () => {
  let resolveConfig;
  const configPromise = new Promise(resolve => { resolveConfig = resolve; });
  let loadingReleases = 0;
  const nameElement = { textContent: "" };
  const browserWindow = {
    ControlOpticoAPIReady: Promise.resolve(),
    ControlOpticoAPI: { beginLoading: () => () => { loadingReleases += 1; } },
    ControlOpticoAuth: { getReadyUser: async () => ({ displayName: "Usuario QA" }) },
    mountOpticalSessionActions() {},
    populateOpticalBranchList() {},
    applyOpticalBrand() {},
  };
  const browserContext = vm.createContext({
    window: browserWindow,
    document: {
      querySelectorAll: selector => selector === "[data-user-name]" ? [nameElement] : [],
    },
    location: { search: "?cliente=optica-qa", replace() {} },
    URLSearchParams,
    encodeURIComponent,
  });
  const moduleAccess = fs.readFileSync(path.join(__dirname, "..", "module-access.js"), "utf8");
  vm.runInContext(moduleAccess, browserContext);

  const initialized = await browserWindow.initializeOpticalModule(undefined, {
    accessPromise: Promise.resolve({ role: "admin", branches: [], permissions: {} }),
    configPromise,
  });
  assert.equal(loadingReleases, 0);

  resolveConfig({ config: { nombre_doctor: "Doctora QA" } });
  await initialized.configReady;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nameElement.textContent, "Doctora QA");
  assert.equal(loadingReleases, 1);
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
    name: "PEREZ LOPEZ MARIA FERNANDA",
    birthDate: "1990-04-03",
    phone: "0984016027",
    email: "paciente@example.com",
    reasonForVisit: "Control visual",
    sphereOd: "-1.25",
    diagnosis: "Registro de prueba",
  });
  const full = context.getControlOpticoPatient_(spreadsheet, saved.patient.id).patient;
  const listed = context.listControlOpticoPatients_(spreadsheet).patients[0];

  assert.equal(full.reasonForVisit, "Control visual");
  assert.equal(full.sphereOd, "-1.25");
  assert.equal(full.diagnosis, "Registro de prueba");
  assert.equal(full.name, "PEREZ LOPEZ MARIA FERNANDA");
  assert.equal(full.birthDate, "1990-04-03");
  assert.equal(full.phone, "+593984016027");
  assert.equal(full.email, "paciente@example.com");
  assert.equal(listed.id, saved.patient.id);
  assert.equal(Object.hasOwn(listed, "diagnosis"), false);
  assert.equal(Object.hasOwn(listed, "clinicalHistory"), false);
});

test("clinic patient records are isolated by branch and unassigned legacy records stay hidden", () => {
  const spreadsheet = makeSpreadsheet({
    Pacientes: [[
      "ID paciente", "Nombre completo", "Identificación", "Fecha de nacimiento", "Teléfono",
      "Correo", "Dirección", "Notas", "Historia clínica", "Creado", "Actualizado",
    ], ["legacy-patient", "Sin asignar", "", "", "", "", "", "", "", "", ""]],
  });
  const admin = { role: "admin" };
  const centro = { role: "employee", branch: "Centro" };
  const norte = { role: "employee", branch: "Norte" };
  const patient = context.saveControlOpticoPatient_(spreadsheet, {
    name: "Paciente Centro",
    branch: "Centro",
    phone: "0984016027",
  }, admin).patient;
  context.saveControlOpticoPatient_(spreadsheet, {
    name: "Paciente Norte",
    branch: "Norte",
  }, admin);

  assert.deepEqual(
    Array.from(context.listControlOpticoPatients_(spreadsheet, centro).patients, item => item.id),
    [patient.id],
  );
  assert.equal(context.getControlOpticoPatient_(spreadsheet, patient.id, norte).patient, null);
  assert.equal(context.getControlOpticoPatient_(spreadsheet, "legacy-patient", centro).patient, null);
  assert.throws(() => context.saveControlOpticoPatient_(spreadsheet, {
    id: patient.id,
    name: patient.name,
    branch: "Norte",
  }, centro), /otra sucursal/);
  assert.throws(() => context.saveControlOpticoPatient_(spreadsheet, {
    id: "legacy-patient",
    name: "Sin asignar",
  }, centro), /clasifique/);
});

test("appointments inherit their patient's branch and reject cross-branch patient access", () => {
  const clinical = makeSpreadsheet({ Pacientes: [[
    "ID paciente", "Nombre completo", "Identificación", "Fecha de nacimiento", "Teléfono",
    "Correo", "Dirección", "Notas", "Historia clínica", "Creado", "Actualizado",
  ]] });
  const admin = { role: "admin" };
  const centro = { role: "employee", branch: "Centro" };
  const centroPatient = context.saveControlOpticoPatient_(clinical, {
    name: "Paciente Centro",
    branch: "Centro",
  }, admin).patient;
  const nortePatient = context.saveControlOpticoPatient_(clinical, {
    name: "Paciente Norte",
    branch: "Norte",
  }, admin).patient;
  const operations = makeSpreadsheet({});
  const appointment = {
    "ID Cita": "",
    "ID Paciente": centroPatient.id,
    "Nombre Paciente": centroPatient.name,
    "Especialista": "Optómetra",
    "Fecha Cita (AAAA-MM-DD)": "2026-07-20",
    "Hora Cita": "09:30",
    "Tipo de Control": "General",
    "Estado Cita": "Pendiente",
    Motivo: "",
  };

  const saved = context.saveControlOpticoAppointment_(operations, clinical, appointment, centro);
  assert.equal(saved.appointment.Sucursal, "Centro");
  assert.throws(() => context.saveControlOpticoAppointment_(operations, clinical, {
    ...appointment,
    "ID Paciente": nortePatient.id,
  }, centro), /No se encontró el paciente/);
  assert.equal(context.getControlOpticoAppointments_(operations, clinical, centro).appointments.length, 1);
});

test("prescriptions and laboratory orders cannot cross patient branches", () => {
  const clinical = makeSpreadsheet({ Pacientes: [[
    "ID paciente", "Nombre completo", "Identificación", "Fecha de nacimiento", "Teléfono",
    "Correo", "Dirección", "Notas", "Historia clínica", "Creado", "Actualizado",
  ]] });
  const operations = makeSpreadsheet({});
  const admin = { role: "admin" };
  const centro = { role: "employee", branch: "Centro" };
  const patient = context.saveControlOpticoPatient_(clinical, {
    name: "Paciente Norte",
    branch: "Norte",
  }, admin).patient;
  const prescription = context.saveControlOpticoPrescription_(clinical, {
    patientId: patient.id,
  }, "admin@example.com", admin).prescription;

  assert.equal(context.listControlOpticoPrescriptions_(clinical, patient.id, centro).prescriptions.length, 0);
  assert.throws(() => context.saveControlOpticoPrescription_(clinical, {
    patientId: patient.id,
  }, "employee@example.com", centro), /No se encontró el paciente/);

  const order = context.saveControlOpticoLabOrder_(operations, clinical, {
    patientId: patient.id,
    prescriptionId: prescription.id,
    provider: "Laboratorio",
    frame: "Armazón",
    lens: "Monofocal",
    deliveryDate: "2026-07-20",
  }, "admin@example.com", admin).order;
  assert.equal(order.branch, "Norte");
  assert.equal(context.listControlOpticoLabOrders_(operations, clinical, centro).orders.length, 0);
  assert.throws(() => context.updateControlOpticoLabOrderStatus_(
    operations, order.id, "Listo para entrega", "employee@example.com", centro,
  ), /otra sucursal/);
});

test("operational lists only return records assigned to the employee branch", () => {
  const spreadsheet = makeSpreadsheet({
    Inventario: [
      ["ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado", "Sucursal"],
      ["product-centro", "Producto Centro", "", "", 1, 2, 3, 0, "", "Centro"],
      ["product-norte", "Producto Norte", "", "", 1, 2, 3, 0, "", "Norte"],
      ["product-unassigned", "Producto antiguo", "", "", 1, 2, 3, 0, "", ""],
    ],
    Ventas: [
      ["ID venta", "Fecha", "Vendedor", "Cliente", "Subtotal", "Impuesto %", "Impuesto", "Total", "Método de pago", "Productos", "Sucursal"],
      ["sale-centro", "2026-07-20", "", "", 10, 15, 1.5, 11.5, "Efectivo", "[]", "Centro"],
      ["sale-norte", "2026-07-20", "", "", 20, 15, 3, 23, "Efectivo", "[]", "Norte"],
      ["sale-unassigned", "2026-07-20", "", "", 30, 15, 4.5, 34.5, "Efectivo", "[]", ""],
    ],
    Gastos: [
      ["ID gasto", "Fecha", "Categoría", "Descripción", "Beneficiario", "Valor", "Método de pago", "Registrado por", "Sucursal"],
      ["expense-centro", "2026-07-20", "", "", "", 2, "Efectivo", "", "Centro"],
      ["expense-norte", "2026-07-20", "", "", "", 3, "Efectivo", "", "Norte"],
    ],
    "Cierres de caja": [
      ["ID cierre", "Fecha", "Efectivo esperado", "Efectivo contado", "Tarjeta esperada", "Tarjeta contado", "Transferencia esperada", "Transferencia contado", "Otros esperados", "Otros contados", "Total esperado", "Total contado", "Diferencia", "Cerrado por", "Creado", "Sucursal"],
      ["close-centro", "2026-07-20", 10, 10, 0, 0, 0, 0, 0, 0, 10, 10, 0, "", "", "Centro"],
      ["close-norte", "2026-07-20", 20, 20, 0, 0, 0, 0, 0, 0, 20, 20, 0, "", "", "Norte"],
    ],
  });
  const centro = { role: "employee", branch: "Centro" };

  assert.deepEqual(
    Array.from(context.listControlOpticoInventory_(spreadsheet, centro).items, item => item.id),
    ["product-centro"],
  );
  assert.deepEqual(
    Array.from(context.listControlOpticoSales_(spreadsheet, "2026-07", centro).sales, sale => sale.id),
    ["sale-centro"],
  );
  assert.deepEqual(
    Array.from(context.listControlOpticoExpenses_(spreadsheet, "2026-07", centro).expenses, expense => expense.id),
    ["expense-centro"],
  );
  assert.deepEqual(
    Array.from(context.listControlOpticoCashClosures_(spreadsheet, "2026-07", centro).closures, closure => closure.id),
    ["close-centro"],
  );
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

test("the clinical history page loads the Material Symbols font used by its icons", () => {
  const history = fs.readFileSync(path.join(__dirname, "..", "historia_clinica.html"), "utf8");

  assert.match(history, /fonts\.googleapis\.com\/css2\?family=Material\+Symbols\+Outlined/);
});

test("sale tax calculation avoids IEEE-754 rounding drift", () => {
  const sale = context.normalizeControlOpticoSale_({
    paymentMethod: "Efectivo",
    items: [{ productId: "lens-1", quantity: 1 }],
  }, inventory, 0.15, "seller@example.com");

  assert.equal(sale.subtotal, 19.99);
  assert.equal(sale.tax, 3);
  assert.equal(sale.total, 22.99);
});

test("Ecuador timezone assigns late-evening end-of-month UTC sales to the Ecuador calendar month", () => {
  const spreadsheet = makeSpreadsheet({
    Ventas: [
      ["ID venta", "Fecha", "Vendedor", "Cliente", "Subtotal", "Impuesto %", "Impuesto", "Total", "Método de pago", "Productos", "Sucursal"],
      ["sale-late-march", "2026-04-01T00:30:00.000Z", "seller@example.com", "Cliente", 10, 15, 1.5, 11.5, "Efectivo", "[]", "Centro"],
      ["sale-april", "2026-04-01T15:00:00.000Z", "seller@example.com", "Cliente", 20, 15, 3, 23, "Efectivo", "[]", "Centro"],
    ],
  });
  const centro = { role: "employee", branch: "Centro" };
  const marchSales = context.listControlOpticoSales_(spreadsheet, "2026-03", centro).sales;
  const aprilSales = context.listControlOpticoSales_(spreadsheet, "2026-04", centro).sales;

  assert.deepEqual(Array.from(marchSales, s => s.id), ["sale-late-march"]);
  assert.deepEqual(Array.from(aprilSales, s => s.id), ["sale-april"]);
});

test("appointments validate statuses and stay visible to branch employees if patient was deleted", () => {
  const clinical = makeSpreadsheet({
    Pacientes: [[
      "ID paciente", "Nombre completo", "Identificación", "Fecha de nacimiento", "Teléfono",
      "Correo", "Dirección", "Notas", "Historia clínica", "Creado", "Actualizado", "Sucursal",
    ]],
  });
  const operations = makeSpreadsheet({});
  const admin = { role: "admin" };
  const centro = { role: "employee", branch: "Centro" };
  const patient = context.saveControlOpticoPatient_(clinical, {
    name: "Paciente Temporal",
    branch: "Centro",
  }, admin).patient;

  assert.throws(() => context.saveControlOpticoAppointment_(operations, clinical, {
    "ID Paciente": patient.id,
    "Nombre Paciente": patient.name,
    "Fecha Cita (AAAA-MM-DD)": "2026-07-20",
    "Hora Cita": "09:30",
    "Estado Cita": "Invalido",
  }, centro), /estado de la cita no es válido/);

  context.saveControlOpticoAppointment_(operations, clinical, {
    "ID Paciente": patient.id,
    "Nombre Paciente": patient.name,
    "Fecha Cita (AAAA-MM-DD)": "2026-07-20",
    "Hora Cita": "09:30",
    "Estado Cita": "Pendiente",
  }, centro);

  context.deleteControlOpticoPatient_(clinical, patient.id, admin);
  const appointments = context.getControlOpticoAppointments_(operations, clinical, centro).appointments;
  assert.equal(appointments.length, 1);
  assert.throws(() => context.deleteControlOpticoAppointment_(operations, "", centro), /ID de la cita/);
});

test("active pages provide sign-out controls, desktop theme header, and no insecure admin_panel", () => {
  assert.equal(fs.existsSync(path.join(__dirname, "..", "admin_panel.html")), false);
  const activePages = [
    "dashboard.html", "ventas.html", "inventario.html", "finanzas.html",
    "gestion_paciente.html", "historia_clinica.html", "agenda-citas.html",
    "ordenes_laboratorio.html", "usuarios.html", "config.html",
  ];
  for (const file of activePages) {
    const html = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.match(html, /data-logout-button/, `${file} should include a logout button`);
  }
  const themeJs = fs.readFileSync(path.join(__dirname, "..", "theme.js"), "utf8");
  assert.match(themeJs, /!el\.classList\.contains\("md:hidden"\)/);
});
