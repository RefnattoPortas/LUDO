# Ludo Online Premium

Jogo de Ludo feito com **Phaser 3**, **Vite** e **Supabase** (salas e sincronização multiplayer em tempo real).

## Modos e variações

- Modos: `IA`, `LOCAL` e `ONLINE` (Supabase)
- Variações: `CLASSIC`, `TEAM`, `TEAM_AI` e `LUCK` (cartas de Sorte/Azar)

## Rodando localmente

Requer Node.js 20+.

```bash
npm install
npm run dev
```

Abra o endereço exibido pelo Vite (normalmente `http://localhost:5173`).

Build de produção:

```bash
npm run build
npm run preview
```

## Responsividade

A interface usa uma câmera com escala virtual responsiva (`src/utils/responsive.js`), adaptando tabuleiro, peças, dado e menus para celulares, tablets e desktop inclusive ao redimensionar ou girar a tela, sem perder o estado da partida.

## Supabase

A URL e a chave anon/publishable ficam em `src/supabase.js`. As tabelas usadas pelo app incluem `ludo_rooms`, `ludo_players` e `ludo_game_state`.

### Manter o Supabase ativo (anti-pausa)

O repositório inclui um workflow do GitHub Actions que consulta o Supabase em um ciclo de aproximadamente 36 horas para evitar a pausa por inatividade do plano gratuito. Ele usa o ambiente `production` (onde ficam os secrets) e, enquanto os secrets não forem cadastrados, a execução é ignorada sem falhar.

Passo a passo completo em [`docs/SUPABASE-KEEPALIVE.md`](docs/SUPABASE-KEEPALIVE.md).

## Estrutura principal

- `src/logic/` — regras do jogo, IA, cartas e sincronização online
- `src/scenes/` — menu, seleção de cores, lobby e partida
- `src/utils/responsive.js` — escala responsiva das cenas
- `scripts/supabase-keepalive.mjs` — consulta leve usada pelo workflow
- `.github/workflows/supabase-keepalive.yml` — agendamento automático em ciclo de ~36 horas
