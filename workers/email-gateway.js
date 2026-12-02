const INBOX = "info@sonatoffshore.com";
const CAREERS_INBOX = "careers@sonatoffshore.com";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SUBJECT_RECIPIENTS = new Map([
  ["Website intro call request", INBOX],
  ["Website contact enquiry", INBOX],
  ["AssetOS information request", INBOX],
  ["ProjectOS information request", INBOX],
  ["SONAT Offshore newsletter signup", INBOX],
  ["Career talent pool application", CAREERS_INBOX],
]);
const MAX_MESSAGE_BYTES = 24 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
]);

function response(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/send") {
      return response({ ok: false }, 404);
    }
    if (!(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
      return response({ ok: false }, 415);
    }

    let message;
    try {
      const raw = await request.text();
      if (raw.length > MAX_MESSAGE_BYTES) return response({ ok: false }, 413);
      message = JSON.parse(raw);
    } catch {
      return response({ ok: false }, 400);
    }

    const replyTo = String(message.replyTo || "").trim();
    const subject = String(message.subject || "");
    const recipient = SUBJECT_RECIPIENTS.get(subject);
    const text = String(message.text || "").slice(0, 10_000);
    if (!EMAIL_RE.test(replyTo) || !recipient || message.to !== recipient || !text) {
      return response({ ok: false }, 400);
    }
    const attachments = Array.isArray(message.attachments) ? message.attachments : [];
    if (attachments.length > 32) return response({ ok: false }, 400);
    let encodedAttachmentBytes = 0;
    for (const attachment of attachments) {
      const content = String(attachment?.content || "");
      const filename = String(attachment?.filename || "");
      const type = String(attachment?.type || "");
      if (!content || !filename || !ATTACHMENT_TYPES.has(type) || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
        return response({ ok: false }, 400);
      }
      encodedAttachmentBytes += content.length;
    }
    if (encodedAttachmentBytes > Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3)) {
      return response({ ok: false }, 413);
    }
    if (!env.EMAIL) return response({ ok: false }, 503);

    try {
      await env.EMAIL.send({
        from: "info@sonatoffshore.com",
        to: recipient,
        replyTo,
        subject,
        text,
        ...(attachments.length ? { attachments: attachments.map(({ content, filename, type }) => ({
          content,
          filename: filename.slice(0, 160),
          type,
          disposition: "attachment",
        })) } : {}),
      });
    } catch (error) {
      const code = error?.code || "unknown";
      console.error("Email Service send failed:", code, error?.message || "unknown");
      return response({ ok: false, code }, 502);
    }

    return response({ ok: true });
  },
};
