# Vendored browser libraries

| File | Package | Version | Licence | Why |
|---|---|---|---|---|
| `zxing-library-0.21.3.min.js` | [`@zxing/library`](https://www.npmjs.com/package/@zxing/library) (`umd/index.min.js`, unmodified) | 0.21.3 | MIT (see the package) | Barcode/QR decoding **in the browser** for "Scan IMEI" when the browser has no native `BarcodeDetector` (e.g. Safari on iPhone). Loaded only on demand, served by qm-web from its own origin; no frame or image leaves the device. |

| `qrcode-generator-1.4.4.min.js` | [`qrcode-generator`](https://www.npmjs.com/package/qrcode-generator) (`qrcode.js`, unmodified; not minified, named `.min.js` for the server's file pattern) | 1.4.4 | MIT | QR codes on vouchers and trade-in orders, generated in the browser from the verification URL. Loaded on demand. |
| `html2pdf-0.10.3.bundle.min.js` | [`html2pdf.js`](https://www.npmjs.com/package/html2pdf.js) (`dist/html2pdf.bundle.min.js`, unmodified; bundles html2canvas and jsPDF) | 0.10.3 | MIT | "Download PDF" of printable documents, rendered in the browser. Loaded only when a PDF is requested. |

Integrity: every file's `sha256sum` must equal its line in
`apps/web/vendor/SHA256SUMS` (checked by `tests/unit/imei.test.ts`).
