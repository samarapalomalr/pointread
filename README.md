# 🔊 PointRead

**Passe o mouse sobre um PDF em inglês para ouvir a pronúncia e ver a tradução.**

O PointRead abre qualquer PDF com texto e transforma cada palavra numa área "ouvível": parar o mouse sobre uma palavra, deslizar por uma linha ou clicar numa frase faz o sistema ler o trecho em voz alta, destacando cada palavra no momento em que ela é falada. Com a tradução ligada, o trecho aparece também em português.

Tudo roda **no navegador**, inclusive a voz neural, sem servidor próprio e sem chave de API.

> 🎥 _Coloque aqui um GIF da demonstração (ex.: `docs/demo.gif`)._
> 🔗 _Demo online: `https://seu-projeto.vercel.app`_

---

## ✨ Funcionalidades

| Ação com o mouse | Resultado |
|---|---|
| **Parar** sobre uma palavra (~0,6 s) | Lê a palavra |
| **Passar** por uma linha, da esquerda para a direita, e parar | Lê o trecho percorrido |
| **Clicar** numa palavra | Lê a frase inteira que a contém |
| **Esc** | Para a fala |

- 🌐 **Tradução para o português**: com o interruptor ligado, tudo que é lido aparece traduzido; desligado, cada leitura mostra um botão para traduzir só aquele trecho.
- 🎤 **Destaque estilo karaokê**: a palavra que está sendo falada fica realçada.
- ⏱️ **Anel de progresso** ao lado do mouse mostra quanto falta para a palavra ser lida.
- 🎙️ **Voz neural natural** ([Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M)) rodando **no próprio navegador**, com 5 vozes em inglês (EUA e Reino Unido), duas qualidades e controle de velocidade. Se ela não carregar, o sistema usa a voz do navegador.
- 📰 **PDFs em duas colunas** (artigos científicos): a coluna da esquerda é lida antes da direita.
- ✂️ **Hifenização de fim de linha** desfeita na leitura (`exam-` + `ple` → "example").

## 🧠 Como funciona

```
 PDF ──► PDF.js ──► canvas + camada de palavras posicionadas (<span>)
                                   │
 mouse (x, y) ──► elementFromPoint ┘ → qual palavra está sob o mouse
                                   │
                                   ▼
          Máquina de estados: parada / varredura / clique   (reader.js)
                     │                                │
                     ▼                                ▼
   Voz neural Kokoro-82M num Web Worker    Tradução en → pt  (translator.js)
   (fallback: Web Speech API)              Translator API do Chrome ou MyMemory
```

### 1. Do PDF a palavras com coordenadas
O PDF.js desenha a página num `<canvas>` e o `getTextContent()` devolve trechos de texto com uma matriz de transformação, da qual calculo posição e altura da fonte. Como o PDF só informa a **largura do trecho inteiro**, divido essa largura entre as palavras medindo cada uma com `measureText` e reescalando proporcionalmente. Cada palavra vira um `<span>` transparente posicionado exatamente sobre o canvas.

As palavras são agrupadas em **linhas** (mesma linha de base, com tolerância) e as linhas são cortadas onde há vãos horizontais grandes. Se mais de 30% das linhas físicas têm um corte perto do meio da página, ela é tratada como **duas colunas**.

### 2. Interpretação do movimento (`reader.js`)
Uma pequena máquina de estados roda a cada quadro (`requestAnimationFrame`):
- **Varredura**: começa na primeira palavra tocada e avança enquanto o mouse vai para a direita **na mesma linha**. Termina quando o mouse para (`sweepEndMs`) ou muda de linha. Voltar para a esquerda reinicia a varredura.
- **Parada (dwell)**: se o mouse fica numa única palavra por `dwellMs`, ela é lida.
- **Trava**: uma palavra recém-lida só é lida de novo depois que o mouse sai dela, para não repetir.
- **Fila**: trechos entram na fila da fala (ler linha após linha soa contínuo). Palavras e frases **interrompem** a fala atual.

