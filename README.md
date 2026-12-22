# NZ Reels

Player para Windows que permite assistir às novelas curtas do PineDrama no
computador, sem depender do celular.

> **Projeto não oficial.** O NZ Reels não tem vínculo com o PineDrama nem com o
> TikTok. Ele usa uma API que não é documentada nem garantida e pode parar de
> funcionar a qualquer momento.

## Recursos

- Catálogo com categorias e busca.
- Retomada de onde você parou e lista "Continuar assistindo".
- Próximo episódio baixado antes, com avanço automático.
- Vídeos verticais e horizontais, com a tela ajustada à proporção.
- Janela compacta e opção de manter a janela sempre visível.

## Atalhos

| Tecla | Ação |
|---|---|
| `N` | Próximo episódio |
| `P` | Episódio anterior |
| `F` | Abrir ou fechar a tela cheia |
| `Esc` | Voltar |
| `Ctrl+Shift+M` | Alternar a janela compacta |
| `Ctrl+Shift+T` | Manter a janela sempre visível |

## Rodar a partir do código

Você precisa de:

- Windows 10 ou mais novo, de 64 bits.
- [Node.js](https://nodejs.org/) 22.12 ou mais novo.
- [Visual C++ Runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe) da Microsoft. Sem ele, a
  instalação falha com `Cannot find native binding`.

```powershell
npm.cmd ci
npm.cmd start
```

O `npm.cmd` evita o bloqueio de scripts do PowerShell. Em outros terminais, use
`npm`.

## Testar e gerar o app

| Comando | O que faz |
|---|---|
| `npm.cmd run smoke` | Abre o app e testa catálogo, player, atalhos, cache e busca |
| `node scripts/test-api.js` | Testa só a comunicação com o PineDrama |
| `npm.cmd run pack` | Gera a pasta do app em `release/win-unpacked` |
| `npm.cmd run dist` | Gera um executável portátil em `release` |

Os dois testes usam a internet e o serviço real. O executável não tem assinatura
digital, então o Windows pode mostrar um aviso ao abri-lo.

## Organização do código

| Caminho | Conteúdo |
|---|---|
| `main.js` | Janela, menus, comunicação com a interface e teste automático |
| `preload.js` | Ponte segura entre a interface e o processo principal |
| `renderer/` | Interface e player |
| `src/pinedrama-api.js` | Cliente do PineDrama |
| `src/media-cache.js` | Cache dos vídeos em disco |
| `src/progress-store.js` | Histórico e cópia de segurança |
| `src/services/` | Cadastro dos canais |

## Seus dados

Tudo fica no seu computador, em `%APPDATA%\NZ Reels`: o histórico em
`progress.json`, com uma cópia em `progress.json.bak`, e os vídeos em
`media-cache`, com limite de 3 GB. O app não pede login. As consultas e os
vídeos passam pelos servidores do PineDrama.

## Licença

O código está sob a [licença MIT](LICENSE). A licença não cobre nomes, logotipos,
vídeos e capas de terceiros, que pertencem aos seus donos.
