import { AscentSnapshot } from '../../domain/models/boulder-ascent-session';
import { GambleMode, WagerStance } from '../../domain/models/value-objects';

export type BeepCommandAction =
  | 'push'
  | 'gamble'
  | 'compensate'
  | 'verify'
  | 'new_session'
  | 'camera'
  | 'toggle_dock'
  | 'status'
  | 'help';

export interface BeepInterpretation {
  action: BeepCommandAction;
  tributeXi?: number;
  stance?: WagerStance;
  gambleMode?: GambleMode;
  allIn?: boolean;
  cameraPreset?: 'follow' | 'summit' | 'klepsydra' | 'overview';
  reply: string;
}

/**
 * Natural-language command parser and fourth-wall philosophical engine for
 * B.E.E.P. (Behavioural Event & Execution Processor).
 */
export function interpretBeepPrompt(
  rawPrompt: string,
  snapshot: AscentSnapshot | null
): BeepInterpretation {
  const prompt = rawPrompt.trim();
  const lower = prompt.toLowerCase();

  if (!lower) {
    return {
      action: 'help',
      reply:
        'B.E.E.P. listening. Try "bold push 3 xi", "hubris 5", "all in", "double or nothing 2 xi", "fate dice 1 xi", or "undo last push".',
    };
  }

  if (/\b(undo|compensate|rollback|revert|refund)\b/.test(lower)) {
    return {
      action: 'compensate',
      reply:
        'Invoking Saga Guardian compensation. Even Zeus honors an idempotent receipt when the slope cheats.',
    };
  }

  if (/\b(verify|aegis|audit|integrity|hash|dna|chain|security)\b/.test(lower)) {
    return {
      action: 'verify',
      reply:
        'Summoning Aegis audit ledger. Recomputing SHA-256 execution frames from Genesis to present.',
    };
  }

  if (
    /\b(new|restart|reset|fresh|rebirth|pilgrimage)\b/.test(lower) &&
    !/push|bet|wager|gamble|dice|double/.test(lower)
  ) {
    return {
      action: 'new_session',
      reply:
        'Fresh limestone, fresh delusion. Spinning up a clean pilgrimage at 0.00 m with 25.00 Ξ.',
    };
  }

  if (
    /\b(summit|peak|altar)\b/.test(lower) &&
    /\b(view|camera|look|focus|pan)\b/.test(lower)
  ) {
    return {
      action: 'camera',
      cameraPreset: 'summit',
      reply: 'Pivoting optics toward the Summit Altar. Spoiler: gravity remembers your name.',
    };
  }

  if (
    /\b(clock|klepsydra|water|vessel)\b/.test(lower) &&
    /\b(view|camera|look|focus|pan)\b/.test(lower)
  ) {
    return {
      action: 'camera',
      cameraPreset: 'klepsydra',
      reply: 'Framing the Klepsydra Water-Clock. Watch the cerulean tide adjudicate your hubris.',
    };
  }

  if (/\b(overview|wide|mountain)\b/.test(lower)) {
    return {
      action: 'camera',
      cameraPreset: 'overview',
      reply: 'Pulling back to survey Mount Tartarus in full existential scale.',
    };
  }

  if (
    /\b(follow|boulder|sisyphus)\b/.test(lower) &&
    /\b(view|camera|look|focus|pan)\b/.test(lower)
  ) {
    return {
      action: 'camera',
      cameraPreset: 'follow',
      reply: 'Locking chase camera behind Sisyphus and the stone.',
    };
  }

  if (/\b(hide|collapse|minimal|zen)\b/.test(lower)) {
    return {
      action: 'toggle_dock',
      reply:
        'Collapsing the dock. Pure limestone and silence. Press H whenever you miss buttons.',
    };
  }

  const numberMatch = lower.match(/(\d+(?:\.\d+)?)/);
  const parsedXi = numberMatch ? parseFloat(numberMatch[1]) : undefined;
  const isAllIn = /\b(all[\s-]*in|yolo|max[\s-]*bet)\b/.test(lower);
  const availableXi = snapshot
    ? Math.max(0.01, Math.floor((Number(snapshot.balanceMicroXi) / 1_000_000) * 100) / 100)
    : 1.5;

  if (/\b(dice|jackpot|cerberus|fate\s*dice)\b/.test(lower)) {
    const wagerXi = isAllIn
      ? availableXi
      : parsedXi && Number.isFinite(parsedXi) && parsedXi > 0
        ? parsedXi
        : 1.5;
    return {
      action: 'gamble',
      gambleMode: 'fate_dice',
      tributeXi: wagerXi,
      allIn: isAllIn,
      reply: `Casting Cerberus Fate Dice for ${wagerXi.toFixed(2)} Ξ at 5.0× jackpot odds.`,
    };
  }

  if (/\b(double|flip|coin|obol|styx|gamble|bet|wager)\b/.test(lower)) {
    const wagerXi = isAllIn
      ? availableXi
      : parsedXi && Number.isFinite(parsedXi) && parsedXi > 0
        ? parsedXi
        : 2.0;
    return {
      action: 'gamble',
      gambleMode: 'double_or_nothing',
      tributeXi: wagerXi,
      allIn: isAllIn,
      reply: `Flipping the Styx obol for ${wagerXi.toFixed(2)} Ξ — double or nothing.`,
    };
  }

  let stance: WagerStance = 'steady';
  if (/\b(hubris|high|reckless|extreme|4x|all[\s-]*in|yolo)\b/.test(lower)) {
    stance = 'hubris';
  } else if (/\b(bold|risky|hard|aggressive|2\.5x)\b/.test(lower)) {
    stance = 'bold';
  }

  if (
    isAllIn ||
    stance !== 'steady' ||
    /\b(push|heave|shove|offer|tribute|climb|roll|ascend|spin|slot|slots|lever|pull)\b/.test(
      lower
    ) ||
    /^\d+(\.\d+)?(\s*xi)?$/.test(lower)
  ) {
    const tributeXi = isAllIn
      ? availableXi
      : parsedXi && Number.isFinite(parsedXi) && parsedXi > 0
        ? parsedXi
        : 1.5;
    return {
      action: 'push',
      stance,
      tributeXi,
      allIn: isAllIn,
      reply: `Spinning the Fate Reels with ${tributeXi.toFixed(2)} Ξ (${stance}) against the stone.`,
    };
  }

  if (/\b(status|where|altitude|balance|progress|stats|how)\b/.test(lower)) {
    if (!snapshot) {
      return {
        action: 'status',
        reply: 'No boulder on the slope yet. Command "new pilgrimage" or press Spin & Push.',
      };
    }
    const altM = (Number(snapshot.altitudeMm) / 1000).toFixed(2);
    const balXi = (Number(snapshot.balanceMicroXi) / 1_000_000).toFixed(2);
    return {
      action: 'status',
      reply: `Altitude ${altM} m of 1000.00 m · Treasury ${balXi} Ξ · ${snapshot.pushCount} spins logged.`,
    };
  }

  if (/\b(why|meaning|absurd|camus|hell|zeus|sisyphus)\b/.test(lower)) {
    return {
      action: 'status',
      reply:
        'The Gods engineered an eternal loop; we wired Fate Reels, SHA-256 receipts, and Saga rollbacks into it.',
    };
  }

  return {
    action: 'help',
    reply:
      'B.E.E.P. parsed existential static. Try "spin 2 xi", "bold push 3 xi", "all in", "double or nothing 2 xi", or "verify aegis".',
  };
}

