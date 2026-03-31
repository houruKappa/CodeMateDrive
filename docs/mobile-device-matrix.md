# Mobile Device Compatibility Matrix

This matrix captures current MVP support for mobile advanced features.

## Legend

- Full: Works in expected production-like flow.
- Partial: Works with fallback or platform limits.
- No: Not supported.

## Browser / Platform Coverage

| Feature | Android Chrome (PWA installed) | Android Chrome (tab) | iOS Safari (tab) | iOS PWA (home screen) |
|---|---|---|---|---|
| File import (picker) | Full | Full | Full | Full |
| File export (Web Share files) | Full | Full | Partial (depends on iOS version) | Partial (depends on iOS version) |
| File export fallback (download link) | Full | Full | Full | Full |
| Camera capture (capture input) | Full | Full | Partial (OS/browser prompt dependent) | Partial |
| Share Target inbound files | Partial (Launch Queue / browser dependent) | No | No | No |
| Biometric unlock (WebAuthn) | Full (supported devices) | Full | Partial (platform constraints) | Partial |

## Runtime Fallback Strategy

- If Share Target ingestion is unavailable, users can import from picker.
- If Web Share file export is unavailable, app falls back to direct download.
- If camera capture is unavailable, app still supports manual file import.
- If WebAuthn is unavailable, biometric controls are disabled and users continue without biometric lock.

## Validation Checklist

1. Install PWA on Android Chrome and test import/export/camera/share target.
2. Test iOS Safari + iOS PWA for import/export and biometric behavior.
3. Confirm capability matrix values in Profile screen match actual browser capabilities.
4. Verify fallback messages are shown when a capability is unavailable.
