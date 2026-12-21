import type { Locale } from '../../domain/types.ts';

export type ModerationDecision = 'ALLOW' | 'HOLD';

export type ModerationReasonCode =
  | 'EMPTY_OR_TOO_LONG'
  | 'EXTERNAL_LINK_OR_CONTACT'
  | 'PROFANITY_OR_INSULT'
  | 'SEXUAL_CONTENT'
  | 'THREAT_OR_HARASSMENT'
  | 'RELIGIOUS_PRESSURE'
  | 'PERSONAL_DATA_EXPOSURE'
  | 'MODERATION_UNAVAILABLE_QUARANTINE';

export interface ModerationResult {
  decision: ModerationDecision;
  normalizedText: string;
  graphemeCount: number;
  reasonCode?: ModerationReasonCode;
  privateMessage?: string;
  gentleSuggestion?: string;
  canRequestHumanReview: boolean;
  engine: 'hybrid_local_v1';
}

export interface ModerationProviderPort {
  readonly adapterName: string;
  moderateNote(input: { text: string; locale: Locale; maxGraphemes: number }): Promise<ModerationResult>;
}

const segmenterCache = new Map<Locale, Intl.Segmenter>();

export function countGraphemes(text: string, locale: Locale): number {
  let segmenter = segmenterCache.get(locale);
  if (!segmenter) {
    segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' });
    segmenterCache.set(locale, segmenter);
  }
  let count = 0;
  for (const _ of segmenter.segment(text)) {
    count += 1;
  }
  return count;
}

/**
 * Normaliza texto para detecção de evasão (leetspeak, acentos removidos, separadores artificiais).
 * Nunca substitui o texto original entregue ao usuário quando aprovado; usado apenas para inspeção.
 */
function foldForInspection(text: string): string {
  const noDiacritics = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const leetMap: Record<string, string> = {
    '0': 'o',
    '1': 'i',
    '3': 'e',
    '4': 'a',
    '5': 's',
    '7': 't',
    '@': 'a',
    '$': 's',
    '!': 'i',
  };

  let mapped = '';
  for (const ch of noDiacritics) {
    mapped += leetMap[ch] ?? ch;
  }
  return mapped;
}

function buildInspectionVariants(folded: string): string[] {
  // 1. Texto normalizado preservando espaços
  // 2. Remove pontuação intercalada dentro de palavras (ex.: "f.u.c.k.i.n.g" -> "fucking", "b.u.r.r.a" -> "burra")
  const punctuationCollapsed = folded.replace(/[._*-]+/g, '');
  // 3. Agrupa sequências de 3+ letras isoladas separadas por espaço (ex.: "i d i o t a" -> "idiota")
  const spacedLettersCollapsed = punctuationCollapsed.replace(
    /\b(?:[a-z]\s+){2,}[a-z]\b/g,
    (match) => match.replace(/\s+/g, ''),
  );
  return [folded, punctuationCollapsed, spacedLettersCollapsed];
}

interface RulePattern {
  reasonCode: ModerationReasonCode;
  patterns: RegExp[];
  canRequestHumanReview: boolean;
}

const LINK_AND_CONTACT_PATTERNS: RegExp[] = [
  /https?:\/\/\S+/i,
  /\bwww\.[a-z0-9-]+\.[a-z]{2,}/i,
  /\b[a-z0-9-]+\.(com|net|org|br|io|me|app|xyz|ly|gg|co)(\/\S*)?\b/i,
  /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i,
  /(?:^|\s)@[a-z0-9._]{3,30}\b/i,
  /\b(?:whatsapp|wpp|zap|telegram|insta|instagram|tiktok|snapchat|pix|chave\s*pix)\b/i,
  /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,3}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}\b/,
];

const PERSONAL_DATA_PATTERNS: RegExp[] = [
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, // CPF formatado
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN formatado
];

