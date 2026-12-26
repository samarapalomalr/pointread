"""Voz neural do PointRead no servidor (Kokoro). Atende /api/voz na Vercel e no servidor.py.

GET  /api/voz                      carrega o modelo e diz onde ele está rodando
GET  /api/voz?voz=af_heart&t=word  palavra em WAV, guardada na CDN
POST /api/voz {"voz", "t"}         trecho em WAV, sem cache e sem o texto no endereço
"""
import io
import json
import os
import re
import select
import shutil
import socket
import tempfile
import threading
import time
import urllib.request
import wave
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

RAIZ = Path(__file__).resolve().parents[1]
NUVEM = bool(os.getenv("VERCEL"))
BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
ARQUIVOS = {"kokoro-v1.0.onnx": 325532387, "voices-v1.0.bin": 28214398}
# O modelo é o mesmo da Sabatina: se ela estiver na pasta ao lado, não precisa baixar de novo.
PASTAS = [RAIZ / "voz", RAIZ.parent / "sabatina" / "backend" / "voz"]
VOZES = {"af_heart", "af_bella", "am_michael", "bf_emma", "bm_george"}
MAX_TEXTO = 600
POR_MINUTO = 60  # gerações por pessoa, em cada instância

_carga, _uso = threading.Lock(), threading.Lock()
_modelo, _erro = None, ""
_pedidos: dict[str, deque] = defaultdict(deque)


def _baixar() -> Path:
    """Na Vercel, o modelo não cabe no pacote: vai para /tmp quando a função acorda."""
    pasta = Path(tempfile.gettempdir()) / "kokoro"
    pasta.mkdir(exist_ok=True)
    for nome, tamanho in ARQUIVOS.items():
        destino = pasta / nome
        if destino.exists():
            continue
        parcial = pasta / (nome + ".parcial")
        with urllib.request.urlopen(BASE + nome, timeout=30) as r, parcial.open("wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        if parcial.stat().st_size != tamanho:
            parcial.unlink()
            raise OSError(f"{nome} veio incompleto")
        parcial.rename(destino)
    return pasta


def carregar():
    """Devolve o modelo, ou None se ele não puder rodar aqui."""
    global _modelo, _erro
    with _carga:
        if _modelo:
            return _modelo
        inicio = time.time()
        try:
            import onnxruntime as ort
            from kokoro_onnx import Kokoro

            pasta = next((p for p in PASTAS if all((p / n).exists() for n in ARQUIVOS)), None)
            if pasta is None:
                if not NUVEM:
                    raise FileNotFoundError("não achei os arquivos do modelo")
                pasta = _baixar()
            opcoes = ort.SessionOptions()
            if NUVEM:
                opcoes.intra_op_num_threads = 1
            sessao = ort.InferenceSession(str(pasta / "kokoro-v1.0.onnx"), opcoes, providers=["CPUExecutionProvider"])
            _modelo = Kokoro.from_session(sessao, str(pasta / "voices-v1.0.bin"))
            _modelo.create("Ready.", voice="af_heart", lang="en-us")  # a primeira geração é mais lenta
            _erro = ""
            print(f"[voz] pronta em {time.time() - inicio:.1f} s", flush=True)
        except Exception as e:
            _modelo, _erro = None, f"{type(e).__name__}: {e}"
            print(f"[voz] indisponível: {_erro}", flush=True)
        return _modelo


def erro() -> str:
    return _erro


def gerar(texto: str, voz: str) -> bytes:
    amostras, taxa = carregar().create(texto, voice=voz, lang="en-gb" if voz[0] == "b" else "en-us")
    saida = io.BytesIO()
    with wave.open(saida, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(taxa)
        w.writeframes((amostras.clip(-1, 1) * 32767).astype("<i2").tobytes())
    return saida.getvalue()


def _excedeu(pessoa: str) -> bool:
    fila, agora = _pedidos[pessoa], time.time()
    while fila and agora - fila[0] > 60:
        fila.popleft()
    if len(fila) >= POR_MINUTO:
        return True
    fila.append(agora)
    if len(_pedidos) > 2000:
        _pedidos.clear()
    return False


class handler(BaseHTTPRequestHandler):
    def _enviar(self, status: int, corpo: bytes, tipo: str = "application/json", cache: str = "no-store"):
        try:
            self.send_response(status)
            self.send_header("Content-Type", tipo)
            self.send_header("Content-Length", str(len(corpo)))
            self.send_header("Cache-Control", cache)
            self.end_headers()
            self.wfile.write(corpo)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _outro_site(self) -> bool:
        return self.headers.get("Sec-Fetch-Site", "same-origin") not in ("same-origin", "none")

    def do_GET(self):
        if self._outro_site():
            return self._enviar(403, b"{}")
        q = parse_qs(urlsplit(self.path).query)
        if "t" not in q:
            onde = ("nuvem" if NUVEM else "local") if carregar() else None
            return self._enviar(200, json.dumps({"servidor": onde}).encode())
        texto = q["t"][0]
        if " " in texto.strip():
            return self._enviar(400, b"{}")  # trechos vão por POST
        self._falar(texto, q.get("voz", [""])[0], "public, max-age=604800, s-maxage=31536000")

    def do_POST(self):
        tamanho = self.headers.get("Content-Length", "")
        if self._outro_site() or self.headers.get("Content-Type") != "application/json":
            return self._enviar(403, b"{}")
        if not re.fullmatch(r"\d{1,5}", tamanho) or int(tamanho) > 8000:
            return self._enviar(413, b"{}")
        try:
            pedido = json.loads(self.rfile.read(int(tamanho)))
            texto, voz = pedido["t"], pedido["voz"]
        except (ValueError, KeyError, TypeError):
            return self._enviar(400, b"{}")
        self._falar(texto, voz, "no-store")

    def _falar(self, texto, voz, cache: str):
        if not isinstance(texto, str) or not isinstance(voz, str) or voz not in VOZES or not 0 < len(texto.strip()) <= MAX_TEXTO:
            return self._enviar(400, b"{}")
        if NUVEM and _excedeu(self.headers.get("x-real-ip", "?")):
            return self._enviar(429, b"{}")
        if carregar() is None:
            return self._enviar(503, b"{}")
        with _uso:
            if self._desistiu():
                return
            inicio = time.time()
            try:
                audio = gerar(texto, voz)
            except Exception as e:
                print(f"[voz] falhou: {type(e).__name__}: {e}", flush=True)
                return self._enviar(500, b"{}")
        print(f"[voz] {len(texto)} letras em {time.time() - inicio:.2f} s", flush=True)
        self._enviar(200, audio, "audio/wav", cache)

    def _desistiu(self) -> bool:
        """O navegador cancelou o pedido enquanto ele esperava a vez?"""
        try:
            if not select.select([self.connection], [], [], 0)[0]:
                return False
            return self.connection.recv(1, socket.MSG_PEEK) == b""
        except (OSError, ValueError):
            return False

    def log_message(self, *_):
        pass
