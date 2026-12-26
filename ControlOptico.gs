const CONTROL_OPTICO_MAX_PATIENT_JSON = 45000;
const CONTROL_OPTICO_TIMEZONE = "America/Guayaquil";

function controlOpticoFormatDate_(date, format) {
  const target = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(target.getTime())) return "";
  if (typeof Utilities !== "undefined" && Utilities.formatDate) {
    const formatted = Utilities.formatDate(target, CONTROL_OPTICO_TIMEZONE, format);
    if (format === "yyyy-MM" && /^\d{4}-\d{2}$/.test(formatted)) return formatted;
    if (format === "yyyy-MM-dd" && /^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
    if (format !== "yyyy-MM" && format !== "yyyy-MM-dd") return formatted;
  }
  const shifted = new Date(target.getTime() - 5 * 60 * 60 * 1000);
  const iso = shifted.toISOString();
  if (format === "yyyy-MM") return iso.slice(0, 7);
  if (format === "yyyy-MM-dd") return iso.slice(0, 10);
  return iso.slice(0, 19);
}

function controlOpticoRecordDateKey_(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) {
    const parsed = new Date(raw);
    if (Number.isFinite(parsed.getTime())) return controlOpticoFormatDate_(parsed, "yyyy-MM-dd");
  }
  const prefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (prefix) return prefix[1];
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? controlOpticoFormatDate_(parsed, "yyyy-MM-dd") : "";
}

function controlOpticoRecordMonth_(value) {
  const dateKey = controlOpticoRecordDateKey_(value);
  if (dateKey) return dateKey.slice(0, 7);
  const raw = String(value || "").trim();
  const monthMatch = raw.match(/^(\d{4}-\d{2})/);
  return monthMatch ? monthMatch[1] : "";
}

function doGet() {
  return jsonOutput_({ success: true, service: "Control Óptico API", method: "POST" });
}

function doPost(request) {
  try {
    const body = request && request.postData && request.postData.contents;
    if (!body || body.length > 60000) throw new Error("Solicitud vacía o demasiado grande.");
    const data = JSON.parse(body);
    const action = String(data.action || "");
    const identity = verifyControlOpticoIdentity_(data.idToken, action === "registerOpticaProfile");
    if (action === "registerOpticaProfile") {
      return jsonOutput_(registerControlOpticaOpticaProfile_(identity, data));
    }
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
        reason: access.reason || "user_not_authorized",
        message: access.reason === "branch_required"
          ? "El administrador debe asignarte una sucursal antes de habilitar tu acceso."
          : "El administrador de la óptica debe activar tu correo en Usuarios y Roles.",
      });
    }
    if (action === "licenseStatus") {
      return jsonOutput_({
        success: true,
        licensed: true,
        opticaId: license.opticaId,
        expiresAt: license.expiresAt,
        trial: license.trial || null,
        role: access.role,
        jobRole: access.jobRole,
        branch: access.branch || "",
        branches: access.role === "admin" ? listControlOpticoBranches_(operationsSpreadsheet) : [],
        permissions: access.permissions,
      });
    }

    requireControlOpticoAction_(access, action);
    const clinicalSpreadsheet = SpreadsheetApp.openById(license.clinicalSpreadsheetId);
    const result = runControlOpticoAuditedAction_(
      operationsSpreadsheet,
      identity,
      access,
      action,
      data,
      function () {
        return dispatchControlOpticoAction_(
          action, data, operationsSpreadsheet, clinicalSpreadsheet, identity, access, license.adminEmail
        );
      }
    );
    return jsonOutput_(result);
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

function dispatchControlOpticoAction_(action, data, operationsSpreadsheet, clinicalSpreadsheet, identity, access, adminEmail) {
  if (action === "getConfig") return getControlOpticoConfigForAccess_(operationsSpreadsheet, access);
  if (action === "setConfig") return setControlOpticoConfig_(operationsSpreadsheet, data.config, identity.email);
  if (action === "listUsers") return listControlOpticoUsers_(operationsSpreadsheet, adminEmail);
  if (action === "listAuditLog") return listControlOpticoAuditLog_(operationsSpreadsheet);
  if (action === "saveUser") return saveControlOpticoUser_(operationsSpreadsheet, data.user, adminEmail);
  if (action === "getAppointments") return getControlOpticoAppointments_(operationsSpreadsheet, clinicalSpreadsheet, access);
  if (action === "saveAppointment") return saveControlOpticoAppointment_(operationsSpreadsheet, clinicalSpreadsheet, data.cita, access);
  if (action === "deleteAppointment") return deleteControlOpticoAppointment_(operationsSpreadsheet, data.citaId, access);
  if (action === "listLabOrders") return listControlOpticoLabOrders_(operationsSpreadsheet, clinicalSpreadsheet, access);
  if (action === "saveLabOrder") return saveControlOpticoLabOrder_(operationsSpreadsheet, clinicalSpreadsheet, data.order, identity.email, access);
  if (action === "updateLabOrderStatus") return updateControlOpticoLabOrderStatus_(operationsSpreadsheet, data.orderId, data.status, identity.email, access);
  if (action === "listPrescriptions") return listControlOpticoPrescriptions_(clinicalSpreadsheet, data.patientId, access);
  if (action === "savePrescription") return saveControlOpticoPrescription_(clinicalSpreadsheet, data.prescription, identity.email, access);
  if (action === "listInventory") return listControlOpticoInventory_(operationsSpreadsheet, access);
  if (action === "saveInventoryItem") return saveControlOpticoInventoryItem_(operationsSpreadsheet, data.item, access);
  if (action === "adjustInventory") return adjustControlOpticoInventory_(operationsSpreadsheet, data.movement, identity.email, access);
  if (action === "listSales") return listControlOpticoSales_(operationsSpreadsheet, data.month, access);
  if (action === "createSale") return createControlOpticoSale_(operationsSpreadsheet, data.sale, identity.email, access);
  if (action === "listExpenses") return listControlOpticoExpenses_(operationsSpreadsheet, data.month, access);
  if (action === "saveExpense") return saveControlOpticoExpense_(operationsSpreadsheet, data.expense, identity.email, access);
  if (action === "closeCashRegister") return closeControlOpticoCashRegister_(operationsSpreadsheet, data.closure, identity.email, access);
  if (action === "listCashClosures") return listControlOpticoCashClosures_(operationsSpreadsheet, data.month, access);
  if (action === "getFinanceSummary") return getControlOpticoFinanceSummary_(operationsSpreadsheet, data.month, access);
  if (action === "listPatients") return listControlOpticoPatients_(clinicalSpreadsheet, access);
  if (action === "listPatientDirectory") return listControlOpticoPatientDirectory_(clinicalSpreadsheet, access);
  if (action === "getPatient") return getControlOpticoPatient_(clinicalSpreadsheet, data.id, access);
  if (action === "savePatient") return saveControlOpticoPatient_(clinicalSpreadsheet, data.patient, access);
  if (action === "deletePatient") return deleteControlOpticoPatient_(clinicalSpreadsheet, data.id, access);
  throw new Error("Acción no válida.");
}

function getControlOpticoConfigForAccess_(operationsSpreadsheet, access) {
  const result = getControlOpticoConfig_(operationsSpreadsheet);
  if (access.role === "admin") return result;
  const employeeKeys = [
    "nombre_optica", "nombre_doctor", "eslogan", "telefono_optica", "direccion_optica",
    "plantilla_whatsapp", "primary", "secondary", "tertiary", "neutral",
    "color_texto", "color_fondo", "font_family", "tax_rate", "logo_data",
  ];
  const config = {};
  employeeKeys.forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(result.config, key)) config[key] = result.config[key];
  });
  return { success: true, config: config };
}

function controlOpticoAuditActions_() {
  return [
    "setConfig", "saveUser", "saveAppointment", "deleteAppointment", "saveLabOrder",
    "updateLabOrderStatus", "savePrescription", "saveInventoryItem", "adjustInventory",
    "createSale", "saveExpense", "closeCashRegister", "savePatient", "deletePatient",
    "listUsers", "getAppointments", "listLabOrders", "listPatients",
    "listPatientDirectory", "getPatient", "listPrescriptions",
  ];
}

function runControlOpticoAuditedAction_(spreadsheet, identity, access, action, data, callback) {
  if (controlOpticoAuditActions_().indexOf(action) < 0) return callback();

  const table = getOrCreateControlOpticoTable_(spreadsheet, "Auditoría", [
    "ID evento", "Fecha", "Óptica", "Usuario", "UID", "Perfil", "Sucursal",
    "Acción", "Entidad", "ID entidad", "Resultado",
  ]);
  const eventId = Utilities.getUuid();
  const timestamp = new Date().toISOString();
  let eventRow = 0;
  withControlOpticoScriptLock_(function () {
    const appendedRow = appendControlOpticoTableRow_(table, {
      "ID evento": eventId,
      Fecha: timestamp,
      Óptica: controlOpticoAuditText_(data.opticaId, 100),
      Usuario: identity.email,
      UID: identity.uid,
      Perfil: access.role,
      Sucursal: controlOpticoAuditText_(access.branch, 180),
      Acción: action,
      Entidad: controlOpticoAuditEntity_(action),
      "ID entidad": controlOpticoAuditEntityId_(action, data),
      Resultado: "En curso",
    });
    const idCol = controlOpticoHeaderIndex_(table.headers, ["ID evento"], true) + 1;
    if (appendedRow >= 2 && String(table.sheet.getRange(appendedRow, idCol).getDisplayValues()[0][0] || "") === eventId) {
      eventRow = appendedRow;
    } else {
      const event = controlOpticoFindRow_(table, ["ID evento"], eventId);
      if (!event) throw new Error("No se pudo confirmar la creación del evento de auditoría.");
      eventRow = event.rowNumber;
    }
  });
  const outcomeCol = controlOpticoHeaderIndex_(table.headers, ["Resultado"], true) + 1;

  let result;
  try {
    result = callback();
  } catch (error) {
    try {
      table.sheet.getRange(eventRow, outcomeCol).setValue("Fallida");
    } catch (auditError) {
      throw new Error("La operación falló y tampoco se pudo actualizar su evento de auditoría. " +
        "Verifica los datos antes de volver a intentarlo.");
    }
    throw error;
  }
  try {
    table.sheet.getRange(eventRow, outcomeCol).setValue("Completada");
  } catch (error) {
    throw new Error("La operación se realizó, pero no se pudo cerrar su evento de auditoría. Verifica antes de repetirla.");
  }
  return result;
}

function controlOpticoAuditEntity_(action) {
  if (/Patient|Prescription/.test(action)) return "Expediente clínico";
  if (/Appointment/.test(action)) return "Cita";
  if (/LabOrder/.test(action)) return "Orden de laboratorio";
  if (/User/.test(action)) return "Usuario";
  if (/Inventory/.test(action)) return "Inventario";
  if (/Sale/.test(action)) return "Venta";
  if (/Expense|Cash/.test(action)) return "Finanzas";
  if (/Config/.test(action)) return "Configuración";
  return "Acceso";
}

function controlOpticoBranchKey_(value) {
  return normalizeControlOpticoHeader_(value).replace(/\s+/g, " ");
}

function controlOpticoBranchAllowed_(recordBranch, access) {
  if (!access || access.role === "admin") return true;
  const branch = controlOpticoBranchKey_(access.branch);
  return Boolean(branch && controlOpticoBranchKey_(recordBranch) === branch);
}

