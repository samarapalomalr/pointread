"""Servidor local do PointRead. Uso: python3 servidor.py [porta]

Além de servir o site, gera a voz neural direto no processador, bem mais rápido que no navegador,
quando encontra o pacote kokoro-onnx e os arquivos do modelo. Sem eles, a voz roda no navegador,
com os dois cabeçalhos que liberam vários núcleos (em produção, vercel.json faz isso).
"""
import functools
import http.server
import importlib.util
import io
import json
import re
import select
import socket
import sys
import threading
import time
import wave
from pathlib import Path

AQUI = Path(__file__).resolve().parent
# O modelo é o mesmo da Sabatina: se ela estiver na pasta ao lado, não precisa baixar de novo.
PASTAS_MODELO = [AQUI / "voz", AQUI.parent / "sabatina" / "backend" / "voz"]
VOZES = {"af_heart", "af_bella", "am_michael", "bf_emma", "bm_george"}


class Voz:
    def __init__(self, pasta: Path):
        from kokoro_onnx import Kokoro

        self.modelo = Kokoro(str(pasta / "kokoro-v1.0.onnx"), str(pasta / "voices-v1.0.bin"))
        self.trava = threading.Lock()
        self.gerar("Ready.", "af_heart")  # a primeira geração é mais lenta

    def gerar(self, texto: str, voz: str) -> bytes:
        amostras, taxa = self.modelo.create(texto, voice=voz, lang="en-gb" if voz[0] == "b" else "en-us")
        saida = io.BytesIO()
        with wave.open(saida, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(taxa)
            w.writeframes((amostras.clip(-1, 1) * 32767).astype("<i2").tobytes())
        return saida.getvalue()


def carregar_voz() -> Voz | None:
    pasta = next((p for p in PASTAS_MODELO if (p / "kokoro-v1.0.onnx").exists() and (p / "voices-v1.0.bin").exists()), None)
    if importlib.util.find_spec("kokoro_onnx") is None:
        print("Voz: no navegador (este Python não tem o pacote kokoro-onnx; veja o README)")
    elif pasta is None:
        print("Voz: no navegador (não achei os arquivos do modelo; veja o README)")
    else:
        try:
            voz = Voz(pasta)
            print("Voz: neste computador (rápida)")
            return voz
        except Exception as e:
            print(f"Voz: no navegador (a voz local falhou: {type(e).__name__}: {e})")
    return None


class Servidor(http.server.SimpleHTTPRequestHandler):
    voz: Voz | None = None

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _responder(self, status: int, corpo: bytes, tipo: str = "application/json"):
        self.send_response(status)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def do_GET(self):
        if self.path == "/api/voz":
            return self._responder(200, json.dumps({"local": self.voz is not None}).encode())
        super().do_GET()

    def do_POST(self):
        # exigir JSON impede que outro site aberto no navegador use este servidor
        tamanho = self.headers.get("Content-Length", "")
        if self.path != "/api/voz" or not self.voz or self.headers.get("Content-Type") != "application/json":
            return self._responder(404, b"{}")
        if not re.fullmatch(r"\d{1,5}", tamanho) or int(tamanho) > 8000:
            return self._responder(413, b"{}")
        try:
            pedido = json.loads(self.rfile.read(int(tamanho)))
            texto, voz = str(pedido["text"]), pedido["voice"]
        except (ValueError, KeyError, TypeError):
            return self._responder(400, b"{}")
        if voz not in VOZES or not texto.strip():
            return self._responder(400, b"{}")
        with self.voz.trava:
            if self._desistiu():
                return
            inicio = time.time()
            try:
                audio = self.voz.gerar(texto, voz)
            except Exception as e:
                print(f"[voz] falhou: {type(e).__name__}: {e}", flush=True)
                return self._responder(500, b"{}")
        print(f"[voz] {time.time() - inicio:.2f} s: {texto[:60]}", flush=True)
        try:
            self._responder(200, audio, "audio/wav")
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _desistiu(self) -> bool:
        """O navegador cancelou o pedido enquanto ele esperava a vez?"""
        if not select.select([self.connection], [], [], 0)[0]:
            return False
        try:
            return self.connection.recv(1, socket.MSG_PEEK) == b""
        except OSError:
            return True

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    porta = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    try:
        servidor = http.server.ThreadingHTTPServer(("127.0.0.1", porta), functools.partial(Servidor, directory=str(AQUI)))
    except OSError:
        sys.exit(f"A porta {porta} está ocupada. Tente outra: python3 servidor.py {porta + 1}")
    Servidor.voz = carregar_voz()
    print(f"PointRead em http://localhost:{porta} (Ctrl+C para parar)", flush=True)
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
