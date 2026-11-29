# Transcreve

Aplicativo desktop (Electron) que pega o link de um vídeo de qualquer plataforma compatível com `yt-dlp`, baixa o áudio, transcreve com **faster-whisper** na sua máquina e usa a **IA do OpenCode** para corrigir pontuação e erros de reconhecimento. Entrega texto completo com horários e arquivos `.srt`, `.txt`, `.md` e `.json`.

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

1. `yt-dlp` baixa o melhor áudio do link (funciona em centenas de sites; sites com login podem exigir cookies do navegador nas configurações).
2. `ffmpeg` converte o áudio para WAV 16 kHz mono.
3. `faster-whisper` gera os trechos com `start`, `end` e texto.
4. O CLI do OpenCode (`opencode run --standalone --archived`) refina o texto em lotes, sem mexer nos horários.
5. Os arquivos finais são salvos em `%APPDATA%/transcreve/jobs/<id>/`.

## Configurações

- **Modelo Whisper:** `tiny`/`base` (rápidos), `small` (recomendado), `medium`/`large-v3` (mais precisos e lentos).
- **Idioma:** português por padrão; pode detectar automaticamente.
- **Modelo da IA:** Big Pickle e outros modelos gratuitos por padrão; modelos pagos também aparecem.
- **Cookies do navegador:** para vídeos que exigem login.
- **Refinar com IA:** desligue se quiser só o Whisper puro.
- **Manter áudio:** útil para depurar; por padrão o áudio é apagado depois da transcrição.

## Limitações

- Transcrição longa em CPU pode demorar bastante (uma hora de vídeo com `small` leva vários minutos). Um modelo menor acelera bastante.
- Vídeos sem fala, protegidos por DRM ou que exijam autenticação sem cookies podem falhar no download — o erro aparece na tela.
- A IA corrige o texto, mas não altera os tempos gerados pelo Whisper; para acertar horários, edite os trechos na interface antes de baixar.

## Build, instalador e auto-update

```bat
npm run dist          # gera dist/Transcreve Setup <versão>.exe (sem publicar)
npm run release       # gera e publica no GitHub Releases (requer GH_TOKEN)
npm run release:full  # publica e finaliza o release automaticamente
```

O instalador é NSIS (x64). O `electron-updater` verifica o GitHub Releases ao abrir o app, baixa a atualização em segundo plano e mostra um botão na barra lateral para reiniciar e instalar. A publicação usa o remote `origin` do repositório para descobrir `owner/repo`. O script `scripts/finalize-release.js` publica o rascunho correto e anexa o `.blockmap` (o electron-builder às vezes cria dois rascunhos).

No primeiro uso do instalador, o app cria um venv em `%APPDATA%\transcreve\runtime\venv` e instala `faster-whisper`, `yt-dlp` e `av` de `requirements.txt`. Por isso o Python 3.10+ precisa estar no PATH da máquina.

## Estrutura

```
main.js                 orquestração, IPC, histórico
preload.js              API segura para o renderer
python/transcribe.py    worker do faster-whisper
lib/ytdlp.js            download de áudio
lib/audio.js            conversão com ffmpeg
lib/whisper.js          chamada ao worker Python
lib/ai.js               refinamento via OpenCode CLI
lib/output.js           gerador de SRT/TXT/MD
src/                    interface
```