function controlOpticoBranchForWrite_(access, requestedBranch, existingBranch) {
  const requested = String(requestedBranch || "").trim();
  const existing = existingBranch == null ? "" : String(existingBranch).trim();
  if (!access) return requested || existing;
  if (access.role === "admin") return requested || existing;
  const assigned = String(access.branch || "").trim();
  if (!assigned) throw new Error("Tu cuenta debe tener una sucursal asignada.");
  if (requested && controlOpticoBranchKey_(requested) !== controlOpticoBranchKey_(assigned)) {
    throw new Error("No puedes registrar información en otra sucursal.");
  }
  if (existingBranch != null &&
      (!existing || controlOpticoBranchKey_(existing) !== controlOpticoBranchKey_(assigned))) {
    throw new Error("Este registro no está asignado a tu sucursal. Solicita que un administrador lo clasifique.");
  }
  return assigned;
}

function ensureControlOpticoBranchColumn_(table) {
  if (controlOpticoHeaderIndex_(table.headers, ["Sucursal"], false) >= 0) return table;
  const newColumn = table.headers.length + 1;
  table.sheet.getRange(1, newColumn).setValue("Sucursal");
  table.headers.push("Sucursal");
  return table;
}

function controlOpticoAuditEntityId_(action, data) {
  const sources = [
    data.id, data.citaId, data.orderId, data.patientId,
    data.user && data.user.id, data.cita && data.cita["ID Cita"],
    data.order && data.order.id, data.item && data.item.id,
    data.movement && data.movement.productId, data.sale && data.sale.id,
    data.expense && data.expense.id, data.closure && data.closure.id,
    data.prescription && data.prescription.id, data.patient && data.patient.id,
  ];
  const candidate = sources.find(function (value) { return value !== undefined && value !== null && value !== ""; });
  const id = String(candidate || "");
  return /^[A-Za-z0-9._-]{1,100}$/.test(id) ? id : "";
}

function controlOpticoAuditText_(value, maxLength) {
  const text = String(value || "").trim();
  return text.length <= maxLength ? text : text.slice(0, maxLength);
}

function listControlOpticoAuditLog_(operationsSpreadsheet) {
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Auditoría", [
    "ID evento", "Fecha", "Óptica", "Usuario", "UID", "Perfil", "Sucursal",
    "Acción", "Entidad", "ID entidad", "Resultado",
  ]);
  const events = getControlOpticoTableRows_(table)
    .filter(function (row) { return row["ID evento"]; })
    .slice(-200)
    .reverse()
    .map(function (row) {
      return {
        id: String(row["ID evento"]),
        date: String(row.Fecha),
        user: String(row.Usuario),
        role: String(row.Perfil),
        branch: String(row.Sucursal),
        action: String(row.Acción),
        entity: String(row.Entidad),
        entityId: String(row["ID entidad"]),
        outcome: String(row.Resultado),
      };
    });
  return { success: true, events: events };
}

function verifyControlOpticoIdentity_(idToken, allowUnverified) {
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
  if (!user || !user.localId || !user.email || user.disabled === true ||
      (!allowUnverified && user.emailVerified !== true)) {
    throw new Error("La cuenta debe estar activa y tener el correo verificado.");
  }
  return {
    uid: user.localId,
    email: String(user.email).trim().toLowerCase(),
    name: String(user.displayName || "").trim(),
    emailVerified: user.emailVerified === true,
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

function registerControlOpticaOpticaProfile_(identity, data) {
  const opticaName = String(data.opticaName || "").trim();
  const phone = String(data.phone || "").trim();
  const ruc = String(data.ruc || "").trim();
  const razonSocial = String(data.razonSocial || "").trim();
  const province = String(data.province || "").trim();
  const city = String(data.city || "").trim();
  const address = String(data.address || "").trim();
  if (!opticaName || opticaName.length > 180) {
    throw new Error("Escribe el nombre de la óptica (máximo 180 caracteres).");
  }
  if (!/^[+()\-\d\s.]{7,60}$/.test(phone)) {
    throw new Error("Escribe un teléfono válido para la óptica.");
  }
  if (!/^\d{13}$/.test(ruc)) throw new Error("El RUC debe tener 13 dígitos.");
  if (!razonSocial || razonSocial.length > 180) throw new Error("Escribe la razón social de la óptica.");
  if (!province || province.length > 100) throw new Error("Escribe la provincia de la óptica.");
  if (!city || city.length > 100) throw new Error("Escribe la ciudad o cantón de la óptica.");
  if (!address || address.length > 300) throw new Error("Escribe la dirección de la sucursal.");
  const properties = PropertiesService.getScriptProperties();
  const apiUrl = String(properties.getProperty("NUKLEO_API_URL") || "").trim();
  const secret = String(properties.getProperty("CONTROL_OPTICO_LICENSE_SECRET") || "");
  if (!apiUrl || secret.length < 32) {
    throw new Error("El servicio de registro de ópticas no está configurado.");
  }
  const response = UrlFetchApp.fetch(apiUrl, {
    method: "post",
    contentType: "text/plain;charset=utf-8",
    payload: JSON.stringify({
      type: "controlOpticoLicense",
      action: "registerOpticaProfile",
      secret: secret,
      email: identity.email,
      name: identity.name,
      opticaName: opticaName,
      phone: phone,
      ruc: ruc,
      razonSocial: razonSocial,
      province: province,
      city: city,
      address: address,
    }),
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() >= 300) throw new Error("No se pudo guardar el registro de la óptica.");
  const result = JSON.parse(response.getContentText() || "{}");
  if (!result.success) throw new Error(result.message || "NUKLEO360 no pudo guardar los datos de la óptica.");
  return { success: true };
}

function getControlOpticoUserAccess_(operationsSpreadsheet, email, adminEmail) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const normalizedAdminEmail = String(adminEmail || "").trim().toLowerCase();
  if (normalizedEmail && normalizedEmail === normalizedAdminEmail) {
    return {
      authorized: true,
      role: "admin",
      jobRole: "Administrador",
      branch: "",
      permissions: { clinic: true, sales: true, inventory: true, finance: true },
    };
  }

  const table = getControlOpticoSheet_(operationsSpreadsheet, "Usuarios y Roles");
  const emailIndex = controlOpticoHeaderIndex_(table.headers, ["Correo"], true);
  const matches = controlOpticoRows_(table).filter(function (entry) {
    return String(entry.values[emailIndex] || "").trim().toLowerCase() === normalizedEmail;
  });
  if (matches.length !== 1) return { authorized: false };

  const user = controlOpticoUserFromRow_(table.headers, matches[0].values);
  if (normalizeControlOpticoHeader_(user.status) !== "activo") {
    return { authorized: false };
  }
  if (!String(user.branch || "").trim()) {
    return { authorized: false, reason: "branch_required" };
  }
  const sales = controlOpticoEnabled_(user.sales);
  return {
    authorized: true,
    role: "employee",
    jobRole: controlOpticoEmployeeRole_(user.role),
    branch: String(user.branch || "").trim(),
    permissions: {
      clinic: controlOpticoEnabled_(user.clinic),
      sales: sales,
      inventory: user.inventory === "" ? sales : controlOpticoEnabled_(user.inventory),
      finance: controlOpticoEnabled_(user.finance),
    },
  };
}

function requireControlOpticoAction_(access, action) {
  const adminActions = ["setConfig", "listUsers", "listAuditLog", "saveUser"];
  const clinicActions = [
    "getAppointments", "saveAppointment", "deleteAppointment",
    "listPatients", "listPatientDirectory", "getPatient", "savePatient", "deletePatient",
    "listLabOrders", "saveLabOrder", "updateLabOrderStatus",
    "listPrescriptions", "savePrescription",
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
  const salesActions = ["listSales", "createSale"];
  if (salesActions.indexOf(action) >= 0) {
    if (access.role !== "admin" && !access.permissions.sales) {
      throw new Error("El administrador no habilitó el acceso a ventas para este empleado.");
    }
    return;
  }
  const inventoryActions = ["listInventory", "saveInventoryItem", "adjustInventory"];
  if (inventoryActions.indexOf(action) >= 0) {
    if (access.role !== "admin" && !access.permissions.inventory) {
      throw new Error("El administrador no habilitó el acceso a inventario para este empleado.");
    }
    if (["saveInventoryItem", "adjustInventory"].indexOf(action) >= 0 && access.role !== "admin") {
      throw new Error("Solo el administrador puede registrar productos y movimientos de inventario.");
    }
    return;
  }
  const financeActions = ["listExpenses", "saveExpense", "getFinanceSummary", "closeCashRegister", "listCashClosures"];
  if (financeActions.indexOf(action) >= 0) {
    if (access.role !== "admin" && !access.permissions.finance) {
      throw new Error("El administrador no habilitó el acceso a finanzas para este empleado.");
    }
    return;
  }
  throw new Error("Acción no válida.");
}

function controlOpticoEmployeeRole_(value) {
  const role = String(value || "").trim();
  const knownRoles = ["Optometrista", "Vendedor", "Finanzas", "Personalizado"];
  if (knownRoles.indexOf(role) >= 0) return role;
  if (normalizeControlOpticoHeader_(role) === "empleado") return "Personalizado";
  if (!role) return "Personalizado";
  throw new Error("Selecciona un perfil de empleado válido.");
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
    trial_expired: "Tu prueba gratuita terminó. El acceso está suspendido; contacta a IPE3 para elegir una licencia.",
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
    inventory: read(["Puede gestionar inventario"]),
    status: read(["Estado"]),
  };
}

function listControlOpticoBranches_(operationsSpreadsheet) {
  const seen = Object.create(null);
  const branches = [];
  const collect = function (sheetName) {
    const sheet = operationsSpreadsheet.getSheetByName(sheetName);
    if (!sheet || !sheet.getLastColumn() || sheet.getLastRow() < 2) return;
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const branchIndex = controlOpticoHeaderIndex_(headers, ["Sucursal"], false);
    if (branchIndex < 0) return;
    sheet.getRange(2, branchIndex + 1, sheet.getLastRow() - 1, 1).getDisplayValues().forEach(function (row) {
      const value = String(row[0] || "").trim();
      if (!value) return;
      const key = controlOpticoBranchKey_(value);
      if (!seen[key]) {
        seen[key] = true;
        branches.push(value);
      }
    });
  };
  collect("Usuarios y Roles");
  collect("Inventario");
  collect("Citas");
  return branches.sort(function (a, b) { return a.localeCompare(b, "es"); });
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
    .map(function (user) {
      user.role = controlOpticoEmployeeRole_(user.role);
      if (user.inventory === "") user.inventory = user.sales;
      return user;
    })
    .sort(function (left, right) { return left.name.localeCompare(right.name, "es"); });
  return { success: true, users: users };
}

function saveControlOpticoUser_(operationsSpreadsheet, input, adminEmail) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Los datos del empleado no son válidos.");
  }
  const allowed = ["id", "email", "name", "role", "branch", "status", "permissions"];
  if (Object.keys(input).some(function (key) { return allowed.indexOf(key) < 0; })) {
    throw new Error("El registro del empleado contiene campos no permitidos.");
  }
  const permissions = input.permissions;
  const permissionKeys = ["clinic", "sales", "finance", "inventory"];
  if (!permissions || typeof permissions !== "object" || Array.isArray(permissions) ||
      Object.keys(permissions).some(function (key) { return permissionKeys.indexOf(key) < 0; }) ||
      ["clinic", "sales", "finance"].some(function (key) { return typeof permissions[key] !== "boolean"; }) ||
      (Object.prototype.hasOwnProperty.call(permissions, "inventory") &&
        typeof permissions.inventory !== "boolean")) {
    throw new Error("Los permisos del empleado no son válidos.");
  }
  const email = String(input.email || "").trim().toLowerCase();
  const name = String(input.name || "").trim();
  const branch = String(input.branch || "").trim();
  const status = String(input.status || "Activo").trim();
  const role = controlOpticoEmployeeRole_(input.role);
  const admin = String(adminEmail || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("Escribe un correo válido para el empleado.");
  }
  if (email === admin) throw new Error("El correo administrador se controla desde la licencia de NUKLEO360.");
  if (!name || name.length > 180) throw new Error("Escribe el nombre del empleado (máximo 180 caracteres).");
  if (branch.length > 180) throw new Error("La sucursal excede el largo permitido.");
  if (["Activo", "Inactivo"].indexOf(status) < 0) throw new Error("El estado del empleado no es válido.");
  if (status === "Activo" && !branch) throw new Error("Asigna una sucursal antes de activar al empleado.");
  if (input.id && !/^[A-Za-z0-9._-]{1,100}$/.test(String(input.id))) {
    throw new Error("El ID del empleado no es válido.");
  }

  return withControlOpticoScriptLock_(function () {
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
      role: role,
      branch: branch,
      clinic: permissions.clinic === true,
      sales: permissions.sales === true,
      finance: permissions.finance === true,
      inventory: typeof permissions.inventory === "boolean" ? permissions.inventory : permissions.sales === true,
      status: status,
    };
    const inventoryIndex = controlOpticoHeaderIndex_(table.headers, ["Puede gestionar inventario"], false);
    if (inventoryIndex < 0) {
      const newColumn = table.headers.length + 1;
      table.sheet.getRange(1, newColumn).setValue("Puede gestionar inventario");
      controlOpticoRows_(table).forEach(function (entry) {
        const current = controlOpticoUserFromRow_(table.headers, entry.values);
        const initialPermission = controlOpticoEnabled_(current.sales) ? "Sí" : "No";
        table.sheet.getRange(entry.rowNumber, newColumn).setValue(initialPermission);
      });
      table.headers.push("Puede gestionar inventario");
    }
    controlOpticoWriteFields_(table, existing, [
      { names: ["ID usuario"], value: user.id, required: true },
      { names: ["Correo"], value: user.email, required: true },
      { names: ["Nombre"], value: user.name, required: true },
      { names: ["Rol"], value: user.role, required: true },
      { names: ["Sucursal"], value: user.branch, required: false },
      { names: ["Puede ver clínica"], value: user.clinic ? "Sí" : "No", required: true },
      { names: ["Puede vender"], value: user.sales ? "Sí" : "No", required: true },
      { names: ["Puede gestionar finanzas"], value: user.finance ? "Sí" : "No", required: true },
      { names: ["Puede gestionar inventario"], value: user.inventory ? "Sí" : "No", required: true },
      { names: ["Estado"], value: user.status, required: true },
    ]);
    return { success: true, user: user };
  });
}

