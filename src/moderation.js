// Chat moderation: catches profanity (including spaced / leetspeak obfuscations)
// without triggering false positives on normal words like "classic", "pass", "assessment".

const BANNED_WORDS = [
  'fuck',
  'fucking',
  'fucker',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dickhead',
  'motherfucker',
  'cunt',
  'slut',
  'whore',
  'madarchod',
  'bhenchod',
  'behenchod',
  'chutiya',
  'bhosdike',
  'gandu',
  'harami',
  'randi',
  'kamina',
];

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's',
  '!': 'i',
  '*': '',
};

function normalizeToken(str) {
  return str
    .toLowerCase()
    .replace(/[013457@$!*]/g, (ch) => LEET_MAP[ch] ?? ch)
    .replace(/(.)\1{2,}/g, '$1$1'); // collapse "fuuuuuck" -> "fuuck"
}

function collapseRepeats(str) {
  return str.replace(/(.)\1+/g, '$1');
}

const BANNED_SET = new Set(BANNED_WORDS);
const BANNED_COLLAPSED = new Set(BANNED_WORDS.map(collapseRepeats));

// Build patterns that catch single letters separated by spaces/punctuation: "f u c k", "f.u.c.k", "s-h-i-t"
const SPACED_PATTERNS = BANNED_WORDS.map((word) => {
  const letters = word.split('').map((c) => `${c}+`).join('[\\s._\\-*]*');
  return { word, regex: new RegExp(`(?<![a-z])${letters}(?![a-z])`, 'i') };
});

export function moderateMessage(rawText) {
  if (typeof rawText !== 'string') {
    return { allowed: false, reason: 'Message must be text.' };
  }
  const text = rawText.trim();
  if (!text) {
    return { allowed: false, reason: 'Message cannot be empty.' };
  }
  if (text.length > 240) {
    return { allowed: false, reason: 'Message must be 240 characters or fewer.' };
  }

  // Reject pure spam links
  if (/https?:\/\/|www\.|\.(xyz|zip|click|top)\b/i.test(text)) {
    return { allowed: false, reason: 'Links are not allowed in match chat.', flagged: true };
  }

  // Token-level check with word boundaries avoids false positives like "classic" / "pass"
  const normalized = normalizeToken(text);
  const tokens = normalized.split(/[^a-z]+/).filter(Boolean);
  for (const tok of tokens) {
    if (BANNED_SET.has(tok) || BANNED_COLLAPSED.has(collapseRepeats(tok))) {
      return { allowed: false, reason: 'Message blocked by chat moderation.', flagged: true };
    }
  }

  // Spaced/punctuated obfuscation check ("f u c k", "f.u.c.k")
  const normalizedNoLeetPunct = text
    .toLowerCase()
    .replace(/[013457@$!]/g, (ch) => LEET_MAP[ch] ?? ch);
  for (const { regex } of SPACED_PATTERNS) {
    if (regex.test(normalizedNoLeetPunct)) {
      return { allowed: false, reason: 'Message blocked by chat moderation.', flagged: true };
    }
  }

  // Excessive shouting (>85% caps on long messages)
  const letters = text.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 16) {
    const upper = letters.replace(/[^A-Z]/g, '').length;
    if (upper / letters.length > 0.85) {
      return { allowed: false, reason: 'Please avoid excessive ALL CAPS in chat.', flagged: true };
    }
  }

  return { allowed: true, text };
}
