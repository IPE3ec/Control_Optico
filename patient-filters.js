window.filterOpticalPatients = function (patients, appointments, query, filter, now = new Date()) {
  const normalize = value => String(value || "").trim().toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const search = normalize(query);
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const recentCutoff = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const dateKey = value => {
    const text = String(value || "").trim();
    const isoDate = text.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoDate) return isoDate[1];
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const hasUpcomingAppointment = patient => appointments.some(appointment => {
    const state = normalize(appointment["Estado Cita"]);
    const matchesPatient = appointment["ID Paciente"]
      ? String(appointment["ID Paciente"]) === String(patient.id)
      : normalize(appointment["Nombre Paciente"]) === normalize(patient.name);
    return matchesPatient &&
      dateKey(appointment["Fecha Cita (AAAA-MM-DD)"]) >= today &&
      state !== "cancelada";
  });

  return patients.filter(patient => {
    const matchesSearch = [patient.name, patient.identification, patient.phone].some(value =>
      normalize(value).includes(search)
    );
    if (!matchesSearch) return false;
    if (filter === "recent") {
      const createdAt = new Date(patient.createdAt).getTime();
      return Number.isFinite(createdAt) && createdAt >= recentCutoff && createdAt <= now.getTime();
    }
    if (filter === "upcoming") return hasUpcomingAppointment(patient);
    if (filter === "no-upcoming") return !hasUpcomingAppointment(patient);
    return true;
  });
};

window.calculateOpticalPatientAge = function (birthDate, today = new Date()) {
  const match = String(birthDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const born = new Date(year, month - 1, day);
  if (born.getFullYear() !== year || born.getMonth() !== month - 1 || born.getDate() !== day) return null;

  let age = today.getFullYear() - year;
  if (today.getMonth() < month - 1 || (today.getMonth() === month - 1 && today.getDate() < day)) age -= 1;
  return age >= 0 ? age : null;
};

window.normalizeEcuadorianPhone = function (value) {
  const phone = String(value || "").trim();
  if (!phone) return "";
  if (!/^\+?[\d\s().-]+$/.test(phone)) throw new Error("Usa solo dígitos, espacios, paréntesis o guiones.");

  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00593")) digits = digits.slice(2);
  if (digits.startsWith("593")) digits = digits.slice(3);
  if (digits.startsWith("0")) digits = digits.slice(1);

  const validMobile = /^9\d{8}$/.test(digits);
  const validLandline = /^[2-7]\d{7}$/.test(digits);
  if (!validMobile && !validLandline) {
    throw new Error("Ingresa un celular de 10 dígitos (09…) o un teléfono fijo ecuatoriano con código de área.");
  }
  return `+593${digits}`;
};