function getOrCreateControlOpticoTable_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);
  if (!sheet.getLastColumn()) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  const columnCount = sheet.getLastColumn();
  const existingHeaders = sheet.getRange(1, 1, 1, columnCount).getDisplayValues()[0];
  if (!existingHeaders.some(function (value) { return String(value || "").trim(); })) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return { sheet: sheet, headers: headers.slice() };
  }
  headers.forEach(function (header) {
    if (controlOpticoHeaderIndex_(existingHeaders, [header], false) >= 0) return;
    const newColumn = existingHeaders.length + 1;
    sheet.getRange(1, newColumn).setValue(header);
    existingHeaders.push(header);
  });
  return { sheet: sheet, headers: existingHeaders };
}

function getControlOpticoTableRows_(table) {
  const lastRow = table.sheet.getLastRow();
  if (lastRow < 2) return [];
  return table.sheet.getRange(2, 1, lastRow - 1, table.headers.length).getValues()
    .map(function (values, index) {
      const record = { rowNumber: index + 2 };
      table.headers.forEach(function (header, column) {
        const value = values[column];
        record[header] = value instanceof Date
          ? controlOpticoFormatDate_(value, "yyyy-MM-dd'T'HH:mm:ss")
          : (value == null ? "" : value);
      });
      return record;
    });
}

function findControlOpticoTableRecord_(table, header, value) {
    const index = controlOpticoHeaderIndex_(table.headers, [header], true);
    const target = String(value || "");
    return getControlOpticoTableRows_(table).find(function (record) {
      return String(record[header] || "") === target;
    }) || null;
}

function controlOpticoNumber_(value, label, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new Error(label + " debe ser un número entre " + min + " y " + max + ".");
  }
  return number;
}

function controlOpticoMonth_(value) {
  const month = String(value || controlOpticoFormatDate_(new Date(), "yyyy-MM"));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("El período debe tener formato AAAA-MM.");
  return month;
}

function getControlOpticoTaxRate_(operationsSpreadsheet) {
  const result = getControlOpticoConfig_(operationsSpreadsheet);
  const rate = result.config.tax_rate === undefined || result.config.tax_rate === ""
    ? 15
    : controlOpticoNumber_(result.config.tax_rate, "El impuesto", 0, 100);
  return rate;
}

function listControlOpticoInventory_(operationsSpreadsheet, access) {
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Inventario", [
    "ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado", "Sucursal",
  ]);
  return {
    success: true,
    items: getControlOpticoTableRows_(table).filter(function (item) { return item["ID producto"]; })
      .filter(function (item) { return controlOpticoBranchAllowed_(item.Sucursal, access); })
      .map(function (item) {
        return {
          id: item["ID producto"],
          name: item.Nombre,
          category: item["Categoría"],
          sku: item.SKU,
          cost: Number(item.Costo) || 0,
          price: Number(item.Precio) || 0,
          stock: Number(item.Existencia) || 0,
          stockMin: Number(item["Stock mínimo"]) || 0,
          updatedAt: item.Actualizado,
          branch: String(item.Sucursal || ""),
        };
      }),
  };
}

function saveControlOpticoInventoryItem_(operationsSpreadsheet, input, access) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("El producto no es válido.");
  const id = String(input.id || "").trim();
  const name = String(input.name || "").trim();
  const category = String(input.category || "").trim();
  const sku = String(input.sku || "").trim();
  if (id && !/^[A-Za-z0-9._-]{1,100}$/.test(id)) throw new Error("El ID del producto no es válido.");
  if (!name || name.length > 180) throw new Error("Escribe el nombre del producto (máximo 180 caracteres).");
  if (category.length > 100 || sku.length > 80) throw new Error("La categoría o SKU excede el largo permitido.");
  const cost = controlOpticoNumber_(input.cost, "El costo", 0, 10000000);
  const price = controlOpticoNumber_(input.price, "El precio", 0, 10000000);
  const stockMin = controlOpticoNumber_(input.stockMin, "El stock mínimo", 0, 1000000);
  if (!Number.isInteger(stockMin)) throw new Error("El stock mínimo debe ser un número entero.");
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Inventario", [
      "ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado", "Sucursal",
    ]);
    const existing = id ? findControlOpticoTableRecord_(table, "ID producto", id) : null;
    if (id && !existing) throw new Error("No se encontró el producto que quieres actualizar.");
    const branch = controlOpticoBranchForWrite_(access, input.branch, existing ? existing.Sucursal : null);
    if (access && !branch) throw new Error("Selecciona la sucursal del producto.");
    const productId = existing ? id : Utilities.getUuid();
    const currentStock = existing ? Number(existing.Existencia) || 0 : 0;
    const updatedAt = new Date().toISOString();
    controlOpticoWriteFields_(table, existing, [
      { names: ["ID producto"], value: productId, required: true },
      { names: ["Nombre"], value: name, required: true },
      { names: ["Categoría"], value: category, required: true },
      { names: ["SKU"], value: sku, required: true },
      { names: ["Costo"], value: (Math.round(cost * 100) / 100).toFixed(2), required: true },
      { names: ["Precio"], value: (Math.round(price * 100) / 100).toFixed(2), required: true },
      { names: ["Existencia"], value: currentStock, required: true },
      { names: ["Stock mínimo"], value: stockMin, required: true },
      { names: ["Actualizado"], value: updatedAt, required: true },
      { names: ["Sucursal"], value: branch, required: true },
    ]);
    return { success: true, item: { id: productId, name: name, category: category, sku: sku, cost: cost, price: price, stock: currentStock, stockMin: stockMin, updatedAt: updatedAt, branch: branch } };
  });
}

function withControlOpticoScriptLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function appendControlOpticoTableRow_(table, values) {
  const row = table.headers.map(function (header) {
    return controlOpticoSafeCellValue_(values[header] === undefined ? "" : values[header]);
  });
  table.sheet.appendRow(row);
  return table.sheet.getLastRow();
}

function recordControlOpticoInventoryMovement_(spreadsheet, product, type, quantity, note, actorEmail, timestamp) {
  const table = getOrCreateControlOpticoTable_(spreadsheet, "Movimientos inventario", [
    "ID movimiento", "Fecha", "ID producto", "Producto", "Tipo", "Cantidad", "Nota", "Usuario", "Sucursal",
  ]);
  return appendControlOpticoTableRow_(table, {
    "ID movimiento": Utilities.getUuid(),
    Fecha: timestamp,
    "ID producto": product.id,
    Producto: product.name,
    Tipo: type,
    Cantidad: quantity,
    Nota: note,
    Usuario: actorEmail,
    Sucursal: product.branch || "",
  });
}

function adjustControlOpticoInventory_(operationsSpreadsheet, input, actorEmail, access) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("El movimiento no es válido.");
  const productId = String(input.productId || "").trim();
  const type = String(input.type || "");
  const quantity = controlOpticoNumber_(input.quantity, "La cantidad", 1, 1000000);
  if (!Number.isInteger(quantity)) throw new Error("La cantidad del movimiento debe ser un número entero.");
  const note = String(input.note || "").trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(productId)) throw new Error("Selecciona un producto válido.");
  if (["entrada", "salida"].indexOf(type) < 0) throw new Error("El movimiento debe ser entrada o salida.");
  if (note.length > 300) throw new Error("La nota excede el largo permitido.");

  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Inventario", [
      "ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado", "Sucursal",
    ]);
    const existing = findControlOpticoTableRecord_(table, "ID producto", productId);
    if (!existing) throw new Error("No se encontró el producto.");
    const stockIndex = controlOpticoHeaderIndex_(table.headers, ["Existencia"], true);
    const updatedIndex = controlOpticoHeaderIndex_(table.headers, ["Actualizado"], true);
    const currentStock = Number(existing.Existencia) || 0;
    const currentUpdatedAt = existing.Actualizado;
    if (type === "salida" && quantity > currentStock) throw new Error("La salida excede las existencias disponibles.");
    const nextStock = currentStock + (type === "entrada" ? quantity : -quantity);
    const product = { id: productId, name: existing.Nombre, branch: String(existing.Sucursal || "") };
    const timestamp = new Date().toISOString();
    try {
      table.sheet.getRange(existing.rowNumber, stockIndex + 1).setValue(nextStock);
      table.sheet.getRange(existing.rowNumber, updatedIndex + 1).setValue(timestamp);
      recordControlOpticoInventoryMovement_(operationsSpreadsheet, product, type, quantity, note, actorEmail, timestamp);
    } catch (error) {
      table.sheet.getRange(existing.rowNumber, stockIndex + 1).setValue(currentStock);
      table.sheet.getRange(existing.rowNumber, updatedIndex + 1).setValue(currentUpdatedAt);
      throw error;
    }
    return { success: true, productId: productId, stock: nextStock };
  });
}

