const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const window = {};
const context = vm.createContext({ window, Date, Number, String, Array, Object });
vm.runInContext(
  fs.readFileSync(path.join(__dirname, "..", "patient-filters.js"), "utf8"),
  context,
);

test("patient filters combine recent-registration dates, upcoming appointments, and search", () => {
  const now = new Date("2026-12-15T12:00:00");
  const patients = [
    { id: "1", name: "Darwin Muñoz", phone: "555", createdAt: "2026-12-01T10:00:00" },
    { id: "2", name: "Ana Pérez", phone: "777", createdAt: "2026-10-01T10:00:00" },
  ];
  const appointments = [
    { "Nombre Paciente": "DARWIN Munoz", "Fecha Cita (AAAA-MM-DD)": new Date("2026-12-20T12:00:00"), "Estado Cita": "Pendiente" },
    { "Nombre Paciente": "Ana Pérez", "Fecha Cita (AAAA-MM-DD)": "2026-12-10", "Estado Cita": "Confirmada" },
    { "Nombre Paciente": "Ana Pérez", "Fecha Cita (AAAA-MM-DD)": "2026-12-22", "Estado Cita": "Cancelada" },
  ];

  assert.deepEqual(
    Array.from(window.filterOpticalPatients(patients, appointments, "", "recent", now), patient => patient.id),
    ["1"],
  );
  assert.deepEqual(
    Array.from(window.filterOpticalPatients(patients, appointments, "", "upcoming", now), patient => patient.id),
    ["1"],
  );
  assert.deepEqual(
    Array.from(window.filterOpticalPatients(patients, appointments, "ana", "no-upcoming", now), patient => patient.id),
    ["2"],
  );
  assert.deepEqual(
    Array.from(window.filterOpticalPatients(patients, appointments, "munoz", "upcoming", now), patient => patient.id),
    ["1"],
  );
});
