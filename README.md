# GeraImporte

Importa músicas do [ToqueFácil](https://www.toquefacil.com.br/minhasmusicas) para JSON compatível com o **CifrasLetras**.

Interface simples: uma tela com botão **Iniciar importação** e painel de progresso em tempo real.

## Instalação

```bash
cd E:\GeralProjetos\GeraImporte
npm install
npx playwright install chrome
```

## Uso

1. Inicie o app:

```bash
npm start
```

2. Abra **http://localhost:3847**
3. Clique em **Abrir ToqueFácil** — uma janela do navegador abrirá (perfil exclusivo do GeraImporte)
4. Faça login no ToqueFácil nessa janela
5. Clique em **Verificar login**
6. Clique em **Iniciar importação**

A tela do app mostra uma pré-visualização do site enquanto você faz login.

> Não é necessário fechar o Chrome que você usa no dia a dia.

## Saída

Arquivo gerado em:

`output/cifras-letras-biblioteca-toquefacil.json`

Importe no CifrasLetras em **Config → Exportar/Importar backup**.

## Retomada

Se interromper o processo, clique em **Iniciar importação** novamente. Músicas já coletadas são puladas automaticamente (`output/state.json`).

## Chrome já aberto (alternativa)

```bat
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222
```

```bash
set CDP_URL=http://127.0.0.1:9222
npm start
```

## Scripts

| Comando | Descrição |
|---------|-----------|
| `npm start` | Abre a interface web |
| `npm run scrape` | Executa importação pelo terminal |
| `npm run inspect` | Diagnóstico da sessão Chrome |

## Estrutura

```
GeraImporte/
  public/index.html   # Tela com botão e progresso
  src/
    server.mjs        # Servidor local
    runner.mjs        # Lógica de importação
    browser.mjs       # Sessão Chrome
    extractors.mjs    # Extração de dados
    progress.mjs      # Estado e JSON
  output/             # Arquivo gerado + estado
```
