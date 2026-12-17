export interface Settings {
  micId: string;
  engine: "groq" | "browser";
  groqVoice: string;
  browserVoice: string;
  requireWake: boolean;
  bargeIn: boolean;
  sensitivity: number;
  silenceMs: number;
  followUpSeconds: number;
}

export const DEFAULTS: Settings = {
  micId: "",
  engine: "groq",
  groqVoice: "daniel",
  browserVoice: "",
  requireWake: true,
  bargeIn: true,
  sensitivity: 0.6,
  silenceMs: 800,
  followUpSeconds: 20,
};

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("arcon.settings") ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem("arcon.settings", JSON.stringify(settings));
  } catch {
    /* storage blocked: settings last for this visit only */
  }
}
