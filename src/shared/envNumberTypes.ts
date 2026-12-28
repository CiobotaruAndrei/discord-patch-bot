export interface ParseEnvNumberLimits {
  min?: number;
  max?: number;
}

export type ParseEnvNumber = (name: string, defaultValue: number, limits?: ParseEnvNumberLimits) => number;
