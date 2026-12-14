const CONTROL_OPTICO_MAX_PATIENT_JSON = 25000;

function doGet() {
  return jsonOutput_({ success: true, service: "Control Óptico API", method: "POST" });
}

function doPost(request) {
  try {
    const body = request && request.postData && request.postData.contents;
    if (!body || body.length > 30000) throw new Error("Solicitud vacía o demasiado grande.");
    const data = JSON.parse(body);
    const identity = verifyControlOpticoIdentity_(data.idToken);
    const action = String(data.action || "");
    const opticaId = String(data.opticaId || "").trim();
    const license = getControlOpticoLicense_(identity.email, opticaId);
    if (!license.licensed) {
      if (action === "licenseStatus" && license.reason === "not_found" && !opticaId) {
        requestControlOpticoOpticaAccess_(identity.email, identity.name);
        return jsonOutput_({
          success: false,
          reason: "optica_request_pending",
          message: "Tu solicitud de registro de óptica se envió a NUKLEO360 para revisión del superadministrador.",
        });
      }
      return jsonOutput_({
        success: false,
        licensed: false,
        reason: license.reason,
        message: controlOpticoLicenseMessage_(license.reason),
      });
    }

    const operationsSpreadsheet = SpreadsheetApp.openById(license.operationsSpreadsheetId);
    const access = getControlOpticoUserAccess_(operationsSpreadsheet, identity.email, license.adminEmail);
    if (!access.authorized) {
      return jsonOutput_({
        success: false,
        reason: "user_not_authorized",
        message: "El administrador de la óptica debe activar tu correo en Usuarios y Roles.",
      });
    }
    if (action === "licenseStatus") {
      return jsonOutput_({
        success: true,
        licensed: true,
        opticaId: license.opticaId,
        expiresAt: license.expiresAt,
        role: access.role,
        permissions: access.permissions,
      });
    }

    requireControlOpticoAction_(access, action);
    const clinicalSpreadsheet = SpreadsheetApp.openById(license.clinicalSpreadsheetId);
    if (action === "getConfig") return jsonOutput_(getControlOpticoConfig_(operationsSpreadsheet));
    if (action === "setConfig") return jsonOutput_(setControlOpticoConfig_(operationsSpreadsheet, data.config, identity.email));
    if (action === "listUsers") return jsonOutput_(listControlOpticoUsers_(operationsSpreadsheet, license.adminEmail));
    if (action === "saveUser") return jsonOutput_(saveControlOpticoUser_(operationsSpreadsheet, data.user, license.adminEmail));
    if (action === "getAppointments") return jsonOutput_(getControlOpticoAppointments_(operationsSpreadsheet));
    if (action === "saveAppointment") return jsonOutput_(saveControlOpticoAppointment_(operationsSpreadsheet, data.cita));
    if (action === "deleteAppointment") return jsonOutput_(deleteControlOpticoAppointment_(operationsSpreadsheet, data.citaId));
    if (action === "listPatients") return jsonOutput_(listControlOpticoPatients_(clinicalSpreadsheet));
    if (action === "getPatient") return jsonOutput_(getControlOpticoPatient_(clinicalSpreadsheet, data.id));
    if (action === "savePatient") return jsonOutput_(saveControlOpticoPatient_(clinicalSpreadsheet, data.patient));
    if (action === "deletePatient") return jsonOutput_(deleteControlOpticoPatient_(clinicalSpreadsheet, data.id));
    throw new Error("Acción no válida.");
  } catch (error) {
    return jsonOutput_({
      success: false,
      message: error && error.message ? error.message : "No se pudo procesar la solicitud.",
    });
  }
}

function jsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function verifyControlOpticoIdentity_(idToken) {
  const apiKey = PropertiesService.getScriptProperties().getProperty("FIREBASE_WEB_API_KEY");
  if (!apiKey) throw new Error("Falta configurar FIREBASE_WEB_API_KEY.");
  if (typeof idToken !== "string" || !idToken) throw new Error("Inicia sesión para continuar.");

  const response = UrlFetchApp.fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(apiKey),
    {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ idToken: idToken }),
      muteHttpExceptions: true,
    }
  );
  if (response.getResponseCode() !== 200) throw new Error("La sesión expiró. Inicia sesión nuevamente.");
  const result = JSON.parse(response.getContentText() || "{}");
  const user = result.users && result.users[0];
  if (!user || !user.localId || !user.email || user.emailVerified !== true || user.disabled === true) {
    throw new Error("La cuenta debe estar activa y tener el correo verificado.");
  }
  return {
    uid: user.localId,
    email: String(user.email).trim().toLowerCase(),
    name: String(user.displayName || "").trim(),
  };
}

