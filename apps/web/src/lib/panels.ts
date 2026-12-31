export interface Preferences {
  vault?: number | null;
  split?: number | null;
}

export interface Range {
  min: number;
  max: number;
  value: number;
}

export function within(value: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(value, min), max));
}

// Reserve room for two currency figures, both citations and the PDF controls.
export function columns(viewport: number, preferences: Preferences) {
  if (viewport < 1100) return null;
  const minVault = 210;
  const maxVault = Math.min(360, viewport - 430 - 360);
  const preferred = within(viewport * 0.183, 216, 292);
  const vault: Range = {
    min: minVault,
    max: maxVault,
    value: within(preferences.vault ?? preferred, minVault, maxVault),
  };
  const available = viewport - vault.value;
  const maxAnswer = Math.min(
    available - 360,
    Math.max(920, Math.round(available * 0.59)),
  );
  const answer: Range = {
    min: 430,
    max: maxAnswer,
    value: within(
      available * (preferences.split ?? 1.08 / 2.08),
      430,
      maxAnswer,
    ),
  };
  return { vault, answer, available };
}
