import type { Locale } from '../../domain/types.ts';
import type { NoteCategory } from '../rules/rulesEngine.ts';

export type ModerationDecision = 'ALLOW' | 'HOLD';

export type ModerationReasonCode =
  | 'EMPTY_OR_TOO_LONG'
  | 'EXTERNAL_LINK_OR_CONTACT'
  | 'PROFANITY_OR_INSULT'
  | 'SEXUAL_CONTENT'
  | 'THREAT_OR_HARASSMENT'
  | 'RELIGIOUS_PRESSURE'
  | 'PERSONAL_DATA_EXPOSURE'
  | 'ROMANTIC_CONTENT_NOT_ALLOWED_IN_FRIENDSHIP'
  | 'RECIPIENT_IN_EXCLUSIVE_ROMANCE_BOND'
  | 'CATEGORY_CONTENT_MISMATCH'
  | 'MODERATION_UNAVAILABLE_QUARANTINE';

export type PositiveContentKind =
  | 'GRATITUDE'
  | 'ENCOURAGEMENT'
  | 'CELEBRATION'
  | 'CARE'
  | 'NEUTRAL';

export type DetectedNoteTone = 'FRIENDLY_OR_FAMILY' | 'FLIRT' | 'ROMANCE';

export interface ModerationContext {
  disallowRomanticContent?: boolean;
  romanticRestrictionContext?: 'FRIENDSHIP_BOND' | 'EXCLUSIVE_ROMANCE_PROTECTION';
  declaredCategory?: NoteCategory;
  enforceSemanticCategoryCheck?: boolean;
}

export interface ModerationResult {
  decision: ModerationDecision;
  normalizedText: string;
  graphemeCount: number;
  positiveContentKind: PositiveContentKind;
  detectedTone: DetectedNoteTone;
  reasonCode?: ModerationReasonCode;
  privateMessage?: string;
  gentleSuggestion?: string;
  canRequestHumanReview: boolean;
  engine: 'hybrid_local_v1';
}