function getControlOpticoLicense_(email, opticaId) {
  const properties = PropertiesService.getScriptProperties();
  const apiUrl = String(properties.getProperty("NUKLEO_API_URL") || "").trim();
  const secret = String(properties.getProperty("CONTROL_OPTICO_LICENSE_SECRET") || "");
  if (!apiUrl || secret.length < 32) {
    throw new Error("El servicio de licencias de NUKLEO360 no está configurado.");
  }

  const response = UrlFetchApp.fetch(apiUrl, {
    method: "post",
    contentType: "text/plain;charset=utf-8",
    payload: JSON.stringify({
      type: "controlOpticoLicense",
      action: "licenseStatus",
      secret: secret,
      email: opticaId ? "" : email,
      opticaId: opticaId,
    }),
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() >= 300) throw new Error("No se pudo consultar la licencia en NUKLEO360.");
  const result = JSON.parse(response.getContentText() || "{}");
  if (!result.success) throw new Error(result.message || "NUKLEO360 no pudo validar la licencia.");
  return result;
}

function requestControlOpticoOpticaAccess_(email, name) {
  const properties = PropertiesService.getScriptProperties();
  const apiUrl = String(properties.getProperty("NUKLEO_API_URL") || "").trim();
  const secret = String(properties.getProperty("CONTROL_OPTICO_LICENSE_SECRET") || "");
  if (!apiUrl || secret.length < 32) {
    throw new Error("El servicio de solicitudes de NUKLEO360 no está configurado.");
  }
  const response = UrlFetchApp.fetch(apiUrl, {
    method: "post",
    contentType: "text/plain;charset=utf-8",
    payload: JSON.stringify({
      type: "controlOpticoLicense",
      action: "requestOpticaAccess",
      secret: secret,
      email: email,
      name: name,
    }),
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() >= 300) throw new Error("No se pudo enviar la solicitud a NUKLEO360.");
  const result = JSON.parse(response.getContentText() || "{}");
  if (!result.success) throw new Error(result.message || "NUKLEO360 no pudo registrar la solicitud.");
  return result;
}

function getControlOpticoUserAccess_(operationsSpreadsheet, email, adminEmail) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const normalizedAdminEmail = String(adminEmail || "").trim().toLowerCase();
  if (normalizedEmail && normalizedEmail === normalizedAdminEmail) {
    return {
      authorized: true,
      role: "admin",
      permissions: { clinic: true, sales: true, finance: true },
    };
  }

  const table = getControlOpticoSheet_(operationsSpreadsheet, "Usuarios y Roles");
  const emailIndex = controlOpticoHeaderIndex_(table.headers, ["Correo"], true);
  const matches = controlOpticoRows_(table).filter(function (entry) {
    return String(entry.values[emailIndex] || "").trim().toLowerCase() === normalizedEmail;
  });
  if (matches.length !== 1) return { authorized: false };

  const user = controlOpticoUserFromRow_(table.headers, matches[0].values);
  if (normalizeControlOpticoHeader_(user.role) !== "empleado" ||
      normalizeControlOpticoHeader_(user.status) !== "activo") {
    return { authorized: false };
  }
  return {
    authorized: true,
    role: "employee",
    permissions: {
      clinic: controlOpticoEnabled_(user.clinic),
      sales: controlOpticoEnabled_(user.sales),
      finance: controlOpticoEnabled_(user.finance),
    },
  };
}

function requireControlOpticoAction_(access, action) {
  const adminActions = ["setConfig", "listUsers", "saveUser"];
  const clinicActions = [
    "getAppointments", "saveAppointment", "deleteAppointment",
    "listPatients", "getPatient", "savePatient", "deletePatient",
  ];
  if (["getConfig"].indexOf(action) >= 0) return;
  if (adminActions.indexOf(action) >= 0) {
    if (access.role !== "admin") throw new Error("Solo el administrador de la óptica puede cambiar esta configuración.");
    return;
  }
  if (clinicActions.indexOf(action) >= 0) {
    if (access.role !== "admin" && !access.permissions.clinic) {
      throw new Error("El administrador no habilitó el acceso a clínica para este empleado.");
    }
    return;
  }
  throw new Error("Acción no válida.");
}

function controlOpticoEnabled_(value) {
  return ["si", "sí", "true", "1", "activo", "yes"].indexOf(
    normalizeControlOpticoHeader_(value)
  ) >= 0;
}

function controlOpticoLicenseMessage_(reason) {
  const messages = {
    not_found: "No hay una licencia de Control Óptico asignada a esta cuenta.",
    multiple_licenses: "La cuenta tiene varias licencias; contacta al administrador para definir la óptica.",
    inactive: "El acceso de esta óptica está desactivado.",
    payment_pending: "La licencia está bloqueada porque el pago está pendiente.",
    invalid_dates: "La vigencia de la licencia no está configurada.",
    not_yet_valid: "La licencia todavía no está vigente.",
    expired: "La licencia venció. Contacta al administrador para renovarla.",
    drive_folder_missing: "La licencia no tiene una carpeta clínica configurada.",
    spreadsheets_missing: "La licencia no tiene configuradas las hojas clínicas y operativas.",
    user_not_authorized: "El administrador de la óptica debe activar tu correo en Usuarios y Roles.",
    optica_request_pending: "Tu solicitud de registro de óptica se envió a NUKLEO360 para revisión del superadministrador.",
  };
  return messages[reason] || "No se pudo validar la licencia.";
}

function getControlOpticoSheet_(spreadsheet, name) {
  const sheet = spreadsheet.getSheetByName(name);
  if (!sheet) throw new Error("No existe la pestaña «" + name + "» en la hoja asignada.");
  const columnCount = sheet.getLastColumn();
  if (!columnCount) throw new Error("La pestaña «" + name + "» no tiene encabezados.");
  const headers = sheet.getRange(1, 1, 1, columnCount).getDisplayValues()[0];
  if (!headers.some(function (header) { return String(header || "").trim(); })) {
    throw new Error("La pestaña «" + name + "» no tiene encabezados.");
  }
  return { sheet: sheet, headers: headers };
}

function normalizeControlOpticoHeader_(value) {
  return String(value || "").trim().toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function controlOpticoHeaderIndex_(headers, names, required) {
  const normalized = headers.map(normalizeControlOpticoHeader_);
  for (let index = 0; index < names.length; index += 1) {
    const match = normalized.indexOf(normalizeControlOpticoHeader_(names[index]));
    if (match >= 0) return match;
  }
  if (required) throw new Error("Falta la columna «" + names[0] + "» en la hoja.");
  return -1;
}

function controlOpticoRows_(table) {
  const lastRow = table.sheet.getLastRow();
  if (lastRow < 2) return [];
  return table.sheet.getRange(2, 1, lastRow - 1, table.headers.length).getDisplayValues()
    .map(function (values, index) { return { rowNumber: index + 2, values: values }; });
}

function controlOpticoFindRow_(table, headerNames, value) {
  const index = controlOpticoHeaderIndex_(table.headers, headerNames, true);
  const target = String(value || "");
  return controlOpticoRows_(table).find(function (entry) {
    return String(entry.values[index] || "") === target;
  }) || null;
}

function controlOpticoUserFromRow_(headers, values) {
  const read = function (names) {
    const index = controlOpticoHeaderIndex_(headers, names, false);
    return index < 0 ? "" : String(values[index] || "");
  };
  return {
    id: read(["ID usuario"]),
    email: read(["Correo"]),
    name: read(["Nombre"]),
    role: read(["Rol"]),
    branch: read(["Sucursal"]),
    clinic: read(["Puede ver clínica"]),
    sales: read(["Puede vender"]),
    finance: read(["Puede gestionar finanzas"]),
    status: read(["Estado"]),
  };
}

function listControlOpticoUsers_(operationsSpreadsheet, adminEmail) {
  const table = getControlOpticoSheet_(operationsSpreadsheet, "Usuarios y Roles");
  controlOpticoHeaderIndex_(table.headers, ["Correo"], true);
  const admin = String(adminEmail || "").trim().toLowerCase();
  const users = controlOpticoRows_(table)
    .map(function (entry) { return controlOpticoUserFromRow_(table.headers, entry.values); })
    .filter(function (user) {
      return user.email && user.email.trim().toLowerCase() !== admin;
    })
    .sort(function (left, right) { return left.name.localeCompare(right.name, "es"); });
  return { success: true, users: users };
}

function saveControlOpticoUser_(operationsSpreadsheet, input, adminEmail) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Los datos del empleado no son válidos.");
  }
  const allowed = ["id", "email", "name", "branch", "status", "permissions"];
  if (Object.keys(input).some(function (key) { return allowed.indexOf(key) < 0; })) {
    throw new Error("El registro del empleado contiene campos no permitidos.");
  }
  const permissions = input.permissions;
  const permissionKeys = ["clinic", "sales", "finance"];
  if (!permissions || typeof permissions !== "object" || Array.isArray(permissions) ||
      Object.keys(permissions).length !== permissionKeys.length ||
      permissionKeys.some(function (key) { return typeof permissions[key] !== "boolean"; }) ||
      Object.keys(permissions).some(function (key) { return permissionKeys.indexOf(key) < 0; })) {
    throw new Error("Los permisos del empleado no son válidos.");
  }
  const email = String(input.email || "").trim().toLowerCase();
  const name = String(input.name || "").trim();
  const branch = String(input.branch || "").trim();
  const status = String(input.status || "Activo").trim();
  const admin = String(adminEmail || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("Escribe un correo válido para el empleado.");
  }
  if (email === admin) throw new Error("El correo administrador se controla desde la licencia de NUKLEO360.");
  if (!name || name.length > 180) throw new Error("Escribe el nombre del empleado (máximo 180 caracteres).");
  if (branch.length > 180) throw new Error("La sucursal excede el largo permitido.");
  if (["Activo", "Inactivo"].indexOf(status) < 0) throw new Error("El estado del empleado no es válido.");
  if (input.id && !/^[A-Za-z0-9._-]{1,100}$/.test(String(input.id))) {
    throw new Error("El ID del empleado no es válido.");
  }

  const table = getControlOpticoSheet_(operationsSpreadsheet, "Usuarios y Roles");
  const emailIndex = controlOpticoHeaderIndex_(table.headers, ["Correo"], true);
  const idIndex = controlOpticoHeaderIndex_(table.headers, ["ID usuario"], true);
  const rows = controlOpticoRows_(table);
  const emailMatches = rows.filter(function (entry) {
    return String(entry.values[emailIndex] || "").trim().toLowerCase() === email;
  });
  if (emailMatches.length > 1) throw new Error("Hay empleados duplicados con ese correo; corrige la hoja Usuarios y Roles.");

  const existing = input.id
    ? controlOpticoFindRow_(table, ["ID usuario"], input.id)
    : (emailMatches[0] || null);
  if (input.id && !existing) throw new Error("No se encontró el empleado que quieres actualizar.");
  if (emailMatches.length && existing && emailMatches[0].rowNumber !== existing.rowNumber) {
    throw new Error("Ese correo ya está asignado a otro empleado.");
  }
  if (!input.id && emailMatches.length) {
    throw new Error("Ese correo ya tiene un registro; usa su ID para actualizarlo.");
  }

  const user = {
    id: existing ? String(existing.values[idIndex] || "") : Utilities.getUuid(),
    email: email,
    name: name,
    role: "Empleado",
    branch: branch,
    clinic: permissions.clinic === true,
    sales: permissions.sales === true,
    finance: permissions.finance === true,
    status: status,
  };
  controlOpticoWriteFields_(table, existing, [
    { names: ["ID usuario"], value: user.id, required: true },
    { names: ["Correo"], value: user.email, required: true },
    { names: ["Nombre"], value: user.name, required: true },
    { names: ["Rol"], value: user.role, required: true },
    { names: ["Sucursal"], value: user.branch, required: false },
    { names: ["Puede ver clínica"], value: user.clinic ? "Sí" : "No", required: true },
    { names: ["Puede vender"], value: user.sales ? "Sí" : "No", required: true },
    { names: ["Puede gestionar finanzas"], value: user.finance ? "Sí" : "No", required: true },
    { names: ["Estado"], value: user.status, required: true },
  ]);
  return { success: true, user: user };
}

