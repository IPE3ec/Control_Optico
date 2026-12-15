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
    return normalize(appointment["Nombre Paciente"]) === normalize(patient.name) &&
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