function normalizeControlOpticoSale_(input, inventory, taxRate, actorEmail, branch) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("La venta no es válida.");
  const customer = String(input.customer || "").trim();
  const customerIdentification = String(input.customerIdentification || "").trim();
  const customerAddress = String(input.customerAddress || "").trim();
  const paymentMethod = String(input.paymentMethod || "").trim();
  if (customer.length > 180) throw new Error("El nombre del cliente excede el largo permitido.");
  if (customerIdentification.length > 40) throw new Error("La identificación del cliente excede el largo permitido.");
  if (customerAddress.length > 300) throw new Error("La dirección del cliente excede el largo permitido.");
  if (["Efectivo", "Tarjeta", "Transferencia", "Otro"].indexOf(paymentMethod) < 0) {
    throw new Error("Selecciona un método de pago válido.");
  }
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 50) {
    throw new Error("Agrega entre 1 y 50 productos a la venta.");
  }
  const productsById = Object.create(null);
  inventory.forEach(function (item) { productsById[item.id] = item; });
  const quantities = Object.create(null);
  const items = input.items.map(function (entry) {
    const id = String(entry && entry.productId || "");
    const quantity = controlOpticoNumber_(entry && entry.quantity, "La cantidad", 1, 10000);
    if (!Number.isInteger(quantity)) throw new Error("La cantidad de productos debe ser un número entero.");
    const product = productsById[id];
    if (!product) throw new Error("Uno de los productos seleccionados ya no está disponible.");
    quantities[id] = (quantities[id] || 0) + quantity;
    if (quantities[id] > product.stock) throw new Error("Existencias insuficientes para " + product.name + ".");
    return { productId: id, name: product.name, quantity: quantity, unitPrice: product.price };
  });
  const subtotal = Math.round(items.reduce(function (sum, item) {
    return sum + item.quantity * item.unitPrice;
  }, 0) * 100) / 100;
  const taxPercent = Math.round(taxRate * 10000) / 100;
  const tax = Math.round(subtotal * taxPercent) / 100;
  const groupedItems = Object.create(null);
  items.forEach(function (item) {
    if (!groupedItems[item.productId]) groupedItems[item.productId] = item;
    else groupedItems[item.productId].quantity += item.quantity;
  });
  const saleItems = Object.keys(groupedItems).map(function (id) { return groupedItems[id]; });
  return {
    id: Utilities.getUuid(),
    date: new Date().toISOString(),
    seller: actorEmail,
    branch: branch || "",
    customer: customer,
    customerIdentification: customerIdentification,
    customerAddress: customerAddress,
    paymentMethod: paymentMethod,
    items: saleItems,
    subtotal: subtotal,
    taxRate: taxRate,
    tax: tax,
    total: Math.round((subtotal + tax) * 100) / 100,
  };
}

function createControlOpticoSale_(operationsSpreadsheet, input, actorEmail, access) {
  return withControlOpticoScriptLock_(function () {
    const inventoryTable = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Inventario", [
      "ID producto", "Nombre", "Categoría", "SKU", "Costo", "Precio", "Existencia", "Stock mínimo", "Actualizado", "Sucursal",
    ]);
    const branch = controlOpticoBranchForWrite_(access, input && input.branch, null);
    if (access && !branch) throw new Error("Selecciona la sucursal de la venta.");
    const inventory = listControlOpticoInventory_(operationsSpreadsheet, access).items
      .filter(function (item) { return !branch || controlOpticoBranchKey_(item.branch) === controlOpticoBranchKey_(branch); });
    const taxRate = getControlOpticoTaxRate_(operationsSpreadsheet) / 100;
    const sale = normalizeControlOpticoSale_(input, inventory, taxRate, actorEmail, branch);
    const salesTable = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Ventas", [
      "ID venta", "Fecha", "Vendedor", "Cliente", "Identificación cliente", "Dirección cliente",
      "Subtotal", "Impuesto %", "Impuesto", "Total", "Método de pago", "Productos", "Sucursal",
    ]);
    const productsToUpdate = sale.items.map(function (item) {
      const existing = findControlOpticoTableRecord_(inventoryTable, "ID producto", item.productId);
      const stockIndex = controlOpticoHeaderIndex_(inventoryTable.headers, ["Existencia"], true);
      const updatedIndex = controlOpticoHeaderIndex_(inventoryTable.headers, ["Actualizado"], true);
      return {
        item: item,
        row: existing,
        index: stockIndex,
        oldStock: Number(existing.Existencia) || 0,
        updatedIndex: updatedIndex,
        oldUpdatedAt: existing.Actualizado || "",
      };
    });
    const timestamp = sale.date;
    const movementTable = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Movimientos inventario", [
      "ID movimiento", "Fecha", "ID producto", "Producto", "Tipo", "Cantidad", "Nota", "Usuario", "Sucursal",
    ]);
    const appendedRows = [];
    try {
      productsToUpdate.forEach(function (entry) {
        inventoryTable.sheet.getRange(entry.row.rowNumber, entry.index + 1).setValue(entry.oldStock - entry.item.quantity);
        inventoryTable.sheet.getRange(entry.row.rowNumber, entry.updatedIndex + 1).setValue(timestamp);
      });
      sale.items.forEach(function (item) {
        const movementRow = appendControlOpticoTableRow_(movementTable, {
          "ID movimiento": Utilities.getUuid(), Fecha: timestamp, "ID producto": item.productId,
          Producto: item.name, Tipo: "venta", Cantidad: -item.quantity, Nota: "Venta " + sale.id, Usuario: actorEmail,
          Sucursal: branch,
        });
        appendedRows.push({ table: movementTable, row: movementRow });
      });
      const saleRow = appendControlOpticoTableRow_(salesTable, {
        "ID venta": sale.id, Fecha: sale.date, Vendedor: sale.seller, Cliente: sale.customer,
        "Identificación cliente": sale.customerIdentification, "Dirección cliente": sale.customerAddress,
        Subtotal: sale.subtotal.toFixed(2), "Impuesto %": (sale.taxRate * 100).toFixed(2),
        Impuesto: sale.tax.toFixed(2), Total: sale.total.toFixed(2), "Método de pago": sale.paymentMethod,
        Productos: JSON.stringify(sale.items),
        Sucursal: branch,
      });
      appendedRows.push({ table: salesTable, row: saleRow });
    } catch (error) {
      productsToUpdate.forEach(function (entry) {
        inventoryTable.sheet.getRange(entry.row.rowNumber, entry.index + 1).setValue(entry.oldStock);
        inventoryTable.sheet.getRange(entry.row.rowNumber, entry.updatedIndex + 1).setValue(entry.oldUpdatedAt);
      });
      appendedRows.reverse().forEach(function (entry) { entry.table.sheet.deleteRow(entry.row); });
      throw error;
    }
    return { success: true, sale: sale };
  });
}

function listControlOpticoSales_(operationsSpreadsheet, month, access) {
  const period = controlOpticoMonth_(month);
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Ventas", [
    "ID venta", "Fecha", "Vendedor", "Cliente", "Identificación cliente", "Dirección cliente",
    "Subtotal", "Impuesto %", "Impuesto", "Total", "Método de pago", "Productos", "Sucursal",
  ]);
  const sales = getControlOpticoTableRows_(table).filter(function (row) {
    return row["ID venta"] && controlOpticoRecordMonth_(row.Fecha) === period &&
      controlOpticoBranchAllowed_(row.Sucursal, access);
  }).map(function (row) {
    let items = [];
    try { items = JSON.parse(row.Productos || "[]"); } catch (error) {
      throw new Error("Hay una venta con productos inválidos en la hoja.");
    }
    return {
      id: row["ID venta"], date: row.Fecha, seller: row.Vendedor, customer: row.Cliente,
      subtotal: Number(row.Subtotal) || 0, taxRate: Number(row["Impuesto %"]) || 0,
      tax: Number(row.Impuesto) || 0, total: Number(row.Total) || 0,
      paymentMethod: row["Método de pago"], items: items, branch: String(row.Sucursal || ""),
    };
  });
  sales.reverse();
  return { success: true, sales: sales };
}

function saveControlOpticoExpense_(operationsSpreadsheet, input, actorEmail, access) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("El gasto no es válido.");
  const category = String(input.category || "").trim();
  const description = String(input.description || "").trim();
  const payee = String(input.payee || "").trim();
  const paymentMethod = String(input.paymentMethod || "").trim();
  const amount = controlOpticoNumber_(input.amount, "El valor del gasto", 0.01, 10000000);
  const date = String(input.date || controlOpticoFormatDate_(new Date(), "yyyy-MM-dd"));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(date + "T00:00:00Z").toISOString().slice(0, 10) !== date) {
    throw new Error("La fecha del gasto no es válida.");
  }
  if (!category || category.length > 100 || description.length > 500 || payee.length > 180) {
    throw new Error("Completa una categoría válida y revisa los largos de los campos.");
  }
  if (["Efectivo", "Tarjeta", "Transferencia", "Otro"].indexOf(paymentMethod) < 0) {
    throw new Error("Selecciona un método de pago válido.");
  }
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Gastos", [
      "ID gasto", "Fecha", "Categoría", "Descripción", "Beneficiario", "Valor", "Método de pago", "Registrado por", "Sucursal",
    ]);
    const branch = controlOpticoBranchForWrite_(access, input.branch, null);
    if (access && !branch) throw new Error("Selecciona la sucursal del gasto.");
    const expense = {
      id: Utilities.getUuid(), date: date, category: category, description: description,
      payee: payee, amount: Math.round(amount * 100) / 100, paymentMethod: paymentMethod, createdBy: actorEmail,
      branch: branch,
    };
    appendControlOpticoTableRow_(table, {
      "ID gasto": expense.id, Fecha: expense.date, Categoría: expense.category,
      Descripción: expense.description, Beneficiario: expense.payee, Valor: expense.amount.toFixed(2),
      "Método de pago": expense.paymentMethod, "Registrado por": expense.createdBy,
      Sucursal: branch,
    });
    return { success: true, expense: expense };
  });
}

function listControlOpticoExpenses_(operationsSpreadsheet, month, access) {
  const period = controlOpticoMonth_(month);
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Gastos", [
    "ID gasto", "Fecha", "Categoría", "Descripción", "Beneficiario", "Valor", "Método de pago", "Registrado por", "Sucursal",
  ]);
  const expenses = getControlOpticoTableRows_(table).filter(function (row) {
    return row["ID gasto"] && controlOpticoRecordMonth_(row.Fecha) === period &&
      controlOpticoBranchAllowed_(row.Sucursal, access);
  }).map(function (row) {
    return {
      id: row["ID gasto"], date: row.Fecha, category: row.Categoría, description: row.Descripción,
      payee: row.Beneficiario, amount: Number(row.Valor) || 0, paymentMethod: row["Método de pago"],
      createdBy: row["Registrado por"], branch: String(row.Sucursal || ""),
    };
  });
  expenses.reverse();
  return { success: true, expenses: expenses };
}