function controlOpticoSafeCellValue_(value) {
  const text = String(value == null ? "" : value);
  return /^[\u0000-\u0020]*[=+\-@]/.test(text) ? "'" + text : text;
}

function controlOpticoWriteFields_(table, existing, fields) {
  const resolved = fields.map(function (field) {
    return {
      index: controlOpticoHeaderIndex_(table.headers, field.names, field.required),
      value: controlOpticoSafeCellValue_(field.value),
    };
  }).filter(function (field) { return field.index >= 0; });
  if (existing) {
    resolved.forEach(function (field) {
      table.sheet.getRange(existing.rowNumber, field.index + 1).setValue(field.value);
    });
    return;
  }
  const row = new Array(table.headers.length).fill("");
  resolved.forEach(function (field) { row[field.index] = field.value; });
  table.sheet.appendRow(row);
}

function getControlOpticoConfig_(operationsSpreadsheet) {
  const table = getControlOpticoSheet_(operationsSpreadsheet, "Configuración");
  const keyIndex = controlOpticoHeaderIndex_(table.headers, ["Clave"], true);
  const valueIndex = controlOpticoHeaderIndex_(table.headers, ["Valor no secreto"], true);
  const config = {};
  controlOpticoRows_(table).forEach(function (entry) {
    const key = String(entry.values[keyIndex] || "");
    if (key) config[key] = String(entry.values[valueIndex] || "");
  });
  return { success: true, config: config };
}

