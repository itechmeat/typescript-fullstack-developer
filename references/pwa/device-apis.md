# Device APIs: location, camera, sensors, passkeys, payments, hardware

Read this before using a device API. Each section gives when to use it,
detection, the permission flow and the fallback. Support from MDN
browser-compat-data 8.1.14 against Chrome 159, Firefox 162 and Safari
27.3 (2026-12-21); behaviour from MDN, web.dev, developer.chrome.com,
the W3C specifications, passkeys.dev and the WebKit tracking-prevention
page, read the same day. None was run: each needs hardware or a person
answering a prompt.

## Contents

- Rules for every device API
- Support at a glance
- Geolocation
- Camera and microphone
- Sensors and device orientation
- Vibration
- Contact Picker
- Payment Request
- WebAuthn and passkeys
- Bluetooth, USB, NFC, serial and HID

## Rules for every device API

1. All of them need a secure context. Test with `window.isSecureContext`
   when a feature is missing on a staging host.
2. Ask in context: the user presses "Use my location", "Scan", "Connect
   device", then the browser prompt comes. A prompt on page load is
   refused more often and a refusal is often permanent. web.dev's advice:
   ask after a user interaction, only when the user understands why,
   offer an alternative, and use a page-level explanation before the
   browser prompt so a "no" does not block the feature for good.
3. `navigator.permissions.query({ name })` reads the state (`granted`,
   `denied`, `prompt`) without asking. Supported names differ per engine;
   wrap the call in `try`. A feature blocked by Permissions-Policy reports
   `denied` without a prompt.
4. Every API needs a fallback that keeps the task possible: typing an
   address instead of location, a file input instead of the camera, a
   password instead of a passkey.
5. Hardware APIs (Bluetooth, USB, NFC, serial, HID) are Chromium only, except Web Serial, which Firefox has on the desktop behind an add-on.
   WebKit lists Web Bluetooth, Web NFC, WebUSB, WebHID, Web Serial,
   Magnetometer and others as "decided to not yet implement". Do not
   build a product on them unless Chromium-only is acceptable.

## Support at a glance

| API | Chrome / Edge | Chrome Android | Firefox | Safari macOS | Safari iOS |
| --- | --- | --- | --- | --- | --- |
| Geolocation | 5 | 18 | 3.5 | 5 | yes |
| `getUserMedia` | 53 | 53 | 36 | 11 | 11 |
| `MediaRecorder` | 47 | 47 | 25 | 14.1 | 14 |
| Accelerometer, Gyroscope (Generic Sensor) | 67 | 67 | no | no | no |
| `DeviceOrientationEvent` | 7 | 18 | 6 | 17 | 4.2 |
| `DeviceOrientationEvent.requestPermission()` | 152 | 152 | no | no | 14.5 |
| `navigator.vibrate` | 32 | 32 | removed (Firefox 129; disabled on Android) | no | no |
| Contact Picker | no | 80 | no | no | behind a flag |
| `PaymentRequest` | 60 | 53 | behind a flag | 11.1 | 11.3 |
| WebAuthn (`PublicKeyCredential`) | 67 | 70 | 60 | 13 | 13 |
| `getClientCapabilities()` | 133 | 133 | 135 | 17.4 | 17.4 |
| `parseCreationOptionsFromJSON()` | 129 | 129 | 119 | 18.4 | 18.4 |
| Web Bluetooth | 70 (off by default on Linux) | 56 | no | no | no |
| WebUSB | 61 | 61 | no | no | no |
| Web NFC (`NDEFReader`) | no | 89 | no | no | no |
| Web Serial | 89 | 148 (138 to 147: Bluetooth serial only) | 151 desktop (with a site permission add-on) | no | no |
| WebHID | 89 | no | no | no | no |

## Geolocation

1. `navigator.geolocation.getCurrentPosition(ok, error, options)` for one
   reading, `watchPosition` (stop it with `clearWatch`) while the user
   tracks something. The first call prompts.
2. Errors: `code` 1 permission denied (also when Permissions-Policy
   `geolocation` blocks it; default `self`), 2 position unavailable, 3
   timeout. Handle all three in words.
3. Fallback: a field for an address or a place search. Never block the
   app on location.

## Camera and microphone

1. `navigator.mediaDevices.getUserMedia({ video, audio })` prompts.
   `navigator.mediaDevices` is `undefined` in an insecure context.
   Constraints with `exact`, `min` or `max` reject with
   `OverconstrainedError` without a prompt; prefer `ideal`.
2. Errors to handle: `NotAllowedError` (refused or blocked by
   Permissions-Policy `camera` or `microphone`), `NotFoundError` (no
   device), `NotReadableError` (in use by another app).