function closeControlOpticoCashRegister_(operationsSpreadsheet, input, actorEmail, access) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Los datos del cierre no son válidos.");
  const date = controlOpticoFormatDate_(new Date(), "yyyy-MM-dd");
  if (input.date && String(input.date) !== date) throw new Error("Solo se puede cerrar la caja del día actual.");
  const counted = {
    Efectivo: controlOpticoNumber_(input.cash, "El efectivo contado", 0, 10000000),
    Tarjeta: controlOpticoNumber_(input.card, "El valor de tarjeta contado", 0, 10000000),
    Transferencia: controlOpticoNumber_(input.transfer, "El valor de transferencias contado", 0, 10000000),
    Otro: controlOpticoNumber_(input.other, "El valor de otros pagos contado", 0, 10000000),
  };
  const branch = controlOpticoBranchForWrite_(access, input.branch, null);
  if (access && !branch) throw new Error("Selecciona la sucursal del cierre.");
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Cierres de caja", [
      "ID cierre", "Fecha", "Efectivo esperado", "Efectivo contado",
      "Tarjeta esperada", "Tarjeta contado", "Transferencia esperada",
      "Transferencia contado", "Otros esperados", "Otros contados",
      "Total esperado", "Total contado", "Diferencia", "Cerrado por", "Creado", "Sucursal",
    ]);
    const alreadyClosed = getControlOpticoTableRows_(table).some(function (row) {
      return String(row.Fecha) === date &&
        controlOpticoBranchKey_(row.Sucursal) === controlOpticoBranchKey_(branch);
    });
    if (alreadyClosed) throw new Error("La caja de hoy ya fue cerrada para esta sucursal.");
    const summaryAccess = access && access.role !== "admin"
      ? access
      : (branch ? { role: "employee", branch: branch } : access);
    const summary = getControlOpticoFinanceSummary_(operationsSpreadsheet, date.slice(0, 7), summaryAccess);
    const expected = summary.todayPayments;
    const expectedTotal = Object.keys(expected).reduce(function (sum, method) { return sum + expected[method]; }, 0);
    const countedTotal = Object.keys(counted).reduce(function (sum, method) { return sum + counted[method]; }, 0);
    const closure = {
      id: Utilities.getUuid(),
      date: date,
      expected: expected,
      counted: counted,
      totalExpected: Math.round(expectedTotal * 100) / 100,
      totalCounted: Math.round(countedTotal * 100) / 100,
      difference: Math.round((countedTotal - expectedTotal) * 100) / 100,
      closedBy: actorEmail,
      createdAt: new Date().toISOString(),
      branch: branch,
    };
    appendControlOpticoTableRow_(table, {
      "ID cierre": closure.id,
      Fecha: closure.date,
      "Efectivo esperado": expected.Efectivo,
      "Efectivo contado": counted.Efectivo,
      "Tarjeta esperada": expected.Tarjeta,
      "Tarjeta contado": counted.Tarjeta,
      "Transferencia esperada": expected.Transferencia,
      "Transferencia contado": counted.Transferencia,
      "Otros esperados": expected.Otro,
      "Otros contados": counted.Otro,
      "Total esperado": closure.totalExpected,
      "Total contado": closure.totalCounted,
      Diferencia: closure.difference,
      "Cerrado por": closure.closedBy,
      Creado: closure.createdAt,
      Sucursal: branch,
    });
    return { success: true, closure: closure };
  });
}

function listControlOpticoCashClosures_(operationsSpreadsheet, month, access) {
  const period = controlOpticoMonth_(month);
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Cierres de caja", [
    "ID cierre", "Fecha", "Efectivo esperado", "Efectivo contado",
    "Tarjeta esperada", "Tarjeta contado", "Transferencia esperada",
    "Transferencia contado", "Otros esperados", "Otros contados",
    "Total esperado", "Total contado", "Diferencia", "Cerrado por", "Creado", "Sucursal",
  ]);
  const closures = getControlOpticoTableRows_(table)
    .filter(function (row) {
      return row["ID cierre"] && controlOpticoRecordMonth_(row.Fecha) === period &&
        controlOpticoBranchAllowed_(row.Sucursal, access);
    })
    .map(function (row) {
      return {
        id: String(row["ID cierre"]),
        date: String(row.Fecha),
        expected: {
          Efectivo: Number(row["Efectivo esperado"]) || 0,
          Tarjeta: Number(row["Tarjeta esperada"]) || 0,
          Transferencia: Number(row["Transferencia esperada"]) || 0,
          Otro: Number(row["Otros esperados"]) || 0,
        },
        counted: {
          Efectivo: Number(row["Efectivo contado"]) || 0,
          Tarjeta: Number(row["Tarjeta contado"]) || 0,
          Transferencia: Number(row["Transferencia contado"]) || 0,
          Otro: Number(row["Otros contados"]) || 0,
        },
        totalExpected: Number(row["Total esperado"]) || 0,
        totalCounted: Number(row["Total contado"]) || 0,
        difference: Number(row.Diferencia) || 0,
        closedBy: String(row["Cerrado por"]),
        createdAt: String(row.Creado),
        branch: String(row.Sucursal || ""),
      };
    });
  closures.reverse();
  return { success: true, closures: closures };
}

function getControlOpticoFinanceSummary_(operationsSpreadsheet, month, access) {
  const period = controlOpticoMonth_(month);
  const sales = listControlOpticoSales_(operationsSpreadsheet, period, access).sales;
  const expenses = listControlOpticoExpenses_(operationsSpreadsheet, period, access).expenses;
  const totals = sales.reduce(function (result, sale) {
    result.sales += sale.subtotal;
    result.tax += sale.tax;
    result.income += sale.total;
    return result;
  }, { sales: 0, tax: 0, income: 0 });
  totals.expenses = expenses.reduce(function (sum, expense) { return sum + expense.amount; }, 0);
  totals.balance = Math.round((totals.income - totals.expenses) * 100) / 100;
  totals.sales = Math.round(totals.sales * 100) / 100;
  totals.tax = Math.round(totals.tax * 100) / 100;
  totals.income = Math.round(totals.income * 100) / 100;
  totals.expenses = Math.round(totals.expenses * 100) / 100;
  const paymentBreakdown = { Efectivo: 0, Tarjeta: 0, Transferencia: 0, Otro: 0 };
  const today = controlOpticoFormatDate_(new Date(), "yyyy-MM-dd");
  const todayPayments = { Efectivo: 0, Tarjeta: 0, Transferencia: 0, Otro: 0 };
  sales.forEach(function (sale) {
    const method = Object.prototype.hasOwnProperty.call(paymentBreakdown, sale.paymentMethod)
      ? sale.paymentMethod
      : "Otro";
    paymentBreakdown[method] += sale.total;
    if (controlOpticoRecordDateKey_(sale.date) === today) todayPayments[method] += sale.total;
  });
  let todayCashExpenses = 0;
  expenses.forEach(function (expense) {
    if (expense.paymentMethod === "Efectivo" && controlOpticoRecordDateKey_(expense.date) === today) {
      todayCashExpenses += expense.amount;
    }
  });
  Object.keys(paymentBreakdown).forEach(function (method) {
    paymentBreakdown[method] = Math.round(paymentBreakdown[method] * 100) / 100;
    todayPayments[method] = Math.round(todayPayments[method] * 100) / 100;
  });
  return {
    success: true,
    month: period,
    currency: "USD",
    today: today,
    totals: totals,
    salesCount: sales.length,
    expenseCount: expenses.length,
    paymentBreakdown: paymentBreakdown,
    todayPayments: todayPayments,
    todayCashExpenses: Math.round(todayCashExpenses * 100) / 100,
    recentInvoices: sales.slice(0, 20).map(function (sale) {
      return {
        id: sale.id,
        date: sale.date,
        customer: sale.customer,
        total: sale.total,
        paymentMethod: sale.paymentMethod,
        fiscalStatus: "Pendiente de firma electrónica SRI",
      };
    }),
  };
}

function controlOpticoSafeCellValue_(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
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
    eslogan: 180,
    telefono_optica: 40,
    correo_optica: 254,
    direccion_optica: 300,
    ruc: 13,
    razon_social: 180,
    direccion_matriz: 300,
    establecimiento_sri: 3,
    punto_emision_sri: 3,
    secuencia_sri: 9,
    admin_especialidad: 120,
    admin_identificacion_profesional: 100,
    correo_notificaciones: 254,
    plantilla_whatsapp: 1200,
    primary: 20,
    secondary: 20,
    tertiary: 20,
    neutral: 20,
    color_texto: 20,
    color_fondo: 20,
    font_family: 80,
    tax_rate: 6,
    logo_data: 43000,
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
    if (key === "logo_data" && value &&
        !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      throw new Error("El logotipo debe ser una imagen PNG, JPEG o WebP válida.");
    }
    if (key === "tax_rate") controlOpticoNumber_(value, "El impuesto", 0, 100);
    if (key === "ruc" && value && !/^\d{13}$/.test(value)) {
      throw new Error("El RUC debe tener 13 dígitos.");
    }
    if (["establecimiento_sri", "punto_emision_sri"].indexOf(key) >= 0 && value && !/^\d{3}$/.test(value)) {
      throw new Error("El establecimiento y el punto de emisión deben tener 3 dígitos.");
    }
    if (key === "secuencia_sri" && value && !/^\d{1,9}$/.test(value)) {
      throw new Error("La secuencia SRI debe tener hasta 9 dígitos.");
    }
    if (["correo_optica", "correo_notificaciones"].indexOf(key) >= 0 && value &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new Error("El correo electrónico no es válido.");
    }
    if (key === "telefono_optica" && value && !/^[+()\-\d\s.]{7,40}$/.test(value)) {
      throw new Error("El teléfono de la óptica no es válido.");
    }
    config[key] = value;
  });

  return withControlOpticoScriptLock_(function () {
    const table = getControlOpticoSheet_(operationsSpreadsheet, "Configuración");
    const keyIndex = controlOpticoHeaderIndex_(table.headers, ["Clave"], true);
    const existingByKey = Object.create(null);
    controlOpticoRows_(table).forEach(function (entry) {
      const existingKey = String(entry.values[keyIndex] || "");
      if (existingKey && !existingByKey[existingKey]) existingByKey[existingKey] = entry;
    });
    const timestamp = new Date().toISOString();
    Object.keys(config).forEach(function (key) {
      controlOpticoWriteFields_(table, existingByKey[key] || null, [
        { names: ["Clave"], value: key, required: true },
        { names: ["Valor no secreto"], value: config[key], required: true },
        { names: ["Actualizado por"], value: actorEmail, required: false },
        { names: ["Actualizado el"], value: timestamp, required: false },
      ]);
    });
    return { success: true, config: config };
  });
}

