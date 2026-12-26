(() => {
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
          option.textContent = `${match.commercialName || match.legalName || "Contribuyente"}${establishment}`;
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
      const customerName = String(match.commercialName || match.legalName || "").trim();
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

  window.SRIRegistryLookup = { mount: mount };
})();