function setControlOpticoConfig_(operationsSpreadsheet, input, actorEmail) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("La configuración no es válida.");
  const fields = {
    nombre_optica: 180,
    nombre_doctor: 180,
    primary: 20,
    secondary: 20,
    tertiary: 20,
    neutral: 20,
    color_texto: 20,
    color_fondo: 20,
    font_family: 80,
  };
  const config = {};
  Object.keys(input).forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(fields, key)) throw new Error("Campo de configuración no permitido.");
    const value = String(input[key] || "").trim();
    if (value.length > fields[key]) throw new Error("El campo " + key + " excede el largo permitido.");
    if (["primary", "secondary", "tertiary", "neutral", "color_texto", "color_fondo"].indexOf(key) >= 0 &&
      !/^#[0-9A-Fa-f]{6}$/.test(value)) {
      throw new Error("El color " + key + " no es válido.");
    }
    if (key === "font_family" && !/^[A-Za-z0-9 ,'-]+$/.test(value)) {
      throw new Error("La tipografía no es válida.");
    }
    config[key] = value;
  });

  const table = getControlOpticoSheet_(operationsSpreadsheet, "Configuración");
  const keyIndex = controlOpticoHeaderIndex_(table.headers, ["Clave"], true);
  const timestamp = new Date().toISOString();
  Object.keys(config).forEach(function (key) {
    const existing = controlOpticoRows_(table).find(function (entry) {
      return String(entry.values[keyIndex] || "") === key;
    });
    controlOpticoWriteFields_(table, existing, [
      { names: ["Clave"], value: key, required: true },
      { names: ["Valor no secreto"], value: config[key], required: true },
      { names: ["Actualizado por"], value: actorEmail, required: false },
      { names: ["Actualizado el"], value: timestamp, required: false },
    ]);
  });
  return { success: true, config: config };
}

