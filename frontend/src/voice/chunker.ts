/**
 * Splits a streaming reply into speakable pieces. Groq TTS takes at most 200 characters,
 * and the free plan counts requests, so only the first piece is sent early.
 */
export class Chunker {
  private buffer = "";
  private first = true;

  constructor(private readonly max = 200) {}

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const cut = this.cutPoint();
      if (cut < 0) return out;
      const piece = clean(this.buffer.slice(0, cut));
      this.buffer = this.buffer.slice(cut);
      if (piece) {
        out.push(piece);
        this.first = false;
      }
    }
  }

  flush(): string[] {
    const out = this.push("");
    let rest = clean(this.buffer);
    this.buffer = "";
    while (rest.length > this.max) {
      const space = rest.lastIndexOf(" ", this.max);
      const cut = space > 0 ? space : this.max;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  }

  private cutPoint(): number {
    const ends = [...this.buffer.matchAll(/[.!?](?=\s)|\n/g)].map((m) => m.index! + 1);
    if (this.first) {
      // Don't send a lone "Yes." as its own request.
      const early = ends.find((e) => e >= 12 && e <= this.max);
      if (early !== undefined) return early;
    }
    if (this.buffer.length <= this.max) return -1;
    const fit = ends.filter((e) => e <= this.max).pop();
    if (fit !== undefined) return fit;
    const space = this.buffer.lastIndexOf(" ", this.max);
    return space > 0 ? space : this.max;
  }
}

/** Remove markup that should not be read aloud. */
export function clean(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, " The code is on screen. ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#>|[\]]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
