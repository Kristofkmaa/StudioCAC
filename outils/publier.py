"""Prépare un site à mettre en ligne sur Cloudflare (commande de construction des projets Workers).

    python3 outils/publier.py
        Le site de Saitora entier (projet « saitora »). Copie le dépôt dans _site/ SANS les fichiers
        internes : notes (ETAT.md, NOTES.md, style.md, CLAUDE.md…), outils, scripts Python, réglages
        des assistants (.claude, .agents) et sources du labo. Les adresses ne changent pas.
        Cloudflare : commande de construction « python3 outils/publier.py », assets dans « _site ».

    python3 outils/publier.py --client <nom>
        Le site d'un seul client (son projet à lui). Le contenu de clients/<nom>/ va à la racine de
        _site/ (clients/<nom>/index.html devient _site/index.html), sans ses fichiers internes
        (NOTES.md, style.md, style.json, charte*.pdf, wrangler.jsonc, le dossier serveur/…). Les fichiers communs qu'il
        utilise hors de son dossier (les polices de ../../polices/) sont copiés avec lui et ses liens
        corrigés. Un _headers est écrit (protections de base, adresses de test non indexées).
        Cloudflare : dossier racine « clients/<nom> », construction « python3 ../../outils/publier.py --client <nom> ».

    python3 outils/publier.py --client <nom> --reglages
        Écrit clients/<nom>/wrangler.jsonc à partir du modèle outils/hebergement/wrangler-client.jsonc
        (à faire une fois, avant de créer son projet Cloudflare). Voir guides/comptes-cloudflare-stripe.md.
"""
import argparse, fnmatch, os, pathlib, posixpath, re, shutil, sys

RACINE = pathlib.Path(__file__).resolve().parent.parent
SORTIE = RACINE / "_site"
MODELE = RACINE / "outils" / "hebergement" / "wrangler-client.jsonc"

# --- site entier ---------------------------------------------------------------------------
# dossiers jamais publiés (chemins depuis la racine du dépôt)
DOSSIERS = {"outils", "labo/sources", "node_modules", "_site"}
# fichiers jamais publiés, où qu'ils soient
MOTIFS = ["*.md", "*.py", "*.pyc", "CNAME", ".nojekyll", "skills-lock.json", "wrangler.*"]
# fichiers publiés même s'ils ressemblent à des fichiers internes
GARDER = set()

# --- site d'un client : en plus des règles ci-dessus, ces fichiers de son dossier restent internes
MOTIFS_CLIENT = MOTIFS + ["style.json", "charte*.pdf", "_headers"]
# serveur/ : le programme côté serveur du client (lu par Cloudflare, jamais servi comme fichier)
DOSSIERS_CLIENT = {"_site", "node_modules", "sources", "serveur"}
# fichiers texte où l'on cherche les liens vers l'extérieur du dossier du client
TEXTES = {".html", ".htm", ".css", ".js", ".mjs", ".json", ".webmanifest", ".svg", ".xml", ".txt"}
# un chemin relatif qui remonte (../), entre guillemets, parenthèses, après = ou une virgule (srcset)
LIEN_QUI_REMONTE = re.compile(r"""(?<=["'`(=,\s])((?:\./)?(?:\.\./)+[^"'`()\s,<>?#]+)""")
URL_CSS = re.compile(r"""url\(\s*["']?([^"')]+?)["']?\s*\)|@import\s+["']([^"']+)["']""")


def publie(rel: str) -> bool:
    parts = rel.split("/")
    if any(p.startswith(".") for p in parts):            # .git, .claude, .agents, .gitignore…
        return False
    if any(rel == d or rel.startswith(d + "/") for d in DOSSIERS):
        return False
    if len(parts) > 2 and parts[0] == "clients" and parts[2] == "serveur":   # programme d'un client
        return False
    if rel in GARDER:
        return True
    return not any(fnmatch.fnmatch(parts[-1], m) for m in MOTIFS)


def publie_client(rel: str) -> bool:
    """rel : chemin depuis le dossier du client."""
    parts = rel.split("/")
    if any(p.startswith(".") for p in parts):
        return False
    if any(rel == d or rel.startswith(d + "/") for d in DOSSIERS_CLIENT):
        return False
    return not any(fnmatch.fnmatch(parts[-1], m) for m in MOTIFS_CLIENT)


def vider_sortie():
    if SORTIE.exists():
        shutil.rmtree(SORTIE)


def copier_arbre(source: pathlib.Path, garde) -> list:
    """Copie source/ dans _site/ en ne gardant que ce que garde(rel) accepte ; rend les chemins copiés."""
    copies = []
    for dossier, sous, fichiers in os.walk(source):
        d = pathlib.Path(dossier)
        rel_d = d.relative_to(source).as_posix()
        rel_d = "" if rel_d == "." else rel_d + "/"
        sous[:] = sorted(s for s in sous if garde(rel_d + s))  # on ne descend pas dans les dossiers exclus
        for f in sorted(fichiers):
            rel = rel_d + f
            if not garde(rel):
                continue
            cible = SORTIE / rel
            cible.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(d / f, cible)
            copies.append(rel)
    return copies


def bilan(n: int):
    poids = sum(p.stat().st_size for p in SORTIE.rglob("*") if p.is_file())
    print(f"_site/ prêt : {n} fichiers, {poids // (1024 * 1024)} Mo")


def site_entier():
    vider_sortie()
    bilan(len(copier_arbre(RACINE, publie)))


