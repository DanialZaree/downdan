# Privacy Policy for danDown Browser Extension

**Last updated:** December 6, 2026

The **danDown Download Manager Integration** browser extension does **not** collect, store, sell, or transmit any personal or user data to the developer or any third-party servers.

## How Data Is Handled Locally

All functionality operates strictly on your local device:

- **Download Interception (`downloads`, `webRequest`):** When enabled, the extension inspects download URLs and response headers locally in your browser solely to detect downloadable media streams, resolve filenames, and hand the download off to your local danDown desktop application.
- **Session Cookies (`cookies`):** When handing off a download to danDown, cookies for that specific URL (and browser session cookies when cookie sync is enabled) are sent **only** to your local danDown desktop app over loopback (`http://127.0.0.1:17890`) so authenticated downloads succeed. Cookies never leave your computer.
- **Extension Settings (`storage`):** Your preferences (auto-intercept, capture dialog, floating media button, ignored domains/extensions, and remembered save folders) are saved locally in `chrome.storage.local` and `chrome.storage.session`.
- **On-Demand Page Links (`activeTab`, `tabs`, `scripting`, `contextMenus`):** Page URLs and hyperlinks are read only when you trigger a capture, context menu action, or batch link grabber.

## Third-Party Sharing & Analytics

- **No analytics or tracking:** The extension contains no telemetry, advertising SDKs, or tracking scripts.
- **No external servers:** The extension communicates exclusively with your local danDown desktop application on `127.0.0.1:17890`.

## Contact

If you have questions about this privacy policy, please open an issue at:
https://github.com/DanialZaree/downdan/issues
