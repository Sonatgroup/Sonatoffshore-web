const INBOX = "info@sonatoffshore.com";
const CAREERS_INBOX = "careers@sonatoffshore.com";
const MAX_BODY_BYTES = 12_000;
const MAX_APPLICATION_BYTES = 15 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const formDefinitions = {
  intro: {
    label: "Intro call request",
    fields: ["name", "phone", "email", "company"],
    subject: "Website intro call request",
  },
  contact: {
    label: "Contact enquiry",
    fields: ["name", "phone", "email", "company", "message"],
    required: ["name", "email", "message"],
    subject: "Website contact enquiry",
  },
  assetos: {
    label: "AssetOS full details request",
    fields: ["name", "company", "email"],
    subject: "AssetOS information request",
    consent: true,
    required: ["name", "company", "email"],
  },
  projectos: {
    label: "ProjectOS full details request",
    fields: ["name", "company", "email"],
    subject: "ProjectOS information request",
    consent: true,
    required: ["name", "company", "email"],
  },
  newsletter: {
    label: "Newsletter signup",
    fields: ["email"],
    subject: "SONAT Offshore newsletter signup",
  },
  career: {
    label: "Career talent pool application",
    fields: ["name", "email", "phone", "nationality", "experience", "current-position", "current-company", "discipline", "availability", "cover-note", "rig-classes"],
    required: ["name", "email", "phone"],
    subject: "Career talent pool application",
    recipient: CAREERS_INBOX,
    consent: true,
  },
};

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function clean(value, max = 500) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function encodeBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

