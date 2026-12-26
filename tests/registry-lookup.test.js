const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

class FakeElement {
  constructor() {
    this.handlers = new Map();
    this.children = [];
    this.value = "";
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.form = null;
  }

  addEventListener(name, handler) {
    const handlers = this.handlers.get(name) || [];
    handlers.push(handler);
    this.handlers.set(name, handlers);
  }

  async emit(name, event = {}) {
    for (const handler of this.handlers.get(name) || []) await handler(event);
  }

  replaceChildren(...children) {
    this.children = children.flatMap(child => child.children || [child]);
  }

  dispatchEvent() {}
  focus() {}
}

test("registry results are applied only on confirmation and reset clears prior matches", async () => {
  const ids = [
    "identification", "name", "address", "lookup", "status",
    "results", "choice", "apply",
  ];
  const elements = Object.fromEntries(ids.map(id => [id, new FakeElement()]));
  const form = new FakeElement();
  elements.identification.form = form;
  let lookups = 0;
  const browserWindow = {
    ControlOpticoAPI: {
      async lookupSRIRegistry() {
        lookups += 1;
        return {
          found: true,
          truncated: false,
          results: [{
            legalName: "Nombre registrado",
            commercialName: "Nombre comercial",
            location: "Quito, Pichincha",
            establishmentNumber: "001",
          }],
        };
      },
    },
  };
  const browserDocument = {
    getElementById: id => elements[id],
    createDocumentFragment: () => ({ children: [], append(child) { this.children.push(child); } }),
    createElement: () => new FakeElement(),
  };
  const browserContext = vm.createContext({
    window: browserWindow,
    document: browserDocument,
    Event: class {},
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "registry-lookup.js"), "utf8");
  vm.runInContext(source, browserContext);
  browserWindow.SRIRegistryLookup.mount({
    opticaId: "optica-1",
    permission: "clinic",
    identificationId: "identification",
    nameId: "name",
    addressId: "address",
    lookupButtonId: "lookup",
    statusId: "status",
    resultsPanelId: "results",
    resultSelectId: "choice",
    applyButtonId: "apply",
  });

  elements.identification.value = "1712345678";
  await elements.lookup.emit("click");
  assert.equal(lookups, 1);
  assert.equal(elements.results.hidden, false);
  assert.equal(elements.choice.children[0].textContent, "Nombre registrado · Establecimiento 001");
  assert.equal(elements.name.value, "");

  await elements.apply.emit("click");
  assert.equal(elements.name.value, "Nombre registrado");
  assert.equal(elements.address.value, "Quito, Pichincha");
  assert.match(elements.status.textContent, /Verifícalos antes de guardar/);

  await form.emit("reset");
  assert.equal(elements.results.hidden, true);
  await elements.apply.emit("click");
  assert.match(elements.status.textContent, /Selecciona un registro válido/);
});

test("patient and sales forms both include the shared SRI lookup controls", () => {
  const root = path.join(__dirname, "..");
  const patients = fs.readFileSync(path.join(root, "gestion_paciente.html"), "utf8");
  const sales = fs.readFileSync(path.join(root, "ventas.html"), "utf8");
  for (const [page, controls] of [
    [patients, ["lookupPatientRegistry", "patientIdentification", "patientRegistryResults"]],
    [sales, ["lookupSaleCustomerRegistry", "customerIdentification", "saleCustomerRegistryResults"]],
  ]) {
    assert.match(page, /registry-lookup\.js\?v=2/);
    for (const control of controls) assert.match(page, new RegExp(`id="${control}"`));
  }
});
