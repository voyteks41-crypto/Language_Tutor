# Language Tutor

Rozmowa głosowa na żywo z nauczycielką AI. Telefon łączy się bezpośrednio z Gemini Live, a twarz animuje karta graficzna telefonu.

| Plik | Rola |
| --- | --- |
| `index.html`, `app.js` | ekran, mikrofon, dźwięk, połączenie, błędy do powtórki |
| `avatar.js` | silnik twarzy (WebGL2) |
| `avatars/` | zdjęcie awatara i plik JSON z punktami twarzy |
| `audio-worklets.js` | nagrywanie 16 kHz i odtwarzanie 24 kHz |
| `api/live-token.js` | jednorazowy token oraz instrukcja nauczyciela |
| `vendor/headaudio/` | rozpoznawanie kształtów ust z dźwięku (HeadAudio, MIT) |

## Zmienne w Vercel

- `GEMINI_API_KEY`: wymagana
- `ACCESS_CODE`: zalecana, kod dla testerów; bez niej każdy, kto zna adres, zużywa Twój limit
- `GEMINI_LIVE_MODEL`: opcjonalna, domyślnie `gemini-4-live`
- `GEMINI_VOICE`: opcjonalna, domyślnie `Kore`