function controlOpticoAppointmentFromRow_(headers, values) {
  const read = function (names) {
    const index = controlOpticoHeaderIndex_(headers, names, false);
    return index < 0 ? "" : String(values[index] || "");
  };
  return {
    "ID Cita": read(["ID cita"]),
    "Nombre Paciente": read(["Paciente"]),
    "Especialista": read(["Optometrista"]),
    "Fecha Cita (AAAA-MM-DD)": read(["Fecha"]),
    "Hora Cita": read(["Hora"]),
    "Tipo de Control": read(["Tipo de control"]),
    "Estado Cita": read(["Estado"]),
  };
}

function getControlOpticoAppointments_(operationsSpreadsheet) {
  const table = getControlOpticoSheet_(operationsSpreadsheet, "Citas");
  controlOpticoHeaderIndex_(table.headers, ["ID cita"], true);
  const appointments = controlOpticoRows_(table)
    .map(function (entry) { return controlOpticoAppointmentFromRow_(table.headers, entry.values); })
    .filter(function (appointment) { return appointment["ID Cita"]; });
  return { success: true, appointments: appointments };
}

function normalizeControlOpticoAppointment_(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("La cita no es válida.");
  const fields = {
    "ID Cita": 100,
    "Nombre Paciente": 180,
    "Especialista": 180,
    "Fecha Cita (AAAA-MM-DD)": 10,
    "Hora Cita": 5,
    "Tipo de Control": 80,
    "Estado Cita": 40,
  };
  const appointment = {};
  Object.keys(fields).forEach(function (key) {
    const value = String(input[key] || "").trim();
    if (value.length > fields[key]) throw new Error("El campo " + key + " excede el largo permitido.");
    appointment[key] = value;
  });
  if (!appointment["Nombre Paciente"] || !/^\d{4}-\d{2}-\d{2}$/.test(appointment["Fecha Cita (AAAA-MM-DD)"])) {
    throw new Error("Completa el paciente y una fecha de cita válida.");
  }
  const dateParts = appointment["Fecha Cita (AAAA-MM-DD)"].split("-").map(Number);
  const parsedDate = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2]));
  if (parsedDate.getUTCFullYear() !== dateParts[0] || parsedDate.getUTCMonth() !== dateParts[1] - 1 ||
    parsedDate.getUTCDate() !== dateParts[2] || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(appointment["Hora Cita"])) {
    throw new Error("La fecha o la hora de la cita no es válida.");
  }
  appointment["ID Cita"] = appointment["ID Cita"] || Utilities.getUuid();
  return appointment;
}

