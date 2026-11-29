#!/usr/bin/env node
// Revisao de aprendizado em segundo plano (ideia copiada do Hermes Agent, background_review.py).
// No Stop, se a sessao acumulou LIMIAR chamadas de ferramenta desde a ultima revisao,
// dispara um fork da conversa (claude -p --resume --fork-session) que decide se algo vira
// skill ou memoria. Nao injeta nada no chat e nao bloqueia o Stop.
// Desligar: CLAUDE_APRENDIZADO=off. O fork roda com CLAUDE_REVISAO_FILHO=1 (nao se revisa
// de novo e o handoff-contexto.mjs ignora).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const LIMIAR = Number(process.env.CLAUDE_APRENDIZADO_LIMIAR) || 40;

const PROMPT = `REVISAO DE APRENDIZADO (rodando em segundo plano; ninguem le esta resposta).
Releia a conversa acima e decida se algo merece ficar. Faca no maximo 8 chamadas de ferramenta. Nao refaca a tarefa, nao rode comandos, nao faca commit.

1. Skill (memoria de procedimento). Vale quando houve tecnica nao obvia, passo que faltou numa skill usada, ou correcao do usuario ("nao faz X", "faz assim"). Ordem de preferencia:
   a) atualizar a skill carregada nesta sessao;
   b) atualizar uma skill guarda-chuva existente em ~/.claude/skills;
   c) adicionar arquivo em references/ dessa skill;
   d) so entao criar skill nova, de classe de tarefa (nunca "corrige-X" ou nome de cliente).
   Releia o SKILL.md inteiro antes de editar. Edite so o trecho.
2. Memoria (pasta memory/ do projeto em ~/.claude/projects/). So fato tecnico ou de infra que vale para TODA sessao futura e que esta na conversa (GROUNDED). Escreva declarativo ("o X exige Y"), nao ordem. Pedido pontual nao vira preferencia. Atualize arquivo existente antes de criar outro; se criar, siga o formato com frontmatter e ponha uma linha no MEMORY.md. Dado de negocio de cliente NAO vai para a memoria.
3. Nao capture: falha de ambiente, erro transitorio, "a ferramenta X nao funciona" sem causa confirmada, problema nao resolvido, estado da tarefa (isso e do handoff).
4. Na duvida, nao grave. Nunca grave segredo; credencial so como referencia op://.

Termine com uma linha: "Gravado: <arquivos>" ou "Nada a aprender."`;

function sair() { process.exit(0); }

try {
  if (process.env.CLAUDE_APRENDIZADO === 'off' || process.env.CLAUDE_REVISAO_FILHO) sair();
  const entrada = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  const { transcript_path: transcript, session_id: sessao, cwd } = entrada;
  if (!transcript || !sessao || entrada.stop_hook_active) sair();

  const total = (fs.readFileSync(transcript, 'utf8').match(/"type":"tool_use"/g) || []).length;
  const dir = path.join(process.env.HOME || os.homedir(), '.claude', 'handoffs');
  const marcador = path.join(dir, `.aprendizado-${sessao}`);
  const ultimo = Number(fs.existsSync(marcador) ? fs.readFileSync(marcador, 'utf8') : 0) || 0;
  if (total - ultimo < LIMIAR) sair();

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(marcador, String(total));
  const log = fs.openSync(path.join(dir, '.aprendizado.log'), 'a');
  fs.writeSync(log, `\n=== ${new Date().toISOString()} sessao=${sessao} ferramentas=${total}\n`);

  const filho = spawn('claude', [
    '-p', PROMPT,
    '--resume', sessao, '--fork-session',
    '--permission-mode', 'acceptEdits',
    '--allowedTools', 'Read', 'Edit', 'Write', 'Glob', 'Grep',
  ], {
    cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
    env: { ...process.env, CLAUDE_REVISAO_FILHO: '1' },
    detached: true,
    stdio: ['ignore', log, log],
  });
  filho.unref();
} catch {
  // hook nunca derruba a sessao
}
sair();