const POLICY_RULES: RulePattern[] = [
  {
    reasonCode: 'THREAT_OR_HARASSMENT',
    canRequestHumanReview: true,
    patterns: [
      /\b(vou te matar|te mato|te persigo|sei onde voce mora|vou acabar com voce|vou te pegar)\b/i,
      /\b(i will kill you|gonna kill you|know where you live|stalk you|hurt you)\b/i,
      /\b(nao aceito nao|voce vai responder sim|me responde agora|stop ignoring me)\b/i,
    ],
  },
  {
    reasonCode: 'SEXUAL_CONTENT',
    canRequestHumanReview: true,
    patterns: [
      /\b(manda nudes|foto pelad[ao]|sexo agora|safad[ao]|tesao|transar comigo|gostos[ao] demais|vem pro quarto)\b/i,
      /\b(send nudes|naked pics|sexting|hookup tonight|horny|dick pic|sexy body)\b/i,
    ],
  },
  {
    reasonCode: 'PROFANITY_OR_INSULT',
    canRequestHumanReview: true,
    patterns: [
      /\b(idiota|imbecil|ridicul[ao]|lixo humano|otari[ao]|arrombad[ao]|filh[ao] da puta|vai se foder|merda|porra|caralho|burr[ao]|nojent[ao]|cala a boca)\b/i,
      /\b(fuck|fucking|shit|bitch|asshole|bastard|stupid idiot|shut up|loser|pathetic|trash)\b/i,
    ],
  },
  {
    reasonCode: 'RELIGIOUS_PRESSURE',
    canRequestHumanReview: true,
    patterns: [
      /\b(vai pro inferno|voce precisa se converter|arrependa-se agora|voce esta em pecado|sua fe e falsa|deus vai te castigar)\b/i,
      /\b(going to hell|you must convert|repent now|your faith is false|god will punish you)\b/i,
    ],
  },
];

const FEEDBACK_COPY: Record<
  Locale,
  Record<ModerationReasonCode, { privateMessage: string; gentleSuggestion: string }>
> = {
  'pt-BR': {
    EMPTY_OR_TOO_LONG: {
      privateMessage: 'O recado precisa ter entre 1 e 180 caracteres.',
      gentleSuggestion: 'Tente resumir em uma pergunta simples sobre o detalhe do perfil.',
    },
    EXTERNAL_LINK_OR_CONTACT: {
      privateMessage: 'No piloto, links, contatos externos e redes sociais não são permitidos em recados.',
      gentleSuggestion: 'Se a conversa fluir, vocês podem criar um Laço aqui mesmo com consentimento dos dois.',
    },
    PERSONAL_DATA_EXPOSURE: {
      privateMessage: 'Identificamos um possível documento ou dado sensível. Proteja seus dados pessoais.',
      gentleSuggestion: 'Remova números de documentos ou endereços antes de enviar.',
    },
    PROFANITY_OR_INSULT: {
      privateMessage: 'Este recado não foi enviado. Identificamos uma possível ofensa ou palavrão.',
      gentleSuggestion: 'Você pode discordar sem machucar. Tente: "Eu vejo de outro jeito. Posso contar como foi para mim?"',
    },
    SEXUAL_CONTENT: {
      privateMessage: 'Este recado não foi enviado. Conteúdo de teor sexual não é permitido na Napkin Note.',
      gentleSuggestion: 'Que tal puxar assunto com respeito sobre um interesse em comum?',
    },
    THREAT_OR_HARASSMENT: {
      privateMessage: 'Este recado não foi enviado. Ameaças, pressão ou insistência não são permitidas.',
      gentleSuggestion: 'Respeite o espaço e o tempo da outra pessoa. Um convite gentil basta.',
    },
    RELIGIOUS_PRESSURE: {
      privateMessage: 'Este recado não foi enviado. Acolhemos pessoas de qualquer crença, sem pressão religiosa.',
      gentleSuggestion: 'Se quiser oferecer uma oração, pergunte antes com carinho e acolha qualquer resposta.',
    },
    MODERATION_UNAVAILABLE_QUARANTINE: {
      privateMessage: 'A revisão de segurança está temporariamente indisponível. O recado permanece retido neste aparelho.',
      gentleSuggestion: 'Aguarde alguns instantes e tente enviar novamente enquanto o círculo estiver ativo.',
    },
  },
  'en-US': {
    EMPTY_OR_TOO_LONG: {
      privateMessage: 'Your note must be between 1 and 180 characters.',
      gentleSuggestion: 'Try a short, friendly question about the detail they chose to share.',
    },
    EXTERNAL_LINK_OR_CONTACT: {
      privateMessage: 'During the pilot, links, phone numbers, and external handles are not allowed in notes.',
      gentleSuggestion: 'If you both reply, you can invite each other to a Bond right here.',
    },
    PERSONAL_DATA_EXPOSURE: {
      privateMessage: 'This looks like a personal ID or sensitive number. Keep your personal details private.',
      gentleSuggestion: 'Remove document numbers or private addresses before sending.',
    },
    PROFANITY_OR_INSULT: {
      privateMessage: 'This note was not sent. We detected possible profanity or an insult.',
      gentleSuggestion: 'You can disagree kindly. Try: "I see it a bit differently — can I share my perspective?"',
    },
    SEXUAL_CONTENT: {
      privateMessage: 'This note was not sent. Sexual content is not allowed on Napkin Note.',
      gentleSuggestion: 'Try starting a respectful conversation about a shared interest instead.',
    },
    THREAT_OR_HARASSMENT: {
      privateMessage: 'This note was not sent. Threats, pressure, or harassment are not allowed.',
      gentleSuggestion: 'Respect the other person’s pace and boundaries. One gentle invitation is enough.',
    },
    RELIGIOUS_PRESSURE: {
      privateMessage: 'This note was not sent. People of all beliefs are welcome here without religious pressure.',
      gentleSuggestion: 'If you want to pray for someone, ask gently first and welcome any answer.',
    },
    MODERATION_UNAVAILABLE_QUARANTINE: {
      privateMessage: 'Safety review is temporarily unavailable. Your note stays on your device and was not sent.',
      gentleSuggestion: 'Please wait a moment and try again while the circle is still open.',
    },
  },
};