function controlOpticoAppointmentFromRow_(headers, values) {
  const read = function (names) {
    const index = controlOpticoHeaderIndex_(headers, names, false);
    return index < 0 ? "" : String(values[index] || "");
  };
  return {
    "ID Cita": read(["ID cita"]),
    "Nombre Paciente": read(["Paciente"]),
    "ID Paciente": read(["ID paciente"]),
    "Especialista": read(["Optometrista"]),
    "Fecha Cita (AAAA-MM-DD)": read(["Fecha"]),
    "Hora Cita": read(["Hora"]),
    "Tipo de Control": read(["Tipo de control"]),
    "Estado Cita": read(["Estado"]),
    "Motivo": read(["Motivo"]),
    Sucursal: read(["Sucursal"]),
  };
}

function getControlOpticoAppointments_(operationsSpreadsheet, clinicalSpreadsheet, access) {
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Citas", [
    "ID cita", "Paciente", "Optometrista", "Fecha", "Hora", "Tipo de control", "Estado",
    "ID paciente", "Motivo", "Sucursal",
  ]);
  controlOpticoHeaderIndex_(table.headers, ["ID cita"], true);
  const appointments = controlOpticoRows_(table)
    .map(function (entry) { return controlOpticoAppointmentFromRow_(table.headers, entry.values); })
    .filter(function (appointment) {
      return appointment["ID Cita"] && controlOpticoBranchAllowed_(appointment.Sucursal, access);
    });
  if (clinicalSpreadsheet) {
    const patients = listControlOpticoPatientDirectory_(clinicalSpreadsheet, access).patients;
    const patientsById = Object.create(null);
    patients.forEach(function (patient) { patientsById[patient.id] = patient; });
    const visibleAppointments = appointments.filter(function (appointment) {
      if (!appointment["ID Paciente"] || !access || access.role === "admin") return true;
      const patient = patientsById[appointment["ID Paciente"]];
      if (!patient) return true;
      return controlOpticoBranchKey_(patient.branch) === controlOpticoBranchKey_(appointment.Sucursal);
    });
    visibleAppointments.forEach(function (appointment) {
      const patient = patientsById[appointment["ID Paciente"]];
      if (patient) appointment["Nombre Paciente"] = patient.name;
    });
    appointments.length = 0;
    Array.prototype.push.apply(appointments, visibleAppointments);
  }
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
    "ID Paciente": 100,
    "Motivo": 1000,
    Sucursal: 180,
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
  if (appointment["ID Cita"] && !/^[A-Za-z0-9._-]{1,100}$/.test(appointment["ID Cita"])) {
    throw new Error("El ID de la cita no es válido.");
  }
  if (appointment["ID Paciente"] && !/^[A-Za-z0-9_-]{1,100}$/.test(appointment["ID Paciente"])) {
    throw new Error("El ID del paciente no es válido.");
  }
  const allowedTypes = ["General", "Refracción", "Control", "Emergencia"];
  if (!appointment["Tipo de Control"]) appointment["Tipo de Control"] = "General";
  if (allowedTypes.indexOf(appointment["Tipo de Control"]) < 0) {
    throw new Error("El tipo de control de la cita no es válido.");
  }
  const allowedStatuses = ["Pendiente", "Confirmada", "Asistió", "Cancelada"];
  if (!appointment["Estado Cita"]) appointment["Estado Cita"] = "Pendiente";
  if (allowedStatuses.indexOf(appointment["Estado Cita"]) < 0) {
    throw new Error("El estado de la cita no es válido.");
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

function saveControlOpticoAppointment_(operationsSpreadsheet, clinicalSpreadsheet, input, access) {
  const appointment = normalizeControlOpticoAppointment_(input);
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Citas", [
      "ID cita", "Paciente", "Optometrista", "Fecha", "Hora", "Tipo de control", "Estado",
      "ID paciente", "Motivo", "Sucursal",
    ]);
    const existing = controlOpticoFindRow_(table, ["ID cita"], appointment["ID Cita"]);
    const existingBranch = existing
      ? existing.values[controlOpticoHeaderIndex_(table.headers, ["Sucursal"], true)]
      : null;
    let patient = null;
    if (appointment["ID Paciente"]) {
      patient = getControlOpticoPatient_(clinicalSpreadsheet, appointment["ID Paciente"], access).patient;
      if (!patient) throw new Error("No se encontró el paciente de esta cita.");
      appointment["Nombre Paciente"] = patient.name;
    }
    const branch = controlOpticoBranchForWrite_(
      access, appointment.Sucursal || (patient && patient.branch), existingBranch
    );
    if (access && !branch) throw new Error("Selecciona la sucursal de la cita.");
    if (patient && controlOpticoBranchKey_(patient.branch) !== controlOpticoBranchKey_(branch)) {
      throw new Error("La cita y el paciente deben pertenecer a la misma sucursal.");
    }
    appointment.Sucursal = branch;
    controlOpticoWriteFields_(table, existing, [
      { names: ["ID cita"], value: appointment["ID Cita"], required: true },
      { names: ["Paciente"], value: appointment["Nombre Paciente"], required: true },
      { names: ["Optometrista"], value: appointment["Especialista"], required: false },
      { names: ["Fecha"], value: appointment["Fecha Cita (AAAA-MM-DD)"], required: true },
      { names: ["Hora"], value: appointment["Hora Cita"], required: true },
      { names: ["Tipo de control"], value: appointment["Tipo de Control"], required: true },
      { names: ["Estado"], value: appointment["Estado Cita"], required: true },
      { names: ["ID paciente"], value: appointment["ID Paciente"], required: false },
      { names: ["Motivo"], value: appointment.Motivo, required: false },
      { names: ["Sucursal"], value: branch, required: true },
    ]);
    return { success: true, appointment: appointment };
  });
}

function deleteControlOpticoAppointment_(operationsSpreadsheet, id, access) {
  const appointmentId = String(id || "").trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(appointmentId)) throw new Error("El ID de la cita no es válido.");
  return withControlOpticoScriptLock_(function () {
    const table = getControlOpticoSheet_(operationsSpreadsheet, "Citas");
    const existing = controlOpticoFindRow_(table, ["ID cita"], appointmentId);
    if (!existing) throw new Error("No se encontró la cita.");
    const branchIndex = controlOpticoHeaderIndex_(table.headers, ["Sucursal"], false);
    const branch = branchIndex < 0 ? "" : existing.values[branchIndex];
    if (!controlOpticoBranchAllowed_(branch, access)) throw new Error("No puedes eliminar citas de otra sucursal.");
    table.sheet.deleteRow(existing.rowNumber);
    return { success: true };
  });
}

function controlOpticoPatientClinicalFields_() {
  return {
    consultationDate: { header: "Fecha de atención", maxLength: 10, date: true, rejectFuture: true },
    reasonForVisit: { header: "Motivo de consulta", maxLength: 1000 },
    personalOcularHistory: { header: "Antecedentes oftalmológicos personales", maxLength: 3000 },
    familyOcularHistory: { header: "Antecedentes oftalmológicos familiares", maxLength: 3000 },
    allergies: { header: "Alergias", maxLength: 1000 },
    medications: { header: "Medicamentos", maxLength: 1000 },
    previousPrescription: { header: "Anteojos o lentes de contacto actuales", maxLength: 2000 },
    acuityUncorrectedOd: { header: "Agudeza visual sin corrección OD", maxLength: 30 },
    acuityUncorrectedOi: { header: "Agudeza visual sin corrección OI", maxLength: 30 },
    acuityCorrectedOd: { header: "Agudeza visual con corrección OD", maxLength: 30 },
    acuityCorrectedOi: { header: "Agudeza visual con corrección OI", maxLength: 30 },
    sphereOd: { header: "Esfera OD", maxLength: 10, number: [-30, 30] },
    cylinderOd: { header: "Cilindro OD", maxLength: 10, number: [-20, 20] },
    axisOd: { header: "Eje OD", maxLength: 6, number: [0, 180], integer: true },
    additionOd: { header: "Adición OD", maxLength: 10, number: [0, 10] },
    sphereOi: { header: "Esfera OI", maxLength: 10, number: [-30, 30] },
    cylinderOi: { header: "Cilindro OI", maxLength: 10, number: [-20, 20] },
    axisOi: { header: "Eje OI", maxLength: 6, number: [0, 180], integer: true },
    additionOi: { header: "Adición OI", maxLength: 10, number: [0, 10] },
    intraocularPressureOd: { header: "Presión intraocular OD (mmHg)", maxLength: 10, number: [1, 80] },
    intraocularPressureOi: { header: "Presión intraocular OI (mmHg)", maxLength: 10, number: [1, 80] },
    anteriorSegment: { header: "Examen de segmento anterior", maxLength: 2000 },
    posteriorSegment: { header: "Examen de segmento posterior", maxLength: 2000 },
    motilityAndPupils: { header: "Motilidad y pupilas", maxLength: 1000 },
    diagnosis: { header: "Impresión diagnóstica", maxLength: 2000 },
    treatmentPlan: { header: "Plan y prescripción", maxLength: 3000 },
    followUpDate: { header: "Fecha de próximo control", maxLength: 10, date: true },
  };
}

function getControlOpticoPatientTable_(clinicalSpreadsheet, addClinicalColumns) {
  const table = getControlOpticoSheet_(clinicalSpreadsheet, "Pacientes");
  controlOpticoHeaderIndex_(table.headers, ["ID paciente"], true);
  ensureControlOpticoBranchColumn_(table);
  if (addClinicalColumns) {
    const definitions = controlOpticoPatientClinicalFields_();
    const missing = Object.keys(definitions)
      .filter(function (key) { return controlOpticoHeaderIndex_(table.headers, [definitions[key].header], false) < 0; })
      .map(function (key) { return definitions[key].header; });
    if (missing.length) {
      table.sheet.getRange(1, table.headers.length + 1, 1, missing.length).setValues([missing]);
      table.headers = table.headers.concat(missing);
    }
  }
  return table;
}

function controlOpticoPatientFromRow_(headers, values) {
  const read = function (names) {
    const index = controlOpticoHeaderIndex_(headers, names, false);
    return index < 0 ? "" : String(values[index] || "");
  };
  const patient = {
    id: read(["ID paciente"]),
    branch: read(["Sucursal"]),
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
  const definitions = controlOpticoPatientClinicalFields_();
  Object.keys(definitions).forEach(function (key) {
    patient[key] = read([definitions[key].header]);
  });
  return patient;
}

function listControlOpticoPatients_(clinicalSpreadsheet, access) {
  const table = getControlOpticoPatientTable_(clinicalSpreadsheet, false);
  const patients = controlOpticoRows_(table)
    .map(function (entry) { return controlOpticoPatientFromRow_(table.headers, entry.values); })
    .filter(function (patient) { return patient.id && controlOpticoBranchAllowed_(patient.branch, access); });
  patients.sort(function (left, right) { return left.name.localeCompare(right.name, "es"); });
  return {
    success: true,
    patients: patients.map(function (patient) {
      return {
        id: patient.id,
        branch: patient.branch,
        name: patient.name,
        identification: patient.identification,
        birthDate: patient.birthDate,
        phone: patient.phone,
        createdAt: patient.createdAt,
      };
    }),
  };
}

function getControlOpticoPatient_(clinicalSpreadsheet, id, access) {
  const patientId = String(id || "");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(patientId)) throw new Error("El ID del paciente no es válido.");
  const table = getControlOpticoPatientTable_(clinicalSpreadsheet, false);
  const existing = controlOpticoFindRow_(table, ["ID paciente"], patientId);
  return {
    success: true,
    patient: existing && controlOpticoBranchAllowed_(
      controlOpticoPatientFromRow_(table.headers, existing.values).branch, access
    ) ? controlOpticoPatientFromRow_(table.headers, existing.values) : null,
  };
}

