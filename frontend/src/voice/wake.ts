/** Wake-word matching on transcripts, tolerant of how speech-to-text spells "ARCON". */
const NAME = "(?:arcon|arkon|archon|arcane|ar[ -]?con|r[ -]?con|arkhan|argon)";
const LEADING = new RegExp(`^\\W*(?:(?:hey|hi|okay|ok|hello)\\W+)?${NAME}\\b[\\s,.!?:;-]*`, "i");
const TRAILING = new RegExp(`[\\s,]+${NAME}\\W*$`, "i");

export interface Wake {
  woke: boolean;
  command: string;
}

export function parseWake(transcript: string): Wake {
  const text = transcript.trim();
  if (LEADING.test(text)) return { woke: true, command: text.replace(LEADING, "").trim() };
  if (TRAILING.test(text)) return { woke: true, command: text.replace(TRAILING, "").trim() };
  return { woke: false, command: text };
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

export function isStopCommand(command: string): boolean {
  return /^(?:(?:please )?(?:stop|quiet|be quiet|cancel|enough|shut up|never ?mind|that'll do|that will do))(?: (?:talking|now|please|thanks|thank you))*$/.test(
    words(command).join(" "),
  );
}

/** True when a "heard" phrase is really ARCON's own voice leaking back into the mic. */
export function isEcho(heard: string, spoken: string): boolean {
  const h = words(heard);
  return h.length >= 3 && ` ${words(spoken).join(" ")} `.includes(` ${h.join(" ")} `);
}
