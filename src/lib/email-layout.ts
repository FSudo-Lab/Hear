/**
 * The Hear layout for emails the app sends itself. It matches the Supabase auth emails in
 * supabase/templates/. Email apps ignore stylesheets and SVG, so it uses tables, inline
 * styles and a logo drawn with table cells.
 */
const FONT =
  "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

export const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const bar = (width: number, height: number, color: string) =>
  `<td valign="middle" style="padding:0 1px;"><div style="width:${width}px;height:${height}px;background:${color};border-radius:${Math.ceil(width / 2)}px;font-size:0;line-height:0;">&nbsp;</div></td>`;

const LOGO = `<table ${TABLE}><tr>
<td valign="middle"><table ${TABLE}><tr>${bar(7, 30, "#1D6FB8")}<td style="width:2px;font-size:0;">&nbsp;</td>${[4, 11, 17, 11, 4].map((height) => bar(3, height, "#3A9BDC")).join("")}<td style="width:2px;font-size:0;">&nbsp;</td>${bar(7, 30, "#1D6FB8")}</tr></table></td>
<td valign="middle" style="padding-left:10px;${FONT}font-size:28px;font-weight:800;letter-spacing:-0.5px;color:#0F2340;line-height:1;">hear</td>
</tr></table>`;

export interface HearEmail {
  title: string;
  /** Opening sentence. Plain text, like every other field: it is escaped here. */
  intro: string;
  /** Facts shown in a highlighted box, such as the case code. */
  details: { label: string; value: string }[];
  paragraphs: string[];
  button: { label: string; href: string };
  /** Small print under the button. */
  note?: string;
}

export function hearEmailHtml({ title, intro, details, paragraphs, button, note }: HearEmail) {
  const href = escapeHtml(button.href);
  const paragraph = (text: string) =>
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#0F2340;">${escapeHtml(text)}</p>`;
  const rows = details
    .map(
      ({ label, value }) =>
        `<p style="margin:0;padding:4px 0;font-size:14px;line-height:1.5;color:#5B6B82;">${escapeHtml(label)}: <strong style="color:#0F2340;word-break:break-word;">${escapeHtml(value)}</strong></p>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
</head>
<body style="margin:0;padding:0;background:#EEF5FB;-webkit-text-size-adjust:100%;">
<table width="100%" ${TABLE} style="background:#EEF5FB;"><tr><td align="center" style="padding:32px 16px;">
<table width="100%" ${TABLE} style="max-width:520px;">
<tr><td style="padding:0 4px 20px;">${LOGO}</td></tr>
<tr><td style="background:#FFFFFF;border:1px solid #D6E4F0;border-radius:16px;overflow:hidden;">
<div style="height:6px;background:#3A9BDC;font-size:0;line-height:0;">&nbsp;</div>
<table width="100%" ${TABLE}><tr><td style="padding:32px;${FONT}">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700;color:#0F2340;">${escapeHtml(title)}</h1>
${paragraph(intro)}
<table width="100%" ${TABLE} style="margin:4px 0 18px;"><tr><td style="padding:10px 16px;background:#EEF5FB;border:1px solid #D6E4F0;border-radius:10px;${FONT}">
${rows}
</td></tr></table>
${paragraphs.map(paragraph).join("\n")}
<table ${TABLE} style="margin:10px 0 20px;"><tr><td align="center" bgcolor="#1D6FB8" style="border-radius:10px;background:#1D6FB8;"><a href="${href}" target="_blank" style="display:inline-block;padding:13px 26px;${FONT}font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:10px;">${escapeHtml(button.label)}</a></td></tr></table>
<p style="margin:0;font-size:13px;line-height:1.6;color:#5B6B82;">If the button does not work, copy this link into your browser:<br>
<a href="${href}" style="color:#1D6FB8;word-break:break-all;">${href}</a></p>
${note ? `<p style="margin:20px 0 0;padding-top:16px;border-top:1px solid #D6E4F0;font-size:13px;line-height:1.6;color:#5B6B82;">${escapeHtml(note)}</p>` : ""}
</td></tr></table>
</td></tr>
<tr><td style="padding:20px 8px 0;${FONT}font-size:12px;line-height:1.6;color:#5B6B82;text-align:center;">Hear · Confidential workplace reporting<br>This is an automatic message. Replies are not read.</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}
