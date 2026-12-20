# 🔊 PointRead

**Passe o mouse sobre um PDF em inglês para ouvir a pronúncia e ver a tradução.**

O PointRead abre qualquer PDF com texto e transforma cada palavra numa área "ouvível": parar o mouse sobre uma palavra, deslizar por uma linha ou clicar numa frase faz o sistema ler o trecho em voz alta, destacando cada palavra no momento em que ela é falada. Com a tradução ligada, o trecho aparece também em português.

Tudo roda **no navegador**, sem servidor próprio e sem chave de API.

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
- 🗣️ **Escolha de voz e velocidade** entre as vozes em inglês instaladas no sistema.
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
   Web Speech API (speechSynthesis)        Tradução en → pt  (translator.js)
   + onboundary → destaque da palavra      Translator API do Chrome ou MyMemory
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

### 3. Voz
A Web Speech API é nativa e gratuita. O evento `onboundary` informa o índice do caractere sendo falado; com uma tabela de deslocamentos, descubro qual `<span>` destacar.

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
│   ├── speech.js       # síntese de voz + destaque karaokê
│   └── translator.js   # tradução en → pt (Chrome nativo ou MyMemory)
└── samples/sample.pdf  # PDF de exemplo
```

## 🚀 Como rodar

Módulos ES exigem um servidor HTTP (não funciona abrindo o arquivo com duplo clique):

```bash
python3 -m http.server 8080
# ou: npx serve .
```

Abra **http://localhost:8080** e clique em **Exemplo**.

**Requisitos:** Chrome ou Edge recentes (melhor suporte a vozes) e internet (o PDF.js vem de CDN e a tradução do MyMemory é online).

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
| `targetLang` | Idioma da tradução (`pt` por padrão) |
| `cardMs` / `cardMsWithTranslation` | Quanto tempo o cartão de leitura fica visível |

## ⚠️ Limitações conhecidas

- **PDFs escaneados** (só imagem) não têm camada de texto: aparece um aviso (ver roadmap: OCR).
- A largura de cada palavra é **estimada**, então em fontes muito condensadas o destaque pode ficar levemente deslocado.
- A qualidade da voz depende do sistema operacional e do navegador.
- O MyMemory tem um **limite diário gratuito** de caracteres; quando ele acaba, aparece uma mensagem no cartão.
- Tabelas complexas podem sair fora da ordem de leitura.
- Redimensionar a janela não redesenha o PDF (recarregue o arquivo).

## 🗺️ Roadmap

- [ ] **OCR** com Tesseract.js para PDFs escaneados
- [ ] **Modo pronúncia**: o usuário repete a frase e o `SpeechRecognition` compara com o texto
- [ ] Ler a tradução em voz alta
- [ ] Glossário: salvar palavras difíceis para revisar depois
- [ ] Vozes neurais opcionais (API de TTS)

## 🛠️ Tecnologias

- [PDF.js](https://mozilla.github.io/pdf.js/): renderização e extração de texto
- [Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API): síntese de voz
- [Translator API](https://developer.chrome.com/docs/ai/translator-api) do Chrome e [MyMemory](https://mymemory.translated.net/doc/spec.php): tradução
- JavaScript puro (ES modules), HTML e CSS, sem framework e sem etapa de build

## 👩‍💻 Autora

**Samara Paloma Ribeiro**, Ciência da Computação, UFOP
[LinkedIn](https://www.linkedin.com/in/samara-paloma-831a2742a/) · [GitHub](https://github.com/samarapalomalr) · [Portfólio](https://data-ai-portfolio-425i.vercel.app)

## 📄 Licença

MIT
