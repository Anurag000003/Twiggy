export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function normalizeAllergen(value: string): string {
  const cleaned = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const aliases: Record<string, string> = {
    peanuts: "peanut",
    peanut: "peanut",
    nuts: "tree_nut",
    tree_nuts: "tree_nut",
    tree_nut: "tree_nut",
    milk: "dairy",
    lactose: "dairy",
    dairy: "dairy",
    eggs: "egg",
    egg: "egg",
    wheat: "gluten",
    gluten: "gluten",
    soya: "soy",
    soybean: "soy",
    soy: "soy",
    shell_fish: "shellfish",
    shellfish: "shellfish",
    prawns: "shellfish",
    shrimp: "shellfish",
  };
  return aliases[cleaned] ?? cleaned;
}

export function normalizeAllergens(values: string[] = []): string[] {
  return [...new Set(values.map(normalizeAllergen).filter(Boolean))];
}

export function safeJsonParseArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}