function listControlOpticoPatientDirectory_(clinicalSpreadsheet, access) {
  const table = getControlOpticoPatientTable_(clinicalSpreadsheet, false);
  const patients = controlOpticoRows_(table)
    .map(function (entry) { return controlOpticoPatientFromRow_(table.headers, entry.values); })
    .filter(function (patient) { return patient.id && controlOpticoBranchAllowed_(patient.branch, access); })
    .map(function (patient) {
      return {
        id: patient.id,
        branch: patient.branch,
        name: patient.name,
        identification: patient.identification,
        birthDate: patient.birthDate,
        phone: patient.phone,
        followUpDate: patient.followUpDate,
        consultationDate: patient.consultationDate,
        diagnosis: patient.diagnosis,
        sphereOd: patient.sphereOd,
        sphereOi: patient.sphereOi,
        createdAt: patient.createdAt,
        updatedAt: patient.updatedAt,
      };
    });
  patients.sort(function (left, right) { return left.name.localeCompare(right.name, "es"); });
  return { success: true, patients: patients };
}

function saveControlOpticoPrescription_(clinicalSpreadsheet, input, actorEmail, access) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("La receta no es válida.");
  const patientId = String(input.patientId || "").trim();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(patientId)) throw new Error("Selecciona un paciente válido.");
  const result = getControlOpticoPatient_(clinicalSpreadsheet, patientId, access);
  if (!result.patient) throw new Error("No se encontró el paciente de esta receta.");
  const pd = String(input.pupillaryDistance || "").trim();
  if (pd) controlOpticoNumber_(pd, "La distancia interpupilar", 30, 80);
  const lensType = String(input.lensType || "").trim();
  const notes = String(input.notes || "").trim();
  if (lensType.length > 180 || notes.length > 1000) throw new Error("Revisa el largo de los datos de la receta.");
  const patient = result.patient;
  if (access && !patient.branch) throw new Error("Asigna una sucursal al paciente antes de crear su receta.");
  const now = new Date();
  const prescriptionDate = controlOpticoFormatDate_(now, "yyyy-MM-dd");
  const prescription = {
    id: Utilities.getUuid(),
    folio: "REC-" + prescriptionDate.replace(/-/g, "") + "-" + Utilities.getUuid().slice(0, 6).toUpperCase(),
    patientId: patient.id,
    patientName: patient.name,
    identification: patient.identification,
    date: prescriptionDate,
    followUpDate: patient.followUpDate || "",
    pupillaryDistance: pd,
    lensType: lensType,
    diagnosis: patient.diagnosis || "",
    treatmentPlan: patient.treatmentPlan || "",
    notes: notes,
    refraction: {
      sphereOd: patient.sphereOd, cylinderOd: patient.cylinderOd, axisOd: patient.axisOd,
      additionOd: patient.additionOd, acuityCorrectedOd: patient.acuityCorrectedOd,
      sphereOi: patient.sphereOi, cylinderOi: patient.cylinderOi, axisOi: patient.axisOi,
      additionOi: patient.additionOi, acuityCorrectedOi: patient.acuityCorrectedOi,
    },
    createdBy: actorEmail,
    branch: controlOpticoBranchForWrite_(access, patient.branch, patient.branch),
  };
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(clinicalSpreadsheet, "Recetas", [
      "ID receta", "Folio", "ID paciente", "Paciente", "Identificación", "Fecha",
      "Próximo control", "Distancia interpupilar", "Tipo de lente", "Diagnóstico",
      "Plan", "Notas", "Graduación (JSON)", "Registrada por", "Sucursal",
    ]);
    appendControlOpticoTableRow_(table, {
      "ID receta": prescription.id,
      Folio: prescription.folio,
      "ID paciente": prescription.patientId,
      Paciente: prescription.patientName,
      Identificación: prescription.identification,
      Fecha: prescription.date,
      "Próximo control": prescription.followUpDate,
      "Distancia interpupilar": prescription.pupillaryDistance,
      "Tipo de lente": prescription.lensType,
      Diagnóstico: prescription.diagnosis,
      Plan: prescription.treatmentPlan,
      Notas: prescription.notes,
      "Graduación (JSON)": JSON.stringify(prescription.refraction),
      "Registrada por": prescription.createdBy,
      Sucursal: prescription.branch,
    });
    return { success: true, prescription: prescription };
  });
}

function listControlOpticoPrescriptions_(clinicalSpreadsheet, patientId, access) {
  const table = getOrCreateControlOpticoTable_(clinicalSpreadsheet, "Recetas", [
    "ID receta", "Folio", "ID paciente", "Paciente", "Identificación", "Fecha",
    "Próximo control", "Distancia interpupilar", "Tipo de lente", "Diagnóstico",
    "Plan", "Notas", "Graduación (JSON)", "Registrada por", "Sucursal",
  ]);
  const filterId = String(patientId || "").trim();
  if (filterId && !/^[A-Za-z0-9_-]{1,100}$/.test(filterId)) throw new Error("El ID del paciente no es válido.");
  const prescriptions = getControlOpticoTableRows_(table)
    .filter(function (row) {
      return row["ID receta"] && (!filterId || String(row["ID paciente"]) === filterId) &&
        controlOpticoBranchAllowed_(row.Sucursal, access);
    })
    .map(function (row) {
      let refraction = {};
      try { refraction = JSON.parse(row["Graduación (JSON)"] || "{}"); } catch (error) {
        throw new Error("Hay una receta con graduación inválida en la hoja clínica.");
      }
      return {
        id: String(row["ID receta"]),
        folio: String(row.Folio),
        patientId: String(row["ID paciente"]),
        patientName: String(row.Paciente),
        identification: String(row.Identificación),
        date: String(row.Fecha),
        followUpDate: String(row["Próximo control"]),
        pupillaryDistance: String(row["Distancia interpupilar"]),
        lensType: String(row["Tipo de lente"]),
        diagnosis: String(row.Diagnóstico),
        treatmentPlan: String(row.Plan),
        notes: String(row.Notas),
        branch: String(row.Sucursal),
        refraction: refraction,
      };
    });
  prescriptions.reverse();
  return { success: true, prescriptions: prescriptions };
}

function normalizeControlOpticoLabOrder_(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("La orden de laboratorio no es válida.");
  const limits = {
    id: 100, patientId: 100, prescriptionId: 100, provider: 180, frame: 180,
    lens: 180, treatment: 300, pupillaryDistance: 6, deliveryDate: 10,
    status: 40, notes: 1000,
  };
  const order = {};
  Object.keys(limits).forEach(function (key) {
    order[key] = String(input[key] || "").trim();
    if (order[key].length > limits[key]) throw new Error("El campo " + key + " excede el largo permitido.");
  });
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(order.patientId)) throw new Error("Selecciona un paciente válido.");
  if (!order.provider || !order.frame || !order.lens) throw new Error("Completa el laboratorio, armazón y tipo de lente.");
  if (order.pupillaryDistance) controlOpticoNumber_(order.pupillaryDistance, "La distancia interpupilar", 30, 80);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(order.deliveryDate)) throw new Error("La fecha de entrega no es válida.");
  const dateParts = order.deliveryDate.split("-").map(Number);
  const deliveryDate = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2]));
  if (deliveryDate.getUTCFullYear() !== dateParts[0] || deliveryDate.getUTCMonth() !== dateParts[1] - 1 ||
      deliveryDate.getUTCDate() !== dateParts[2]) throw new Error("La fecha de entrega no es válida.");
  order.cost = controlOpticoNumber_(input.cost || 0, "El costo de laboratorio", 0, 10000000);
  const statuses = ["En laboratorio", "Control de calidad", "Listo para entrega", "Entregado", "Cancelada"];
  if (!order.status) order.status = "En laboratorio";
  if (statuses.indexOf(order.status) < 0) throw new Error("Selecciona un estado válido para la orden.");
  if (order.prescriptionId && !/^[A-Za-z0-9_-]{1,100}$/.test(order.prescriptionId)) {
    throw new Error("La receta vinculada no es válida.");
  }
  order.id = order.id || Utilities.getUuid();
  return order;
}

function saveControlOpticoLabOrder_(operationsSpreadsheet, clinicalSpreadsheet, input, actorEmail, access) {
  const order = normalizeControlOpticoLabOrder_(input);
  const patient = getControlOpticoPatient_(clinicalSpreadsheet, order.patientId, access).patient;
  if (!patient) throw new Error("No se encontró el paciente de esta orden.");
  if (access && !patient.branch) throw new Error("Asigna una sucursal al paciente antes de crear una orden.");
  if (order.prescriptionId) {
    const prescription = listControlOpticoPrescriptions_(clinicalSpreadsheet, order.patientId, access).prescriptions
      .find(function (entry) { return entry.id === order.prescriptionId; });
    if (!prescription) throw new Error("La receta no pertenece al paciente seleccionado.");
  }
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Órdenes de laboratorio", [
      "ID orden", "ID paciente", "ID receta", "Laboratorio", "Armazón", "Lente",
      "Tratamiento", "Distancia interpupilar", "Fecha de entrega", "Costo",
      "Estado", "Notas", "Registrada por", "Actualizada", "Actualizada por", "Sucursal",
    ]);
    const existing = order.id === input.id
      ? controlOpticoFindRow_(table, ["ID orden"], order.id)
      : null;
    if (input.id && !existing) throw new Error("No se encontró la orden que deseas editar.");
    const existingBranch = existing
      ? existing.values[controlOpticoHeaderIndex_(table.headers, ["Sucursal"], true)]
      : null;
    order.branch = controlOpticoBranchForWrite_(access, patient.branch, existingBranch);
    if (controlOpticoBranchKey_(order.branch) !== controlOpticoBranchKey_(patient.branch)) {
      throw new Error("La orden y el paciente deben pertenecer a la misma sucursal.");
    }
    const now = new Date().toISOString();
    controlOpticoWriteFields_(table, existing, [
      { names: ["ID orden"], value: order.id, required: true },
      { names: ["ID paciente"], value: order.patientId, required: true },
      { names: ["ID receta"], value: order.prescriptionId, required: false },
      { names: ["Laboratorio"], value: order.provider, required: true },
      { names: ["Armazón"], value: order.frame, required: true },
      { names: ["Lente"], value: order.lens, required: true },
      { names: ["Tratamiento"], value: order.treatment, required: false },
      { names: ["Distancia interpupilar"], value: order.pupillaryDistance, required: false },
      { names: ["Fecha de entrega"], value: order.deliveryDate, required: true },
      { names: ["Costo"], value: order.cost, required: true },
      { names: ["Estado"], value: order.status, required: true },
      { names: ["Notas"], value: order.notes, required: false },
      { names: ["Registrada por"], value: existing ? String(existing.values[controlOpticoHeaderIndex_(table.headers, ["Registrada por"], true)] || "") : actorEmail, required: false },
      { names: ["Actualizada"], value: now, required: false },
      { names: ["Actualizada por"], value: actorEmail, required: false },
      { names: ["Sucursal"], value: order.branch, required: true },
    ]);
    order.patientName = patient.name;
    return { success: true, order: order };
  });
}

