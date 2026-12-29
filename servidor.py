"""Servidor local do PointRead. Uso: python3 servidor.py [porta]

Serve o site e a mesma voz neural da Vercel (api/voz.py), se este Python tiver o que está em
requirements.txt e os arquivos do modelo estiverem na pasta voz/ (veja o README). Sem isso,
a voz roda no navegador. A avaliação da leitura usa a GEMINI_API_KEY do arquivo .env.
"""
import functools
import http.server
import importlib.util
import os
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent


def ler_env():
    """Lê o .env (se existir) sem trocar o que já foi definido no terminal."""
    arquivo = AQUI / ".env"
    for linha in arquivo.read_text(encoding="utf-8").splitlines() if arquivo.exists() else []:
        nome, igual, valor = linha.partition("=")
        if igual and not nome.lstrip().startswith("#"):
            os.environ.setdefault(nome.strip(), valor.strip().strip("\"'"))


def modulo(nome: str):
    spec = importlib.util.spec_from_file_location(f"{nome}_api", AQUI / "api" / f"{nome}.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


ler_env()
voz, leitura = modulo("voz"), modulo("leitura")
API = {"/api/voz": voz.handler, "/api/leitura": leitura.handler}


class Servidor(voz.handler, leitura.handler, http.server.SimpleHTTPRequestHandler):
    def _api(self):
        return API.get(self.path.split("?")[0])

    def do_GET(self):
        api = self._api()
        if api:
            api.do_GET(self)
        elif any(p.startswith(".") for p in Path(self.translate_path(self.path)).relative_to(AQUI).parts):
            self.send_error(404)  # .env e .git não são do site
        else:
            http.server.SimpleHTTPRequestHandler.do_GET(self)

    def do_HEAD(self):
        self.send_error(405)

    def do_POST(self):
        api = self._api()
        if api:
            api.do_POST(self)
        else:
            self.send_error(404)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        if not self._api():
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    try:
        servidor = http.server.ThreadingHTTPServer(("127.0.0.1", porta), functools.partial(Servidor, directory=str(AQUI)))
    except OSError:
        sys.exit(f"A porta {porta} está ocupada. Tente outra: python3 servidor.py {porta + 1}")
    print("Voz: neste computador (rápida)" if voz.carregar() else f"Voz: no navegador ({voz.erro()}; veja o README)")
    print("Avaliação da leitura: ligada (Gemini)" if leitura.ligada() else "Avaliação da leitura: só com o ditado do Chrome (falta GEMINI_API_KEY no .env)")
    print(f"PointRead em http://localhost:{porta} (Ctrl+C para parar)", flush=True)
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
