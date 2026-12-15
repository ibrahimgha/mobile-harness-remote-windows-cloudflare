import type { CodexReasoningEffort, CodexRunSettingsOptions } from "../server/types";

const families = {
  luna: { label: "Luna", efforts: [["low", "Light"], ["max", "Max"]] },
  sol: { label: "Sol", efforts: [["low", "Low"], ["medium", "Medium"], ["max", "Max"]] },
  astra: { label: "Astra", efforts: [["max", "Max"]] }
} as const;

type ModelFamily = keyof typeof families;

export type ModelPowerPreset = {
  family: ModelFamily;
  model: string;
  reasoningEffort: CodexReasoningEffort;
  modelLabel: string;
  effortLabel: string;
};

function isNewerVersion(candidate: string, previous: string): boolean {
  const left = candidate.split(".").map(Number);
  const right = previous.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

/** Use this Remote's catalog, not a version tied to the frontend build. */
export function modelPowerPresets(
  options?: Pick<CodexRunSettingsOptions, "models"> & Partial<Pick<CodexRunSettingsOptions, "modelCapabilities">>
): ModelPowerPreset[] {
  if (!options) return [];
  const latest = new Map<ModelFamily, { model: string; version: string }>();
  for (const model of options.models) {
    const match = /^gpt-(\d+(?:\.\d+)*)-(luna|sol|astra)$/.exec(model);
    if (!match) continue;
    const [, version, name] = match;
    const family = name as ModelFamily;
    const previous = latest.get(family);
    if (!previous || isNewerVersion(version, previous.version)) latest.set(family, { model, version });
  }

  const presets: ModelPowerPreset[] = [];
  for (const family of Object.keys(families) as ModelFamily[]) {
    const selected = latest.get(family);
    if (!selected) continue;
    const { label, efforts } = families[family];
    const supported = options.modelCapabilities?.[selected.model]?.reasoningEfforts;
    const modelLabel = family === "luna" && selected.version === "6" ? label : `${label} ${selected.version}`;
    for (const [reasoningEffort, effortLabel] of efforts) {
      if (supported && !supported.includes(reasoningEffort)) continue;
      presets.push({ family, model: selected.model, reasoningEffort, modelLabel, effortLabel });
    }
  }
  return presets;
}
