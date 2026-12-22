/**
 * Opens a centered OAuth popup window synchronously inside a user click gesture
 * so browsers never block it and never load container routes in the popup.
 */
export function openCenteredOAuthPopup(
  windowName = 'wimotek_oauth_popup',
  width = 520,
  height = 680
): Window | null {
  const dualScreenLeft = window.screenLeft ?? window.screenX ?? 0;
  const dualScreenTop = window.screenTop ?? window.screenY ?? 0;
  const viewportWidth =
    window.outerWidth || document.documentElement.clientWidth || window.screen.width || 1280;
  const viewportHeight =
    window.outerHeight || document.documentElement.clientHeight || window.screen.height || 800;

  const left = Math.max(0, Math.round(dualScreenLeft + (viewportWidth - width) / 2));
  const top = Math.max(0, Math.round(dualScreenTop + (viewportHeight - height) / 2));

  const features = [
    `width=${width}`,
    `height=${height}`,
    `left=${left}`,
    `top=${top}`,
    'resizable=yes',
    'scrollbars=yes',
    'status=no',
    'toolbar=no',
    'menubar=no',
    'location=yes',
  ].join(',');

  const popup = window.open('about:blank', windowName, features);
  if (!popup) return null;

  try {
    popup.document.open();
    popup.document.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>wimotek/OAuth</title>
    <style>
      :root { color-scheme: light dark; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", system-ui, sans-serif;
        background: #f8fafc;
        color: #0f172a;
      }
      @media (prefers-color-scheme: dark) {
        body { background: #020617; color: #f1f5f9; }
        .sub { color: #94a3b8; }
      }
      .box { text-align: center; padding: 24px; }
      .title { font-size: 15px; font-weight: 600; margin: 0 0 6px; }
      .sub { font-size: 13px; color: #64748b; margin: 0; }
    </style>
  </head>
  <body>
    <div class="box">
      <p class="title">wimotek/OAuth</p>
      <p class="sub">正在连接统一身份认证中心…</p>
    </div>
  </body>
</html>`);
    popup.document.close();
  } catch {
    // Ignore cross-origin/document write restrictions if browser reuses an existing popup
  }

  try {
    popup.focus();
  } catch {
    // ignore focus errors
  }

  return popup;
}