/**
 * Generates concise fourth-wall B.E.E.P. commentary after an ascent outcome.
 */
export function buildOutcomeCommentary(
  phase: string,
  altitudeMm: number,
  balanceMicroXi: number,
  tributeXi: number,
  stance: WagerStance = 'steady',
  streakCount = 0,
  reelOutcomeLabel?: string
): string {
  const altM = (altitudeMm / 1000).toFixed(1);
  const balXi = (balanceMicroXi / 1_000_000).toFixed(2);
  const streakNote = streakCount >= 2 ? ` Hot streak ×${streakCount}!` : '';
  const reelPrefix = reelOutcomeLabel ? `${reelOutcomeLabel}: ` : '';

  switch (phase) {
    case 'REPRIEVE_CONFERRED':
      return `${reelPrefix}${stance} win on ${tributeXi.toFixed(2)} Ξ.${streakNote} Climbed to ${altM} m; treasury ${balXi} Ξ.`;
    case 'SLIP_OCCURRED':
      return `${reelPrefix}stone slips to ${altM} m and ${tributeXi.toFixed(2)} Ξ stays in Tartarus—hit Undo to rewind.`;
    case 'SUMMIT_REACHED':
      return `1,000.00 m attained! Enjoy the thin air—the Absurd Invariant awaits your next spin.`;
    case 'ETERNAL_RECURRENCE_RESET':
      return `Eternal Recurrence triggered. The stone thunders back to 0.0 m. Sisyphus begins again.`;
    default:
      return `State synchronized at ${altM} m with ${balXi} Ξ remaining.`;
  }
}
