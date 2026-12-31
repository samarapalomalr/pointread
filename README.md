# 🔊 PointRead

**Passe o mouse sobre um PDF em inglês para ouvir a pronúncia e ver a tradução.**

O PointRead abre qualquer PDF com texto e transforma cada palavra numa área "ouvível": parar o mouse sobre uma palavra, deslizar por uma linha ou clicar numa frase faz o sistema ler o trecho em voz alta, destacando cada palavra no momento em que ela é falada. Com a tradução ligada, o trecho aparece também em português.

O PDF é aberto **no navegador** e nunca é enviado. A voz neural é gerada numa função do próprio site, que recebe só o trecho lido, ou inteiramente no navegador, à sua escolha. Também dá para **ler em voz alta e receber uma nota**, com cada palavra marcada.

> 🔗 _link online: https://pointread.vercel.app/
---

## ✨ Funcionalidades

| Ação com o mouse | Resultado |
|---|---|
| **Parar** sobre uma palavra (~0,6 s) | Lê a palavra |
| **Passar** por uma linha, da esquerda para a direita, e parar | Lê o trecho percorrido |
| **Clicar** numa palavra | Lê a frase inteira que a contém |
| **Esc** | Para a fala ou cancela a gravação |

- 🎙️ **Ler e ser avaliado**: escolha uma frase, o parágrafo ou o texto todo, leia em voz alta e veja a nota, as palavras certas, quase certas, diferentes e puladas, e o ritmo. Dá para ouvir o modelo, a própria gravação e cada palavra a rever.
- 🎬 **Gravar com câmera**: leia com o texto na tela, reveja o vídeo e salve se quiser. O site diz se a gravação está **pronta para compartilhar** e o que melhorar.
- 🌐 **Tradução para o português**: com o interruptor ligado, tudo que é lido aparece traduzido; desligado, cada leitura mostra um botão para traduzir só aquele trecho.
- 🎤 **Destaque estilo karaokê**: a palavra que está sendo falada fica realçada.
- ⏱️ **Anel de progresso** ao lado do mouse mostra quanto falta para a palavra ser lida.
- 🎙️ **Voz neural natural** ([Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M)) gerada no servidor do site ou **no próprio navegador**, com 5 vozes em inglês (EUA e Reino Unido), três modos de geração e controle de velocidade. Se ela não carregar, o sistema usa a voz do navegador.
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

O seletor **Geração** define onde isso acontece:

| Modo | Onde roda | Modelo |
|---|---|---|
| **Rápida** (padrão) | Função Python na Vercel (`api/voz.py`) ou no `servidor.py` | completo (fp32) |
| **Leve** | Navegador, em WebAssembly | quantizado (q8, 92 MB para baixar) |
| **Melhor** | Navegador, em WebAssembly | completo (fp32, 326 MB para baixar) |

- **Por que um servidor**: no navegador, a geração chegou a 6 s por palavra no Firefox; no código nativo, com um núcleo, a mesma palavra leva cerca de 1 s.
- **Função na Vercel**: ao acordar, baixa o modelo para `/tmp`. Palavras vão por `GET` e ficam na CDN; trechos vão por `POST`, para o texto do PDF não aparecer em endereços nem no cache. Há limite de tamanho e de pedidos por minuto.
- **Reserva**: se o servidor falhar, o site passa sozinho para o modo Leve.
- **Exemplo já gravado**: as palavras e frases do PDF de exemplo, na voz Heart, são arquivos MP3 em `audio/` e tocam na hora.
- No navegador, o modelo é baixado uma vez e fica no cache; o progresso aparece na barra.
- Enquanto o modelo carrega, o último trecho pedido espera por ele, em vez de sair na voz robótica do navegador.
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

### 5. Leitura avaliada (`practice.js` + `score.js` + `api/leitura.py`)
1. O navegador grava a leitura (`recorder.js`), mede o volume e conta pausas acima de 1,5 s.
2. A função `api/leitura.py` manda o áudio ao Gemini, que devolve só o que ouviu. O texto do PDF **não** vai junto: sabendo o que era para ser lido, o modelo tenderia a "ouvir" a palavra certa.
3. O navegador alinha o que foi ouvido com o texto por programação dinâmica (como na distância de edição), aceitando `data set`/`dataset`, `L L M`/`LLM`, palavras cortadas no fim da linha e grafias dos EUA e do Reino Unido.
4. A nota sai desse alinhamento, em código, então a mesma transcrição recebe sempre a mesma nota:

| Parte | Como conta |
|---|---|
| Palavras | certa vale 1, quase vale 0,5; diferente e pulada valem 0; palavras a mais descontam meio ponto |
| Ritmo (15%) | cheio entre 90 e 180 palavras por minuto, com desconto por pausa longa; só em trechos de 8 palavras ou mais |

Números, fórmulas e citações ficam fora da nota, porque há mais de um jeito certo de lê-los. Sem a chave do Gemini, o modo usa o ditado do navegador (Chrome e Edge).

Textos longos funcionam do mesmo jeito: até 1.200 palavras e 10 minutos por gravação, e a voz do modelo é gerada poucos trechos à frente.

### 6. Pronta para compartilhar? (`share.js`)
A resposta também sai de medidas, sem pedir opinião à IA:

| O que é medido | Bom | Atrapalha |
|---|---|---|
| Palavras certas | 90% ou mais | menos de 80% |
| Ritmo | 100 a 175 palavras por minuto | menos de 80 ou mais de 200 |
| Pausas acima de 1,5 s | até 1 a cada 40 palavras | mais que o dobro disso |
| Repetições e hesitações | até 3% das palavras | mais de 8% |
| Som | volume bom, sem estourar nem barulho de fundo | baixo demais, estourado ou com muito barulho |
| Imagem (com câmera) | bem iluminada | quase preta |

