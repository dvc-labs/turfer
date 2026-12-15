// The page that staging and production show until the app is there. Static
// text only: nothing a visitor sends ends up in it.
import type { Assets } from "./assets.ts";

export function comingSoonPage(assets: Pick<Assets, "stylesheet" | "preload">): string {
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="dark">
<title>Turfer · binnenkort</title>
<link rel="preload" href="${assets.preload}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assets.stylesheet}">
</head>
<body>
<main>
<p class="label">Binnenkort</p>
<h1>Turfer</h1>
<p>Je busritten turven, op één plek.</p>
</main>
<footer>
<p>Niet van of verbonden aan De Lijn.</p>
</footer>
</body>
</html>
`;
}
