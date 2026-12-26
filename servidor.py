"""Servidor local do PointRead. Uso: python3 servidor.py [porta]

Serve o site e a mesma voz neural da Vercel (api/voz.py), se este Python tiver o que está em
requirements.txt e os arquivos do modelo estiverem na pasta voz/ (veja o README). Sem isso,
a voz roda no navegador.
"""
import functools
import http.server
import importlib.util
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("voz_api", AQUI / "api" / "voz.py")
voz = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(voz)


class Servidor(voz.handler, http.server.SimpleHTTPRequestHandler):
    def _voz(self) -> bool:
        return self.path.split("?")[0] == "/api/voz"

    def do_GET(self):
        if self._voz():
            voz.handler.do_GET(self)
        else:
            http.server.SimpleHTTPRequestHandler.do_GET(self)

    def do_POST(self):
        if self._voz():
            voz.handler.do_POST(self)
        else:
            self.send_error(404)

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        if not self._voz():
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    try:
        servidor = http.server.ThreadingHTTPServer(("127.0.0.1", porta), functools.partial(Servidor, directory=str(AQUI)))
    except OSError:
        sys.exit(f"A porta {porta} está ocupada. Tente outra: python3 servidor.py {porta + 1}")
    print("Voz: neste computador (rápida)" if voz.carregar() else f"Voz: no navegador ({voz.erro()}; veja o README)")
    print(f"PointRead em http://localhost:{porta} (Ctrl+C para parar)", flush=True)
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