function saveControlOpticoAppointment_(operationsSpreadsheet, input) {
  const appointment = normalizeControlOpticoAppointment_(input);
  const table = getControlOpticoSheet_(operationsSpreadsheet, "Citas");
  const existing = controlOpticoFindRow_(table, ["ID cita"], appointment["ID Cita"]);
  controlOpticoWriteFields_(table, existing, [
    { names: ["ID cita"], value: appointment["ID Cita"], required: true },
    { names: ["Paciente"], value: appointment["Nombre Paciente"], required: true },
    { names: ["Optometrista"], value: appointment["Especialista"], required: false },
    { names: ["Fecha"], value: appointment["Fecha Cita (AAAA-MM-DD)"], required: true },
    { names: ["Hora"], value: appointment["Hora Cita"], required: true },
    { names: ["Tipo de control"], value: appointment["Tipo de Control"], required: true },
    { names: ["Estado"], value: appointment["Estado Cita"], required: true },
  ]);
  return { success: true, appointment: appointment };
}

function deleteControlOpticoAppointment_(operationsSpreadsheet, id) {
  const appointmentId = String(id || "");
  const table = getControlOpticoSheet_(operationsSpreadsheet, "Citas");
  const existing = controlOpticoFindRow_(table, ["ID cita"], appointmentId);
  if (!existing) throw new Error("No se encontró la cita.");
  table.sheet.deleteRow(existing.rowNumber);
  return { success: true };
}

function controlOpticoPatientFromRow_(headers, values) {
  const read = function (names) {
    const index = controlOpticoHeaderIndex_(headers, names, false);
    return index < 0 ? "" : String(values[index] || "");
  };
  return {
    id: read(["ID paciente"]),
    name: read(["Nombre completo"]),
    identification: read(["Identificación"]),
    birthDate: read(["Fecha de nacimiento"]),
    phone: read(["Teléfono"]),
    email: read(["Correo"]),
    address: read(["Dirección"]),
    notes: read(["Notas"]),
    clinicalHistory: read(["Historia clínica"]),
    createdAt: read(["Creado"]),
    updatedAt: read(["Actualizado"]),
  };
}

