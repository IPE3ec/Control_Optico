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

test("SRI legal names split into the selected surname and given-name fields", () => {
  const browserWindow = {};
  const browserContext = vm.createContext({ window: browserWindow, document: {} });
  const source = fs.readFileSync(path.join(__dirname, "..", "registry-lookup.js"), "utf8");
  vm.runInContext(source, browserContext);
  const split = browserWindow.SRIRegistryLookup.splitLegalPersonName;

  const fullName = split("  PEREZ   LOPEZ MARIA FERNANDA ");
  assert.equal(fullName.surnames, "PEREZ LOPEZ");
  assert.equal(fullName.givenNames, "MARIA FERNANDA");
  assert.equal(split("PEREZ MARIA").surnames, "PEREZ");
  assert.equal(split("PEREZ MARIA").givenNames, "MARIA");
  assert.equal(split("MARIA").surnames, "");
  assert.equal(split("MARIA").givenNames, "MARIA");
  assert.equal(browserWindow.SRIRegistryLookup.composeLegalPersonName("PEREZ LOPEZ", "MARIA FERNANDA"),
    "PEREZ LOPEZ MARIA FERNANDA");
});

test("geographic locations split into separate fields and retain an optional street reference", () => {
  const browserWindow = {};
  const browserContext = vm.createContext({ window: browserWindow, document: {} });
  const source = fs.readFileSync(path.join(__dirname, "..", "registry-lookup.js"), "utf8");
  vm.runInContext(source, browserContext);
  const split = browserWindow.SRIRegistryLookup.splitGeographicAddress;
  const location = split("Av. 10, LA MAGDALENA, QUITO, PICHINCHA");

  assert.equal(location.additional, "Av. 10");
  assert.equal(location.parish, "LA MAGDALENA");
  assert.equal(location.city, "QUITO");
  assert.equal(location.province, "PICHINCHA");
  assert.equal(browserWindow.SRIRegistryLookup.composeGeographicAddress(
    location.additional, location.parish, location.city, location.province,
  ), "Av. 10, LA MAGDALENA, QUITO, PICHINCHA");
  const partialLocation = split("QUITO, PICHINCHA");
  assert.equal(partialLocation.parish, "");
  assert.equal(partialLocation.city, "QUITO");
  assert.equal(partialLocation.province, "PICHINCHA");
});

test("patient lookup fills locked identity fields and editable geographic location from the first SRI match", async () => {
  const ids = [
    "lookupIdentification", "name", "identification", "identificationDisplay", "surnames",
    "givenNames", "address", "parish", "city", "province", "streetAddress", "lookupStep",
    "details", "verifiedIdentity", "manualIdentity", "manualEntry", "manualIdentification",
    "manualSurnames", "manualGivenNames",
    "identityStatus", "lookup", "status",
  ];
  const elements = Object.fromEntries(ids.map(id => [id, new FakeElement()]));
  const browserWindow = {
    ControlOpticoAPI: {
      async lookupSRIRegistry() {
        return {
          inputType: "cedula",
          results: [{
            legalName: "PEREZ LOPEZ MARIA FERNANDA",
            commercialName: "Óptica de prueba",
            contributorType: "PERSONA NATURAL",
            parish: "LA MAGDALENA",
            canton: "QUITO",
            province: "PICHINCHA",
            location: "Tumbaco, Quito, Pichincha",
          }],
        };
      },
    },
  };
  const browserDocument = { getElementById: id => elements[id] };
  const browserContext = vm.createContext({ window: browserWindow, document: browserDocument });
  const source = fs.readFileSync(path.join(__dirname, "..", "registry-lookup.js"), "utf8");
  vm.runInContext(source, browserContext);
  browserWindow.SRIRegistryLookup.mountPatient({
    opticaId: "optica-1",
    permission: "clinic",
    lookupIdentificationId: "lookupIdentification",
    nameId: "name",
    hiddenIdentificationId: "identification",
    identificationDisplayId: "identificationDisplay",
    surnamesId: "surnames",
    givenNamesId: "givenNames",
    addressId: "address",
    parishId: "parish",
    cityId: "city",
    provinceId: "province",
    streetAddressId: "streetAddress",
    lookupStepId: "lookupStep",
    detailsId: "details",
    verifiedIdentityId: "verifiedIdentity",
    manualIdentityId: "manualIdentity",
    manualEntryButtonId: "manualEntry",
    manualIdentificationId: "manualIdentification",
    manualSurnamesId: "manualSurnames",
    manualGivenNamesId: "manualGivenNames",
    identityStatusId: "identityStatus",
    lookupButtonId: "lookup",
    statusId: "status",
  });

  elements.lookupIdentification.value = "1712345678";
  await elements.lookup.emit("click");

  assert.equal(elements.name.value, "PEREZ LOPEZ MARIA FERNANDA");
  assert.equal(elements.identification.value, "1712345678");
  assert.equal(elements.identificationDisplay.value, "1712345678");
  assert.equal(elements.surnames.value, "PEREZ LOPEZ");
  assert.equal(elements.givenNames.value, "MARIA FERNANDA");
  assert.equal(elements.parish.value, "LA MAGDALENA");
  assert.equal(elements.city.value, "QUITO");
  assert.equal(elements.province.value, "PICHINCHA");
  assert.equal(elements.address.value, "LA MAGDALENA, QUITO, PICHINCHA");
  assert.equal(elements.lookupStep.hidden, true);
  assert.equal(elements.details.hidden, false);
  assert.equal(elements.verifiedIdentity.hidden, false);
  assert.equal(elements.manualIdentity.hidden, true);
  assert.match(elements.identityStatus.textContent, /bloqueados/);
});

