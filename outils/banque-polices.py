"""La banque de polices de l'outil de charte (charte.html, étape « Les lettres »).
Télécharge chaque police depuis npm (Fontsource, polices Google sous licence libre), une seule graisse,
alphabets latin et latin étendu, dans polices/banque/, et écrit polices/banque.css.
Pour ajouter une police : l'ajouter ici ET dans la liste FONTS de charte.html, puis
    python3 outils/banque-polices.py"""
import io, json, pathlib, tarfile, urllib.request

RACINE = pathlib.Path(__file__).resolve().parent.parent
DOSSIER = RACINE / "polices" / "banque"
POIDS = [600, 700, 500, 400, 800, 900, 300]   # la graisse préférée, dans l'ordre
# identifiant Fontsource, nom de la famille
POLICES = [
    ("inter", "Inter"), ("poppins", "Poppins"), ("montserrat", "Montserrat"), ("manrope", "Manrope"), ("dm-sans", "DM Sans"), ("outfit", "Outfit"), ("raleway", "Raleway"),
    ("playfair-display", "Playfair Display"), ("bodoni-moda", "Bodoni Moda"), ("marcellus", "Marcellus"), ("cinzel", "Cinzel"), ("italiana", "Italiana"), ("libre-caslon-text", "Libre Caslon Text"),
    ("fraunces", "Fraunces"), ("lora", "Lora"), ("dm-serif-display", "DM Serif Display"), ("bitter", "Bitter"), ("zilla-slab", "Zilla Slab"), ("abril-fatface", "Abril Fatface"),
    ("pacifico", "Pacifico"), ("dancing-script", "Dancing Script"), ("kalam", "Kalam"), ("satisfy", "Satisfy"), ("sacramento", "Sacramento"), ("amatic-sc", "Amatic SC"),
    ("oswald", "Oswald"), ("bebas-neue", "Bebas Neue"), ("anton", "Anton"), ("barlow-condensed", "Barlow Condensed"), ("fjalla-one", "Fjalla One"), ("league-gothic", "League Gothic"),
    ("comfortaa", "Comfortaa"), ("baloo-2", "Baloo 2"), ("nunito", "Nunito"), ("quicksand", "Quicksand"), ("fredoka", "Fredoka"),
    ("lobster", "Lobster"), ("righteous", "Righteous"), ("alfa-slab-one", "Alfa Slab One"), ("syne", "Syne"), ("unbounded", "Unbounded"), ("limelight", "Limelight"),
]
PLAGES = {
    "latin-ext": "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
    "latin": "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
}

def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "polices"}), timeout=60).read()

DOSSIER.mkdir(parents=True, exist_ok=True)
css = ["/* La banque de polices de l'outil de charte (licence SIL Open Font License), générée par outils/banque-polices.py */"]
total = 0
for ident, famille in POLICES:
    info = json.loads(get(f"https://registry.npmjs.org/@fontsource/{ident}/latest"))
    paquet = tarfile.open(fileobj=io.BytesIO(get(info["dist"]["tarball"])))
    noms = set(paquet.getnames())
    poids = next(p for p in POIDS if f"package/files/{ident}-latin-{p}-normal.woff2" in noms)
    for sous in ("latin-ext", "latin"):
        chemin = f"package/files/{ident}-{sous}-{poids}-normal.woff2"
        if chemin not in noms:
            continue
        fichier = f"{ident}-{sous}-{poids}.woff2"
        donnees = paquet.extractfile(chemin).read()
        (DOSSIER / fichier).write_bytes(donnees); total += len(donnees)
        # une seule graisse par police : elle sert pour toutes les graisses demandées, sans faux gras
        css.append(f"@font-face{{font-family:'{famille}';font-style:normal;font-weight:100 900;font-display:swap;src:url(banque/{fichier}) format('woff2');unicode-range:{PLAGES[sous]}}}")
    print(f"{famille} ({poids})")
(RACINE / "polices" / "banque.css").write_text("\n".join(css) + "\n", encoding="utf-8")
print(f"{len(POLICES)} polices, {total // 1024} Ko, polices/banque.css écrit")