# --- site d'un client ----------------------------------------------------------------------

def site_client(nom: str):
    dossier = RACINE / "clients" / nom
    if not (dossier / "index.html").is_file():
        sys.exit(f"Pas de site client ici : clients/{nom}/index.html n'existe pas.")
    prefixe = f"clients/{nom}/"
    vider_sortie()
    copies = copier_arbre(dossier, publie_client)

    externes = {}      # chemin dans le dépôt -> chemin dans _site
    a_traiter = []     # fichiers communs copiés, à parcourir à leur tour (CSS des polices…)
    manquants = []

    def placer(rel_depot: str, depuis: str) -> str | None:
        """Rend le chemin dans _site du fichier rel_depot, en le copiant s'il est hors du dossier client."""
        if rel_depot.startswith(prefixe):
            rel = rel_depot[len(prefixe):]
            return rel if (SORTIE / rel).is_file() else None
        if rel_depot in externes:
            return externes[rel_depot]
        src = RACINE / rel_depot
        if not src.is_file() or not publie(rel_depot):
            manquants.append(f"{depuis} -> {rel_depot}")
            return None
        if (SORTIE / rel_depot).exists():
            sys.exit(f"Conflit : {rel_depot} existe déjà dans le dossier du client et hors de lui.")
        (SORTIE / rel_depot).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, SORTIE / rel_depot)
        externes[rel_depot] = rel_depot
        if src.suffix.lower() == ".css":
            a_traiter.append(rel_depot)
        return rel_depot

    # 1. les fichiers du client : corriger les liens qui sortent de son dossier
    for rel in copies:
        if pathlib.Path(rel).suffix.lower() not in TEXTES:
            continue
        chemin = SORTIE / rel
        try:
            texte = chemin.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        dossier_depot = posixpath.dirname(prefixe + rel)
        dossier_site = posixpath.dirname(rel)

        def remplacer(m):
            lien = m.group(1)
            cible_depot = posixpath.normpath(posixpath.join(dossier_depot, lien))
            if cible_depot.startswith(prefixe) or cible_depot.startswith(".."):
                if cible_depot.startswith(".."):
                    manquants.append(f"{rel} -> {lien} (hors du dépôt)")
                return lien
            if cible_depot.endswith((".html", "/")) or (RACINE / cible_depot).is_dir():
                # une page de Saitora : lien vers saitora.fr
                return "https://saitora.fr/" + cible_depot.removesuffix("index.html")
            place = placer(cible_depot, rel)
            if place is None:
                return lien
            return posixpath.relpath(place, dossier_site or ".")

        nouveau = LIEN_QUI_REMONTE.sub(remplacer, texte)
        if nouveau != texte:
            chemin.write_text(nouveau, encoding="utf-8")

    # 2. les fichiers communs copiés (feuilles des polices) : copier ce qu'ils chargent, mêmes chemins
    while a_traiter:
        rel = a_traiter.pop()
        texte = (RACINE / rel).read_text(encoding="utf-8")
        for m in URL_CSS.finditer(texte):
            lien = (m.group(1) or m.group(2) or "").strip()
            if not lien or re.match(r"^(data:|https?:|//|#|/)", lien):
                continue
            lien = re.split(r"[?#]", lien)[0]
            cible = posixpath.normpath(posixpath.join(posixpath.dirname(rel), lien))
            placer(cible, rel)

    # 3. _headers : protections de base, adresses de test non indexées, puis celui du client s'il en a un
    entetes = (RACINE / "outils" / "hebergement" / "_headers-client").read_text(encoding="utf-8")
    entetes = entetes.replace("<nom>", nom)
    propre = dossier / "_headers"
    if propre.is_file():
        entetes += "\n# Réglages propres au client (clients/" + nom + "/_headers)\n" + propre.read_text(encoding="utf-8")
    (SORTIE / "_headers").write_text(entetes, encoding="utf-8")

    for m in manquants:
        print("Attention, lien vers un fichier introuvable :", m)
    print(f"Site du client « {nom} » : {len(copies)} fichiers à lui, {len(externes)} fichiers communs (polices…)")
    bilan(len(copies) + len(externes) + 1)


def reglages(nom: str):
    dossier = RACINE / "clients" / nom
    if not dossier.is_dir():
        sys.exit(f"Le dossier clients/{nom} n'existe pas.")
    if not re.fullmatch(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", nom):
        sys.exit("Le nom doit être en minuscules, chiffres et tirets (c'est aussi le nom du projet Cloudflare).")
    cible = dossier / "wrangler.jsonc"
    if cible.exists():
        sys.exit(f"{cible.relative_to(RACINE)} existe déjà : rien changé.")
    cible.write_text(MODELE.read_text(encoding="utf-8").replace("<nom>", nom), encoding="utf-8")
    print(f"Écrit : {cible.relative_to(RACINE)} (projet Cloudflare « {nom} »)")


def main():
    p = argparse.ArgumentParser(description="Prépare _site/ pour Cloudflare.")
    p.add_argument("--client", help="nom du dossier dans clients/ : ne prépare que ce site")
    p.add_argument("--reglages", action="store_true", help="écrit clients/<nom>/wrangler.jsonc depuis le modèle")
    a = p.parse_args()
    if a.reglages:
        if not a.client:
            sys.exit("--reglages va avec --client <nom>.")
        reglages(a.client)
    elif a.client:
        site_client(a.client)
    else:
        site_entier()


if __name__ == "__main__":
    main()
