// Spelling and sound comparisons are local to voice review. Never rewrite
// the transcript, saved catalog spelling or the keys used for learned aliases.
function soundKey(word: string) {
  return word.replace(/ph/g, "f").replace(/ck/g, "k")
    .replace(/c(?=[eiy])/g, "s").replace(/[cq]/g, "k").replace(/x/g, "ks")
    .replace(/z/g, "s").replace(/w/g, "v")
    .replace(/([a-z])\1+/g, "$1").replace(/[aeiouy]/g, "");
}

function trigrams(word: string) {
  const padded = "  " + word + " ";
  return new Set(Array.from({ length: word.length + 1 }, (_, i) => padded.slice(i, i + 3)));
}

// Levenshtein distance with an early exit for unrelated words.
function distance(a: string, b: string, limit: number) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row.push(Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1])));
    }
    if (Math.min(...row) > limit) return limit + 1;
    prev = row;
  }
  return prev[b.length];
}

const eligible = (word: string) => /^[a-z]{4,24}$/.test(word) && !["front", "rear", "left", "right"].includes(word);

/** Build once per catalog lookup and cache repeated words across the recording. */
export function voiceWordMatcher(vocabulary: Set<string>) {
  const candidates = [...vocabulary].filter(eligible).map(word => ({
    word, sound: soundKey(word), grams: trigrams(word),
  }));
  const cache = new Map<string, string>();
  return (input: string) => {
    if (!eligible(input) || vocabulary.has(input)) return input;
    const cached = cache.get(input);
    if (cached) return cached;
    const sound = soundKey(input);
    const grams = trigrams(input);
    let best = input;
    let highest = 0;
    for (const candidate of candidates) {
      const { word } = candidate;
      const length = Math.max(input.length, word.length);
      const similarSound = sound.length >= 3 && sound === candidate.sound;
      const limit = length >= 8 ? 2 : 1;
      if (Math.abs(input.length - word.length) > limit) continue;
      if (!similarSound && input[0] !== word[0]) continue;
      let common = 0;
      for (const gram of grams) if (candidate.grams.has(gram)) common++;
      const similarity = 2 * common / (grams.size + candidate.grams.size);
      if (!similarSound && similarity < 0.35) continue;
      const edits = distance(input, word, similarSound ? 3 : limit);
      if (edits > (similarSound ? 3 : limit)) continue;
      const score = similarity + (similarSound ? 0.4 : 0) + 1 - edits / length;
      if (score > highest) {
        best = word;
        highest = score;
      } else if (score === highest) {
        best = input; // No arbitrary choice between equally close spellings.
      }
    }
    cache.set(input, best);
    return best;
  };
}
