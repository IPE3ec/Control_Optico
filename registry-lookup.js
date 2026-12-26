(() => {
  function splitLegalPersonName(value) {
    const words = String(value || "").trim().split(/\s+/).filter(Boolean);
    if (words.length >= 3) {
      return {
        surnames: words.slice(0, 2).join(" "),
        givenNames: words.slice(2).join(" "),
      };
    }
    if (words.length === 2) return { surnames: words[0], givenNames: words[1] };
    return { surnames: "", givenNames: words[0] || "" };
  }

  function composeLegalPersonName(surnames, givenNames) {
    return [surnames, givenNames].map(value => String(value || "").trim()).filter(Boolean).join(" ");
  }

  function splitGeographicAddress(value) {
    const parts = String(value || "").split(",").map(part => part.trim()).filter(Boolean);
    if (parts.length >= 3) {
      return {
        additional: parts.slice(0, -3).join(", "),
        parish: parts[parts.length - 3],
        city: parts[parts.length - 2],
        province: parts[parts.length - 1],
      };
    }
    if (parts.length === 2) {
      return { additional: "", parish: "", city: parts[0], province: parts[1] };
    }
    return { additional: parts[0] || "", parish: "", city: "", province: "" };
  }

  function composeGeographicAddress(additional, parish, city, province) {
    return [additional, parish, city, province]
      .map(value => String(value || "").trim())
      .filter(Boolean)
      .join(", ");
  }

  function mount(options) {
    const identification = document.getElementById(options.identificationId);
    const name = document.getElementById(options.nameId);
    const address = document.getElementById(options.addressId);
    const lookupButton = document.getElementById(options.lookupButtonId);
    const status = document.getElementById(options.statusId);
    const resultsPanel = document.getElementById(options.resultsPanelId);
    const resultSelect = document.getElementById(options.resultSelectId);
    const applyButton = document.getElementById(options.applyButtonId);
    if (![identification, name, address, lookupButton, status, resultsPanel, resultSelect, applyButton]
      .every(Boolean)) {
      throw new Error("No se pudo inicializar la consulta del registro SRI.");
    }

    let matches = [];
    let requestVersion = 0;
    identification.addEventListener("input", () => {
      requestVersion += 1;
      lookupButton.disabled = false;
      matches = [];
      resultsPanel.hidden = true;
      status.textContent = "";
    });
    identification.form?.addEventListener("reset", () => {
      requestVersion += 1;
      lookupButton.disabled = false;
      matches = [];
      resultsPanel.hidden = true;
      status.textContent = "";
    });

    lookupButton.addEventListener("click", async () => {
      const value = identification.value.trim();
      if (!value) {
        status.textContent = "Ingresa primero una cédula o un RUC.";
        identification.focus();
        return;
      }
      const currentRequest = ++requestVersion;
      lookupButton.disabled = true;
      resultsPanel.hidden = true;
      status.textContent = "Consultando el registro SRI…";
      try {
        if (!window.ControlOpticoAPI) {
          throw new Error("El módulo aún está cargando. Intenta consultar nuevamente.");
        }
        const response = await window.ControlOpticoAPI.lookupSRIRegistry({
          opticaId: options.opticaId,
          identification: value,
          permission: options.permission,
        });
        if (currentRequest !== requestVersion) return;
        matches = response.results;
        if (!matches.length) {
          status.textContent = "No hay coincidencias en el padrón de Pichincha. Puedes ingresar los datos manualmente.";
          return;
        }

        const fragment = document.createDocumentFragment();
        matches.forEach((match, index) => {
          const option = document.createElement("option");
          option.value = String(index);
          const establishment = match.establishmentNumber
            ? ` · Establecimiento ${match.establishmentNumber}`
            : "";
          option.textContent = `${match.legalName || "Contribuyente"}${establishment}`;
          fragment.append(option);
        });
        resultSelect.replaceChildren(fragment);
        resultsPanel.hidden = false;
        status.textContent = response.truncated
          ? "Selecciona el establecimiento que corresponda. Se muestran los primeros 20 resultados."
          : "Selecciona el registro correcto; revisa los datos antes de guardar.";
      } catch (error) {
        if (currentRequest !== requestVersion) return;
        matches = [];
        status.textContent = error && error.message
          ? error.message
          : "No se pudo consultar el registro SRI. Intenta nuevamente.";
      } finally {
        if (currentRequest === requestVersion) lookupButton.disabled = false;
      }
    });

    applyButton.addEventListener("click", () => {
      const match = matches[Number(resultSelect.value)];
      if (!match) {
        status.textContent = "Selecciona un registro válido.";
        return;
      }
      const customerName = String(match.legalName || "").trim();
      const geographicLocation = String(match.location || "").trim();
      if (customerName) {
        name.value = customerName;
        name.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (geographicLocation) {
        address.value = geographicLocation;
        address.dispatchEvent(new Event("input", { bubbles: true }));
      }
      status.textContent = "Datos copiados al formulario. Verifícalos antes de guardar.";
    });
  }

  function mountPatient(options) {
    const lookupIdentification = document.getElementById(options.lookupIdentificationId);
    const name = document.getElementById(options.nameId);
    const identification = document.getElementById(options.hiddenIdentificationId);
    const identificationDisplay = document.getElementById(options.identificationDisplayId);
    const surnames = document.getElementById(options.surnamesId);
    const givenNames = document.getElementById(options.givenNamesId);
    const address = document.getElementById(options.addressId);
    const parish = document.getElementById(options.parishId);
    const city = document.getElementById(options.cityId);
    const province = document.getElementById(options.provinceId);
    const streetAddress = document.getElementById(options.streetAddressId);
    const lookupStep = document.getElementById(options.lookupStepId);
    const details = document.getElementById(options.detailsId);
    const verifiedIdentity = document.getElementById(options.verifiedIdentityId);
    const manualIdentity = document.getElementById(options.manualIdentityId);
    const manualEntryButton = document.getElementById(options.manualEntryButtonId);
    const manualIdentification = document.getElementById(options.manualIdentificationId);
    const manualSurnames = document.getElementById(options.manualSurnamesId);
    const manualGivenNames = document.getElementById(options.manualGivenNamesId);
    const identityStatus = document.getElementById(options.identityStatusId);
    const lookupButton = document.getElementById(options.lookupButtonId);
    const status = document.getElementById(options.statusId);
    if (![lookupIdentification, name, identification, identificationDisplay, surnames, givenNames,
      address, parish, city, province, streetAddress, lookupStep, details, verifiedIdentity, manualIdentity, manualEntryButton,
      manualIdentification, manualSurnames, manualGivenNames, identityStatus, lookupButton, status]
      .every(Boolean)) {
      throw new Error("No se pudo inicializar la consulta de pacientes al registro SRI.");
    }

    let requestVersion = 0;
    const syncManualIdentity = () => {
      name.value = composeLegalPersonName(manualSurnames.value, manualGivenNames.value);
      identification.value = manualIdentification.value.trim();
    };
    const syncGeographicAddress = () => {
      address.value = composeGeographicAddress(
        streetAddress.value,
        parish.value,
        city.value,
        province.value,
      );
    };
    [manualIdentification, manualSurnames, manualGivenNames].forEach(input => {
      input.addEventListener("input", syncManualIdentity);
    });
    [streetAddress, parish, city, province].forEach(input => {
      input.addEventListener("input", syncGeographicAddress);
    });

    const showManualEntry = () => {
      lookupStep.hidden = true;
      details.hidden = false;
      verifiedIdentity.hidden = true;
      manualIdentity.hidden = false;
      manualGivenNames.required = true;
      manualIdentification.value = lookupIdentification.value.trim();
      syncManualIdentity();
      identityStatus.textContent = "Completa manualmente los datos personales; la consulta SRI no confirmó una identidad.";
    };
    manualEntryButton.addEventListener("click", showManualEntry);

    lookupIdentification.addEventListener("input", () => {
      requestVersion += 1;
      lookupButton.disabled = false;
      manualEntryButton.hidden = true;
      status.textContent = "";
    });
    lookupIdentification.form?.addEventListener("reset", () => {
      requestVersion += 1;
      lookupButton.disabled = false;
      manualEntryButton.hidden = true;
      status.textContent = "";
    });
    lookupButton.addEventListener("click", async () => {
      const value = lookupIdentification.value.trim();
      if (!value) {
        status.textContent = "Ingresa primero una cédula de 10 dígitos.";
        lookupIdentification.focus();
        return;
      }
      const currentRequest = ++requestVersion;
      lookupButton.disabled = true;
      manualEntryButton.hidden = true;
      status.textContent = "Consultando el registro SRI…";
      try {
        await window.ControlOpticoAPIReady;
        if (!window.ControlOpticoAPI?.lookupSRIRegistry) {
          throw new Error("El módulo de consulta aún no está disponible.");
        }
        const response = await window.ControlOpticoAPI.lookupSRIRegistry({
          opticaId: options.opticaId,
          identification: value,
          permission: options.permission,
        });
        if (currentRequest !== requestVersion) return;
        if (!Array.isArray(response?.results)) {
          throw new Error("El padrón devolvió una respuesta inválida.");
        }
        if (response.inputType !== "cedula") {
          throw new Error("La consulta de pacientes acepta cédulas de 10 dígitos; completa manualmente RUC o pasaporte.");
        }
        const match = response.results[0];
        if (!match) {
          status.textContent = "No se encontró la cédula en el padrón de Pichincha. Puedes continuar manualmente.";
          manualEntryButton.hidden = false;
          return;
        }

        const legalName = String(match.legalName || "").trim();
        const personName = splitLegalPersonName(legalName);
        if (!legalName || (!personName.givenNames && !personName.surnames)) {
          throw new Error("El registro SRI no contiene nombres que se puedan completar.");
        }
        if (match.contributorType &&
            !String(match.contributorType).toUpperCase().includes("NATURAL")) {
          throw new Error("El registro SRI no corresponde a una persona natural.");
        }
        const fullName = composeLegalPersonName(personName.surnames, personName.givenNames);
        if (fullName.length > 180) {
          throw new Error("El nombre del padrón supera el límite permitido para la ficha.");
        }
        name.value = fullName;
        identification.value = value;
        identificationDisplay.value = value;
        surnames.value = personName.surnames;
        givenNames.value = personName.givenNames;
        const hasGeographicFields = [match.parish, match.canton, match.province]
          .some(part => part != null && String(part).trim());
        const location = hasGeographicFields
          ? {
            additional: "",
            parish: String(match.parish || "").trim(),
            city: String(match.canton || "").trim(),
            province: String(match.province || "").trim(),
          }
          : splitGeographicAddress(match.location);
        parish.value = location.parish;
        city.value = location.city;
        province.value = location.province;
        streetAddress.value = location.additional;
        syncGeographicAddress();
        manualGivenNames.required = false;
        lookupStep.hidden = true;
        details.hidden = false;
        verifiedIdentity.hidden = false;
        manualIdentity.hidden = true;
        const hasLocation = [parish.value, city.value, province.value].some(Boolean);
        identityStatus.textContent = hasLocation
          ? "Nombres, apellidos y ubicación completados desde el SRI. La identificación y los nombres están bloqueados."
          : "Nombres y apellidos completados desde el SRI. Completa la ubicación; la identificación y los nombres están bloqueados.";
        status.textContent = "";
      } catch (error) {
        if (currentRequest !== requestVersion) return;
        status.textContent = `No se pudo completar la consulta: ${error.message}`;
        manualEntryButton.hidden = false;
      } finally {
        if (currentRequest === requestVersion) lookupButton.disabled = false;
      }
    });
  }

  window.SRIRegistryLookup = {
    mount: mount,
    mountPatient: mountPatient,
    splitLegalPersonName: splitLegalPersonName,
    composeLegalPersonName: composeLegalPersonName,
    splitGeographicAddress: splitGeographicAddress,
    composeGeographicAddress: composeGeographicAddress,
  };
})();
