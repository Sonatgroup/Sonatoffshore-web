(() => {
  const turnstileSiteKey = "0x4AAAAAAGK3nLYFafABL6rc";
  const widgets = new WeakMap();
  let turnstileReady;

  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!turnstileReady) {
      turnstileReady = new Promise((resolve, reject) => {
        const existing = document.querySelector('script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]');
        if (existing) {
          existing.addEventListener("load", () => resolve(window.turnstile), { once: true });
          existing.addEventListener("error", reject, { once: true });
          return;
        }
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = () => resolve(window.turnstile);
        script.onerror = reject;
        document.head.append(script);
      });
    }
    return turnstileReady;
  }

  function addTurnstile(form) {
    const container = document.createElement("div");
    container.className = "cf-turnstile form-turnstile";
    container.setAttribute("aria-label", "Security verification");
    const button = form.querySelector('button[type="submit"]');
    if (button) button.before(container);
    else form.append(container);

    loadTurnstile().then((api) => {
      if (!api || !container.isConnected) return;
      const id = api.render(container, {
        sitekey: turnstileSiteKey,
        callback: () => form.removeAttribute("data-turnstile-error"),
        "expired-callback": () => api.reset(widgets.get(form)),
        "error-callback": () => form.setAttribute("data-turnstile-error", "true"),
      });
      widgets.set(form, id);
    }).catch(() => form.setAttribute("data-turnstile-error", "true"));
  }

  const formTypes = new Map([
    ["contact-form", "intro"],
    ["contact-page-form", "contact"],
    ["assetos-information-form", "assetos"],
    ["projectos-information-form", "projectos"],
    ["footer-newsletter__form", "newsletter"],
  ]);

  const countryCodes = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(" ");
  const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

  function populateCountries(form) {
    const select = form.querySelector('select[name="nationality"]');
    if (!select || select.options.length > 1) return;
    const options = countryCodes
      .map((code) => ({ code, name: countryNames.of(code) || code }))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const { code, name } of options) {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.append(option);
    }
  }

  function getType(form) {
    if (form.dataset.emailForm) return form.dataset.emailForm;
    for (const className of formTypes.keys()) {
      if (form.classList.contains(className)) return formTypes.get(className);
    }
    return null;
  }

  function addHoneypot(form) {
    if (form.querySelector('[name="website"]')) return;
    const wrapper = document.createElement("div");
    wrapper.className = "form-honeypot";
    wrapper.setAttribute("aria-hidden", "true");
    wrapper.innerHTML = '<label>Leave this field blank<input name="website" type="text" tabindex="-1" autocomplete="off" /></label>';
    form.append(wrapper);
  }

  function statusFor(form) {
    let status = form.querySelector("[data-form-status]");
    if (!status) {
      status = document.createElement("p");
      status.className = "form-submission-status";
      status.dataset.formStatus = "";
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      status.hidden = true;
      form.append(status);
    }
    return status;
  }

  async function submit(form, type) {
    if (!form.reportValidity()) return;
    const turnstileResponse = form.querySelector('[name="cf-turnstile-response"]')?.value;
    if (!turnstileResponse) {
      const status = statusFor(form);
      status.hidden = false;
      status.dataset.state = "error";
      status.textContent = "Please complete the security check and try again.";
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    const status = statusFor(form);
    const originalText = button?.textContent;
    const data = new FormData(form);
    const payload = Object.fromEntries(data.entries());
    payload.formType = type;
    payload.consent = data.get("consent") === "on";
    if (type === "career") data.set("formType", type);

    if (button) {
      button.disabled = true;
      if (button.textContent.trim()) button.textContent = "Sending…";
      button.setAttribute("aria-busy", "true");
    }
    status.hidden = false;
    status.dataset.state = "pending";
    status.textContent = "Sending your information…";

    try {
      const response = await fetch("/api/forms", {
        method: "POST",
        ...(type === "career" ? {} : { headers: { "Content-Type": "application/json" } }),
        body: type === "career" ? data : JSON.stringify(payload),
      });
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (!contentType.includes("application/json")) {
        const fallbackAddress = type === "career" ? "careers@sonatoffshore.com" : "info@sonatoffshore.com";
        throw new Error(response.ok
          ? "The form service returned an unexpected response. Please try again."
          : `The form could not be submitted (HTTP ${response.status}). Please try again or email ${fallbackAddress}.`);
      }
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.message || "Unable to send your information.");
      status.dataset.state = "success";
      status.textContent = result.message || "Thank you. Your information has been sent to SONAT Offshore.";
      form.reset();
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = error.message || "We could not send your information. Please try again or email info@sonatoffshore.com.";
    } finally {
      const api = window.turnstile;
      if (api && widgets.has(form)) api.reset(widgets.get(form));
      if (button) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        if (originalText?.trim()) button.textContent = originalText;
      }
    }
  }

  document.querySelectorAll("form").forEach((form) => {
    const type = getType(form);
    if (!type) return;
    populateCountries(form);
    addHoneypot(form);
    addTurnstile(form);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit(form, type);
    });
  });
})();
