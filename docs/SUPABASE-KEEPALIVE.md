# Manter o Supabase ativo (anti-pausa)

O plano gratuito do Supabase pode pausar projetos com pouca atividade. A documentação atual cita **7 dias** de inatividade, mas, para não depender desse prazo, este repositório inclui uma rotina automática e gratuita que consulta o banco em um ciclo de aproximadamente **36 horas**.

## Como funciona

- Workflow: `.github/workflows/supabase-keepalive.yml`
- Script: `scripts/supabase-keepalive.mjs`
- Frequência: ciclo de aproximadamente 36 horas, com duas entradas de cron alternando `00:17` e `12:17` UTC (o cron do GitHub não permite expressar "a cada 36 horas" em uma única linha). Perto da virada do mês pode ocorrer um intervalo menor. Também pode ser executado manualmente pela aba **Actions**.
- A cada execução o script faz um `GET` leve na API REST do Supabase (`select=*&limit=1`) usando a chave `anon`/`publishable`. A consulta gera atividade no banco sem alterar dados.
- Enquanto os secrets `SUPABASE_URL` e `SUPABASE_ANON_KEY` não existirem, o script apenas registra uma mensagem e **termina com sucesso**, sem falhar o workflow.
- Quando configurado, o script tenta até 3 vezes em caso de falha de rede/5xx e falha visivelmente se não conseguir consultar.

Por padrão a tabela consultada é `ludo_rooms` (já usada pelo app e legível pela chave anon). Também é possível apontar para outra tabela ou view pública usando a variável `SUPABASE_KEEPALIVE_TABLE`.

## Passo a passo de configuração

1. Abra o repositório no GitHub: `https://github.com/RefnattoPortas/LUDO`.
2. O job declara `environment: production`, então ele lê os **Environment secrets** do ambiente `production` (e também aceita Repository secrets como alternativa).
3. Se ainda não estiverem cadastradas, crie em **Settings → Environments → production → Environment secrets** ou em **Settings → Secrets and variables → Actions → Secrets**:
   - `SUPABASE_URL`: `https://ebujbtckuqiidxdnjpgl.supabase.co`
   - `SUPABASE_ANON_KEY`: a mesma chave anon/publishable usada em `src/supabase.js` (`sb_publishable_...`).
4. (Opcional) Crie a variável `SUPABASE_KEEPALIVE_TABLE` (em **Settings → Secrets and variables → Actions → Variables**, ou no ambiente `production`) com o nome de uma tabela ou view pública, se quiser trocar o padrão `ludo_rooms`.
5. Vá em **Actions → Supabase Keep-Alive → Run workflow** para testar imediatamente.
6. Confira o log da execução: deve aparecer `[keepalive] Consulta executada com sucesso em ludo_rooms ...`.
7. O agendamento é automático (`schedule`); não precisa clicar em nada depois. Se o ambiente `production` tiver regra de aprovação obrigatória, as execuções agendadas podem ficar aguardando aprovação — para rodar sozinho, deixe o ambiente sem required reviewers.

Nas execuções agendadas seguintes o workflow continuará rodando sozinho, mantendo atividade no projeto Supabase.

## Observações importantes

- Use somente a chave **anon/publishable**. **Nunca** coloque a `service_role` em secrets de workflow ou no frontend.
- A chave publishable já é pública no app; o GitHub Secrets evita expor configuração nos logs e permite ativar/desativar a rotina com facilidade.
- Se a tabela/view consultada bloquear leitura para `anon` por RLS, a consulta retorna `401/403` e o workflow falha. Nesse caso, use uma tabela/view pública ou ajuste a policy de leitura com cuidado.
- O GitHub pode desativar workflows agendados após **60 dias sem atividade no repositório**. Se isso acontecer, reative em **Actions** ou faça um commit manual; o workflow também pode ser executado manualmente a qualquer momento.
- Essa rotina não substitui backup nem monitoramento; ela apenas evita a pausa por inatividade do plano gratuito.