function listControlOpticoLabOrders_(operationsSpreadsheet, clinicalSpreadsheet, access) {
  const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Órdenes de laboratorio", [
    "ID orden", "ID paciente", "ID receta", "Laboratorio", "Armazón", "Lente",
    "Tratamiento", "Distancia interpupilar", "Fecha de entrega", "Costo",
    "Estado", "Notas", "Registrada por", "Actualizada", "Actualizada por", "Sucursal",
  ]);
  const patients = listControlOpticoPatientDirectory_(clinicalSpreadsheet, access).patients;
  const patientsById = Object.create(null);
  patients.forEach(function (patient) { patientsById[patient.id] = patient; });
  const orders = getControlOpticoTableRows_(table)
    .filter(function (row) {
      if (!row["ID orden"] || !controlOpticoBranchAllowed_(row.Sucursal, access)) return false;
      if (!access || access.role === "admin") return true;
      const patient = patientsById[String(row["ID paciente"])] || null;
      if (!patient) return true;
      return controlOpticoBranchKey_(patient.branch) === controlOpticoBranchKey_(row.Sucursal);
    })
    .map(function (row) {
      const patient = patientsById[String(row["ID paciente"])] || null;
      return {
        id: String(row["ID orden"]),
        patientId: String(row["ID paciente"]),
        patientName: patient ? patient.name : "Paciente eliminado",
        patientPhone: patient ? patient.phone : "",
        prescriptionId: String(row["ID receta"]),
        provider: String(row.Laboratorio),
        frame: String(row.Armazón),
        lens: String(row.Lente),
        treatment: String(row.Tratamiento),
        pupillaryDistance: String(row["Distancia interpupilar"]),
        deliveryDate: String(row["Fecha de entrega"]),
        cost: Number(row.Costo) || 0,
        status: String(row.Estado),
        notes: String(row.Notas),
        updatedAt: String(row.Actualizada),
        updatedBy: String(row["Actualizada por"]),
        branch: String(row.Sucursal),
      };
    });
  orders.reverse();
  return { success: true, orders: orders };
}

function updateControlOpticoLabOrderStatus_(operationsSpreadsheet, orderId, status, actorEmail, access) {
  const allowed = ["En laboratorio", "Control de calidad", "Listo para entrega", "Entregado", "Cancelada"];
  const normalizedOrderId = String(orderId || "").trim();
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(normalizedOrderId)) throw new Error("El ID de la orden no es válido.");
  const nextStatus = String(status || "").trim();
  if (allowed.indexOf(nextStatus) < 0) throw new Error("Selecciona un estado válido para la orden.");
  return withControlOpticoScriptLock_(function () {
    const table = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Órdenes de laboratorio", [
      "ID orden", "ID paciente", "ID receta", "Laboratorio", "Armazón", "Lente",
      "Tratamiento", "Distancia interpupilar", "Fecha de entrega", "Costo",
      "Estado", "Notas", "Registrada por", "Actualizada", "Actualizada por", "Sucursal",
    ]);
    const existing = controlOpticoFindRow_(table, ["ID orden"], normalizedOrderId);
    if (!existing) throw new Error("No se encontró la orden de laboratorio.");
    const branchIndex = controlOpticoHeaderIndex_(table.headers, ["Sucursal"], true);
    if (!controlOpticoBranchAllowed_(existing.values[branchIndex], access)) {
      throw new Error("No puedes actualizar órdenes de otra sucursal.");
    }
    const statusIndex = controlOpticoHeaderIndex_(table.headers, ["Estado"], true);
    const updatedIndex = controlOpticoHeaderIndex_(table.headers, ["Actualizada"], true);
    const updatedByIndex = controlOpticoHeaderIndex_(table.headers, ["Actualizada por"], true);
    const previous = {
      status: existing.values[statusIndex],
      updatedAt: existing.values[updatedIndex],
      updatedBy: existing.values[updatedByIndex],
    };
    const now = new Date().toISOString();
    const auditTable = getOrCreateControlOpticoTable_(operationsSpreadsheet, "Historial órdenes laboratorio", [
      "ID evento", "ID orden", "Estado anterior", "Estado nuevo", "Fecha", "Usuario",
    ]);
    try {
      table.sheet.getRange(existing.rowNumber, statusIndex + 1).setValue(nextStatus);
      table.sheet.getRange(existing.rowNumber, updatedIndex + 1).setValue(now);
      table.sheet.getRange(existing.rowNumber, updatedByIndex + 1).setValue(actorEmail);
      appendControlOpticoTableRow_(auditTable, {
        "ID evento": Utilities.getUuid(),
        "ID orden": normalizedOrderId,
        "Estado anterior": String(previous.status || ""),
        "Estado nuevo": nextStatus,
        Fecha: now,
        Usuario: actorEmail,
      });
    } catch (error) {
      table.sheet.getRange(existing.rowNumber, statusIndex + 1).setValue(previous.status);
      table.sheet.getRange(existing.rowNumber, updatedIndex + 1).setValue(previous.updatedAt);
      table.sheet.getRange(existing.rowNumber, updatedByIndex + 1).setValue(previous.updatedBy);
      throw error;
    }
    return { success: true, id: normalizedOrderId, status: nextStatus };
  });
}

function saveControlOpticoPatient_(clinicalSpreadsheet, input, access) {
  const patient = normalizeControlOpticoPatient_(input);
  return withControlOpticoScriptLock_(function () {
    const table = getControlOpticoPatientTable_(clinicalSpreadsheet, true);
    const existing = controlOpticoFindRow_(table, ["ID paciente"], patient.id);
    const previous = existing ? controlOpticoPatientFromRow_(table.headers, existing.values) : null;
    patient.branch = controlOpticoBranchForWrite_(access, patient.branch, previous ? previous.branch : null);
    if (access && !patient.branch) throw new Error("Selecciona la sucursal del paciente.");
    if (previous && !controlOpticoBranchAllowed_(previous.branch, access)) {
      throw new Error("No puedes editar pacientes de otra sucursal.");
    }
    const now = new Date().toISOString();
    patient.updatedAt = now;
    patient.createdAt = patient.createdAt || (existing
      ? controlOpticoPatientFromRow_(table.headers, existing.values).createdAt
      : now);
    const definitions = controlOpticoPatientClinicalFields_();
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
      { names: ["Sucursal"], value: patient.branch, required: true },
      { names: ["Creado"], value: patient.createdAt, required: false },
      { names: ["Actualizado"], value: patient.updatedAt, required: false },
      ...Object.keys(definitions).map(function (key) {
        const definition = definitions[key];
        const value = definition.number && patient[key] ? Number(patient[key]) : patient[key];
        return { names: [definition.header], value: value, required: false };
      }),
    ]);
    return { success: true, patient: patient };
  });
}

function deleteControlOpticoPatient_(clinicalSpreadsheet, id, access) {
  const patientId = String(id || "");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(patientId)) throw new Error("El ID del paciente no es válido.");
  return withControlOpticoScriptLock_(function () {
    const table = getControlOpticoPatientTable_(clinicalSpreadsheet, false);
    const existing = controlOpticoFindRow_(table, ["ID paciente"], patientId);
    if (!existing) throw new Error("No se encontró el paciente.");
    const patient = controlOpticoPatientFromRow_(table.headers, existing.values);
    if (!controlOpticoBranchAllowed_(patient.branch, access)) throw new Error("No puedes eliminar pacientes de otra sucursal.");
    table.sheet.deleteRow(existing.rowNumber);
    return { success: true };
  });
}

function normalizeControlOpticoPatient_(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Los datos del paciente no son válidos.");
  const allowed = {
    id: 100,
    branch: 180,
    name: 180,
    identification: 40,
    birthDate: 10,
    phone: 40,
    email: 254,
    address: 300,
    notes: 8000,
    clinicalHistory: 12000,
  };
  const definitions = controlOpticoPatientClinicalFields_();
  Object.keys(definitions).forEach(function (key) { allowed[key] = definitions[key].maxLength; });
  const unknown = Object.keys(input).filter(function (key) { return !Object.prototype.hasOwnProperty.call(allowed, key); });
  if (unknown.length) throw new Error("El registro contiene campos no permitidos.");
  const patient = {};
  Object.keys(allowed).forEach(function (key) {
    const definition = definitions[key];
    let value;
    if (key === "birthDate") {
      value = normalizeControlOpticoBirthDate_(input[key]);
    } else if (definition && definition.date) {
      value = normalizeControlOpticoPatientDate_(input[key], definition.header,
        definition.rejectFuture === true);
    } else {
      value = input[key] == null ? "" : String(input[key]).trim();
    }
    if (value.length > allowed[key]) throw new Error("El campo " + key + " excede el largo permitido.");
    if (definition && definition.number && value) {
      const number = Number(value);
      if (!Number.isFinite(number) || number < definition.number[0] || number > definition.number[1] ||
          (definition.integer && !Number.isInteger(number))) {
        throw new Error("El campo " + definition.header + " no es válido.");
      }
      value = String(number);
    }
    patient[key] = value;
  });
  patient.id = patient.id || Utilities.getUuid();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(patient.id)) throw new Error("El ID del paciente no es válido.");
  if (!patient.name) throw new Error("El nombre del paciente es obligatorio.");
  patient.phone = normalizeControlOpticoPhone_(patient.phone);
  if (patient.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patient.email)) {
    throw new Error("El correo del paciente no es válido.");
  }
  if (JSON.stringify(patient).length > CONTROL_OPTICO_MAX_PATIENT_JSON) {
    throw new Error("El registro clínico excede el tamaño permitido.");
  }
  return patient;
}

function normalizeControlOpticoBirthDate_(value) {
  return normalizeControlOpticoPatientDate_(value, "Fecha de nacimiento", true, true);
}

function normalizeControlOpticoPatientDate_(value, fieldName, rejectFuture, allowTimestamp) {
  if (value == null || value === "") return "";
  let text;
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error("La fecha de nacimiento no es válida.");
    text = value.toISOString();
  } else {
    text = String(value).trim();
  }
  if (!text) return "";
  const timestampPattern = allowTimestamp
    ? /^(?:\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/
    : /^\d{4}-\d{2}-\d{2}$/;
  const label = fieldName.charAt(0).toLowerCase() + fieldName.slice(1);
  if (!timestampPattern.test(text)) throw new Error(label + " no es válida.");
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  const [year, month, day] = match[1].split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(label + " no es válida.");
  }
  const today = Utilities.formatDate(new Date(), "America/Guayaquil", "yyyy-MM-dd");
  if (rejectFuture && match[1] > today) {
    throw new Error(label + " no puede estar en el futuro.");
  }
  return match[1];
}

function normalizeControlOpticoPhone_(value) {
  const phone = String(value || "").trim();
  if (!phone) return "";
  if (!/^\+?[\d\s().-]+$/.test(phone)) throw new Error("El teléfono solo puede contener dígitos, espacios, paréntesis o guiones.");
  let digits = phone.replace(/\D/g, "");
  if (digits.indexOf("00593") === 0) digits = digits.slice(2);
  if (digits.indexOf("593") === 0) digits = digits.slice(3);
  if (digits.indexOf("0") === 0) digits = digits.slice(1);
  if (!/^9\d{8}$/.test(digits) && !/^[2-7]\d{7}$/.test(digits)) {
    throw new Error("Ingresa un celular de 10 dígitos (09…) o un teléfono fijo ecuatoriano con código de área.");
  }
  return "+593" + digits;
}
