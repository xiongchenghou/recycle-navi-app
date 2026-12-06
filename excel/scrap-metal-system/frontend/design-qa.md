# Login showcase design QA

## Visual source of truth

- Split scene: `/Users/kuma/recycle-navi/scrap-metal-system/excel/Codex 图像 2026年9月9日 15_13_35.png`
- Sculpture scene: `/Users/kuma/recycle-navi/scrap-metal-system/excel/Codex 图像 2026年9月9日 15_13_39.png`
- City scene: `/Users/kuma/recycle-navi/scrap-metal-system/excel/Codex 图像 2026年9月9日 15_13_42.png`

The supplied screenshots are the sole visual source of truth. The existing login form behavior, localization, public branding request, public market-board request, password visibility control, remember-login-ID behavior, and authentication flow remain live.

## Comparison setup

- Browser: Chromium through the existing local Playwright session
- Reference viewport: 1627 × 967 CSS pixels, scale 1
- State: Chinese locale, populated login ID and password, remember-login-ID selected
- Deterministic scene selection: development-only `?authScene=split|sculpture|city`
- Prototype URL: `http://127.0.0.1:4178/login`

## Comparison evidence

- Split: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/compare-final-split.jpg`
- Sculpture: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/compare-final-sculpture.jpg`
- City: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/compare-final-city.jpg`
- Short Mac viewport with manual controls: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/manual-switch-split-mac-1440x820.png`
- English short Mac viewport: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/english-split-mac-1440x820.png`
- English 1024 px compact city scene: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/english-city-1024x900.png`
- English 390 px mobile scene: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-scenes-v2/english-mobile-390x844.png`
- Split day/night comparison at 1440 × 820: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-theme-v3/theme-comparison-split-2880x820.png`
- Sculpture day/night comparison at 1440 × 820: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-theme-v3/theme-comparison-sculpture-2880x820.png`
- City day/night comparison at 1440 × 820: `/Users/kuma/Documents/Codex/2026-09-09/login-three-layouts-coordination/outputs/login-theme-v3/theme-comparison-city-2880x820.png`

Each comparison places the supplied reference and the implementation screenshot side by side at the same viewport and form state.

## Findings and correction history

1. The first implementation treated all three scenes as variants of one rounded-card composition. It also omitted or displaced the slogan. Corrected by giving each scene its reference-specific grid, form treatment, slogan position, language control, and market footer.
2. Split now uses the luminous centre aisle, vertically stacked brand and slogan, unboxed 360 px login form, and dark market strip.
3. Sculpture now uses the editorial light field, left-aligned unboxed form, right-side metal loop, top-right slogan, underline language selector, and transparent market footer.
4. City now uses the dark skyline hero, top-centred slogan, borderless horizontal login rail, and dark market footer.
5. The authentication-only red brand asset replaces the unrelated blue global mark without changing the rest of the product branding.
6. Light-scene headings were initially inheriting the dark theme's heading token. Scene-local heading variables now keep split and sculpture headings dark while city remains light.
7. Responsive checks show no document-width overflow, clipped localized labels, market-row overlap, or unexpected wrapping. Quiet password/PIN screens use a two-column market grid at 375/390; immersive scenes use the compact layout through 1199 px and the four-column desktop footer from 1200 px.
8. The rotating scene interval is 60 seconds. Rotation pauses while the document is hidden, stops after operator interaction, and is disabled for reduced-motion preference.
9. Previous/next controls switch the three compositions in both directions without remounting or clearing the login form. A manual switch freezes automatic rotation so the operator's selection remains stable.
10. Short desktop checks at 1440 × 820 and 1280 × 720 keep the form and full market footer inside the viewport for all three scenes. Split and sculpture use height-only compact spacing below 881 px without changing the 1627 × 967 reference composition.
11. The login copy was audited across all three scenes and Chinese, Japanese, and English. The first-login hints are concise and remain on one line; headings, subtitles, remember-ID labels, buttons, metal names, prices, site copy, and concept copy are neither clipped nor unexpectedly wrapped.
12. The final browser matrix covers 12 viewports (375, 390, 768, 901, 1024, 1199, 1200, 1280, 1440, 1599, 1600, and 1627 CSS pixels), three scenes, and three locales: 108 combinations, with zero detected text-wrap, horizontal-overflow, footer-clipping, or desktop-overlap failures.
13. Light and dark mode now select genuinely different photographic assets for every scene. Split uses a bright daytime warehouse versus the original night warehouse; sculpture uses the original daylight studio versus a new navy night studio; city uses a new clear daytime Tokyo skyline versus the original night skyline. No scene relies on a brightness filter to simulate the opposite time of day.
14. A supplemental light/dark matrix covers 1440 × 820, 1280 × 720, 390 × 844, and 375 × 844 across all three scenes and all three locales: 72 combinations, with zero detected theme-source mismatch, text wrap, horizontal overflow, footer clipping, or form/footer overlap.
15. Full-frame light/dark difference measurements at 1440 × 820 produce mean luma differences of 99.86 for split, 142.83 for sculpture, and 107.28 for city on an 8-bit 0–255 scale, confirming that the paired states are materially different rather than near-identical overlays.
16. Targeted WCAG contrast checks pass at or above 4.5:1 for the primary button (4.99:1), field text (15.65:1), light/dark language controls (7.91:1 / 15.47:1), and the light/dark secondary text surfaces used by split (5.65:1 / 9.81:1), sculpture (7.03:1 / 11.97:1), and city (5.31:1 / 11.57:1).

Final result: passed