export interface ModerationProviderPort {
  readonly adapterName: string;
  moderateNote(input: {
    text: string;
    locale: Locale;
    maxGraphemes: number;
    context?: ModerationContext;
  }): Promise<ModerationResult>;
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
  const punctuationCollapsed = folded.replace(/[._*-]+/g, '');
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

/**
 * Padrões de conteúdo / investida romântica bloqueados em Laços de Amizade
 * ou direcionados por terceiros a quem já possui um Laço de Romance exclusivo (1:1).
 */
const ROMANTIC_CONTENT_PATTERNS: RegExp[] = [
  /\b(quero namorar voce|quer namorar comigo|estou apaixonad[ao] por voce|me apaixonei por voce|beija[r]? voce|me da um beijo|encontro romantico|jantar romantico|te amo como amor|meu amor|minha paixao|casa comigo|fica comigo romanticamente)\b/i,
  /\b(want to date you|be my girlfriend|be my boyfriend|in love with you|fell in love with you|kiss you|kiss me|romantic date|marry me|my sweetheart|romance with you)\b/i,
];

const FLIRT_CONTENT_PATTERNS: RegExp[] = [
  /\b(flertar com voce|estou flertando|voce mexeu comigo|seu sorriso me encantou|quero te conhecer romanticamente|acho voce um charme|clima entre nos|te achei muito atraente)\b/i,
  /\b(flirt with you|flirting with you|your smile charmed me|crush on you|you are so attractive|butterflies around you)\b/i,
];

export function detectNoteTone(variants: string[]): DetectedNoteTone {
  if (ROMANTIC_CONTENT_PATTERNS.some((re) => variants.some((v) => re.test(v)))) {
    return 'ROMANCE';
  }
  if (FLIRT_CONTENT_PATTERNS.some((re) => variants.some((v) => re.test(v)))) {
    return 'FLIRT';
  }
  return 'FRIENDLY_OR_FAMILY';
}

/**
 * Classificação de conteúdo positivo para a gamificação saudável "Regar a Plantinha".
 * Nunca usa informações devocionais/fé para métricas individuais (§2).
 */
export function classifyPositiveCareContent(normalizedText: string): PositiveContentKind {
  const folded = foldForInspection(normalizedText);
  if (/\b(celebrar|comemorar|aniversario|mes juntos|feliz mes|celebrate|anniversary|proud of you|parabens)\b/i.test(folded)) {
    return 'CELEBRATION';
  }
  if (/\b(obrigad[ao]|gratidao|grato|grata|agradeco|thank you|thanks|grateful|appreciate)\b/i.test(folded)) {
    return 'GRATITUDE';
  }
  if (/\b(forca|torcendo por voce|voce consegue|coragem|estou com voce|rooting for you|you got this|encouraging|keep going)\b/i.test(folded)) {
    return 'ENCOURAGEMENT';
  }
  if (/\b(como voce esta|como foi seu dia|lembrei de voce|saudade|bom dia|boa tarde|espero que esteja bem|thinking of you|how was your day|hope you are well)\b/i.test(folded)) {
    return 'CARE';
  }
  return 'NEUTRAL';
}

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
    ROMANTIC_CONTENT_NOT_ALLOWED_IN_FRIENDSHIP: {
      privateMessage: 'Este recado não foi enviado. Em um Laço de Amizade não são permitidas mensagens de cunho romântico.',
      gentleSuggestion: 'Cultive esta amizade com respeito: compartilhe uma novidade, gratidão ou pergunta amigável.',
    },
    RECIPIENT_IN_EXCLUSIVE_ROMANCE_BOND: {
      privateMessage: 'Este recado não foi enviado. Mensagens de cunho romântico não estão disponíveis para este contato.',
      gentleSuggestion: 'Você ainda pode enviar uma mensagem gentil e estritamente amigável.',
    },
    CATEGORY_CONTENT_MISMATCH: {
      privateMessage: 'O texto do recadinho não parece combinar com o tipo selecionado (Amizade, Familiar, Flerte ou Romance).',
      gentleSuggestion: 'Ajuste o texto ou escolha o tipo de recadinho que corresponde à sua intenção com transparência.',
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
    ROMANTIC_CONTENT_NOT_ALLOWED_IN_FRIENDSHIP: {
      privateMessage: 'This note was not sent. Romantic messages are not allowed inside a Friendship Bond.',
      gentleSuggestion: 'Nurture this friendship kindly with encouragement, gratitude, or a friendly question.',
    },
    RECIPIENT_IN_EXCLUSIVE_ROMANCE_BOND: {
      privateMessage: 'This note was not sent. Romantic messages are not available for this contact.',
      gentleSuggestion: 'You can still send a kind, strictly friendly note.',
    },
    CATEGORY_CONTENT_MISMATCH: {
      privateMessage: 'The message content does not match the selected note type (Friendship, Family, Flirt, or Romance).',
      gentleSuggestion: 'Edit your note or select the note type that transparently matches your intention.',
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
    context?: ModerationContext;
  }): Promise<ModerationResult> {
    const normalizedText = input.text
      .normalize('NFC')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, '')
      .trim();

    const graphemeCount = countGraphemes(normalizedText, input.locale);

    if (this.simulateUnavailable) {
      const copy = FEEDBACK_COPY[input.locale].MODERATION_UNAVAILABLE_QUARANTINE;
      return {
        decision: 'HOLD',
        normalizedText,
        graphemeCount,
        positiveContentKind: 'NEUTRAL',
        detectedTone: 'FRIENDLY_OR_FAMILY',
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
        positiveContentKind: 'NEUTRAL',
        detectedTone: 'FRIENDLY_OR_FAMILY',
        reasonCode: 'EMPTY_OR_TOO_LONG',
        privateMessage: copy.privateMessage,
        gentleSuggestion: copy.gentleSuggestion,
        canRequestHumanReview: false,
        engine: 'hybrid_local_v1',
      };
    }

