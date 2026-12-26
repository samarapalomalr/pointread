"""Servidor local do PointRead. Uso: python3 servidor.py [porta]

Faz o mesmo que "python3 -m http.server", mais os dois cabeçalhos que liberam
vários núcleos do processador para a voz neural (em produção, vercel.json faz isso).
"""
import functools
import http.server
import sys
from pathlib import Path


class Servidor(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    pasta = functools.partial(Servidor, directory=str(Path(__file__).parent))
    try:
        servidor = http.server.ThreadingHTTPServer(("127.0.0.1", porta), pasta)
    except OSError:
        sys.exit(f"A porta {porta} está ocupada. Tente outra: python3 servidor.py {porta + 1}")
    print(f"PointRead em http://localhost:{porta} (Ctrl+C para parar)")
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