3. Stop every track (`track.stop()`) when done; the camera light stays
   on otherwise.
4. `enumerateDevices()` hides labels until a permission is granted.
5. For "take a photo and upload it", a file input
   (`<input type="file" accept="image/*">`) is enough and is the fallback
   for everything else: the system chooser offers the camera where the
   platform has one.

## Sensors and device orientation

1. Generic Sensor classes (`Accelerometer`, `Gyroscope`,
   `AbsoluteOrientationSensor`, `LinearAccelerationSensor`) exist only in
   Chromium; the W3C draft notes that other engines have concerns. The
   `frequency` option is a request, not a promise.
2. `deviceorientation` and `devicemotion` events work in every engine.
   On iOS they need `DeviceOrientationEvent.requestPermission()` (and the
   `DeviceMotionEvent` one) from a user gesture; Chrome 152 also has
   these methods. Check for the method before calling it.
3. Permissions-Policy names: `accelerometer`, `gyroscope`, `magnetometer`.
4. Fallback: buttons or drag for what the motion controls.

## Vibration

`navigator.vibrate(pattern)` works in Chromium on Android only, needs a
user gesture there, and does nothing on iOS, in Firefox (removed in 129
on desktop, disabled on Android) and in Safari. Use it only as an extra
signal next to a visible or audible one.

## Contact Picker

`navigator.contacts.select(["name", "email", "tel"], { multiple })` from
a gesture, top-level page only: Chrome on Android 80 and later. Detect
`"contacts" in navigator && "ContactsManager" in window`. Fallback: typed
fields with `autocomplete="email"` and `"tel"`.

## Payment Request

1. `new PaymentRequest(methods, details)`, `canMakePayment()`, then
   `show()` from a click; `show()` once per instance. Permissions-Policy
   `payment`.
2. Safari supports Apple Pay through it (`https://apple.com/apple-pay`);
   Chromium supports payment apps that register for it. Firefox has it
   only behind a flag.
3. Prefer the payment provider's own SDK, and keep a normal card form as
   the fallback. Never cache payment pages
   in the worker.

## WebAuthn and passkeys

1. Passkeys are the default for sign-in where the server supports
   WebAuthn: phishing-resistant, no password to leak. Keep another way in
   (a recovery email or a second passkey).
2. Detect: `window.PublicKeyCredential`, then
   `PublicKeyCredential.getClientCapabilities()` (Chrome 133, Firefox
   135, Safari 17.4): `passkeyPlatformAuthenticator`, `conditionalGet`.
3. Registration: the server sends options; the page passes them to
   `navigator.credentials.create({ publicKey })` and returns
   `credential.toJSON()`. `PublicKeyCredential.parseCreationOptionsFromJSON()`
   (Chrome 129, Firefox 119, Safari 18.4) turns the server's JSON into
   options without hand-written base64 code; fall back to a small decoder
   for older engines.
4. Sign-in with autofill: an input with `autocomplete="username webauthn"`
   and `navigator.credentials.get({ publicKey, mediation: "conditional" })`
   started on page load; it waits until the user picks a passkey in the
   autofill list. Check `conditionalGet` first.
5. The relying party id is the site's domain or a registrable suffix of
   it (`example.com` for `login.example.com`), never a public suffix.
6. `PublicKeyCredential.signalUnknownCredential()` (Chrome 132, Safari 26)
   tells the password manager a passkey was deleted on the server.
7. Verification of the response happens on the server with a maintained
   library; never accept a credential the server did not verify.

## Bluetooth, USB, NFC, serial and HID

1. Flows: `navigator.bluetooth.requestDevice({ filters })`,
   `navigator.usb.requestDevice({ filters })`,
   `navigator.serial.requestPort({ filters })`, `new NDEFReader().scan()`.
   Each needs a user gesture and shows a chooser; afterwards
   `getDevices()` (USB, HID) or `getPorts()` (serial) return devices already
   granted. `bluetooth.getDevices()` is behind a flag: the user chooses again.
2. Permissions-Policy names: `bluetooth`, `usb`, `serial`, `hid`.
3. Filter by vendor and product ids or service UUIDs; never ask for all
   devices in production.
4. Web Bluetooth on Linux is off by default; Web Serial on Android is
   complete since Chrome 148 (138 to 147: only over Bluetooth serial); Firefox 151 has Web Serial on
   desktop behind a generated site-permission add-on the user installs.
5. Fallback: a native companion app, or instructions to use a supported
   browser. Detect with `"bluetooth" in navigator` and so on; types for
   `bluetooth`, `usb` and `NDEFReader` are not in TypeScript 7.1.2's lib
   (`serial` is).