    for (const pattern of PERSONAL_DATA_PATTERNS) {
      if (pattern.test(normalizedText)) {
        const copy = FEEDBACK_COPY[input.locale].PERSONAL_DATA_EXPOSURE;
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          positiveContentKind: 'NEUTRAL',
          detectedTone: 'FRIENDLY_OR_FAMILY',
          reasonCode: 'PERSONAL_DATA_EXPOSURE',
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: false,
          engine: 'hybrid_local_v1',
        };
      }
    }

    for (const pattern of LINK_AND_CONTACT_PATTERNS) {
      if (pattern.test(normalizedText)) {
        const copy = FEEDBACK_COPY[input.locale].EXTERNAL_LINK_OR_CONTACT;
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          positiveContentKind: 'NEUTRAL',
          detectedTone: 'FRIENDLY_OR_FAMILY',
          reasonCode: 'EXTERNAL_LINK_OR_CONTACT',
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: false,
          engine: 'hybrid_local_v1',
        };
      }
    }

    const folded = foldForInspection(normalizedText);
    const variants = buildInspectionVariants(folded);
    const detectedTone = detectNoteTone(variants);

    for (const rule of POLICY_RULES) {
      if (rule.patterns.some((re) => variants.some((v) => re.test(v)))) {
        const copy = FEEDBACK_COPY[input.locale][rule.reasonCode];
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          positiveContentKind: 'NEUTRAL',
          detectedTone,
          reasonCode: rule.reasonCode,
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: rule.canRequestHumanReview,
          engine: 'hybrid_local_v1',
        };
      }
    }

    // Regra contextual: proibir conteúdo romântico/flerte em Laços de Amizade ou contra quem já está em Laço de Romance exclusivo
    if (input.context?.disallowRomanticContent && (detectedTone === 'ROMANCE' || detectedTone === 'FLIRT')) {
      const reasonCode: ModerationReasonCode =
        input.context.romanticRestrictionContext === 'EXCLUSIVE_ROMANCE_PROTECTION'
          ? 'RECIPIENT_IN_EXCLUSIVE_ROMANCE_BOND'
          : 'ROMANTIC_CONTENT_NOT_ALLOWED_IN_FRIENDSHIP';
      const copy = FEEDBACK_COPY[input.locale][reasonCode];
      return {
        decision: 'HOLD',
        normalizedText,
        graphemeCount,
        positiveContentKind: 'NEUTRAL',
        detectedTone,
        reasonCode,
        privateMessage: copy.privateMessage,
        gentleSuggestion: copy.gentleSuggestion,
        canRequestHumanReview: true,
        engine: 'hybrid_local_v1',
      };
    }

    // Checagem semântica pela IA/Moderação: o texto combina com o tipo de recadinho declarado pelo usuário?
    if (input.context?.enforceSemanticCategoryCheck && input.context.declaredCategory) {
      const declared = input.context.declaredCategory;
      const disguisedRomanticAsFriendlyOrFamily =
        (declared === 'FRIENDSHIP' || declared === 'FAMILY') &&
        (detectedTone === 'ROMANCE' || detectedTone === 'FLIRT');
      const disguisedRomanceAsFlirt = declared === 'FLIRT' && detectedTone === 'ROMANCE';

      if (disguisedRomanticAsFriendlyOrFamily || disguisedRomanceAsFlirt) {
        const copy = FEEDBACK_COPY[input.locale].CATEGORY_CONTENT_MISMATCH;
        return {
          decision: 'HOLD',
          normalizedText,
          graphemeCount,
          positiveContentKind: 'NEUTRAL',
          detectedTone,
          reasonCode: 'CATEGORY_CONTENT_MISMATCH',
          privateMessage: copy.privateMessage,
          gentleSuggestion: copy.gentleSuggestion,
          canRequestHumanReview: true,
          engine: 'hybrid_local_v1',
        };
      }
    }

    return {
      decision: 'ALLOW',
      normalizedText,
      graphemeCount,
      positiveContentKind: classifyPositiveCareContent(normalizedText),
      detectedTone,
      canRequestHumanReview: false,
      engine: 'hybrid_local_v1',
    };
  }
}