function listControlOpticoPatients_(clinicalSpreadsheet) {
  const table = getControlOpticoSheet_(clinicalSpreadsheet, "Pacientes");
  controlOpticoHeaderIndex_(table.headers, ["ID paciente"], true);
  const patients = controlOpticoRows_(table)
    .map(function (entry) { return controlOpticoPatientFromRow_(table.headers, entry.values); })
    .filter(function (patient) { return patient.id; });
  patients.sort(function (left, right) { return left.name.localeCompare(right.name, "es"); });
  return { success: true, patients: patients };
}

function getControlOpticoPatient_(clinicalSpreadsheet, id) {
  const patientId = String(id || "");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(patientId)) throw new Error("El ID del paciente no es válido.");
  const table = getControlOpticoSheet_(clinicalSpreadsheet, "Pacientes");
  const existing = controlOpticoFindRow_(table, ["ID paciente"], patientId);
  return {
    success: true,
    patient: existing ? controlOpticoPatientFromRow_(table.headers, existing.values) : null,
  };
}

function saveControlOpticoPatient_(clinicalSpreadsheet, input) {
  const patient = normalizeControlOpticoPatient_(input);
  const table = getControlOpticoSheet_(clinicalSpreadsheet, "Pacientes");
  const existing = controlOpticoFindRow_(table, ["ID paciente"], patient.id);
  const now = new Date().toISOString();
  patient.updatedAt = now;
  patient.createdAt = patient.createdAt || (existing
    ? controlOpticoPatientFromRow_(table.headers, existing.values).createdAt
    : now);
  controlOpticoWriteFields_(table, existing, [
    { names: ["ID paciente"], value: patient.id, required: true },
    { names: ["Nombre completo"], value: patient.name, required: true },
    { names: ["Identificación"], value: patient.identification, required: false },
    { names: ["Fecha de nacimiento"], value: patient.birthDate, required: false },
    { names: ["Teléfono"], value: patient.phone, required: false },
    { names: ["Correo"], value: patient.email, required: false },
    { names: ["Dirección"], value: patient.address, required: false },
    { names: ["Notas"], value: patient.notes, required: false },
    { names: ["Historia clínica"], value: patient.clinicalHistory, required: false },
    { names: ["Creado"], value: patient.createdAt, required: false },
    { names: ["Actualizado"], value: patient.updatedAt, required: false },
  ]);
  return { success: true, patient: patient };
}

function deleteControlOpticoPatient_(clinicalSpreadsheet, id) {
  const patientId = String(id || "");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(patientId)) throw new Error("El ID del paciente no es válido.");
  const table = getControlOpticoSheet_(clinicalSpreadsheet, "Pacientes");
  const existing = controlOpticoFindRow_(table, ["ID paciente"], patientId);
  if (!existing) throw new Error("No se encontró el paciente.");
  table.sheet.deleteRow(existing.rowNumber);
  return { success: true };
}

function normalizeControlOpticoPatient_(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Los datos del paciente no son válidos.");
  const allowed = {
    id: 100,
    name: 180,
    identification: 40,
    birthDate: 10,
    phone: 40,
    email: 254,
    address: 300,
    notes: 8000,
    clinicalHistory: 12000,
    createdAt: 40,
    updatedAt: 40,
  };
  const unknown = Object.keys(input).filter(function (key) { return !Object.prototype.hasOwnProperty.call(allowed, key); });
  if (unknown.length) throw new Error("El registro contiene campos no permitidos.");
  const patient = {};
  Object.keys(allowed).forEach(function (key) {
    const value = input[key] == null ? "" : String(input[key]).trim();
    if (value.length > allowed[key]) throw new Error("El campo " + key + " excede el largo permitido.");
    patient[key] = value;
  });
  patient.id = patient.id || Utilities.getUuid();
  if (!patient.name) throw new Error("El nombre del paciente es obligatorio.");
  if (patient.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patient.email)) {
    throw new Error("El correo del paciente no es válido.");
  }
  if (patient.birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(patient.birthDate)) {
    throw new Error("La fecha de nacimiento no es válida.");
  }
  if (JSON.stringify(patient).length > CONTROL_OPTICO_MAX_PATIENT_JSON) {
    throw new Error("El registro clínico excede el tamaño permitido.");
  }
  return patient;
}
