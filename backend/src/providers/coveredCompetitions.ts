// ID lấy từ danh mục chính thức của từng nguồn. Hai nguồn dùng các ID độc lập.
export const coveredCompetitions = {
  l_4WFCIZ: { name: 'Premier League', country: 'Anh', type: 'league', bsdId: 1 },
  l_0ErfuF: { name: 'La Liga', country: 'Tây Ban Nha', type: 'league', bsdId: 3 },
  l_1Isor4: { name: 'Bundesliga', country: 'Đức', type: 'league', bsdId: 5 },
  l_0bfbkO: { name: 'UEFA Champions League (C1)', country: 'Châu Âu', type: 'cup', bsdId: 7 },
} satisfies Record<string, { name: string; country: string; type: 'league' | 'cup'; bsdId: number }>;

export function coveredCompetition(id: string) {
  return Object.hasOwn(coveredCompetitions, id) ? coveredCompetitions[id as keyof typeof coveredCompetitions] : undefined;
}
