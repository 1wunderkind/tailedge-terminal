import { type ResearchCategory } from "./types.js";

const SLUG_TO_CATEGORY: Record<string, ResearchCategory> = {
  geopolitics: "geopolitics",
  "international-relations": "international_relations",
  "international-relation": "international_relations",
  elections: "elections",
  election: "elections",
  politics: "politics",
  leadership: "leadership",
  economics: "economics",
  economy: "economics",
  finance: "economics",
  technology: "technology",
  tech: "technology",
  science: "science",
  regulation: "regulation",
  regulatory: "regulation",
  corporate: "corporate",
  business: "corporate",
  weather: "weather",
  crypto: "crypto",
  cryptocurrency: "crypto",
};

const PRIORITY: readonly ResearchCategory[] = [
  "elections",
  "geopolitics",
  "international_relations",
  "leadership",
  "politics",
  "economics",
  "technology",
  "science",
  "regulation",
  "corporate",
  "weather",
  "crypto",
  "other",
];

export interface TagLike {
  slug?: string | null;
  label?: string | null;
}

export interface Classification {
  category: ResearchCategory;
  tags: string[];
  weatherOrCryptoTagged: boolean;
}

/**
 * Classify from provider tags only. Titles are not evidence of category.
 * Weather and crypto are recorded even when another tag wins the primary label.
 */
export function classifyTags(tags: readonly TagLike[]): Classification {
  const slugs: string[] = [];
  const matched = new Set<ResearchCategory>();
  for (const tag of tags) {
    const slug = (tag.slug ?? tag.label ?? "").trim().toLowerCase();
    if (!slug) continue;
    slugs.push(slug);
    const category = SLUG_TO_CATEGORY[slug];
    if (category) matched.add(category);
  }
  const category = PRIORITY.find((item) => matched.has(item)) ?? "other";
  return {
    category,
    tags: slugs,
    weatherOrCryptoTagged: matched.has("weather") || matched.has("crypto"),
  };
}
