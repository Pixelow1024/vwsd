# VW Brand Checker

Narzędzie do weryfikacji zgodności materiałów reklamowych z CI **Volkswagen Samochody Dostawcze**.
Analiza działa w całości po stronie przeglądarki (pixel-level color matching w canvasie) — **nie wymaga klucza API ani żadnej płatnej usługi**.

---

## Jak postawić na Vercel (≈ 10 minut, bez programowania)

### Krok 1 — Wgraj projekt na GitHub

1. Wejdź na [github.com](https://github.com) → zaloguj się lub załóż konto.
2. Kliknij zielony przycisk **New** (w lewym górnym rogu, obok listy repozytoriów).
3. Nazwa repo: `vw-brand-checker` → wybierz **Public** albo **Private** (obojętne, Vercel oba obsługuje) → **Create repository**.
4. Na stronie pustego repo kliknij link **uploading an existing file** (jest w środku szarej ramki z instrukcją).
5. Przeciągnij **cały folder z tymi plikami** (albo zaznacz wszystkie pliki i foldery w środku i wrzuć je razem) → na dole kliknij **Commit changes**.
   - Ważne: wrzuć **zawartość** folderu (czyli `app/`, `public/`, `package.json`, `next.config.js`, `README.md`, `.gitignore`), nie sam folder jako taki.

### Krok 2 — Podłącz Vercel

1. Wejdź na [vercel.com](https://vercel.com) → zaloguj się przez **Continue with GitHub**.
2. Kliknij **Add New → Project**.
3. Z listy repozytoriów wybierz `vw-brand-checker` → **Import**.
4. Framework Preset: **Next.js** (wykryje automatycznie — nic nie zmieniaj).
5. Kliknij **Deploy**.

### Krok 3 — Gotowe

Po ~2 minutach Vercel pokaże link (np. `vw-brand-checker.vercel.app`).
To jest gotowa strona — możesz ją dać klientowi albo wysłać dalej.

---

## Jak zaktualizować checker

Jeśli Paweł przyśle nową wersję pliku HTML:

1. Powiedz Claude: "mam nową wersję vw-brand-checker, podmień w moim projekcie" i wrzuć nowy HTML.
2. Nowe pliki wgraj na GitHub (ten sam sposób co w Kroku 1 punkt 4) → **Commit changes**.
3. Vercel automatycznie przebuduje stronę w ciągu 2 minut.

---

## Struktura projektu (co jest w folderze)

```
vw-brand-checker/
├── app/
│   ├── globals.css       ← style i fonty VW Head
│   ├── layout.js         ← szkielet HTML + tytuł strony
│   └── page.js           ← cały interfejs i logika checkera
├── public/
│   └── fonts/            ← VW Head Regular + Bold (.otf)
├── package.json          ← lista zależności (Next.js, React)
├── next.config.js        ← konfiguracja Next.js (pusta, wystarczy)
├── .gitignore            ← pliki pomijane przez Git
└── README.md             ← ten plik
```

---

## Uruchomienie lokalne (opcjonalne, nie jest potrzebne do deploya)

Jeśli kiedyś chciałbyś odpalić to na swoim komputerze:

```bash
npm install   # jednorazowo — pobiera zależności
npm run dev   # uruchamia serwer pod http://localhost:3000
```

Wymaga [Node.js 18+](https://nodejs.org/) zainstalowanego na komputerze.

---

## Jak to działa (techniczny skrót)

- Wgrywasz grafikę → przeglądarka rysuje ją w `<canvas>` i analizuje piksele.
- Porównuje kolory z paletą VW CI (Dark Blue, New Horizon, Digital Cobalt, eye-catchery itd.).
- Wykrywa logo, ruchomą linię, eye-catchery, zgodność typografii, kontrast.
- Zwraca raport z oceną i szczegółami naruszeń.

Cała analiza lokalnie — nic nie leci do żadnego serwera. Prywatność materiałów klienta zachowana.
