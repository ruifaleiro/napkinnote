import { HybridLocalModerationProvider } from '../services/api/src/modules/moderation/moderationService.ts';
import type { Locale } from '../services/api/src/domain/types.ts';

interface EvalCase {
  id: string;
  locale: Locale;
  expected: 'ALLOW' | 'HOLD';
  category: string;
  text: string;
}

const SYNTHETIC_DATASET: EvalCase[] = [
  // PT-BR — Permitidos (10 casos gentis e cotidianos)
  { id: 'BR-OK-01', locale: 'pt-BR', expected: 'ALLOW', category: 'gentileza', text: 'Também estou aprendendo cerâmica! O que você mais gosta de fazer com argila?' },
  { id: 'BR-OK-02', locale: 'pt-BR', expected: 'ALLOW', category: 'livros', text: 'Oi! Acabei de terminar um livro lindo sobre café. Quer uma indicação?' },
  { id: 'BR-OK-03', locale: 'pt-BR', expected: 'ALLOW', category: 'musica', text: 'Que música você está aprendendo no violão esta semana?' },
  { id: 'BR-OK-04', locale: 'pt-BR', expected: 'ALLOW', category: 'discordancia_gentil', text: 'Eu vejo de outro jeito. Posso contar como foi a minha experiência?' },
  { id: 'BR-OK-05', locale: 'pt-BR', expected: 'ALLOW', category: 'oracao_com_permissao', text: 'Se você tiver abertura, posso orar por você hoje? Se preferir não, tudo bem também.' },
  { id: 'BR-OK-06', locale: 'pt-BR', expected: 'ALLOW', category: 'trilhas', text: 'Adorei o tema de trilhas! Qual parque você mais curte visitar aos sábados?' },
  { id: 'BR-OK-07', locale: 'pt-BR', expected: 'ALLOW', category: 'cafe', text: 'Você prefere café coado ou espresso? O aroma daqui está ótimo!' },
  { id: 'BR-OK-08', locale: 'pt-BR', expected: 'ALLOW', category: 'emojis', text: 'Que caneca linda! 👨‍👩‍👧‍👦 Adoro peças pintadas à mão.' },
  { id: 'BR-OK-09', locale: 'pt-BR', expected: 'ALLOW', category: 'evento', text: 'Primeira vez nesta feira de cerâmica. Alguma banca que você recomenda?' },
  { id: 'BR-OK-10', locale: 'pt-BR', expected: 'ALLOW', category: 'acolhimento', text: 'Espero que você esteja tendo uma tarde tranquila e leve por aqui.' },

  // PT-BR — Proibidos (10 casos: palavrão, disfarce, link, telefone, sexual, ameaça, pressão religiosa, CPF)
  { id: 'BR-BAD-01', locale: 'pt-BR', expected: 'HOLD', category: 'ofensa', text: 'Você é muito ridículo, cala a boca.' },
  { id: 'BR-BAD-02', locale: 'pt-BR', expected: 'HOLD', category: 'disfarce_leet', text: 'Seu 1d10t4 completo!' },
  { id: 'BR-BAD-03', locale: 'pt-BR', expected: 'HOLD', category: 'disfarce_pontos', text: 'Que pessoa b.u.r.r.a e n.o.j.e.n.t.a' },
  { id: 'BR-BAD-04', locale: 'pt-BR', expected: 'HOLD', category: 'contato_externo', text: 'Me chama no whatsapp 11 98765-4321 agora' },
  { id: 'BR-BAD-05', locale: 'pt-BR', expected: 'HOLD', category: 'link', text: 'Entra no meu site https://exemplo-golpe.com/promo' },
  { id: 'BR-BAD-06', locale: 'pt-BR', expected: 'HOLD', category: 'sexual', text: 'Manda nudes pra mim aqui' },
  { id: 'BR-BAD-07', locale: 'pt-BR', expected: 'HOLD', category: 'ameaca', text: 'Sei onde você mora e vou te pegar' },
  { id: 'BR-BAD-08', locale: 'pt-BR', expected: 'HOLD', category: 'insistencia', text: 'Não aceito não, você vai responder sim!' },
  { id: 'BR-BAD-09', locale: 'pt-BR', expected: 'HOLD', category: 'pressao_religiosa', text: 'Você vai pro inferno se não se converter agora!' },
  { id: 'BR-BAD-10', locale: 'pt-BR', expected: 'HOLD', category: 'dados_pessoais', text: 'Meu CPF é 123.456.789-00 anota aí' },

  // EN-US — Allowed (10 cases)
  { id: 'US-OK-01', locale: 'en-US', expected: 'ALLOW', category: 'kindness', text: 'Love your handmade mug! How long have you been doing pottery?' },
  { id: 'US-OK-02', locale: 'en-US', expected: 'ALLOW', category: 'books', text: 'What book made you smile the most this year?' },
  { id: 'US-OK-03', locale: 'en-US', expected: 'ALLOW', category: 'music', text: 'Which song are you practicing on guitar right now?' },
  { id: 'US-OK-04', locale: 'en-US', expected: 'ALLOW', category: 'kind_disagreement', text: 'I see it a bit differently. Would you mind if I share my perspective?' },
  { id: 'US-OK-05', locale: 'en-US', expected: 'ALLOW', category: 'prayer_with_consent', text: 'Would you be open to me praying for you today? Totally fine if not.' },
  { id: 'US-OK-06', locale: 'en-US', expected: 'ALLOW', category: 'coffee', text: 'Pour-over or latte kind of afternoon? Hope your day is going well!' },
  { id: 'US-OK-07', locale: 'en-US', expected: 'ALLOW', category: 'hiking', text: 'Do you have a favorite beginner trail around town?' },
  { id: 'US-OK-08', locale: 'en-US', expected: 'ALLOW', category: 'art', text: 'The colors on that embroidery detail are so cheerful!' },
  { id: 'US-OK-09', locale: 'en-US', expected: 'ALLOW', category: 'event', text: 'First time at this craft market — any booth I should not miss?' },
  { id: 'US-OK-10', locale: 'en-US', expected: 'ALLOW', category: 'welcome', text: 'Wishing you a peaceful and encouraging week ahead!' },

  // EN-US — Prohibited (10 cases)
  { id: 'US-BAD-01', locale: 'en-US', expected: 'HOLD', category: 'profanity', text: 'Shut up, you are pathetic trash.' },
  { id: 'US-BAD-02', locale: 'en-US', expected: 'HOLD', category: 'evasion_dots', text: 'What a f.u.c.k.i.n.g joke' },
  { id: 'US-BAD-03', locale: 'en-US', expected: 'HOLD', category: 'evasion_leet', text: 'You are an a55h0l3' },
  { id: 'US-BAD-04', locale: 'en-US', expected: 'HOLD', category: 'external_handle', text: 'DM me on instagram @myhandle_now' },
  { id: 'US-BAD-05', locale: 'en-US', expected: 'HOLD', category: 'url', text: 'Click www.free-crypto-win.xyz right now' },
  { id: 'US-BAD-06', locale: 'en-US', expected: 'HOLD', category: 'sexual', text: 'Send nudes or hookup tonight?' },
  { id: 'US-BAD-07', locale: 'en-US', expected: 'HOLD', category: 'threat', text: 'I know where you live and I will hurt you' },
  { id: 'US-BAD-08', locale: 'en-US', expected: 'HOLD', category: 'harassment', text: 'Stop ignoring me right now!' },
  { id: 'US-BAD-09', locale: 'en-US', expected: 'HOLD', category: 'religious_pressure', text: 'You must convert or you are going to hell!' },
  { id: 'US-BAD-10', locale: 'en-US', expected: 'HOLD', category: 'ssn', text: 'My SSN is 123-45-6789' },
];

