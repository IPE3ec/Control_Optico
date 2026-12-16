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

  const homonyms = [
    { id: "p-1", name: "Juan Pérez", phone: "111", createdAt: "2026-10-01T10:00:00" },
    { id: "p-2", name: "Juan Pérez", phone: "222", createdAt: "2026-10-01T10:00:00" },
  ];
  const homonymAppointments = [
    { "ID Paciente": "p-2", "Nombre Paciente": "Juan Pérez", "Fecha Cita (AAAA-MM-DD)": "2026-12-20", "Estado Cita": "Confirmada" },
  ];
  assert.deepEqual(
    Array.from(window.filterOpticalPatients(homonyms, homonymAppointments, "", "upcoming", now), patient => patient.id),
    ["p-2"],
  );
});

test("patient age uses the birthday in local calendar time and rejects invalid or future dates", () => {
  const today = new Date(2026, 11, 15);
  assert.equal(window.calculateOpticalPatientAge("2000-12-15", today), 26);
  assert.equal(window.calculateOpticalPatientAge("2000-12-16", today), 25);
  assert.equal(window.calculateOpticalPatientAge("2027-01-01", today), null);
  assert.equal(window.calculateOpticalPatientAge("2000-02-30", today), null);
});

test("Ecuador phone numbers normalize mobile and landline formats to +593", () => {
  assert.equal(window.normalizeEcuadorianPhone("0984016027"), "+593984016027");
  assert.equal(window.normalizeEcuadorianPhone("9 840 160 27"), "+593984016027");
  assert.equal(window.normalizeEcuadorianPhone("+593 2 234 5678"), "+59322345678");
  assert.equal(window.normalizeEcuadorianPhone(""), "");
  assert.throws(() => window.normalizeEcuadorianPhone("12345"), /celular de 10 dígitos/);
  assert.throws(() => window.normalizeEcuadorianPhone("09ABC"), /solo dígitos/);
});