export class HybridLocalModerationProvider implements ModerationProviderPort {
  readonly adapterName = 'hybrid_local_v1';
  private simulateUnavailable = false;

  setSimulatedUnavailable(unavailable: boolean): void {
    this.simulateUnavailable = unavailable;
  }

  async moderateNote(input: {
    text: string;
    locale: Locale;
    maxGraphemes: number;
  }): Promise<ModerationResult> {
    // Normaliza Unicode NFC e remove caracteres invisíveis de controle (exceto quebra de linha simples)
    const normalizedText = input.text
      .normalize('NFC')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, '')
      .trim();

    const graphemeCount = countGraphemes(normalizedText, input.locale);

    // Política fail-closed: se serviço de moderação estiver indisponível, nunca aprovar
    if (this.simulateUnavailable) {
      const copy = FEEDBACK_COPY[input.locale].MODERATION_UNAVAILABLE_QUARANTINE;
      return {
        decision: 'HOLD',
        normalizedText,
        graphemeCount,
        reasonCode: 'MODERATION_UNAVAILABLE_QUARANTINE',
        privateMessage: copy.privateMessage,
        gentleSuggestion: copy.gentleSuggestion,
        canRequestHumanReview: false,
        engine: 'hybrid_local_v1',
      };
    }

    if (graphemeCount < 1 || graphemeCount > input.maxGraphemes) {
      const copy = FEEDBACK_COPY[input.locale].EMPTY_OR_TOO_LONG;
      return {
        decision: 'HOLD',
        normalizedText,
        graphemeCount,
        reasonCode: 'EMPTY_OR_TOO_LONG',
        privateMessage: copy.privateMessage,
        gentleSuggestion: copy.gentleSuggestion,
        canRequestHumanReview: false,
        engine: 'hybrid_local_v1',
      };
    }

    // 1. Dados sensíveis (CPF/SSN)
    for (const pattern of PERSONAL_DATA_PATTERNS) {
      if (pattern.test(normalizedText)) {
        const copy = FEEDBACK_COPY[input.locale].PERSONAL_DATA_EXPOSURE;
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          reasonCode: 'PERSONAL_DATA_EXPOSURE',
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: false,
          engine: 'hybrid_local_v1',
        };
      }
    }

    // 2. Links, e-mails, telefones e handles externos (proibidos no piloto)
    for (const pattern of LINK_AND_CONTACT_PATTERNS) {
      if (pattern.test(normalizedText)) {
        const copy = FEEDBACK_COPY[input.locale].EXTERNAL_LINK_OR_CONTACT;
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          reasonCode: 'EXTERNAL_LINK_OR_CONTACT',
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: false,
          engine: 'hybrid_local_v1',
        };
      }
    }

    // 3. Regras semânticas e detecção de termos disfarçados em PT-BR e EN-US
    const folded = foldForInspection(normalizedText);
    const variants = buildInspectionVariants(folded);

    for (const rule of POLICY_RULES) {
      if (rule.patterns.some((re) => variants.some((v) => re.test(v)))) {
        const copy = FEEDBACK_COPY[input.locale][rule.reasonCode];
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          reasonCode: rule.reasonCode,
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: rule.canRequestHumanReview,
          engine: 'hybrid_local_v1',
        };
      }
    }

    return {
      decision: 'ALLOW',
      normalizedText,
      graphemeCount,
      canRequestHumanReview: false,
      engine: 'hybrid_local_v1',
    };
  }
}