async function readCareerSubmission(request) {
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > MAX_APPLICATION_BYTES) {
    return { error: json({ ok: false, message: "Your files exceed the 15 MB total upload limit." }, 413) };
  }

  const form = await request.formData();
  const payload = {};
  const rigClasses = form.getAll("rig-classes[]").map((value) => clean(value, 80)).filter(Boolean);
  for (const [key, value] of form.entries()) {
    if (key === "cv" || key === "certificates" || key === "rig-classes[]") continue;
    if (typeof value === "string") payload[key] = value;
  }
  payload["rig-classes"] = rigClasses;
  payload.consent = form.get("consent") === "on";

  const allowedTypes = {
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
  };
  const files = [form.get("cv"), ...form.getAll("certificates")].filter((file) => file instanceof File && file.size > 0);
  const cv = form.get("cv");
  if (!(cv instanceof File) || cv.size === 0) {
    return { error: json({ ok: false, message: "Please attach your CV." }, 400) };
  }
  if (files.length > 32) return { error: json({ ok: false, message: "You can attach up to 32 files." }, 400) };

  let totalBytes = 0;
  const attachments = [];
  for (const file of files) {
    totalBytes += file.size;
    if (totalBytes > MAX_APPLICATION_BYTES) {
      return { error: json({ ok: false, message: "Your files exceed the 15 MB total upload limit." }, 413) };
    }
    const filename = file.name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, "_").slice(0, 160);
    const extension = filename.split(".").pop().toLowerCase();
    const type = allowedTypes[extension];
    const cvType = ["pdf", "doc", "docx"].includes(extension);
    if (!type || (file === cv && !cvType)) {
      return { error: json({ ok: false, message: "Upload a PDF, DOC, or DOCX CV. Certificates may also be JPG or PNG." }, 400) };
    }
    attachments.push({
      filename,
      type,
      disposition: "attachment",
      content: encodeBase64(new Uint8Array(await file.arrayBuffer())),
    });
  }

  return { payload, attachments };
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ ok: false, message: "Request could not be accepted." }, 403);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  const isMultipart = contentType.includes("multipart/form-data");
  if (!isMultipart && !contentType.includes("application/json")) {
    return json({ ok: false, message: "Unsupported request format." }, 415);
  }

  let payload;
  let attachments = [];
  if (isMultipart) {
    try {
      const submission = await readCareerSubmission(request);
      if (submission.error) return submission.error;
      payload = submission.payload;
      attachments = submission.attachments;
    } catch {
      return json({ ok: false, message: "Please check your application and uploaded files." }, 400);
    }
    if (clean(payload.formType, 30) !== "career") return json({ ok: false, message: "Unsupported form." }, 400);
  } else {
    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_BODY_BYTES) {
      return json({ ok: false, message: "Request is too large." }, 413);
    }
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, message: "Please check the form and try again." }, 400);
    }
  }

  if (!isMultipart && JSON.stringify(payload).length > MAX_BODY_BYTES) {
    return json({ ok: false, message: "Request is too large." }, 413);
  }

  const turnstileSecret = env.TURNSTILE_SECRET_KEY;
  const turnstileToken = clean(payload["cf-turnstile-response"], 4096);
  if (!turnstileSecret || !turnstileToken) {
    return json({ ok: false, message: "Please complete the security check and try again." }, 403);
  }

  try {
    const verification = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: turnstileSecret, response: turnstileToken }),
    });
    const result = await verification.json();
    const allowedHostnames = new Set(["sonatoffshore.com", "www.sonatoffshore.com"]);
    if (!verification.ok || result.success !== true || !allowedHostnames.has(result.hostname)) {
      return json({ ok: false, message: "The security check expired. Please try again." }, 403);
    }
  } catch (error) {
    console.error("Turnstile verification failed:", error?.message || "unknown");
    return json({ ok: false, message: "Security verification is temporarily unavailable. Please try again." }, 503);
  }

  // Quietly accept honeypot submissions without sending an email.
  if (clean(payload.website, 200)) return json({ ok: true });

  const definition = formDefinitions[clean(payload.formType, 30)];
  if (!definition) return json({ ok: false, message: "Unknown form." }, 400);

  const values = {};
  for (const field of definition.fields) {
    values[field] = Array.isArray(payload[field])
      ? payload[field].map((value) => clean(value, 100)).filter(Boolean)
      : clean(payload[field]);
  }

  for (const field of definition.required || []) {
    if (!values[field]) return json({ ok: false, message: "Please complete all required fields." }, 400);
  }

  if (!values.email || !EMAIL_RE.test(values.email) || values.email.length > 254) {
    return json({ ok: false, message: "Enter a valid email address." }, 400);
  }
  if (definition.fields.includes("name") && !values.name) {
    return json({ ok: false, message: "Enter your name." }, 400);
  }
  if (definition.consent && payload.consent !== true) {
    return json({ ok: false, message: "Please confirm the privacy consent." }, 400);
  }

  if (!env.EMAIL_SERVICE) {
    const fallbackAddress = definition.recipient === "careers@sonatoffshore.com" ? "careers@sonatoffshore.com" : "info@sonatoffshore.com";
    return json({ ok: false, message: `Email delivery is not configured yet. Please email ${fallbackAddress}.` }, 503);
  }
  const fallbackAddress = definition.recipient === "careers@sonatoffshore.com" ? "careers@sonatoffshore.com" : "info@sonatoffshore.com";

  const lines = [definition.label, ""];
  for (const field of definition.fields) {
    const labels = {
      email: "Email", phone: "Phone", company: "Company", message: "Message",
      nationality: "Nationality", experience: "Years of offshore experience",
      "current-position": "Current position", "current-company": "Current company",
      discipline: "Discipline", availability: "Earliest availability",
      "cover-note": "Cover note", "rig-classes": "Rig classes worked",
    };
    const value = Array.isArray(values[field]) ? values[field].join(", ") : values[field];
    lines.push(`${labels[field] || "Name"}: ${value || "Not provided"}`);
  }
  if (attachments.length) lines.push(`Attached files: ${attachments.map((file) => file.filename).join(", ")}`);
  if (definition.consent) lines.push("Privacy consent: Yes");

  try {
    const delivery = await env.EMAIL_SERVICE.fetch("https://sonat-email.internal/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: definition.recipient || INBOX,
        replyTo: values.email,
        subject: definition.subject,
        text: lines.join("\n"),
        ...(attachments.length ? { attachments } : {}),
      }),
    });
    if (!delivery.ok) {
      const details = await delivery.json().catch(() => ({}));
      const code = clean(details.code, 80) || `HTTP_${delivery.status}`;
      console.error("SONAT form email delivery failed:", code);
      return json({ ok: false, message: `We could not send your request right now. Please try again or email ${fallbackAddress}.` }, 502);
    }
  } catch (error) {
    console.error("SONAT form email delivery failed:", error?.message || "unknown");
    return json({ ok: false, message: `We could not send your request right now. Please try again or email ${fallbackAddress}.` }, 502);
  }

  return json({ ok: true, message: "Thank you. Your information has been sent to SONAT Offshore." });
}
