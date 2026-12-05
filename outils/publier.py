"""Prépare le site à mettre en ligne sur Cloudflare (commande de construction du projet) :
    python3 outils/publier.py
Copie le dépôt dans _site/ SANS les fichiers internes : notes (ETAT.md, NOTES.md, style.md, CLAUDE.md…),
outils, scripts Python, réglages des assistants (.claude, .agents) et sources du labo.
Le site garde exactement les mêmes adresses ; seuls ces fichiers internes ne sont plus servis.
Cloudflare : commande de construction « python3 outils/publier.py », dossier de sortie « _site »."""
import fnmatch, os, pathlib, shutil

RACINE = pathlib.Path(__file__).resolve().parent.parent
SORTIE = RACINE / "_site"

# dossiers jamais publiés (chemins depuis la racine du dépôt)
DOSSIERS = {"outils", "labo/sources", "node_modules", "_site"}
# fichiers jamais publiés, où qu'ils soient
MOTIFS = ["*.md", "*.py", "*.pyc", "CNAME", ".nojekyll", "skills-lock.json", "wrangler.*"]
# fichiers publiés même s'ils ressemblent à des fichiers internes
GARDER = set()


def publie(rel: str) -> bool:
    parts = rel.split("/")
    if any(p.startswith(".") for p in parts):            # .git, .claude, .agents, .gitignore…
        return False
    if any(rel == d or rel.startswith(d + "/") for d in DOSSIERS):
        return False
    if rel in GARDER:
        return True
    return not any(fnmatch.fnmatch(parts[-1], m) for m in MOTIFS)


def main():
    if SORTIE.exists():
        shutil.rmtree(SORTIE)
    n = poids = 0
    for dossier, sous, fichiers in os.walk(RACINE):
        d = pathlib.Path(dossier)
        rel_d = d.relative_to(RACINE).as_posix()
        rel_d = "" if rel_d == "." else rel_d + "/"
        sous[:] = [s for s in sous if publie(rel_d + s)]   # on ne descend pas dans les dossiers exclus
        for f in fichiers:
            rel = rel_d + f
            if not publie(rel):
                continue
            cible = SORTIE / rel
            cible.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(d / f, cible)
            n += 1
            poids += cible.stat().st_size
    print(f"_site/ prêt : {n} fichiers, {poids // (1024 * 1024)} Mo")


if __name__ == "__main__":
    main()