Tudo bom dá **Pronta para compartilhar**; um detalhe dá **Quase pronta**; um item que atrapalha dá **Vale gravar de novo**, sempre com uma sugestão. Os limites foram escolhidos por mim, não vêm de um estudo. Expressão, sotaque e olhar para a câmera não são avaliados.

O vídeo sai em MP4 onde o navegador grava nesse formato e em WebM nos outros (`webm.js` escreve a duração, que os navegadores deixam de fora).

**Privacidade:** para transcrever, só o áudio passa pela função do site e vai ao Google. O vídeo nunca sai do navegador, a não ser que você salve ou compartilhe. O PointRead não guarda áudio, vídeo nem nota.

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
│   ├── serverVoice.js  # voz gerada no servidor, com a mesma interface do worker
│   ├── recorded.js     # áudios já gravados do PDF de exemplo
│   ├── ttsText.js      # divisão em trechos, limpeza do texto e corte de silêncio
│   ├── practice.js     # modo de leitura em voz alta: trecho, gravação e resultado
│   ├── recorder.js     # microfone, volume, pausas e ditado de reserva
│   ├── sentences.js    # limites de frase e de parágrafo
│   ├── share.js        # diz se a gravação está pronta para compartilhar
│   ├── webm.js         # escreve a duração no vídeo
│   ├── score.js        # alinhamento com o texto e nota
│   ├── speech.js       # voz do navegador (reserva) + montagem do texto
│   └── translator.js   # tradução en → pt (Chrome nativo ou MyMemory)
├── api/voz.py          # função da Vercel que gera a voz
├── api/leitura.py      # função da Vercel que transcreve a leitura
├── tests/              # testes da nota
├── audio/              # áudios gravados do exemplo
├── requirements.txt    # dependências da função
├── samples/sample.pdf  # PDF de exemplo
├── servidor.py         # servidor local: site + a mesma api/voz.py
└── vercel.json         # os mesmos cabeçalhos em produção
```

## 🚀 Como rodar

Módulos ES exigem um servidor HTTP (não funciona abrindo o arquivo com duplo clique):

```bash
python3 servidor.py 8080
```

**Voz mais rápida (opcional).** Sem isto, a voz roda no navegador, e em alguns computadores cada palavra leva segundos:

```bash
python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt
mkdir -p voz && cd voz
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
cd .. && .venv/bin/python servidor.py 8080
```

**Leitura avaliada (opcional).** Copie `.env.example` para `.env` e coloque a sua `GEMINI_API_KEY`. Testes da nota: `node --test tests/*.mjs`.

Abra **http://localhost:8080** e clique em **Exemplo**.

**Requisitos:** Chrome ou Edge recentes e internet (as bibliotecas vêm de CDN; na primeira vez a voz neural, 92 ou 326 MB, é baixada e depois fica no cache).

### Publicar na Vercel
Importe o repositório no painel da Vercel, sem configuração de build: o `vercel.json` e a pasta `api/` bastam. Para a leitura avaliada no Firefox e no Safari, crie a variável `GEMINI_API_KEY` em *Settings → Environment Variables* e publique de novo. No plano gratuito, a geração usa a cota mensal de processamento da conta; se ela acabar, a Vercel pausa o projeto até o mês seguinte.

## ⚙️ Calibração

Tudo fica em [`js/config.js`](js/config.js):

| Parâmetro | Para que serve |
|---|---|
| `dwellMs` | Tempo parado para ler uma palavra |
| `sweepEndMs` | Pausa que encerra a varredura de uma linha |
| `minSweepWords` | Mínimo de palavras para ler como trecho |
| `speechRate` | Velocidade inicial da fala |
| `voices` | Lista de vozes do Kokoro exibidas no seletor |
| `tts.qualities` / `tts.device` | Modelos que rodam no navegador e o backend deles |
| `tts.prefetchAt` | Fração do `dwellMs` em que a palavra começa a ser gerada |
| `targetLang` | Idioma da tradução (`pt` por padrão) |
| `cardMs` / `cardMsWithTranslation` | Quanto tempo o cartão de leitura fica visível |

## ⚠️ Limitações conhecidas

- A leitura avaliada vê **quais palavras foram entendidas**, não o sotaque nem cada som. O modelo pode entender uma palavra mal pronunciada e contá-la como certa, ou errar com barulho de fundo.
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
- [ ] Avaliar a pronúncia som por som (fonemas)
- [ ] Ler a tradução em voz alta
- [ ] Glossário: salvar palavras difíceis para revisar depois
- [ ] Usar WebGPU automaticamente quando disponível (geração mais rápida)
- [ ] Destaque karaokê exato com o modelo Kokoro com *timestamps*

## 🛠️ Tecnologias

- [PDF.js](https://mozilla.github.io/pdf.js/): renderização e extração de texto
- [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) via [kokoro-js](https://www.npmjs.com/package/kokoro-js) (ONNX Runtime Web): voz neural no navegador
- [Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API): voz de reserva
- [Gemini](https://ai.google.dev/): transcrição da leitura em voz alta
- [Translator API](https://developer.chrome.com/docs/ai/translator-api) do Chrome e [MyMemory](https://mymemory.translated.net/doc/spec.php): tradução
- JavaScript puro (ES modules), HTML e CSS, sem framework e sem etapa de build

## 👩‍💻 Autora

**Samara Paloma Ribeiro**, Ciência da Computação, UFOP
[LinkedIn](https://www.linkedin.com/in/samara-paloma-831a2742a/) · [GitHub](https://github.com/samarapalomalr) · [Portfólio](https://data-ai-portfolio-425i.vercel.app)

## 📄 Licença

MIT