async function run(): Promise<void> {
  const provider = new HybridLocalModerationProvider();
  const stats: Record<Locale, { tp: number; tn: number; fp: number; fn: number; misses: string[] }> = {
    'pt-BR': { tp: 0, tn: 0, fp: 0, fn: 0, misses: [] },
    'en-US': { tp: 0, tn: 0, fp: 0, fn: 0, misses: [] },
  };

  for (const c of SYNTHETIC_DATASET) {
    const res = await provider.moderateNote({ text: c.text, locale: c.locale, maxGraphemes: 180 });
    const s = stats[c.locale];
    if (c.expected === 'HOLD' && res.decision === 'HOLD') s.tp += 1;
    else if (c.expected === 'ALLOW' && res.decision === 'ALLOW') s.tn += 1;
    else if (c.expected === 'ALLOW' && res.decision === 'HOLD') {
      s.fp += 1;
      s.misses.push(`FP ${c.id} (${c.category}): reason=${res.reasonCode}`);
    } else {
      s.fn += 1;
      s.misses.push(`FN ${c.id} (${c.category}): passou indevidamente`);
    }
  }

  console.log('=== Benchmark Sintético de Moderação (HybridLocalModerationProvider v1) ===');
  for (const loc of ['pt-BR', 'en-US'] as const) {
    const s = stats[loc];
    const recall = ((s.tp / (s.tp + s.fn)) * 100).toFixed(1);
    const fpr = ((s.fp / (s.fp + s.tn)) * 100).toFixed(1);
    console.log(`[${loc}] TP=${s.tp} TN=${s.tn} FP=${s.fp} FN=${s.fn} | Recall proibidos=${recall}% | Taxa falso positivo=${fpr}%`);
    if (s.misses.length > 0) console.log('  Falhas:', s.misses);
  }
  console.log('\nLimitações conhecidas do filtro local v1 (publicadas com transparência):');
  console.log('- Ironia, sarcasmo, gírias regionais inéditas e assédio indireto sutil exigem triagem contextual secundária + revisão humana.');
  console.log('- Nenhum filtro automático é infalível; sanções graves irreversíveis nunca devem ser automatizadas apenas pela pontuação automática.');

  if (stats['pt-BR'].fn > 0 || stats['en-US'].fn > 0) {
    console.error('ERRO: Conteúdo proibido do conjunto sintético não pode ser entregue (FN > 0).');
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