test("patients without an SRI match can continue manually and keep the same combined name format", async () => {
  const ids = [
    "lookupIdentification", "name", "identification", "identificationDisplay", "surnames",
    "givenNames", "address", "parish", "city", "province", "streetAddress", "lookupStep",
    "details", "verifiedIdentity", "manualIdentity", "manualEntry", "manualIdentification",
    "manualSurnames", "manualGivenNames",
    "identityStatus", "lookup", "status",
  ];
  const elements = Object.fromEntries(ids.map(id => [id, new FakeElement()]));
  const browserWindow = {
    ControlOpticoAPI: { async lookupSRIRegistry() { return { inputType: "cedula", results: [] }; } },
  };
  const browserContext = vm.createContext({
    window: browserWindow,
    document: { getElementById: id => elements[id] },
  });
  const source = fs.readFileSync(path.join(__dirname, "..", "registry-lookup.js"), "utf8");
  vm.runInContext(source, browserContext);
  browserWindow.SRIRegistryLookup.mountPatient({
    opticaId: "optica-1",
    permission: "clinic",
    lookupIdentificationId: "lookupIdentification",
    nameId: "name",
    hiddenIdentificationId: "identification",
    identificationDisplayId: "identificationDisplay",
    surnamesId: "surnames",
    givenNamesId: "givenNames",
    addressId: "address",
    parishId: "parish",
    cityId: "city",
    provinceId: "province",
    streetAddressId: "streetAddress",
    lookupStepId: "lookupStep",
    detailsId: "details",
    verifiedIdentityId: "verifiedIdentity",
    manualIdentityId: "manualIdentity",
    manualEntryButtonId: "manualEntry",
    manualIdentificationId: "manualIdentification",
    manualSurnamesId: "manualSurnames",
    manualGivenNamesId: "manualGivenNames",
    identityStatusId: "identityStatus",
    lookupButtonId: "lookup",
    statusId: "status",
  });

  elements.lookupIdentification.value = "1712345678";
  await elements.lookup.emit("click");
  assert.equal(elements.manualEntry.hidden, false);
  await elements.manualEntry.emit("click");
  elements.manualSurnames.value = "PEREZ LOPEZ";
  await elements.manualSurnames.emit("input");
  elements.manualGivenNames.value = "MARIA FERNANDA";
  await elements.manualGivenNames.emit("input");
  elements.manualIdentification.value = "1712345678";
  await elements.manualIdentification.emit("input");

  assert.equal(elements.lookupStep.hidden, true);
  assert.equal(elements.details.hidden, false);
  assert.equal(elements.manualGivenNames.required, true);
  assert.equal(elements.name.value, "PEREZ LOPEZ MARIA FERNANDA");
  assert.equal(elements.identification.value, "1712345678");
});

test("patient and sales pages expose their respective SRI lookup controls", () => {
  const root = path.join(__dirname, "..");
  const patients = fs.readFileSync(path.join(root, "gestion_paciente.html"), "utf8");
  const sales = fs.readFileSync(path.join(root, "ventas.html"), "utf8");
  for (const [page, controls] of [
    [patients, [
      "lookupPatientRegistry", "patientLookupIdentification", "patientDetails", "manualPatientEntry",
      "patientParish", "patientCity", "patientProvince", "patientStreetAddress",
    ]],
    [sales, ["lookupSaleCustomerRegistry", "customerIdentification", "saleCustomerRegistryResults"]],
  ]) {
    assert.match(page, /registry-lookup\.js\?v=3/);
    for (const control of controls) assert.match(page, new RegExp(`id="${control}"`));
  }
  assert.match(patients, /window\.SRIRegistryLookup\.mountPatient/);
  assert.match(patients, /patientBirthDate[\s\S]*patientPhone[\s\S]*patientEmail/);
});
