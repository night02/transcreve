# Transcreve

Aplicativo desktop (Electron) que recebe links de vídeo (via `yt-dlp`) **ou arquivos locais de vídeo/áudio**, processa vários itens em fila, transcreve com **faster-whisper** na sua máquina e usa a **IA do OpenCode** para corrigir pontuação, estimar falantes e traduzir. Entrega texto completo com horários, player com destaque do trecho atual e arquivos `.srt`, `.txt`, `.md` e `.json`.

## Como rodar

O jeito mais simples no Windows é dar duplo clique em `start.bat`. Ele cria o ambiente Python, instala as dependências e abre o app.

Manualmente:

```bat
cd transcreve
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
npm install
npm run dev
```

> `av` está fixado em 16.1.0 porque a versão 19 removeu um parâmetro usado pelo faster-whisper 1.2.1.

Na primeira transcrição o Whisper baixa o modelo escolhido (~150 MB no `base`, ~500 MB no `small`) para a pasta de dados do app. As próximas vezes usam o cache.

## Como funciona

1. As fontes são links (`yt-dlp`, centenas de sites; sites com login podem exigir cookies) ou arquivos escolhidos/arrastados para a janela, um por linha, processados em fila.
2. `ffmpeg` converte para WAV 16 kHz mono apenas quando necessário. Áudios longos podem ser divididos em blocos configuráveis; um único modelo processa todos eles.
3. `faster-whisper` gera os trechos com `start`, `end` e texto, usando `beam_size` 2 por padrão (ajustável).
4. O CLI do OpenCode (`opencode run --standalone --archived`) refina e traduz em lotes com até duas chamadas paralelas e cache local, sem mexer nos horários.
5. Os arquivos finais são salvos em `%APPDATA%/transcreve/jobs/<id>/`, incluindo o texto original para conferir o **diff da IA**.

## Configurações

- **Modelo Whisper:** `tiny`/`base` (rápidos), `small` (recomendado), `medium`/`large-v3` (mais precisos e lentos).
- **Velocidade da transcrição:** equilibrado (`beam_size` 2) por padrão; rápido (1) ou máxima precisão (5).
- **Idioma:** português por padrão; pode detectar automaticamente.
- **Modelo da IA:** Big Pickle e outros modelos gratuitos por padrão; modelos pagos também aparecem.
- **Cookies do navegador:** para vídeos que exigem login.
- **Refinar com IA:** desligue se quiser só o Whisper puro. O botão **Ver diff da IA** mostra original → corrigido.
- **Estimar falantes:** alterna `Falante 1`/`Falante 2` em pausas longas (heurística, não reconhecimento de voz).
- **Traduzir para:** gera legendas e textos traduzidos mantendo os horários.
- **Blocos para áudios longos:** 10/15/30 minutos ou desativado.
- **Retenção:** remove transcrições antigas por dias e/ou limita a quantidade.
- **Manter áudio:** necessário para o player e o destaque do trecho atual; ativado por padrão.

## Otimizações

- Áudios longos carregam o modelo Whisper uma única vez, mesmo com vários blocos.
- Refinamento e tradução acontecem na mesma chamada por lote quando os dois estão ativos; resultados são guardados em `%APPDATA%/transcreve/ai-cache.json` para evitar repetir falas iguais.
- A verificação de ferramentas fica em cache por 30 segundos e acontece depois da interface responder; trechos longos são desenhados em lotes para não travar a janela.
- O título do vídeo vem do próprio download, sem uma consulta extra ao `yt-dlp`.
- Arquivos intermediários (`segments.raw.json`, blocos) são removidos automaticamente; o botão **Limpar antigos** força a limpeza pela retenção.

## Limitações

- Transcrição longa em CPU pode demorar bastante (uma hora de vídeo com `small` leva vários minutos). Um modelo menor acelera bastante.
- Vídeos sem fala, protegidos por DRM ou que exijam autenticação sem cookies podem falhar no download — o erro aparece na tela e a fila segue com o próximo item.
- A IA corrige/traduz o texto, mas não altera os tempos gerados pelo Whisper; para acertar horários, edite os trechos na interface antes de baixar.
- A diarização é uma estimativa por pausas, não identificação biométrica de falantes.

## Build, instalador e auto-update

```bat
npm run dist          # gera dist/Transcreve Setup <versão>.exe (sem publicar)
npm run release       # gera e publica no GitHub Releases (requer GH_TOKEN)
npm run release:full  # publica e finaliza o release automaticamente
```

O instalador é NSIS (x64). O `electron-updater` verifica o GitHub Releases ao abrir o app, a cada 6 horas, ou quando você clica em **Verificar atualizações** na barra lateral. Ele baixa em segundo plano e o botão muda para **Reiniciar e instalar vX**. A instalação é silenciosa. O pacote usa `asar`, com `python/` e `requirements.txt` desempacotados porque o interpretador Python precisa de arquivos reais em disco, compressão máxima e apenas os idiomas `en-US`/`pt-BR` do Electron. O script `scripts/finalize-release.js` publica o rascunho correto e anexa o `.blockmap` (o electron-builder às vezes cria dois rascunhos).

No primeiro uso do instalador, o app cria um venv em `%APPDATA%\transcreve\runtime\venv` e instala `faster-whisper`, `yt-dlp` e `av` de `requirements.txt`. O Python 3.10+ precisa estar disponível (`py -3`, `python3`, `python` no PATH ou uma instalação comum do Windows). Depois disso o app usa o próprio venv. O botão **Copiar diagnóstico** na barra lateral reúne versões, caminhos e último erro para ajudar em problemas.

## CI

- `.github/workflows/checks.yml`: checa sintaxe de JS e Python em pushes e PRs.
- `.github/workflows/release.yml`: ao receber uma tag `v*` (ou disparo manual), instala as dependências, gera o `.exe`, publica o release e anexa os assets.

Para lançar uma versão:

```bat
npm version patch
git push origin main --follow-tags
```

## Estrutura

```
main.js                 orquestração, IPC, histórico
preload.js              API segura para o renderer
python/transcribe.py    worker do faster-whisper
lib/ytdlp.js            download de áudio
lib/audio.js            conversão e corte de blocos com ffmpeg
lib/whisper.js          chamada ao worker Python e áudios longos
lib/ai.js               refinamento e tradução via OpenCode CLI
lib/output.js           gerador de SRT/TXT/MD
src/                    interface
```
