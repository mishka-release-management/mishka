export interface MetaRepoNaming {
  /** Required unless the organization has a single release train. */
  product?: string;
  singleTrain?: boolean;
}

/** The recommended meta repo name: `<product>-releases`, or `mishka-releases`. */
export function suggestMetaRepoName({ product = '', singleTrain = false }: MetaRepoNaming): string {
  if (singleTrain) return 'mishka-releases';
  // GitHub turns other characters into hyphens; doing it here keeps the suggestion truthful.
  const slug = product
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-');
  return `${slug}-releases`;
}