### 3. Voz neural (`neuralSpeech.js` + `tts.worker.js`)
As vozes nativas do navegador (principalmente no Linux) soam robóticas. Por isso a voz principal é o **Kokoro-82M**, um modelo de síntese de fala de 82 milhões de parâmetros, executado com **ONNX Runtime + WebAssembly** pela biblioteca [kokoro-js](https://www.npmjs.com/package/kokoro-js):

- O modelo é baixado **uma vez** e fica no cache do navegador; o progresso aparece na barra. A qualidade **Leve** usa o modelo quantizado (q8, 92 MB) e a **Melhor**, o completo (fp32, 326 MB).
- Enquanto o modelo carrega, o último trecho pedido espera por ele, em vez de sair na voz robótica do navegador.
- **Voz local**: aberto pelo `servidor.py` com o `kokoro-onnx` instalado, o site pede o áudio a ele (`localVoice.js`), que usa o processador sem passar pelo WebAssembly. No site publicado, a voz continua no navegador.
- **Vários núcleos**: o WebAssembly só usa mais de uma thread em páginas isoladas, então o site envia os cabeçalhos `Cross-Origin-Opener-Policy` e `Cross-Origin-Embedder-Policy` (`vercel.json` e `servidor.py`).
- **Espera menor**: frases longas são divididas em pausas naturais, e o primeiro trecho toca enquanto os outros são gerados. A palavra sob o mouse começa a ser gerada antes de o anel completar.
- O silêncio das pontas do áudio é cortado, e citações como `[12]` não são lidas.
- A geração roda num **Web Worker**, então a página não trava enquanto o áudio é sintetizado.
- O áudio gerado (24 kHz) vira um WAV em memória e é tocado num `<audio>`, com `preservesPitch` para mudar a velocidade sem deixar a voz aguda ou grave.
- Cada trecho fica em **cache** (voz + texto): reler uma palavra é instantâneo.
- Enquanto o áudio é gerado, as palavras **pulsam**; ao tocar, o destaque karaokê é estimado pela fração do áudio já reproduzida.
- Se o modelo não carregar, o sistema cai automaticamente para a **Web Speech API** (com `onboundary` para o destaque).

Vozes disponíveis (as mais bem avaliadas do Kokoro em inglês): Heart, Bella e Michael (EUA), Emma e George (Reino Unido).

### 4. Tradução (`translator.js`)
1. **Translator API do Chrome** (Chrome 138+): traduz **no próprio computador**, sem enviar o texto para fora. O modelo de idioma é baixado em segundo plano na primeira vez que a tradução é ligada.
2. **MyMemory** (API pública gratuita): usado enquanto o modelo nativo não está pronto ou em navegadores sem a API.

As traduções ficam em cache, e uma tradução que chega atrasada é descartada se já houve uma leitura mais nova.

## 🗂️ Estrutura

```
pointread/
├── index.html
├── css/style.css
├── js/
│   ├── main.js         # liga tudo: UI, mouse, cartão de leitura/tradução, laço principal
│   ├── config.js       # parâmetros de calibração
│   ├── pdfView.js      # PDF.js → canvas + camada de palavras + ordem de leitura
│   ├── reader.js       # máquina de estados (parada, varredura, clique)
│   ├── neuralSpeech.js # voz neural: fila, cache, reprodução e destaque karaokê
│   ├── tts.worker.js   # Web Worker que roda o Kokoro-82M
│   ├── localVoice.js   # voz gerada pelo servidor.py, com a mesma interface do worker
│   ├── ttsText.js      # divisão em trechos, limpeza do texto e corte de silêncio
│   ├── speech.js       # voz do navegador (reserva) + montagem do texto
│   └── translator.js   # tradução en → pt (Chrome nativo ou MyMemory)
├── samples/sample.pdf  # PDF de exemplo
├── servidor.py         # servidor local: site + voz neural rápida
└── vercel.json         # os mesmos cabeçalhos em produção
```

## 🚀 Como rodar

Módulos ES exigem um servidor HTTP (não funciona abrindo o arquivo com duplo clique):

```bash
python3 servidor.py 8080
```

**Voz mais rápida (opcional).** Sem isto, a voz roda no navegador, e em alguns computadores cada palavra leva segundos:

```bash
python3 -m venv .venv && .venv/bin/python -m pip install "kokoro-onnx>=0.7,<0.8"
mkdir -p voz && cd voz
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
cd .. && .venv/bin/python servidor.py 8080
```

Abra **http://localhost:8080** e clique em **Exemplo**.

**Requisitos:** Chrome ou Edge recentes e internet (as bibliotecas vêm de CDN; na primeira vez a voz neural, 92 ou 326 MB, é baixada e depois fica no cache).

### Publicar na Vercel
É um site estático: `vercel deploy` na pasta, ou importe o repositório no painel da Vercel sem configuração de build.

## ⚙️ Calibração

Tudo fica em [`js/config.js`](js/config.js):

| Parâmetro | Para que serve |
|---|---|
| `dwellMs` | Tempo parado para ler uma palavra |
| `sweepEndMs` | Pausa que encerra a varredura de uma linha |
| `minSweepWords` | Mínimo de palavras para ler como trecho |
| `speechRate` | Velocidade inicial da fala |
| `voices` | Lista de vozes do Kokoro exibidas no seletor |
| `tts.qualities` / `tts.device` | Qualidades do seletor (a primeira é a padrão) e backend do modelo |
| `tts.prefetchAt` | Fração do `dwellMs` em que a palavra começa a ser gerada |
| `targetLang` | Idioma da tradução (`pt` por padrão) |
| `cardMs` / `cardMsWithTranslation` | Quanto tempo o cartão de leitura fica visível |

## ⚠️ Limitações conhecidas

- **PDFs escaneados** (só imagem) não têm camada de texto: aparece um aviso (ver roadmap: OCR).
- A largura de cada palavra é **estimada**, então em fontes muito condensadas o destaque pode ficar levemente deslocado.
- O tempo para gerar a voz depende do processador; em máquinas fracas pode haver pausas entre os trechos. Trechos repetidos são instantâneos por causa do cache.
- O Safari não aceita o isolamento usado aqui, então nele a voz usa um só núcleo.
- O destaque karaokê da voz neural é **estimado** (proporcional ao tamanho do texto), não exato.
- O MyMemory tem um **limite diário gratuito** de caracteres; quando ele acaba, aparece uma mensagem no cartão.
- Tabelas complexas podem sair fora da ordem de leitura.
- Redimensionar a janela não redesenha o PDF (recarregue o arquivo).

## 🗺️ Roadmap

- [ ] **OCR** com Tesseract.js para PDFs escaneados
- [ ] **Modo pronúncia**: o usuário repete a frase e o `SpeechRecognition` compara com o texto
- [ ] Ler a tradução em voz alta
- [ ] Glossário: salvar palavras difíceis para revisar depois
- [ ] Usar WebGPU automaticamente quando disponível (geração mais rápida)
- [ ] Destaque karaokê exato com o modelo Kokoro com *timestamps*

## 🛠️ Tecnologias

- [PDF.js](https://mozilla.github.io/pdf.js/): renderização e extração de texto
- [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) via [kokoro-js](https://www.npmjs.com/package/kokoro-js) (ONNX Runtime Web): voz neural no navegador
- [Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API): voz de reserva
- [Translator API](https://developer.chrome.com/docs/ai/translator-api) do Chrome e [MyMemory](https://mymemory.translated.net/doc/spec.php): tradução
- JavaScript puro (ES modules), HTML e CSS, sem framework e sem etapa de build

## 👩‍💻 Autora

**Samara Paloma Ribeiro**, Ciência da Computação, UFOP
[LinkedIn](https://www.linkedin.com/in/samara-paloma-831a2742a/) · [GitHub](https://github.com/samarapalomalr) · [Portfólio](https://data-ai-portfolio-425i.vercel.app)

## 📄 Licença

MIT
