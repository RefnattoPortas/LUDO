#!/usr/bin/env node
/**
 * Mantém o projeto Supabase ativo consultando o banco via REST.
 *
 * Variáveis esperadas:
 *   SUPABASE_URL            - URL do projeto (ex.: https://xxxx.supabase.co)
 *   SUPABASE_ANON_KEY       - chave anon/publishable (nunca use service_role)
 *   SUPABASE_KEEPALIVE_TABLE - opcional; tabela ou view pública (padrão: ludo_rooms)
 *
 * Sem SUPABASE_URL/SUPABASE_ANON_KEY o script encerra com sucesso sem fazer
 * requisições, para que o workflow fique verde antes da configuração.
 */

const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || '').trim();
const TABLE = (process.env.SUPABASE_KEEPALIVE_TABLE || 'ludo_rooms').trim();

const ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 15000;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        console.log('[keepalive] Secrets SUPABASE_URL/SUPABASE_ANON_KEY ausentes; execução ignorada sem falhar.');
        return;
    }

    if (!/^https?:\/\/[^\s]+$/i.test(SUPABASE_URL)) {
        throw new Error('SUPABASE_URL inválida. Use algo como https://seu-projeto.supabase.co');
    }

    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(TABLE)) {
        throw new Error(`SUPABASE_KEEPALIVE_TABLE inválido: "${TABLE}". Use apenas letras, números e _`);
    }

    const endpoint = `${SUPABASE_URL}/rest/v1/${TABLE}?select=*&limit=1`;

    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

        try {
            const response = await fetch(endpoint, {
                method: 'GET',
                headers: {
                    apikey: SUPABASE_ANON_KEY,
                    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
                    Accept: 'application/json',
                    'Cache-Control': 'no-cache'
                },
                signal: controller.signal
            });

            const body = await response.text();

            if (!response.ok) {
                const snippet = body.replace(/\s+/g, ' ').slice(0, 300);
                const error = new Error(`HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`);
                error.retryable = response.status >= 500 || response.status === 429;
                throw error;
            }

            console.log(
                `[keepalive] Consulta executada com sucesso em ${TABLE} ` +
                `(HTTP ${response.status}, ${body.length} bytes recebidos) em ${new Date().toISOString()}.`
            );
            return;
        } catch (error) {
            const message = error?.name === 'AbortError'
                ? `tempo esgotado após ${REQUEST_TIMEOUT_MS}ms`
                : (error?.message || String(error));
            const retryable = error?.retryable !== false;

            console.error(`[keepalive] Tentativa ${attempt}/${ATTEMPTS} falhou: ${message}`);

            if (attempt === ATTEMPTS || !retryable) {
                throw new Error(`Não foi possível consultar o Supabase em ${TABLE}: ${message}`);
            }

            await sleep(attempt * 2000);
        } finally {
            clearTimeout(timeout);
        }
    }
}

main().catch(error => {
    console.error(`[keepalive] ERRO: ${error.message}`);
    process.exit(1);
});
